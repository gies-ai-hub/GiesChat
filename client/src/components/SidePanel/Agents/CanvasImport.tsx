import { useEffect, useId, useRef, useState } from 'react';
import { v4 } from 'uuid';
import { useWatch } from 'react-hook-form';
import { Play, X } from 'lucide-react';
import copyToClipboard from 'copy-to-clipboard';
import { OGDialog, OGDialogTitle, OGDialogContent, OGDialogDescription } from '@librechat/client';
import type { MouseEvent, RefObject } from 'react';
import type { CanvasChannelMessage, CanvasImportResult } from './canvas';
import type { TranslationKeys } from '~/hooks/useLocalize';
import type { AgentForm } from '~/common';
import {
  CANVAS_URL,
  CANVAS_VIDEO,
  CANVAS_CHANNEL,
  bookmarkletHref,
  readCanvasMemory,
} from './canvas';
import { useLocalize } from '~/hooks';
import { cn } from '~/utils';

export type CanvasCloseReason = 'stopped' | 'moved' | 'received';

interface CanvasImportProps {
  onFiles: (files: File[], course: string) => Omit<CanvasImportResult, 'agentName'>;
  onClose: (reason: CanvasCloseReason) => void;
  headingRef: RefObject<HTMLHeadingElement>;
}

const focusRing = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-ring-primary';

/** The walkthrough's text alternative: every step the video shows, in order. */
const VIDEO_STEPS: TranslationKeys[] = [
  'com_ui_canvas_video_step_1',
  'com_ui_canvas_video_step_2',
  'com_ui_canvas_video_step_3',
  'com_ui_canvas_video_step_4',
  'com_ui_canvas_video_step_5',
];

const controlClass = cn(
  'inline-flex h-8 items-center gap-1 rounded-lg border border-border-medium px-3 text-xs font-medium text-text-primary hover:bg-surface-hover',
  focusRing,
);

/** Arms this tab for one hand-off from the Canvas bookmark, over a same-origin BroadcastChannel. */
export default function CanvasImport({ onFiles, onClose, headingRef }: CanvasImportProps) {
  const id = useId();
  const localize = useLocalize();
  const agentName = useWatch<AgentForm, 'name'>({ name: 'name' });
  const bookmarkRef = useRef<HTMLAnchorElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState('');
  const [showAddress, setShowAddress] = useState(false);
  const [watching, setWatching] = useState(false);
  const watchRef = useRef<HTMLButtonElement>(null);
  const videoTitleRef = useRef<HTMLHeadingElement>(null);
  /** Read once: a layout switch while the panel is open would drop keyboard focus. */
  const [memory] = useState(() => readCanvasMemory(window.localStorage, window.location.hostname));
  const address = bookmarkletHref(window.location.origin);
  const latest = useRef({ onFiles, onClose, agentName });
  latest.current = { onFiles, onClose, agentName };

  useEffect(() => {
    bookmarkRef.current?.setAttribute('href', address);
  }, [address]);

  useEffect(() => {
    const tab = v4();
    const channel = new BroadcastChannel(CANVAS_CHANNEL);
    channel.onmessage = ({ data }: MessageEvent<CanvasChannelMessage>) => {
      if (data?.type === 'armed') {
        latest.current.onClose('moved');
        return;
      }
      if (data?.type !== 'files') {
        return;
      }
      const result = latest.current.onFiles(data.files, data.course);
      channel.postMessage({
        type: 'result',
        id: data.id,
        ...result,
        agentName: latest.current.agentName ?? '',
      });
      latest.current.onClose('received');
    };
    channel.postMessage({ type: 'armed', tab });
    return () => channel.close();
  }, []);

  const announce = (text: string) => {
    setMessage('');
    requestAnimationFrame(() => setMessage(text));
  };

  const onBookmarkClick = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    announce(localize('com_ui_canvas_bookmark_click'));
  };

  const copyAddress = () => {
    if (copyToClipboard(address, { format: 'text/plain' })) {
      announce(localize('com_ui_canvas_copied'));
      return;
    }
    setShowAddress(true);
    announce(localize('com_ui_canvas_copy_failed'));
    requestAnimationFrame(() => {
      addressRef.current?.focus();
      addressRef.current?.select();
    });
  };

  const newTab = (
    <>
      <span className="sr-only"> {localize('com_ui_canvas_new_tab')}</span>
      <span aria-hidden="true">↗</span>
    </>
  );
  const openCanvas = (
    <a href={CANVAS_URL} target="_blank" rel="noopener noreferrer" className={controlClass}>
      {localize('com_ui_canvas_open')}
      {newTab}
    </a>
  );
  const bookmarkTools = (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {/* eslint-disable-next-line jsx-a11y/anchor-is-valid -- a real link: its javascript: href is set in an effect, which React 18 warns about in JSX */}
        <a
          ref={bookmarkRef}
          draggable={true}
          aria-describedby={`${id}-help`}
          onClick={onBookmarkClick}
          className={cn(
            'inline-flex h-8 cursor-grab items-center rounded-full bg-[var(--illini-blue)] px-3.5 text-xs font-semibold text-white no-underline',
            focusRing,
            'focus-visible:ring-offset-2',
          )}
        >
          {localize('com_ui_canvas_bookmark_label')}
        </a>
        <button
          type="button"
          aria-describedby={`${id}-help`}
          onClick={copyAddress}
          className={controlClass}
        >
          {localize('com_ui_canvas_copy_bookmark')}
        </button>
      </div>
      <p id={`${id}-help`} className="mt-1.5 text-text-secondary">
        {localize('com_ui_canvas_bookmark_help')}
      </p>
      {showAddress && (
        <div className="mt-2 flex flex-col gap-1">
          <label htmlFor={`${id}-address`} className="font-medium text-text-secondary">
            {localize('com_ui_canvas_bookmark_address')}
          </label>
          <input
            id={`${id}-address`}
            ref={addressRef}
            readOnly={true}
            value={address}
            onClick={(event) => event.currentTarget.select()}
            className={cn(
              'min-w-0 rounded-lg border border-border-medium bg-surface-primary px-2 py-1.5 font-mono text-xs text-text-primary',
              focusRing,
            )}
          />
        </div>
      )}
    </>
  );

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border-medium p-3 text-xs text-text-primary">
      <h3
        ref={headingRef}
        tabIndex={-1}
        className={cn('rounded text-sm font-medium text-text-primary', focusRing)}
      >
        {localize('com_ui_canvas_import_title')}
      </h3>
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border-light bg-surface-tertiary p-2">
        <img
          src={CANVAS_VIDEO.poster}
          alt=""
          width={96}
          height={54}
          className="h-auto w-24 shrink-0 rounded border border-border-light"
        />
        <p className="min-w-0 flex-1 basis-40 leading-snug">
          <span className="block font-medium">{localize('com_ui_canvas_video_teaser')}</span>
          <span className="block text-text-secondary">
            {localize('com_ui_canvas_video_length')}
          </span>
        </p>
        <button
          ref={watchRef}
          type="button"
          onClick={() => setWatching(true)}
          aria-label={localize('com_ui_canvas_video_watch_label')}
          className={cn(controlClass, 'shrink-0 bg-surface-primary')}
        >
          <Play className="size-3.5" aria-hidden="true" />
          {localize('com_ui_canvas_video_watch')}
        </button>
      </div>
      <OGDialog open={watching} onOpenChange={setWatching}>
        <OGDialogContent
          data-canvas-walkthrough=""
          showCloseButton={false}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            videoTitleRef.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            /** Inside the Edit dialog the generic opener restore loses to its focus trap. */
            event.preventDefault();
            watchRef.current?.focus();
          }}
          className="max-h-[90vh] w-11/12 max-w-4xl overflow-y-auto p-6"
        >
          <div className="flex items-start justify-between gap-4">
            <OGDialogTitle
              ref={videoTitleRef}
              tabIndex={-1}
              className="text-xl font-semibold focus:outline-none"
            >
              {localize('com_ui_canvas_video_title')}
            </OGDialogTitle>
            <button
              type="button"
              onClick={() => setWatching(false)}
              aria-label={localize('com_ui_canvas_video_close')}
              className={cn(
                'inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-text-secondary hover:bg-surface-hover',
                focusRing,
              )}
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
          <OGDialogDescription className="text-sm text-text-secondary">
            {localize('com_ui_canvas_video_intro')}
          </OGDialogDescription>
          <video
            controls={true}
            preload="metadata"
            playsInline={true}
            poster={CANVAS_VIDEO.poster}
            width={1920}
            height={1080}
            aria-label={localize('com_ui_canvas_video_title')}
            className="mt-3 block h-auto max-h-[50vh] w-full rounded-lg bg-black object-contain"
          >
            <source src={CANVAS_VIDEO.src} type="video/mp4" />
            <track
              kind="captions"
              src={CANVAS_VIDEO.captions}
              srcLang="en"
              label={localize('com_ui_canvas_video_captions')}
              default={true}
            />
          </video>
          <details className="mt-3 text-sm">
            <summary
              className={cn('cursor-pointer rounded font-medium text-text-primary', focusRing)}
            >
              {localize('com_ui_canvas_video_steps')}
            </summary>
            <ol className="mt-2 flex list-decimal flex-col gap-1.5 pl-5 leading-snug text-text-secondary">
              {VIDEO_STEPS.map((key) => (
                <li key={key}>{localize(key)}</li>
              ))}
            </ol>
          </details>
        </OGDialogContent>
      </OGDialog>
      {memory ? (
        <>
          <p className="leading-snug">{localize('com_ui_canvas_step_open')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={memory.courseUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={controlClass}
            >
              {localize('com_ui_canvas_open_course', { 0: memory.course })}
              {newTab}
            </a>
            {openCanvas}
          </div>
          <details className="leading-snug">
            <summary className={cn('w-fit cursor-pointer rounded font-medium', focusRing)}>
              {localize('com_ui_canvas_bookmark_again')}
            </summary>
            <div className="mt-2">{bookmarkTools}</div>
          </details>
        </>
      ) : (
        <ol className="flex list-decimal flex-col gap-3 pl-4 leading-snug">
          <li>
            <p>{localize('com_ui_canvas_step_bookmark')}</p>
            <div className="mt-2">{bookmarkTools}</div>
          </li>
          <li>
            <p>{localize('com_ui_canvas_step_open')}</p>
            <div className="mt-2">{openCanvas}</div>
          </li>
        </ol>
      )}
      <p className="border-l-2 border-[var(--illini-orange)] pl-2 leading-snug text-text-secondary">
        {localize('com_ui_canvas_tip')}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-light pt-3">
        <p>{localize('com_ui_canvas_waiting')}</p>
        <button type="button" onClick={() => onClose('stopped')} className={controlClass}>
          {localize('com_ui_canvas_stop')}
        </button>
      </div>
      <p role="status" className={cn('text-text-secondary', message === '' && 'sr-only')}>
        {message}
      </p>
    </div>
  );
}
