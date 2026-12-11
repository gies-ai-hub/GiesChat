import { useEffect, useId, useRef, useState } from 'react';
import { v4 } from 'uuid';
import { useWatch } from 'react-hook-form';
import copyToClipboard from 'copy-to-clipboard';
import type { MouseEvent, RefObject } from 'react';
import type { CanvasChannelMessage, CanvasImportResult } from './canvas';
import type { AgentForm } from '~/common';
import { CANVAS_URL, CANVAS_CHANNEL, bookmarkletHref, readCanvasMemory } from './canvas';
import { useLocalize } from '~/hooks';
import { cn } from '~/utils';

export type CanvasCloseReason = 'stopped' | 'moved' | 'received';

interface CanvasImportProps {
  onFiles: (files: File[], course: string) => Omit<CanvasImportResult, 'agentName'>;
  onClose: (reason: CanvasCloseReason) => void;
  headingRef: RefObject<HTMLHeadingElement>;
}

const focusRing = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-ring-primary';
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
