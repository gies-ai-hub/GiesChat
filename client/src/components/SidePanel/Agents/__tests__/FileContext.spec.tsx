import React from 'react';
import { useForm, FormProvider } from 'react-hook-form';
import { EModelEndpoint, mergeFileConfig } from 'librechat-data-provider';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { TEndpointsConfig } from 'librechat-data-provider';
import type { AgentForm } from '~/common';
import { CANVAS_CHANNEL } from '../canvas';
import FileContext from '../FileContext';

const mockEndpointsConfig: TEndpointsConfig = {
  [EModelEndpoint.agents]: { userProvide: false, order: 1 },
  Moonshot: { type: EModelEndpoint.custom, userProvide: false, order: 9999 },
};

let mockFileConfig = mergeFileConfig({ endpoints: { default: { fileLimit: 10 } } });

let mockPendingFiles: { id: string; file: File }[] = [];
const mockSetPendingFiles = jest.fn();

jest.mock('~/Providers', () => ({
  useAgentPanelContext: () => ({
    pendingContextFiles: mockPendingFiles,
    setPendingContextFiles: mockSetPendingFiles,
  }),
}));

jest.mock('~/data-provider', () => ({
  useGetEndpointsQuery: () => ({ data: mockEndpointsConfig }),
  useGetFileConfig: () => ({ data: mockFileConfig }),
  useGetStartupConfig: () => ({ data: { sharePointFilePickerEnabled: false } }),
}));

jest.mock('~/hooks', () => ({
  useAgentFileConfig: jest.requireActual('~/hooks/Agents/useAgentFileConfig').default,
  useLocalize: () => (key: string) => key,
  useLazyEffect: () => {},
}));

const mockHandleFiles = jest.fn();
const mockUseFileHandlingNoChatContext = jest.fn().mockReturnValue({
  handleFileChange: jest.fn(),
  handleFiles: mockHandleFiles,
});

jest.mock('~/hooks/Files/useFileHandling', () => ({
  useFileHandlingNoChatContext: (...args: unknown[]) => mockUseFileHandlingNoChatContext(...args),
}));

jest.mock('~/hooks/Files/useSharePointFileHandling', () => ({
  useSharePointFileHandlingNoChatContext: () => ({
    handleSharePointFiles: jest.fn(),
    isProcessing: false,
    downloadProgress: 0,
  }),
}));

jest.mock('~/components/SharePoint', () => ({
  SharePointPickerDialog: () => null,
}));

jest.mock('~/components/Chat/Input/Files/FileRow', () => () => null);

jest.mock('@ariakit/react', () => {
  const { forwardRef } = jest.requireActual('react');
  return {
    MenuButton: forwardRef(
      (
        { children, ...props }: { children: React.ReactNode },
        ref: React.Ref<HTMLButtonElement>,
      ) => (
        <button ref={ref} {...props}>
          {children}
        </button>
      ),
    ),
  };
});

jest.mock('@librechat/client', () => ({
  useToastContext: () => ({ showToast: jest.fn() }),
  SharePointIcon: () => <span />,
  DropdownPopup: ({
    trigger,
    items,
  }: {
    trigger: React.ReactNode;
    items: { label: string; onClick: () => void }[];
  }) => (
    <>
      {trigger}
      {items.map((item) => (
        <button key={item.label} type="button" onClick={item.onClick}>
          {item.label}
        </button>
      ))}
    </>
  ),
  TooltipAnchor: ({ render }: { render: React.ReactElement }) => render,
  CircleHelpIcon: () => <span />,
  HoverCard: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  HoverCardPortal: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  HoverCardContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  HoverCardTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

class MemoryChannel {
  static open: MemoryChannel[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;

  constructor(readonly name: string) {
    MemoryChannel.open.push(this);
  }

  postMessage(data: unknown) {
    MemoryChannel.open
      .filter((channel) => channel !== this && channel.name === this.name)
      .forEach((channel) =>
        setTimeout(() => {
          if (MemoryChannel.open.includes(channel)) {
            channel.onmessage?.({ data });
          }
        }),
      );
  }

  close() {
    MemoryChannel.open = MemoryChannel.open.filter((channel) => channel !== this);
  }
}

beforeAll(() => {
  Object.defineProperty(window, 'BroadcastChannel', {
    value: MemoryChannel,
    configurable: true,
    writable: true,
  });
});

afterEach(() => {
  MemoryChannel.open = [];
});

function Wrapper({ provider, children }: { provider?: string; children: React.ReactNode }) {
  const methods = useForm<AgentForm>({
    defaultValues: { provider: provider as AgentForm['provider'] },
  });
  return <FormProvider {...methods}>{children}</FormProvider>;
}

describe('FileContext', () => {
  it('renders upload UI when file uploads are not disabled', () => {
    mockFileConfig = mergeFileConfig({ endpoints: { default: { fileLimit: 10 } } });
    render(
      <Wrapper provider="Moonshot">
        <FileContext agent_id="agent-1" />
      </Wrapper>,
    );
    expect(screen.getByText('com_agents_file_context_label')).toBeInTheDocument();
  });

  it('returns null when file config is disabled', () => {
    mockFileConfig = mergeFileConfig({
      endpoints: { Moonshot: { disabled: true }, default: { fileLimit: 10 } },
    });
    const { container } = render(
      <Wrapper provider="Moonshot">
        <FileContext agent_id="agent-1" />
      </Wrapper>,
    );
    expect(container.innerHTML).toBe('');
  });

  it('returns null when agents endpoint config is disabled and provider has no specific config', () => {
    mockFileConfig = mergeFileConfig({
      endpoints: { [EModelEndpoint.agents]: { disabled: true }, default: { fileLimit: 10 } },
    });
    const { container } = render(
      <Wrapper>
        <FileContext agent_id="agent-1" />
      </Wrapper>,
    );
    expect(container.innerHTML).toBe('');
  });

  it('passes provider as endpointOverride and resolved type as endpointTypeOverride', () => {
    mockFileConfig = mergeFileConfig({ endpoints: { default: { fileLimit: 10 } } });
    mockUseFileHandlingNoChatContext.mockClear();
    render(
      <Wrapper provider="Moonshot">
        <FileContext agent_id="agent-1" />
      </Wrapper>,
    );
    const params = mockUseFileHandlingNoChatContext.mock.calls[0][0];
    expect(params.endpointOverride).toBe('Moonshot');
    expect(params.endpointTypeOverride).toBe(EModelEndpoint.custom);
  });

  it('passes a host document limit to the upload handler', () => {
    mockFileConfig = mergeFileConfig({ endpoints: { default: { fileLimit: 10 } } });
    mockUseFileHandlingNoChatContext.mockClear();
    render(
      <Wrapper provider="Moonshot">
        <FileContext agent_id="agent-1" fileLimit={50} />
      </Wrapper>,
    );
    expect(mockUseFileHandlingNoChatContext.mock.calls[0][0].fileLimit).toBe(50);
  });

  it('falls back to agents for endpointOverride when no provider', () => {
    mockFileConfig = mergeFileConfig({ endpoints: { default: { fileLimit: 10 } } });
    mockUseFileHandlingNoChatContext.mockClear();
    render(
      <Wrapper>
        <FileContext agent_id="agent-1" />
      </Wrapper>,
    );
    const params = mockUseFileHandlingNoChatContext.mock.calls[0][0];
    expect(params.endpointOverride).toBe(EModelEndpoint.agents);
    expect(params.endpointTypeOverride).toBe(EModelEndpoint.agents);
  });

  it('renders when provider has no specific config and agents config is enabled', () => {
    mockFileConfig = mergeFileConfig({
      endpoints: {
        [EModelEndpoint.agents]: { fileLimit: 20 },
        default: { fileLimit: 10 },
      },
    });
    render(
      <Wrapper provider="Moonshot">
        <FileContext agent_id="agent-1" />
      </Wrapper>,
    );
    expect(screen.getByText('com_agents_file_context_label')).toBeInTheDocument();
  });

  describe('before the agent is created', () => {
    const pdfs = (count: number) =>
      Array.from(
        { length: count },
        (_, i) => new File(['x'], `doc${i}.pdf`, { type: 'application/pdf' }),
      );
    const stage = (files: File[]) => {
      const { container } = render(
        <Wrapper>
          <FileContext agent_id="ephemeral" fileLimit={100} />
        </Wrapper>,
      );
      fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
        target: { files },
      });
    };

    beforeEach(() => {
      mockFileConfig = mergeFileConfig({ endpoints: { default: { fileLimit: 10 } } });
      mockSetPendingFiles.mockClear();
      mockPendingFiles = [];
    });

    it('stages more than the endpoint limit in one pick when the host allows it', () => {
      stage(pdfs(40));
      expect(mockSetPendingFiles).toHaveBeenCalledTimes(1);
    });

    it('counts already staged files against the host limit', () => {
      mockPendingFiles = pdfs(95).map((file, i) => ({ id: String(i), file }));
      stage(pdfs(6));
      expect(mockSetPendingFiles).not.toHaveBeenCalled();
    });
  });

  describe('Import from Canvas', () => {
    const pdf = (name: string, body = 'x') => new File([body], name, { type: 'application/pdf' });
    const renderCanvas = (agentId: string, canvasImport = true) =>
      render(
        <Wrapper>
          <FileContext agent_id={agentId} canvasImport={canvasImport} />
        </Wrapper>,
      );
    const sendFromCanvas = (files: File[]) =>
      new MemoryChannel(CANVAS_CHANNEL).postMessage({
        type: 'files',
        id: 'r1',
        course: 'BADM 350',
        files,
      });

    beforeEach(() => {
      mockFileConfig = mergeFileConfig({ endpoints: { default: { fileLimit: 10 } } });
      mockSetPendingFiles.mockClear();
      mockPendingFiles = [];
    });

    it('shows From Canvas only when canvasImport is set', () => {
      const { unmount } = renderCanvas('agent_1', false);
      expect(screen.queryByRole('button', { name: 'com_files_upload_canvas' })).toBeNull();
      unmount();
      renderCanvas('agent_1');
      expect(screen.getByRole('button', { name: 'com_files_upload_canvas' })).toBeInTheDocument();
    });

    it('opens the Import from Canvas panel from the menu', () => {
      renderCanvas('agent_1');
      fireEvent.click(screen.getByRole('button', { name: 'com_files_upload_canvas' }));
      expect(
        screen.getByRole('heading', { name: 'com_ui_canvas_import_title' }),
      ).toBeInTheDocument();
    });

    it('uploads received Canvas files when the agent exists', async () => {
      renderCanvas('agent_1');
      fireEvent.click(screen.getByRole('button', { name: 'com_files_upload_canvas' }));
      const accepted = pdf('syllabus.pdf');
      sendFromCanvas([accepted, pdf('syllabus.pdf'), pdf('empty.pdf', '')]);
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('com_ui_canvas_added'),
      );
      expect(mockHandleFiles).toHaveBeenCalledTimes(1);
      expect(mockHandleFiles).toHaveBeenCalledWith([accepted]);
      expect(screen.queryByRole('heading', { name: 'com_ui_canvas_import_title' })).toBeNull();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'com_ui_add_documents' })).toHaveFocus(),
      );
    });

    it('fails the whole batch when together the files exceed the total size limit', async () => {
      mockFileConfig = mergeFileConfig({
        endpoints: {
          [EModelEndpoint.agents]: { fileLimit: 10, totalSizeLimit: 0.001 },
          default: { fileLimit: 10, totalSizeLimit: 0.001 },
        },
      });
      renderCanvas('agent_1');
      fireEvent.click(screen.getByRole('button', { name: 'com_files_upload_canvas' }));
      const canvas = new MemoryChannel(CANVAS_CHANNEL);
      const replies: { type: string; added?: string[]; failed?: { name: string }[] }[] = [];
      canvas.onmessage = ({ data }) => replies.push(data as (typeof replies)[number]);
      canvas.postMessage({
        type: 'files',
        id: 'r1',
        course: 'BADM 350',
        files: [pdf('a.pdf', 'x'.repeat(600)), pdf('b.pdf', 'x'.repeat(600))],
      });
      await waitFor(() => expect(replies.some(({ type }) => type === 'result')).toBe(true));
      const result = replies.find(({ type }) => type === 'result');
      expect(result?.added).toEqual([]);
      expect(result?.failed?.map(({ name }) => name)).toEqual(['a.pdf', 'b.pdf']);
      expect(mockHandleFiles).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('com_ui_canvas_failed'),
      );
      expect(screen.getByRole('status')).not.toHaveTextContent('com_ui_canvas_added');
    });

    it('stages received Canvas files before the agent exists', async () => {
      renderCanvas('ephemeral');
      fireEvent.click(screen.getByRole('button', { name: 'com_files_upload_canvas' }));
      sendFromCanvas([pdf('syllabus.pdf')]);
      await waitFor(() => expect(mockSetPendingFiles).toHaveBeenCalledTimes(1));
      expect(mockHandleFiles).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('com_ui_canvas_added'),
      );
    });

    it('states what was skipped when nothing new was added', async () => {
      mockPendingFiles = [{ id: 'p1', file: pdf('syllabus.pdf') }];
      renderCanvas('ephemeral');
      fireEvent.click(screen.getByRole('button', { name: 'com_files_upload_canvas' }));
      sendFromCanvas([pdf('syllabus.pdf')]);
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('com_ui_canvas_skipped'),
      );
      expect(screen.getByRole('status')).not.toHaveTextContent('com_ui_canvas_added');
    });

    it('never announces an empty status when Canvas sends no files', async () => {
      renderCanvas('agent_1');
      fireEvent.click(screen.getByRole('button', { name: 'com_files_upload_canvas' }));
      sendFromCanvas([]);
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('com_ui_canvas_none'),
      );
    });

    it('Add button is labelled com_ui_add_documents', () => {
      renderCanvas('agent_1');
      expect(screen.getByRole('button', { name: 'com_ui_add_documents' })).toHaveAttribute(
        'aria-label',
        'com_ui_add_documents',
      );
    });
  });
});
