import React from 'react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/extend-expect';
import type { AdminModelTestRequest, AdminSuggestQuestionsRequest } from 'librechat-data-provider';
import type { TestModelOption } from '../ModelTest';
import ModelTest from '../ModelTest';

const mockRun = jest.fn();
const mockDraft = jest.fn();

jest.mock('librechat-data-provider', () => {
  const actual = jest.requireActual('librechat-data-provider');
  return {
    ...actual,
    dataService: {
      ...actual.dataService,
      runAdminModelTest: (payload: AdminModelTestRequest) => mockRun(payload),
      suggestAdminQuestions: (payload: AdminSuggestQuestionsRequest) => mockDraft(payload),
    },
  };
});

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, values?: Record<string, string | number>) =>
    values ? `${key} ${JSON.stringify(values)}` : key,
}));

const options: TestModelOption[] = [
  { provider: 'Azure OpenAI', model: 'gpt-6.2-sol' },
  { provider: 'Azure OpenAI', model: 'gpt-6-luna' },
  { provider: 'anthropic', model: 'claude-sonnet-5-5' },
];

function renderTest(agentId = 'agent_prod') {
  const onUse = jest.fn();
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ModelTest
        options={options}
        current={{ provider: 'Azure OpenAI', model: 'gpt-6-luna' }}
        agentId={agentId}
        instructions="You coach BADM 350 students."
        onUse={onUse}
      />
    </QueryClientProvider>,
  );
  return onUse;
}

const question = (n: number) => screen.getByLabelText(`com_ui_model_test_question {"n":${n}}`);
const runStatus = () => screen.getAllByRole('status').at(-1) as HTMLElement;

beforeEach(() => {
  mockRun.mockReset();
  mockDraft.mockReset();
  mockDraft.mockResolvedValue({ questions: [], documents: 0 });
});

describe('ModelTest', () => {
  it('runs both models on the typed questions and hands the pick back to the form', async () => {
    mockRun.mockResolvedValue({
      results: [
        {
          question: 'What is the late policy?',
          answers: [
            { model: 'gpt-6-luna', text: 'Ten percent a day.', ms: 1200 },
            {
              model: 'gpt-6.2-sol',
              text: 'Late work loses 10% per day, per the syllabus.',
              ms: 2400,
            },
          ],
        },
      ],
    });
    const onUse = renderTest();
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test' }));
    expect(screen.getByLabelText('com_ui_model_test_a')).toHaveValue('Azure OpenAI|gpt-6-luna');
    expect(screen.getByLabelText('com_ui_model_test_b')).toHaveValue('Azure OpenAI|gpt-6.2-sol');
    expect(screen.getAllByRole('group', { name: 'Anthropic' })).toHaveLength(2);

    await userEvent.type(
      screen.getByLabelText('com_ui_model_test_question {"n":1}'),
      'What is the late policy?',
    );
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test_run' }));

    await waitFor(() => expect(screen.getByText('Ten percent a day.')).toBeInTheDocument());
    expect(mockRun).toHaveBeenCalledWith({
      agent_id: 'agent_prod',
      instructions: 'You coach BADM 350 students.',
      models: ['gpt-6-luna', 'gpt-6.2-sol'],
      providers: ['Azure OpenAI', 'Azure OpenAI'],
      questions: ['What is the late policy?'],
    });

    await userEvent.click(
      screen.getByRole('button', { name: 'com_ui_model_test_use {"model":"GPT-6.2 Sol"}' }),
    );
    expect(onUse).toHaveBeenCalledWith({ provider: 'Azure OpenAI', model: 'gpt-6.2-sol' });
  });

  it('reports progress and the result count, with failures, in a status line', async () => {
    let finish: (value: unknown) => void = () => undefined;
    mockRun.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    renderTest();
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test' }));
    await userEvent.type(question(1), 'Hi');
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test_run' }));

    const status = runStatus();
    expect(status).toHaveTextContent('com_ui_model_test_progress');
    const running = screen.getByRole('button', { name: 'com_ui_model_test_running' });
    expect(running).toHaveAttribute('aria-disabled', 'true');
    expect(running).toHaveFocus();
    await userEvent.click(running);
    expect(mockRun).toHaveBeenCalledTimes(1);

    finish({
      results: [
        {
          question: 'Hi',
          answers: [
            { model: 'gpt-6-luna', text: 'Hello!', ms: 900 },
            { model: 'gpt-6.2-sol', error: 'Timed out', ms: 30000 },
          ],
        },
      ],
    });
    await waitFor(() =>
      expect(status).toHaveTextContent(
        'com_ui_model_test_ready_one {"count":1} com_ui_model_test_failed {"failed":1,"total":2}',
      ),
    );
  });

  it('refuses to run without a question and never calls the server', async () => {
    renderTest();
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test' }));
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test_run' }));
    expect(screen.getByRole('alert')).toHaveTextContent('com_ui_model_test_no_questions');
    expect(question(1)).toHaveAttribute('aria-invalid', 'true');
    expect(question(1)).toHaveFocus();
    expect(mockRun).not.toHaveBeenCalled();
  });

  it('compares models on different providers and hands back the provider with the pick', async () => {
    mockRun.mockResolvedValue({
      results: [
        {
          question: 'Hi',
          answers: [
            { model: 'gpt-6-luna', provider: 'Azure OpenAI', text: 'Hello!', ms: 900 },
            { model: 'claude-sonnet-5-5', provider: 'anthropic', text: 'Hi there.', ms: 1100 },
          ],
        },
      ],
    });
    const onUse = renderTest();
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test' }));
    await userEvent.selectOptions(
      screen.getByLabelText('com_ui_model_test_b'),
      'anthropic|claude-sonnet-5-5',
    );
    await userEvent.type(question(1), 'Hi');
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test_run' }));
    await waitFor(() => expect(screen.getByText('Hi there.')).toBeInTheDocument());
    expect(mockRun.mock.calls[0][0]).toMatchObject({
      models: ['gpt-6-luna', 'claude-sonnet-5-5'],
      providers: ['Azure OpenAI', 'anthropic'],
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'com_ui_model_test_use {"model":"Claude Sonnet 5.5"}' }),
    );
    expect(onUse).toHaveBeenCalledWith({ provider: 'anthropic', model: 'claude-sonnet-5-5' });
  });

  it('flags and focuses Model B when both sides are the same model', async () => {
    renderTest();
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test' }));
    await userEvent.selectOptions(
      screen.getByLabelText('com_ui_model_test_b'),
      'Azure OpenAI|gpt-6-luna',
    );
    await userEvent.type(question(1), 'Hi');
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test_run' }));
    const modelB = screen.getByLabelText('com_ui_model_test_b');
    expect(modelB).toHaveAttribute('aria-invalid', 'true');
    expect(modelB).toHaveFocus();
    expect(mockRun).not.toHaveBeenCalled();
  });

  it('drafts hard questions into the empty boxes when it opens', async () => {
    mockDraft.mockResolvedValue({
      questions: ['Walk me through problem 3.', 'Is the final curved?'],
    });
    renderTest();
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test' }));
    await waitFor(() => expect(question(1)).toHaveValue('Walk me through problem 3.'));
    expect(question(2)).toHaveValue('Is the final curved?');
    expect(mockDraft).toHaveBeenCalledWith({
      agent_id: 'agent_prod',
      instructions: 'You coach BADM 350 students.',
      purpose: 'test',
    });
    expect(screen.getByText('com_ui_model_test_drafted')).toBeInTheDocument();
  });

  it('keeps what was typed while the automatic draft ran, and replaces it only on request', async () => {
    let finish: (value: unknown) => void = () => undefined;
    mockDraft.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    renderTest();
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test' }));
    await userEvent.type(question(1), 'My own question');
    finish({ questions: ['Drafted one'], documents: 0 });
    await waitFor(() => expect(mockDraft).toHaveBeenCalledTimes(1));
    expect(question(1)).toHaveValue('My own question');

    mockDraft.mockResolvedValueOnce({ questions: ['Drafted two'], documents: 0 });
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test_draft' }));
    await waitFor(() => expect(question(1)).toHaveValue('Drafted two'));
  });

  it('moves focus to a new box, and to a neighbour after a removal', async () => {
    renderTest();
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test' }));
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test_add' }));
    expect(question(2)).toHaveFocus();
    await userEvent.type(question(2), 'Second');
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test_remove {"n":1}' }));
    expect(question(1)).toHaveValue('Second');
    expect(question(1)).toHaveFocus();
  });

  it('shows an error when the test fails', async () => {
    mockRun.mockRejectedValue(new Error('503'));
    renderTest();
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test' }));
    await userEvent.type(screen.getByLabelText('com_ui_model_test_question {"n":1}'), 'Hi');
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test_run' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('com_ui_model_test_error'),
    );
  });

  it('sends no agent id for an agent that has not been created', async () => {
    mockRun.mockResolvedValue({ results: [] });
    renderTest('');
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test' }));
    expect(screen.getByText('com_ui_model_test_intro_new')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('com_ui_model_test_question {"n":1}'), 'Hi');
    await userEvent.click(screen.getByRole('button', { name: 'com_ui_model_test_run' }));
    await waitFor(() => expect(mockRun).toHaveBeenCalled());
    expect(mockRun.mock.calls[0][0].agent_id).toBeUndefined();
  });
});
