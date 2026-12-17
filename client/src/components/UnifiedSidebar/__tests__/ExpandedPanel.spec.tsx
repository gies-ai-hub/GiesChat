import React from 'react';
import { RecoilRoot } from 'recoil';
import '@testing-library/jest-dom/extend-expect';
import { Bot, Lightbulb, MessagesSquare, NotebookPen } from 'lucide-react';
import { render, fireEvent, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { MutableSnapshot } from 'recoil';
import { ActivePanelProvider, DEFAULT_PANEL } from '~/Providers/ActivePanelContext';

const mockNewConversation = jest.fn();
const mockClearMessagesCache = jest.fn();

jest.mock('~/store', () => {
  const { atom } = jest.requireActual('recoil');
  let counter = 0;
  const switchAtom = atom({
    key: 'mock-newChatSwitchToHistory',
    default: true,
  });
  const customShortcutsAtom = atom({
    key: 'mock-customShortcuts',
    default: {},
  });
  return {
    __esModule: true,
    default: {
      conversationByIndex: () =>
        atom({ key: `mock-conversationByIndex-${counter++}`, default: null }),
      newChatSwitchToHistory: switchAtom,
      customShortcuts: customShortcutsAtom,
    },
  };
});

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
  useNewConvo: () => ({ newConversation: mockNewConversation }),
  useShowMarketplace: () => true,
}));

jest.mock('~/utils', () => ({
  clearMessagesCache: (...args: unknown[]) => mockClearMessagesCache(...args),
  cn: (...classes: unknown[]) => classes.filter(Boolean).join(' '),
}));

jest.mock('~/components/Chat/Menus/OpenSidebar', () => ({
  CLOSE_SIDEBAR_ID: 'close-sidebar',
}));

jest.mock('~/components/Nav/AccountSettings', () => ({
  __esModule: true,
  default: () => <div data-testid="account-settings" />,
}));

import ExpandedPanel from '../ExpandedPanel';
import store from '~/store';

const createLinks = () => [
  {
    title: 'com_ui_rooms' as const,
    icon: Lightbulb,
    id: 'brainstorm',
  },
  {
    title: 'com_ui_chat_history' as const,
    icon: MessagesSquare,
    id: DEFAULT_PANEL,
  },
  {
    title: 'com_ui_agents' as const,
    icon: Bot,
    id: 'agents-home',
    href: '/agents',
  },
  {
    title: 'com_ui_prompts' as const,
    icon: NotebookPen,
    id: 'prompts',
  },
];

const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

function renderPanel({
  expanded = true,
  onCollapse = jest.fn(),
  onExpand = jest.fn(),
  initialPanel = DEFAULT_PANEL,
  initializeState,
  initialRoute = '/c/new',
  links = createLinks(),
}: {
  expanded?: boolean;
  onCollapse?: jest.Mock;
  onExpand?: jest.Mock;
  initialPanel?: string;
  initializeState?: (snapshot: MutableSnapshot) => void;
  initialRoute?: string;
  links?: ReturnType<typeof createLinks>;
} = {}) {
  if (initialPanel !== DEFAULT_PANEL) {
    localStorage.setItem('side:active-panel', initialPanel);
  }

  const result = render(
    <MemoryRouter initialEntries={[initialRoute]}>
      <QueryClientProvider client={createQueryClient()}>
        <RecoilRoot initializeState={initializeState}>
          <ActivePanelProvider>
            <ExpandedPanel
              links={links}
              expanded={expanded}
              onCollapse={onCollapse}
              onExpand={onExpand}
            />
            <LocationProbe />
          </ActivePanelProvider>
        </RecoilRoot>
      </QueryClientProvider>
    </MemoryRouter>,
  );

  return { ...result, onCollapse, onExpand };
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}</output>;
}

describe('ExpandedPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
  });

  describe('New label', () => {
    const newUntil = '2026-12-23T00:00:00-06:00';
    const withNew = () =>
      createLinks().map((link) => (link.id === 'agents-home' ? { ...link, newUntil } : link));

    afterEach(() => jest.restoreAllMocks());

    it('marks a link New, in its name too, until its date', () => {
      jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-22T23:00:00-06:00'));
      renderPanel({ links: withNew() });

      expect(screen.getByRole('button', { name: 'com_ui_agents, com_ui_new' })).toBeInTheDocument();
      expect(screen.getByText('com_ui_new')).toBeInTheDocument();
    });

    it('drops the label once the date has passed', () => {
      jest.spyOn(Date, 'now').mockReturnValue(Date.parse(newUntil));
      renderPanel({ links: withNew() });

      expect(screen.getByRole('button', { name: 'com_ui_agents' })).toBeInTheDocument();
      expect(screen.queryByText('com_ui_new')).not.toBeInTheDocument();
    });
  });

  describe('NavIconButton collapse toggle', () => {
    it('presents collaborative spaces as Rooms', () => {
      renderPanel();

      expect(screen.getByRole('button', { name: 'com_ui_rooms' })).toBeInTheDocument();
    });

    it('navigates route-backed links without changing the active side panel', () => {
      const { onCollapse } = renderPanel();

      fireEvent.click(screen.getByRole('button', { name: 'com_ui_agents' }));

      expect(screen.getByTestId('location')).toHaveTextContent('/agents');
      expect(localStorage.getItem('side:active-panel')).toBeNull();
      expect(onCollapse).toHaveBeenCalledTimes(1);
    });

    it('marks Agents active on category routes while collapsed', () => {
      renderPanel({ expanded: false, initialRoute: '/agents/finance' });

      expect(screen.getByRole('button', { name: 'com_ui_agents' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });

    it('highlights only the route link while collapsed on its route', () => {
      renderPanel({ expanded: false, initialRoute: '/agents' });

      expect(screen.getByRole('button', { name: 'com_ui_agents' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect(screen.getByRole('button', { name: 'com_ui_chat_history' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
    });

    it('highlights only the open panel while expanded on a route-link page', () => {
      renderPanel({ expanded: true, initialRoute: '/agents' });

      expect(screen.getByRole('button', { name: 'com_ui_chat_history' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect(screen.getByRole('button', { name: 'com_ui_agents' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
    });

    it('exposes the direct Agents destination as a walkthrough target', () => {
      renderPanel();

      expect(screen.getByTestId('nav-agents-button')).toHaveAttribute(
        'aria-label',
        'com_ui_agents',
      );
    });

    it('collapses sidebar when clicking the active icon while expanded', () => {
      const { onCollapse } = renderPanel({ expanded: true });
      const activeButton = screen.getByRole('button', { name: 'com_ui_chat_history' });
      fireEvent.click(activeButton);
      expect(onCollapse).toHaveBeenCalledTimes(1);
    });

    it('switches panel when clicking an inactive icon while expanded', () => {
      const { onCollapse } = renderPanel({ expanded: true });
      const inactiveButton = screen.getByRole('button', { name: 'com_ui_prompts' });
      fireEvent.click(inactiveButton);
      expect(onCollapse).not.toHaveBeenCalled();
      expect(localStorage.getItem('side:active-panel')).toBe('prompts');
    });

    it('expands sidebar when clicking any icon while collapsed', () => {
      const { onExpand } = renderPanel({ expanded: false });
      const activeButton = screen.getByRole('button', { name: 'com_ui_chat_history' });
      fireEvent.click(activeButton);
      expect(onExpand).toHaveBeenCalledTimes(1);
    });

    it('sets active panel and expands when clicking an inactive icon while collapsed', () => {
      const { onExpand } = renderPanel({ expanded: false });
      const inactiveButton = screen.getByRole('button', { name: 'com_ui_prompts' });
      fireEvent.click(inactiveButton);
      expect(onExpand).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem('side:active-panel')).toBe('prompts');
    });
  });

  describe('More menu', () => {
    it('shows tour replay but no Marketplace or Plugins', () => {
      renderPanel();

      fireEvent.click(screen.getByRole('button', { name: 'com_ui_more' }));

      expect(screen.getByTestId('nav-more-tour')).toBeInTheDocument();
      expect(screen.queryByTestId('nav-more-marketplace')).not.toBeInTheDocument();
      expect(screen.queryByTestId('nav-more-plugins')).not.toBeInTheDocument();
    });
  });

  describe('NewChatButton panel switch', () => {
    it('switches to chat history panel on new chat click when setting is enabled', () => {
      renderPanel({ expanded: true, initialPanel: 'prompts' });

      const newChatLink = screen.getByTestId('new-chat-button');
      fireEvent.click(newChatLink);

      expect(mockNewConversation).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem('side:active-panel')).toBe(DEFAULT_PANEL);
    });

    it('does not switch panel on new chat click when setting is disabled', () => {
      renderPanel({
        expanded: true,
        initialPanel: 'prompts',
        initializeState: ({ set }: MutableSnapshot) => {
          set(store.newChatSwitchToHistory, false);
        },
      });

      const newChatLink = screen.getByTestId('new-chat-button');
      fireEvent.click(newChatLink);

      expect(mockNewConversation).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem('side:active-panel')).toBe('prompts');
    });
  });
});
