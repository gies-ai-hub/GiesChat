import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { v4 } from 'uuid';
import { flushSync } from 'react-dom';
import * as Ariakit from '@ariakit/react';
import { useQueryClient } from '@tanstack/react-query';
import { Folder, GraduationCap, Plus, Info, X } from 'lucide-react';
import { DropdownPopup, SharePointIcon, TooltipAnchor, useToastContext } from '@librechat/client';
import {
  QueryKeys,
  dataService,
  FileSources,
  EModelEndpoint,
  EToolResources,
  mergeFileConfig,
} from 'librechat-data-provider';
import type { TFile } from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks/useLocalize';
import type { CanvasCloseReason } from './CanvasImport';
import type { CanvasImportResult } from './canvas';
import type { ExtendedFile } from '~/common';
import { useSharePointFileHandlingNoChatContext } from '~/hooks/Files/useSharePointFileHandling';
import { useFileHandlingNoChatContext } from '~/hooks/Files/useFileHandling';
import { useGetFileConfig, useGetStartupConfig, useGetAgentFiles } from '~/data-provider';
import { useAgentFileConfig, useLocalize, useLazyEffect } from '~/hooks';
import { SharePointPickerDialog } from '~/components/SharePoint';
import FileRow from '~/components/Chat/Input/Files/FileRow';
import { useAgentPanelContext } from '~/Providers';
import { isEphemeralAgent } from '~/common';
import { validateFiles, triggerDownload, cn } from '~/utils';
import { partitionIncoming } from './canvas';
import CanvasImport from './CanvasImport';
import focusAfterRemove from './focusAfterRemove';
import useUploadAnnouncement from './useUploadAnnouncement';

const addButtonClassName = cn(
  'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-text-secondary transition-colors',
  'hover:bg-surface-secondary hover:text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring-primary',
  'disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-text-secondary',
);

const nameOf = (file: ExtendedFile) => file.filename ?? file.file?.name;

const selectUnreadableIds = (files: TFile[]) =>
  new Set(files.filter((file) => file.unreadable).map((file) => file.file_id));

const listNames = (names: (string | undefined)[]) =>
  [...new Set(names.filter((name): name is string => !!name))].join(', ');

/** A toast raised in a hidden tab is never spoken (its announcer waits on animation frames). */
const whenVisible = (show: () => void) => {
  if (document.visibilityState === 'visible') {
    show();
    return;
  }
  document.addEventListener('visibilitychange', show, { once: true });
};

/** Module scope, so chips keep their identity (and focus) across renders. */
const FileRowWrapper = ({ children }: { children: React.ReactNode }) => (
  <div className="flex flex-wrap gap-2">{children}</div>
);

function FileContext({
  agent_id,
  files: _files,
  showHeader = true,
  fileLimit,
  canvasImport = false,
}: {
  agent_id: string;
  files?: [string, ExtendedFile][];
  showHeader?: boolean;
  /** Overrides how many documents one agent may hold; the endpoint's limit otherwise. */
  fileLimit?: number;
  /** Offers Add → From Canvas; the dashboard's Build and Edit dialogs only. */
  canvasImport?: boolean;
}) {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<Map<string, ExtendedFile>>(new Map());
  const fileHandlingState = useMemo(() => ({ files, setFiles, conversation: null }), [files]);
  const [isPopoverActive, setIsPopoverActive] = useState(false);
  const [isSharePointDialogOpen, setIsSharePointDialogOpen] = useState(false);
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [importStatus, setImportStatus] = useState('');
  const missedStatus = useRef('');
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const canvasPanelRef = useRef<HTMLDivElement>(null);
  const canvasHeadingRef = useRef<HTMLHeadingElement>(null);
  const { data: startupConfig } = useGetStartupConfig();
  const { data: fileConfig = null } = useGetFileConfig({ select: (data) => mergeFileConfig(data) });
  const sharePointEnabled = startupConfig?.sharePointFilePickerEnabled;
  const { endpointFileConfig, providerValue, endpointType } = useAgentFileConfig();
  const endpointOverride = providerValue || EModelEndpoint.agents;
  const agentExists = !isEphemeralAgent(agent_id);
  /** ponytail: read when the builder opens; a document uploaded since is checked on the next page load. */
  const { data: unreadableIds } = useGetAgentFiles(agent_id, { select: selectUnreadableIds });
  const hasUnreadable = useMemo(
    () => !!unreadableIds?.size && [...files.keys()].some((fileId) => unreadableIds.has(fileId)),
    [files, unreadableIds],
  );
  const getWarning = useCallback(
    (file: ExtendedFile) =>
      unreadableIds?.has(file.file_id) ? localize('com_ui_document_unreadable') : undefined,
    [unreadableIds, localize],
  );
  /**
   * Held in panel context, not here: `AgentConfig` unmounts while the newly created
   * agent is fetched and the form is reset from it, either of which would discard
   * files picked before the agent existed.
   */
  const { pendingContextFiles: pendingFiles, setPendingContextFiles } = useAgentPanelContext();

  const { handleFiles } = useFileHandlingNoChatContext(
    {
      additionalMetadata: { agent_id, tool_resource: EToolResources.context },
      endpointOverride,
      endpointTypeOverride: endpointType,
      fileSetter: setFiles,
      fileLimit,
    },
    fileHandlingState,
  );
  const { handleSharePointFiles, isProcessing, downloadProgress } =
    useSharePointFileHandlingNoChatContext(
      {
        additionalMetadata: { agent_id, tool_resource: EToolResources.context },
        endpointOverride,
        endpointTypeOverride: endpointType,
        fileSetter: setFiles,
        fileLimit,
      },
      fileHandlingState,
    );
  useLazyEffect(
    () => {
      if (_files) {
        setFiles(new Map(_files));
      }
    },
    [_files],
    750,
  );

  const downloadOriginal = useCallback(
    async (file: ExtendedFile) => {
      try {
        const { data } = await dataService.getAgentFileOriginal(agent_id, file.file_id);
        triggerDownload(URL.createObjectURL(data), file.filename ?? file.file_id);
      } catch {
        showToast({ message: localize('com_ui_download_error'), status: 'error' });
      }
    },
    [agent_id, localize, showToast],
  );

  const stageFiles = useCallback(
    (fileList: File[]) => {
      const errors: string[] = [];
      const limit = fileLimit ?? endpointFileConfig.fileLimit;
      if (limit != null && files.size + pendingFiles.length + fileList.length > limit) {
        errors.push(`File limit reached: ${limit} files`);
      }
      const filesAreValid =
        errors.length === 0 &&
        validateFiles({
          files,
          fileList,
          setError: (error) => errors.push(error),
          fileConfig,
          endpointFileConfig: { ...endpointFileConfig, fileLimit: limit },
        });
      if (!filesAreValid) {
        const error = errors[0] ?? 'com_error_files_validation';
        showToast({ message: localize(error as TranslationKeys) || error, status: 'error' });
        return;
      }
      const staged = fileList.map((file) => ({ id: v4(), file }));
      setPendingContextFiles((current) => [...current, ...staged]);
    },
    [
      files,
      fileLimit,
      fileConfig,
      pendingFiles.length,
      endpointFileConfig,
      setPendingContextFiles,
      showToast,
      localize,
    ],
  );

  const showStatus = useCallback((text: string) => {
    setImportStatus('');
    requestAnimationFrame(() => setImportStatus(text));
  }, []);

  /** A hidden tab misses the announcement, so it is repeated once when the professor returns. */
  const announce = useCallback(
    (text: string) => {
      missedStatus.current = document.visibilityState === 'hidden' ? text : '';
      showStatus(text);
    },
    [showStatus],
  );

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || missedStatus.current === '') {
        return;
      }
      showStatus(missedStatus.current);
      missedStatus.current = '';
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [showStatus]);

  /** Uploads to a saved agent say in the status line how many documents were added. */
  const uploadAndAnnounce = useUploadAnnouncement(agent_id, announce);

  const removePendingFile = useCallback(
    (id: string) => {
      setPendingContextFiles((current) => current.filter((pending) => pending.id !== id));
    },
    [setPendingContextFiles],
  );

  const isUploadDisabled = endpointFileConfig?.disabled ?? false;
  const handleSharePointFilesSelected = async (sharePointFiles: any[]) => {
    try {
      await handleSharePointFiles(sharePointFiles);
      setIsSharePointDialogOpen(false);
    } catch (error) {
      console.error('SharePoint file processing error:', error);
    }
  };
  if (isUploadDisabled) {
    return null;
  }

  const handleLocalFileClick = () => {
    // necessary to reset the input
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    fileInputRef.current?.click();
  };
  const onFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    event.stopPropagation();
    const selected = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = '';
    if (selected.length > 0 && agentExists) {
      void uploadAndAnnounce(selected, (picked) => handleFiles(picked));
    } else if (selected.length > 0) {
      stageFiles(selected);
    }
  };
  /**
   * Uploads first, then detaches each older copy whose new copy is now on the agent,
   * so a failed upload never costs the agent the document it replaces.
   */
  const uploadReplacing = async (accepted: File[], older: ExtendedFile[], summary: string) => {
    await handleFiles(accepted);
    if (older.length === 0) {
      return;
    }
    const olderIds = new Set(older.map(({ file_id }) => file_id));
    let names = listNames(older.map(nameOf));
    try {
      const current = await dataService.getAgentFiles(agent_id);
      const landed = new Set(
        current.filter(({ file_id }) => !olderIds.has(file_id)).map(({ filename }) => filename),
      );
      const stale = current.filter(
        ({ file_id, filename }) => olderIds.has(file_id) && landed.has(filename),
      );
      if (stale.length === 0) {
        return;
      }
      names = listNames(stale.map(({ filename }) => filename));
      await dataService.deleteFiles({
        files: stale.map(({ file_id, filepath, source, embedded }) => ({
          file_id,
          filepath,
          source: source ?? FileSources.local,
          embedded,
        })),
        agent_id,
        tool_resource: EToolResources.context,
      });
      void queryClient.refetchQueries([QueryKeys.agent, agent_id]);
      announce(`${summary} ${localize('com_ui_canvas_replaced', { 0: names })}`);
    } catch {
      const message = localize('com_ui_canvas_replace_failed', { 0: names });
      announce(`${summary} ${message}`);
      whenVisible(() => showToast({ message, status: 'error' }));
    }
  };

  const receiveCanvasFiles = (incoming: File[]): Omit<CanvasImportResult, 'agentName'> => {
    const saved = Array.from(files.values());
    const existingNames = new Set(
      [...saved.map(nameOf), ...pendingFiles.map(({ file }) => file.name)].filter(
        (name): name is string => name != null,
      ),
    );
    const limit = fileLimit ?? endpointFileConfig.fileLimit ?? Infinity;
    const firstError = (fileList: File[]) => {
      const errors: string[] = [];
      validateFiles({
        files,
        fileList: [...fileList],
        setError: (error) => errors.push(error),
        fileConfig,
        endpointFileConfig: { ...endpointFileConfig, fileLimit: undefined },
      });
      return errors[0] ?? null;
    };
    const partitioned = partitionIncoming({
      incoming,
      existingNames,
      remaining: limit - files.size - pendingFiles.length,
      validate: (file) => firstError([file]),
      limitReason: localize('com_ui_canvas_limit'),
    });
    const { skipped } = partitioned;
    /** Files that pass one by one can still exceed the total size together, and the upload rejects the whole batch. */
    const batchError = partitioned.accepted.length > 0 ? firstError(partitioned.accepted) : null;
    const accepted = batchError == null ? partitioned.accepted : [];
    const replaced = new Set(batchError == null ? partitioned.replaced : []);
    const failed =
      batchError == null
        ? partitioned.failed
        : [
            ...partitioned.failed,
            ...partitioned.accepted.map((file) => ({ name: file.name, reason: batchError })),
          ];
    const result = {
      added: accepted.map((file) => file.name),
      skipped,
      failed: failed.map(({ name, reason }) => ({
        name,
        reason: localize(reason as TranslationKeys) || reason,
      })),
    };
    const summary =
      [
        result.added.length > 0 && localize('com_ui_canvas_added', { 0: result.added.length }),
        skipped.length > 0 && localize('com_ui_canvas_skipped', { 0: skipped.join(', ') }),
        result.failed.length > 0 &&
          localize('com_ui_canvas_failed', {
            0: result.failed.map(({ name, reason }) => `${name} (${reason})`).join(', '),
          }),
        !agentExists &&
          replaced.size > 0 &&
          localize('com_ui_canvas_replaced', { 0: listNames([...replaced]) }),
      ]
        .filter(Boolean)
        .join(' ') || localize('com_ui_canvas_none');
    announce(summary);
    if (accepted.length > 0 && agentExists) {
      const older = saved.filter((file) => replaced.has(nameOf(file) ?? ''));
      void uploadReplacing(accepted, older, summary);
    } else if (accepted.length > 0) {
      /** Already checked above, so staged directly rather than through `stageFiles`. */
      setPendingContextFiles((current) => [
        ...current.filter(({ file }) => !replaced.has(file.name)),
        ...accepted.map((file) => ({ id: v4(), file })),
      ]);
    }
    return result;
  };

  const closeCanvas = (reason: CanvasCloseReason) => {
    const active = document.activeElement;
    const refocus =
      active == null ||
      active === document.body ||
      (canvasPanelRef.current?.contains(active) ?? false) ||
      /** The walkthrough is portaled out of the panel, and closes with it. */
      active.closest('[data-canvas-walkthrough]') != null;
    setCanvasOpen(false);
    if (reason === 'stopped') {
      announce(localize('com_ui_canvas_stopped'));
    } else if (reason === 'moved') {
      announce(localize('com_ui_canvas_moved'));
    }
    if (refocus) {
      requestAnimationFrame(() => addButtonRef.current?.focus());
    }
  };

  const dropdownItems = [
    {
      label: localize('com_files_upload_local_machine'),
      onClick: handleLocalFileClick,
      icon: <Folder className="icon-md" />,
    },
    /** SharePoint downloads upload immediately, so they need a saved agent to attach to */
    ...(sharePointEnabled && agentExists
      ? [
          {
            label: localize('com_files_upload_sharepoint'),
            onClick: () => setIsSharePointDialogOpen(true),
            icon: <SharePointIcon className="icon-md" />,
          },
        ]
      : []),
    ...(canvasImport
      ? [
          {
            label: localize('com_files_upload_canvas'),
            /** Committed before the menu hides, so its `finalFocus` finds the panel heading. */
            onClick: () =>
              flushSync(() => {
                setImportStatus('');
                setCanvasOpen(true);
              }),
            icon: <GraduationCap className="icon-md" />,
          },
        ]
      : []),
  ];

  const addLabel = localize('com_ui_add_documents');
  const fileCount = files.size + pendingFiles.length;

  const addControl =
    dropdownItems.length > 1 ? (
      <DropdownPopup
        gutter={2}
        menuId="file-context-upload-menu"
        isOpen={isPopoverActive}
        setIsOpen={setIsPopoverActive}
        trigger={
          <Ariakit.MenuButton
            ref={addButtonRef}
            aria-label={addLabel}
            className={addButtonClassName}
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            {localize('com_ui_add')}
          </Ariakit.MenuButton>
        }
        items={dropdownItems}
        modal={true}
        unmountOnHide={true}
        finalFocus={canvasHeadingRef}
      />
    ) : (
      <button
        ref={addButtonRef}
        type="button"
        aria-label={addLabel}
        className={addButtonClassName}
        onClick={handleLocalFileClick}
      >
        <Plus className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
        {localize('com_ui_add')}
      </button>
    );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        {showHeader ? (
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[11px] font-medium uppercase tracking-wide text-text-secondary">
              {localize('com_agents_file_context_label')}
            </span>
            <TooltipAnchor
              description={localize('com_agents_file_context_description')}
              side="top"
              render={
                <button
                  type="button"
                  aria-label={localize('com_agents_file_context_description')}
                  className="flex size-4 shrink-0 items-center justify-center rounded text-text-tertiary transition-colors hover:text-text-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring-primary"
                >
                  <Info className="size-3.5" aria-hidden="true" />
                </button>
              }
            />
            {fileCount > 0 && (
              <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-surface-tertiary px-1.5 text-[10px] font-medium text-text-secondary">
                {fileCount}
              </span>
            )}
          </div>
        ) : (
          <span />
        )}
        {addControl}
      </div>
      <p className="text-[11px] leading-snug text-text-secondary">
        {localize('com_agents_file_context_images')}
      </p>
      {hasUnreadable && (
        <p className="rounded-lg border border-orange-200 bg-orange-50 px-2.5 py-1.5 text-xs text-orange-700 dark:border-orange-900 dark:bg-orange-950/40 dark:text-orange-300">
          {localize('com_agents_documents_unreadable')}
          {canvasImport && ` ${localize('com_agents_documents_unreadable_canvas')}`}
        </p>
      )}
      {files.size > 0 && (
        <FileRow
          files={files}
          setFiles={setFiles}
          agent_id={agent_id}
          tool_resource={EToolResources.context}
          onDownload={downloadOriginal}
          getWarning={getWarning}
          Wrapper={FileRowWrapper}
        />
      )}
      {pendingFiles.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap gap-2" data-pending-documents="">
            {pendingFiles.map((pending) => (
              <div
                key={pending.id}
                className="flex max-w-full items-center gap-1.5 rounded-lg border border-dashed border-border-medium bg-surface-secondary px-2 py-1"
              >
                <span className="truncate text-xs text-text-primary">{pending.file.name}</span>
                <button
                  type="button"
                  aria-label={`${localize('com_ui_delete')} ${pending.file.name}`}
                  data-remove-document=""
                  onClick={(event) => {
                    /** The focused X leaves with its chip: the next X, else the previous, else Add. */
                    focusAfterRemove(
                      event.currentTarget,
                      event.currentTarget.closest('[data-pending-documents]'),
                      'data-remove-document',
                      () => addButtonRef.current,
                    );
                    removePendingFile(pending.id);
                  }}
                  className="flex size-4 shrink-0 items-center justify-center rounded text-text-tertiary transition-colors hover:text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring-primary"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
          <p className="text-[11px] leading-snug text-text-secondary">
            {localize('com_agents_file_context_pending')}
          </p>
        </div>
      )}
      {canvasOpen && (
        <div ref={canvasPanelRef}>
          <CanvasImport
            onFiles={receiveCanvasFiles}
            onClose={closeCanvas}
            headingRef={canvasHeadingRef}
          />
        </div>
      )}
      {/* Always present, so uploads to a saved agent are announced as well as Canvas imports. */}
      <p
        role="status"
        className={cn('text-xs text-text-secondary', importStatus === '' && 'sr-only')}
      >
        {importStatus}
      </p>
      <input
        multiple={true}
        type="file"
        style={{ display: 'none' }}
        tabIndex={-1}
        ref={fileInputRef}
        onChange={onFileInputChange}
      />
      <SharePointPickerDialog
        isOpen={isSharePointDialogOpen}
        onOpenChange={setIsSharePointDialogOpen}
        onFilesSelected={handleSharePointFilesSelected}
        isDownloading={isProcessing}
        downloadProgress={downloadProgress}
        maxSelectionCount={endpointFileConfig?.fileLimit}
      />
    </div>
  );
}

const MemoizedFileContext = memo(FileContext);
MemoizedFileContext.displayName = 'FileContext';

export default MemoizedFileContext;
