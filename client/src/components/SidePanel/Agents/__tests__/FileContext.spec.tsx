import React from 'react';
import { useForm, FormProvider } from 'react-hook-form';
import { MutationObserver, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  FileSources,
  MutationKeys,
  EModelEndpoint,
  mergeFileConfig,
} from 'librechat-data-provider';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { TEndpointsConfig, TFile } from 'librechat-data-provider';
import type { AgentForm, ExtendedFile } from '~/common';
import { CANVAS_CHANNEL } from '../canvas';
import FileContext from '../FileContext';

const mockEndpointsConfig: TEndpointsConfig = {
  [EModelEndpoint.agents]: { userProvide: false, order: 1 },
  Moonshot: { type: EModelEndpoint.custom, userProvide: false, order: 9999 },
};

let mockFileConfig = mergeFileConfig({ endpoints: { default: { fileLimit: 10 } } });

let mockPendingFiles: { id: string; file: File }[] = [];
const mockSetPendingFiles = jest.fn();
const mockGetAgentFiles = jest.fn();
const mockDeleteFiles = jest.fn();
const mockFileRow = jest.fn();
let mockAgentFiles: Partial<TFile>[] = [];

jest.mock('librechat-data-provider', () => {
  const actual = jest.requireActual('librechat-data-provider');
  return {
    ...actual,
    dataService: {
      ...actual.dataService,
      getAgentFiles: (...args: unknown[]) => mockGetAgentFiles(...args),
      deleteFiles: (...args: unknown[]) => mockDeleteFiles(...args),
    },
  };
});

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
  useGetAgentFiles: (_agentId: string, config?: { select?: (files: TFile[]) => unknown }) => ({
    data: config?.select ? config.select(mockAgentFiles as TFile[]) : mockAgentFiles,
  }),
}));

jest.mock('~/hooks', () => ({
  useAgentFileConfig: jest.requireActual('~/hooks/Agents/useAgentFileConfig').default,
  useLocalize: () => (key: string) => key,
  useLazyEffect: (effect: () => void, deps: unknown[]) =>
    jest.requireActual('react').useEffect(effect, deps),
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

jest.mock('~/components/Chat/Input/Files/FileRow', () => (props: unknown) => {
  mockFileRow(props);
  return null;
});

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
  ...jest.requireActual('@librechat/client'),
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

function Wrapper({
  provider,
  client,
  children,
}: {
  provider?: string;
  client?: QueryClient;
  children: React.ReactNode;
}) {
  const methods = useForm<AgentForm>({
    defaultValues: { provider: provider as AgentForm['provider'] },
  });
  const [queryClient] = React.useState(() => client ?? new QueryClient());
  return (
    <QueryClientProvider client={queryClient}>
      <FormProvider {...methods}>{children}</FormProvider>
    </QueryClientProvider>
  );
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
    const renderCanvas = (agentId: string, canvasImport = true, files?: [string, ExtendedFile][]) =>
      render(
        <Wrapper>
          <FileContext agent_id={agentId} canvasImport={canvasImport} files={files} />
        </Wrapper>,
      );
    const savedDoc = (file_id: string, filename: string): [string, ExtendedFile] => [
      file_id,
      { file_id, filename, filepath: 'document_parser', source: 'text', progress: 1, size: 1 },
    ];
    const record = (file_id: string, filename: string) => ({
      file_id,
      filename,
      filepath: 'document_parser',
      source: 'text',
      embedded: false,
    });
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
      mockHandleFiles.mockReset().mockResolvedValue(undefined);
      mockGetAgentFiles.mockReset();
      mockDeleteFiles.mockReset().mockResolvedValue({});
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

    it('replaces a staged file that has the same name', async () => {
      const kept = { id: 'p0', file: pdf('rubric.pdf') };
      mockPendingFiles = [kept, { id: 'p1', file: pdf('syllabus.pdf') }];
      renderCanvas('ephemeral');
      fireEvent.click(screen.getByRole('button', { name: 'com_files_upload_canvas' }));
      const fresh = pdf('syllabus.pdf', 'new');
      sendFromCanvas([fresh]);
      await waitFor(() => expect(mockSetPendingFiles).toHaveBeenCalledTimes(1));
      const update = mockSetPendingFiles.mock.calls[0][0];
      const staged = update(mockPendingFiles).map(({ file }: { file: File }) => file);
      expect(staged).toEqual([kept.file, fresh]);
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('com_ui_canvas_replaced'),
      );
    });

    it('replaces a saved document once its new copy is on the agent', async () => {
      mockGetAgentFiles.mockResolvedValue([
        record('old1', 'Module 1 Overview.pdf'),
        record('keep', 'Syllabus.pdf'),
        record('new1', 'Module 1 Overview.pdf'),
      ]);
      renderCanvas('agent_1', true, [
        savedDoc('old1', 'Module 1 Overview.pdf'),
        savedDoc('keep', 'Syllabus.pdf'),
      ]);
      fireEvent.click(screen.getByRole('button', { name: 'com_files_upload_canvas' }));
      const fresh = pdf('Module 1 Overview.pdf');
      sendFromCanvas([fresh]);
      await waitFor(() => expect(mockDeleteFiles).toHaveBeenCalledTimes(1));
      expect(mockHandleFiles).toHaveBeenCalledWith([fresh]);
      expect(mockGetAgentFiles).toHaveBeenCalledWith('agent_1');
      expect(mockDeleteFiles).toHaveBeenCalledWith({
        files: [{ file_id: 'old1', filepath: 'document_parser', source: 'text', embedded: false }],
        agent_id: 'agent_1',
        tool_resource: 'context',
      });
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('com_ui_canvas_replaced'),
      );
      expect(screen.getByRole('status')).toHaveTextContent('com_ui_canvas_added');
    });

    it('keeps the older copy when the new one did not upload', async () => {
      mockGetAgentFiles.mockResolvedValue([record('old1', 'Module 1 Overview.pdf')]);
      renderCanvas('agent_1', true, [savedDoc('old1', 'Module 1 Overview.pdf')]);
      fireEvent.click(screen.getByRole('button', { name: 'com_files_upload_canvas' }));
      sendFromCanvas([pdf('Module 1 Overview.pdf')]);
      await waitFor(() => expect(mockGetAgentFiles).toHaveBeenCalledTimes(1));
      expect(mockDeleteFiles).not.toHaveBeenCalled();
      expect(screen.getByRole('status')).not.toHaveTextContent('com_ui_canvas_replaced');
    });

    it('says so in the status line when the older copy could not be removed', async () => {
      mockGetAgentFiles.mockResolvedValue([
        record('old1', 'Module 1 Overview.pdf'),
        record('new1', 'Module 1 Overview.pdf'),
      ]);
      mockDeleteFiles.mockRejectedValue(new Error('500'));
      renderCanvas('agent_1', true, [savedDoc('old1', 'Module 1 Overview.pdf')]);
      fireEvent.click(screen.getByRole('button', { name: 'com_files_upload_canvas' }));
      sendFromCanvas([pdf('Module 1 Overview.pdf')]);
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('com_ui_canvas_replace_failed'),
      );
      expect(screen.getByRole('status')).toHaveTextContent('com_ui_canvas_added');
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

  describe('uploading to a saved agent', () => {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const pick = (...names: string[]) => {
      const files = names.map(
        (name) =>
          new File(['x'], name, { type: name.endsWith('.png') ? 'image/png' : 'application/pdf' }),
      );
      const { container } = render(
        <Wrapper client={client}>
          <FileContext agent_id="agent_1" />
        </Wrapper>,
      );
      fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
        target: { files },
      });
    };
    /** Runs one upload the way `useFileHandling` does: a fileUpload mutation for this agent. */
    const upload = (file: File, fails = false) => {
      const body = new FormData();
      body.append('agent_id', 'agent_1');
      body.append('file', file);
      return new MutationObserver<void, unknown, FormData>(client, {
        mutationKey: [MutationKeys.fileUpload],
        mutationFn: () => (fails ? Promise.reject(new Error('upload failed')) : Promise.resolve()),
      })
        .mutate(body)
        .catch(() => undefined);
    };

    beforeEach(() => {
      mockFileConfig = mergeFileConfig({ endpoints: { default: { fileLimit: 10 } } });
      mockHandleFiles.mockReset();
      mockPendingFiles = [];
    });

    it('announces how many documents were added once the uploads settle', async () => {
      mockHandleFiles.mockImplementation(async (files: File[]) => {
        for (const file of files) {
          await upload(file);
        }
      });
      pick('syllabus.pdf', 'week1.pdf');
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('com_agents_documents_added'),
      );
      expect(screen.getByRole('status')).not.toHaveTextContent('com_agents_documents_failed');
      expect(mockHandleFiles).toHaveBeenCalledTimes(1);
    });

    it('says how many failed when some uploads fail', async () => {
      mockHandleFiles.mockImplementation(async (files: File[]) => {
        await upload(files[0]);
        await upload(files[1], true);
      });
      pick('syllabus.pdf', 'week1.pdf');
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(
          'com_agents_documents_added_one com_agents_documents_failed',
        ),
      );
    });

    it('says none were added when the upload never starts', async () => {
      mockHandleFiles.mockResolvedValue(undefined);
      pick('syllabus.pdf');
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('com_agents_documents_failed'),
      );
      expect(screen.getByRole('status')).not.toHaveTextContent('com_agents_documents_added');
    });

    it('waits for images, whose uploads start after the documents', async () => {
      let startImage = () => {};
      mockHandleFiles.mockImplementation(async (files: File[]) => {
        startImage = () => void upload(files[1]);
        await upload(files[0]);
      });
      pick('syllabus.pdf', 'chart.png');
      await waitFor(() => expect(mockHandleFiles).toHaveBeenCalled());
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(screen.getByRole('status').textContent).toBe('');

      startImage();
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('com_agents_documents_added'),
      );
      expect(screen.getByRole('status')).not.toHaveTextContent('com_agents_documents_failed');
    });
  });

  describe('removing a staged document', () => {
    const staged = (...names: string[]) =>
      names.map((name) => ({ id: name, file: new File(['x'], name) }));
    const removeButton = (name: string) =>
      screen.getByRole('button', { name: `com_ui_delete ${name}` });

    beforeEach(() => {
      mockFileConfig = mergeFileConfig({ endpoints: { default: { fileLimit: 10 } } });
      mockSetPendingFiles.mockClear();
    });
    afterEach(() => {
      mockPendingFiles = [];
    });

    it('moves focus to the next remove button, else the previous one', () => {
      mockPendingFiles = staged('a.pdf', 'b.pdf', 'c.pdf');
      render(
        <Wrapper>
          <FileContext agent_id="ephemeral" />
        </Wrapper>,
      );

      fireEvent.click(removeButton('b.pdf'));
      expect(removeButton('c.pdf')).toHaveFocus();
      fireEvent.click(removeButton('c.pdf'));
      expect(removeButton('b.pdf')).toHaveFocus();
      expect(mockSetPendingFiles).toHaveBeenCalledTimes(2);
    });

    it('moves focus to Add when the last one is removed', () => {
      mockPendingFiles = staged('a.pdf');
      render(
        <Wrapper>
          <FileContext agent_id="ephemeral" />
        </Wrapper>,
      );

      fireEvent.click(removeButton('a.pdf'));
      expect(screen.getByRole('button', { name: 'com_ui_add_documents' })).toHaveFocus();
    });
  });

  describe('documents with no readable text', () => {
    const doc = (file_id: string): [string, ExtendedFile] => [
      file_id,
      {
        file_id,
        filename: `${file_id}.pdf`,
        filepath: 'document_parser',
        source: FileSources.text,
        progress: 1,
        size: 1,
      },
    ];
    afterEach(() => {
      mockAgentFiles = [];
    });

    it('marks them and says how to fix them, offering Canvas only where it exists', () => {
      mockFileConfig = mergeFileConfig({ endpoints: { default: { fileLimit: 10 } } });
      mockAgentFiles = [{ file_id: 'bad', unreadable: true }, { file_id: 'good' }];
      const files = [doc('bad'), doc('good')];
      const { rerender } = render(
        <Wrapper>
          <FileContext agent_id="agent-1" files={files} />
        </Wrapper>,
      );
      expect(screen.getByText('com_agents_documents_unreadable')).toBeInTheDocument();
      const { getWarning } = mockFileRow.mock.calls.at(-1)[0];
      expect(getWarning({ file_id: 'bad' })).toBe('com_ui_document_unreadable');
      expect(getWarning({ file_id: 'good' })).toBeUndefined();

      rerender(
        <Wrapper>
          <FileContext agent_id="agent-1" files={files} canvasImport />
        </Wrapper>,
      );
      expect(
        screen.getByText('com_agents_documents_unreadable com_agents_documents_unreadable_canvas'),
      ).toBeInTheDocument();
    });

    it('stays quiet when every listed document reads', () => {
      mockFileConfig = mergeFileConfig({ endpoints: { default: { fileLimit: 10 } } });
      mockAgentFiles = [{ file_id: 'removed', unreadable: true }, { file_id: 'good' }];
      render(
        <Wrapper>
          <FileContext agent_id="agent-1" files={[doc('good')]} />
        </Wrapper>,
      );
      expect(screen.queryByText(/com_agents_documents_unreadable/)).not.toBeInTheDocument();
    });
  });
});
