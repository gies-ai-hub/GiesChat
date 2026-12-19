import React from 'react';
import { RecoilRoot } from 'recoil';
import userEvent from '@testing-library/user-event';
import { render, screen, within, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/extend-expect';
import type { AdminReviewCard, AdminReviewQueue } from 'librechat-data-provider';
import Testing from '../Testing';

const mockQueue = jest.fn();
const mockCard = jest.fn();
const mockSave = jest.fn();
const mockUndo = jest.fn();

jest.mock('librechat-data-provider', () => {
  const actual = jest.requireActual('librechat-data-provider');
  return {
    ...actual,
    dataService: {
      ...actual.dataService,
      getStartupConfig: () => Promise.resolve({}),
      getAdminReviewQueue: () => mockQueue(),
      getAdminReviewCard: (id: string) => mockCard(id),
      saveAdminReview: (id: string, input: unknown) => mockSave(id, input),
      undoAdminReview: (id: string) => mockUndo(id),
    },
  };
});

jest.mock('~/components/Chat/Messages/Content/MarkdownLite', () => ({
  __esModule: true,
  default: ({ content }: { content: string }) => <p>{content}</p>,
}));

jest.mock('~/components/Chat/Messages/Content/FilePreviewDialog', () => ({
  __esModule: true,
  default: ({ open, fileName, notice }: { open: boolean; fileName: string; notice?: string }) =>
    open
      ? jest.requireActual('react-dom').createPortal(
          <div role="dialog" aria-label={fileName}>
            {notice && <p>{notice}</p>}
            <button type="button" aria-label="Download" />
          </div>,
          globalThis.document.body,
        )
      : null,
}));

const item = (n: number) => ({
  messageId: `m${n}`,
  conversationId: `c${n}`,
  agentId: 'agent_fin',
  agentName: 'FIN 300 Course Assistant',
  askedAt: '2026-12-18T20:14:00.000Z',
});

const QUESTIONS: Record<string, string> = {
  m1: 'When is the Case 2 write-up due?',
  m2: "What's the formula for WACC?",
};

const card = (id: string): AdminReviewCard => ({
  ...item(Number(id.slice(1))),
  question: QUESTIONS[id],
  answers: { A: `Sol answer to ${id}`, B: `Gies answer to ${id}` },
});

const queue = (overrides: Partial<AdminReviewQueue> = {}): AdminReviewQueue => ({
  items: [item(1), item(2)],
  total: 2,
  reviewed: 0,
  agents: [{ id: 'agent_fin', name: 'FIN 300 Course Assistant' }],
  ...overrides,
});

function renderTesting() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <RecoilRoot>
      <QueryClientProvider client={client}>
        <Testing />
      </QueryClientProvider>
    </RecoilRoot>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockQueue.mockResolvedValue(queue());
  mockCard.mockImplementation((id: string) => Promise.resolve(card(id)));
  mockSave.mockResolvedValue({ giesSide: 'B', rivalModel: 'gpt-6.2-sol' });
  mockUndo.mockResolvedValue(undefined);
});

describe('Testing tab', () => {
  it('picks by key, asks for a reason, saves, reveals the models and undoes', async () => {
    const user = userEvent.setup();
    renderTesting();

    const question = await screen.findByRole('heading', { name: QUESTIONS.m1 });
    expect(screen.getByText('0 of 2 reviewed')).toBeInTheDocument();
    await waitFor(() => expect(mockCard).toHaveBeenCalledWith('m2'));

    question.focus();
    await user.keyboard('1');
    expect(screen.getByRole('radio', { name: /Answer A/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'A is more accurate' })).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Tap a reason or type one.');
    expect(mockSave).not.toHaveBeenCalled();

    expect(screen.getByRole('group', { name: 'Why? Tap any that fit' })).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'B got a fact wrong' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save and next' }));

    expect(mockSave).toHaveBeenCalledWith('m1', {
      pick: 'A',
      reasons: ['other_wrong'],
      why: undefined,
    });
    expect(await screen.findByRole('heading', { name: QUESTIONS.m2 })).toHaveFocus();
    expect(screen.getByText(/Saved\. B was Gies \(gies-chat-01\), A was/)).toBeInTheDocument();
    expect(screen.getByText('1 of 2 reviewed')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(mockUndo).toHaveBeenCalledWith('m1');
    expect(await screen.findByRole('heading', { name: QUESTIONS.m1 })).toHaveFocus();
    expect(screen.getByText('0 of 2 reviewed')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Answer A/ })).not.toBeChecked();
  });

  it('asks for a pick before anything else, and ignores keys while typing', async () => {
    const user = userEvent.setup();
    renderTesting();
    await user.click(await screen.findByRole('button', { name: 'Save and next' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Pick an answer first');

    await user.click(screen.getByRole('radio', { name: 'Both bad' }));
    await user.type(screen.getByRole('textbox', { name: 'Anything else? (optional)' }), 'S1');
    expect(screen.getByRole('radio', { name: 'Both bad' })).toBeChecked();
    expect(screen.getByRole('heading', { name: QUESTIONS.m1 })).toBeInTheDocument();
  });

  it('skips to the next card and keeps the skipped one for later', async () => {
    const user = userEvent.setup();
    renderTesting();
    await user.click(await screen.findByRole('button', { name: 'Skip' }));
    expect(await screen.findByRole('heading', { name: QUESTIONS.m2 })).toHaveFocus();
    expect(screen.getByText('Skipped. It stays in your list for later.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(await screen.findByRole('heading', { name: QUESTIONS.m1 })).toBeInTheDocument();
  });

  it("links your own conversation but not another tester's", async () => {
    const user = userEvent.setup();
    mockQueue.mockResolvedValue(queue({ items: [item(1), { ...item(2), shared: true }] }));
    renderTesting();
    await screen.findByRole('heading', { name: QUESTIONS.m1 });
    expect(screen.getByRole('link', { name: /Open conversation/ })).toHaveAttribute(
      'href',
      '/c/c1',
    );
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await screen.findByRole('heading', { name: QUESTIONS.m2 });
    expect(screen.queryByRole('link', { name: /Open conversation/ })).not.toBeInTheDocument();
  });

  it('shows the right answer only for a sample-course question it knows', async () => {
    const user = userEvent.setup();
    const sample = { agentId: 'agent_V_-OezbDXsHXMoi_pMX-R' };
    mockQueue.mockResolvedValue(queue({ items: [{ ...item(1), ...sample }, item(2)] }));
    mockCard.mockImplementation((id: string) =>
      Promise.resolve(
        id === 'm1'
          ? { ...card(id), ...sample, question: 'where is the FINAL exam' }
          : { ...card(id), question: 'Where is the final exam?' },
      ),
    );
    renderTesting();
    expect(
      await screen.findByText("[Right answer: The room hasn't been announced yet (TBA).]"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await screen.findByRole('heading', { name: 'Where is the final exam?' });
    expect(screen.queryByText(/Right answer/)).not.toBeInTheDocument();
  });

  it("opens the agent's documents without picking an answer from inside the viewer", async () => {
    const user = userEvent.setup();
    mockCard.mockImplementation((id: string) =>
      Promise.resolve({
        ...card(id),
        documents: [{ fileId: 'f1', name: 'Syllabus.pdf', textOnly: true }],
      }),
    );
    renderTesting();
    const documents = await screen.findByRole('list', { name: 'Documents' });
    await user.click(within(documents).getByRole('button', { name: 'Syllabus.pdf' }));
    const viewer = screen.getByRole('dialog', { name: 'Syllabus.pdf' });
    expect(viewer).toHaveTextContent('added before Dec 9, 2026. Upload it again');
    within(viewer).getByRole('button', { name: 'Download' }).focus();
    await user.keyboard('1');
    expect(screen.getByRole('radio', { name: /Answer A/ })).not.toBeChecked();
  });

  it('offers retry and skip when the other answer fails', async () => {
    mockCard.mockRejectedValue(new Error('502'));
    renderTesting();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't get the other model's answer",
    );
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('points to Gies agents when there is nothing to review', async () => {
    mockQueue.mockResolvedValue(queue({ items: [], total: 0 }));
    renderTesting();
    expect(
      await screen.findByRole('heading', { name: 'Nothing to review yet' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /FIN 300 Course Assistant/ })).toHaveAttribute(
      'href',
      '/c/new?agent_id=agent_fin',
    );
  });
});
