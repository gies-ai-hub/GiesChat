import { render, screen } from '@testing-library/react';
import type { TConversation } from 'librechat-data-provider';
import Convo from '../Convo';

jest.mock('react-router-dom', () => ({
  useParams: () => ({ conversationId: 'other' }),
}));
jest.mock('recoil', () => ({
  ...jest.requireActual('recoil'),
  useRecoilValue: () => [],
}));
jest.mock('~/store', () => ({ __esModule: true, default: { allConversationsSelector: 'all' } }));
jest.mock('@librechat/client', () => ({
  useToastContext: () => ({ showToast: jest.fn() }),
  useMediaQuery: () => false,
}));
jest.mock('~/hooks', () => ({
  useNavigateToConvo: () => ({ navigateToConvo: jest.fn() }),
  useLocalize: () => (key: string, opts?: Record<string, string>) =>
    opts ? `${key} ${Object.values(opts).join(' ')}` : key,
  useShiftKey: () => false,
}));
jest.mock('~/data-provider', () => ({
  useUpdateConversationMutation: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock('~/Providers', () => ({ useAgentsMapContext: () => ({}) }));
jest.mock('../ConvoOptions', () => ({ ConvoOptions: () => null }));

const TITLE = 'What is WACC?';

const renderRow = (pinned?: boolean) =>
  render(
    <Convo
      conversation={{ conversationId: 'c1', title: TITLE, pinned } as TConversation}
      retainView={jest.fn()}
      toggleNav={jest.fn()}
    />,
  );

describe('Convo row label (WCAG 1.3.1)', () => {
  it('announces that a pinned conversation is pinned', () => {
    renderRow(true);
    expect(screen.getByRole('link')).toHaveAccessibleName(
      `com_ui_conversation_label ${TITLE}, com_ui_pinned`,
    );
  });

  it('says nothing about pinning for an unpinned conversation', () => {
    renderRow(false);
    expect(screen.getByRole('link')).toHaveAccessibleName(`com_ui_conversation_label ${TITLE}`);
  });
});
