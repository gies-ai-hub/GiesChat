import React from 'react';
import { RecoilRoot } from 'recoil';
import { render, screen } from '@testing-library/react';
import { ContentTypes } from 'librechat-data-provider';
import type { TMessageContentParts } from 'librechat-data-provider';

jest.mock('~/utils', () => ({
  mapAttachments: () => ({}),
  groupSequentialToolCalls: (parts: Array<{ part: unknown; idx: number }>) =>
    parts.map((p) => ({ type: 'single' as const, part: p })),
}));

jest.mock('~/Providers', () => ({
  MessageContext: {
    Provider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  },
  SearchContext: {
    Provider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  },
}));

jest.mock('../Parts', () => ({
  EditTextPart: () => <div data-testid="edit-text-part" />,
  EmptyText: () => <div data-testid="empty-text" />,
}));

jest.mock('../MemoryArtifacts', () => ({
  __esModule: true,
  default: () => <div data-testid="memory-artifacts" />,
}));

jest.mock('../Parts/PendingSkillCall', () => ({
  __esModule: true,
  default: ({ skillName, loaded }: { skillName: string; loaded: boolean }) => (
    <div data-testid="pending-skill-call" data-skill={skillName} data-loaded={String(loaded)} />
  ),
}));

jest.mock('../ToolCallGroup', () => ({
  __esModule: true,
  default: () => <div data-testid="tool-call-group" />,
}));

jest.mock('../Container', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="container">{children}</div>
  ),
}));

jest.mock('../Part', () => ({
  __esModule: true,
  default: ({ part }: { part: TMessageContentParts }) => (
    <div data-testid={`real-part-${part.type}`} />
  ),
}));

jest.mock('../ParallelContent', () => ({
  ParallelContentRenderer: () => <div data-testid="parallel-renderer" />,
}));

import ContentParts from '../ContentParts';

const baseProps = {
  messageId: 'msg-1',
  isLast: false,
  isSubmitting: false,
  isLatestMessage: false,
  isCreatedByUser: false,
  content: [],
};

describe('ContentParts — interim skill cards', () => {
  it('renders a PendingSkillCall per manual skill on assistant messages', () => {
    render(<ContentParts {...baseProps} manualSkills={['brand-guidelines', 'pptx']} />);
    const cards = screen.getAllByTestId('pending-skill-call');
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveAttribute('data-skill', 'brand-guidelines');
    expect(cards[1]).toHaveAttribute('data-skill', 'pptx');
  });

  it('starts pending skill cards in the not-loaded state (no real content yet)', () => {
    render(<ContentParts {...baseProps} manualSkills={['pptx']} />);
    expect(screen.getByTestId('pending-skill-call')).toHaveAttribute('data-loaded', 'false');
  });

  it('flips pending cards to loaded once any real content part arrives', () => {
    const content: TMessageContentParts[] = [
      { type: ContentTypes.TEXT, text: 'streamed' } as unknown as TMessageContentParts,
    ];
    render(<ContentParts {...baseProps} content={content} manualSkills={['pptx']} />);
    expect(screen.getByTestId('pending-skill-call')).toHaveAttribute('data-loaded', 'true');
  });

  it('does NOT render skill cards on user messages', () => {
    render(<ContentParts {...baseProps} isCreatedByUser manualSkills={['pptx']} />);
    expect(screen.queryByTestId('pending-skill-call')).toBeNull();
  });

  it('renders nothing when manualSkills is empty and content is undefined', () => {
    const { container } = render(
      <ContentParts {...baseProps} content={undefined} manualSkills={[]} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders pending skill cards even when content is undefined', () => {
    render(<ContentParts {...baseProps} content={undefined} manualSkills={['pptx']} />);
    expect(screen.getAllByTestId('pending-skill-call')).toHaveLength(1);
  });

  it('renders pending skill cards above parallel content', () => {
    const parallelContent: TMessageContentParts[] = [
      {
        type: ContentTypes.TEXT,
        text: 'parallel',
        groupId: 'group-1',
      } as unknown as TMessageContentParts,
    ];
    render(<ContentParts {...baseProps} content={parallelContent} manualSkills={['pptx']} />);
    const skillCard = screen.getByTestId('pending-skill-call');
    const parallelRenderer = screen.getByTestId('parallel-renderer');
    expect(skillCard).toBeTruthy();
    expect(parallelRenderer).toBeTruthy();
    expect(skillCard.compareDocumentPosition(parallelRenderer)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it('renders pending skill cards above sequential content', () => {
    const sequentialContent: TMessageContentParts[] = [
      { type: ContentTypes.TEXT, text: 'streamed' } as unknown as TMessageContentParts,
    ];
    render(<ContentParts {...baseProps} content={sequentialContent} manualSkills={['pptx']} />);
    const skillCard = screen.getByTestId('pending-skill-call');
    const textPart = screen.getByTestId(`real-part-${ContentTypes.TEXT}`);
    expect(skillCard).toBeTruthy();
    expect(textPart).toBeTruthy();
    expect(skillCard.compareDocumentPosition(textPart)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});

describe('ContentParts — hidden reasoning (Gies agents)', () => {
  const think = { type: ContentTypes.THINK, think: 'Need to search the syllabus.' };
  const text = { type: ContentTypes.TEXT, text: 'The midterm is October 15.' };
  const parts = (...p: object[]) => p as unknown as TMessageContentParts[];

  it('shows reasoning by default', () => {
    render(<ContentParts {...baseProps} content={parts(think, text)} />);
    expect(screen.getByTestId(`real-part-${ContentTypes.THINK}`)).toBeTruthy();
  });

  it('hides reasoning and keeps the answer when hideThinking is set', () => {
    render(<ContentParts {...baseProps} hideThinking content={parts(think, text)} />);
    expect(screen.queryByTestId(`real-part-${ContentTypes.THINK}`)).toBeNull();
    expect(screen.getByTestId(`real-part-${ContentTypes.TEXT}`)).toBeTruthy();
  });

  it('shows the usual empty cursor while only hidden reasoning has streamed', () => {
    render(
      <RecoilRoot>
        <ContentParts
          {...baseProps}
          hideThinking
          isSubmitting
          isLatestMessage
          content={parts(think)}
        />
      </RecoilRoot>,
    );
    expect(screen.getByTestId('empty-text')).toBeTruthy();
  });
});

describe('ContentParts — thinking cue while tools run', () => {
  const tool = { type: ContentTypes.TOOL_CALL, tool_call: { id: 'call-1', name: 'file_search' } };
  const text = { type: ContentTypes.TEXT, text: 'The midterm is October 15.' };
  const parts = (...p: object[]) => p as unknown as TMessageContentParts[];
  const renderSubmitting = (content: TMessageContentParts[]) =>
    render(
      <RecoilRoot>
        <ContentParts {...baseProps} isSubmitting isLatestMessage content={content} />
      </RecoilRoot>,
    );

  it('keeps the cue up while only hidden tool calls have streamed', () => {
    renderSubmitting(parts(tool));
    expect(screen.getByTestId('empty-text')).toBeTruthy();
  });

  it('drops the cue once the answer text arrives after a tool call', () => {
    renderSubmitting(parts(tool, text));
    expect(screen.queryByTestId('empty-text')).toBeNull();
  });

  it('shows no cue on a finished message that only holds tool calls', () => {
    render(
      <RecoilRoot>
        <ContentParts {...baseProps} content={parts(tool)} />
      </RecoilRoot>,
    );
    expect(screen.queryByTestId('empty-text')).toBeNull();
  });
});
