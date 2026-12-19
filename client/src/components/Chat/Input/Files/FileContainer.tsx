import { useState } from 'react';
import { AlertTriangle, Download, Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';
import type { TFile } from 'librechat-data-provider';
import type { ExtendedFile } from '~/common';
import { getFileType, cn } from '~/utils';
import FilePreview from './FilePreview';
import { useLocalize } from '~/hooks';
import RemoveFile from './RemoveFile';

const FileContainer = ({
  file,
  overrideType,
  displayName,
  subtitle,
  buttonClassName,
  containerClassName,
  onDelete,
  onClick,
  onDownload,
  warning,
}: {
  file: Partial<ExtendedFile | TFile>;
  overrideType?: string;
  /**
   * Optional pre-computed label for the chip. Callers in code-execution
   * artifact contexts pass the de-suffixed name; upload chips and
   * persisted user files leave this undefined and render the raw filename.
   */
  displayName?: string;
  /**
   * Optional override for the subtitle line (defaults to the file
   * type's localized title — e.g. "PowerPoint Presentation"). Used by
   * the deferred-preview flow to surface "Preparing preview…" /
   * "Preview unavailable" inline within the chip rather than as a
   * loose-feeling annotation below it. Pass a ReactNode so callers
   * can include icons (spinner, alert) alongside the text.
   */
  subtitle?: ReactNode;
  buttonClassName?: string;
  containerClassName?: string;
  onDelete?: () => void;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  /** Adds a download button beside the chip; it stays focusable while the file is fetched. */
  onDownload?: () => Promise<void>;
  /** Replaces the subtitle with an alert line and joins the chip's accessible name. */
  warning?: string;
}) => {
  const localize = useLocalize();
  const [downloading, setDownloading] = useState(false);
  const fileType = getFileType(overrideType ?? file.type);
  const visibleName = displayName ?? file.filename ?? '';

  const handleDownload = async () => {
    if (!onDownload || downloading) {
      return;
    }
    setDownloading(true);
    try {
      await onDownload();
    } finally {
      setDownloading(false);
    }
  };

  const subtitleLine = warning ? (
    <div className="flex items-center gap-1 font-medium" title={warning}>
      <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{warning}</span>
    </div>
  ) : (
    subtitle
  );

  return (
    <div
      className={cn('group relative inline-block text-sm text-text-primary', containerClassName)}
    >
      <button
        type="button"
        onClick={onClick}
        aria-label={warning ? `${visibleName}, ${warning}` : visibleName}
        className={cn(
          'relative overflow-hidden rounded-2xl border border-border-light bg-surface-hover-alt',
          buttonClassName,
        )}
      >
        <div className="w-56 p-1.5">
          <div className="flex flex-row items-center gap-2">
            <FilePreview file={file} fileType={fileType} className="relative" />
            <div className={cn('overflow-hidden', onDownload && 'pr-7')}>
              <div className="truncate font-medium" title={visibleName}>
                {visibleName}
              </div>
              {subtitleLine != null ? (
                subtitleLine
              ) : (
                <div className="truncate text-text-secondary" title={fileType.title}>
                  {fileType.title}
                </div>
              )}
            </div>
          </div>
        </div>
      </button>
      {onDownload && (
        <button
          type="button"
          onClick={handleDownload}
          aria-disabled={downloading}
          aria-label={localize('com_ui_download_file', { 0: visibleName })}
          className={cn(
            'absolute bottom-1.5 right-1.5 flex size-6 items-center justify-center rounded-md text-text-secondary transition',
            'hover:bg-surface-hover hover:text-text-primary aria-disabled:cursor-wait',
            'opacity-0 focus-visible:opacity-100 group-hover:opacity-100 aria-disabled:opacity-100 [@media(hover:none)]:opacity-100',
          )}
        >
          {downloading ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="size-4" aria-hidden="true" />
          )}
        </button>
      )}
      {onDelete && <RemoveFile onRemove={onDelete} />}
    </div>
  );
};

export default FileContainer;
