import { useEffect, useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import { Button } from '@librechat/client';
import { reasonsFor, REVIEW_WHY_MAX } from 'librechat-data-provider';
import { useQueryClient } from '@tanstack/react-query';
import type {
  ReviewPick,
  ReviewReason,
  AdminReviewCard,
  AdminReviewAgent,
  AdminReviewInput,
  AdminReviewQueueItem,
} from 'librechat-data-provider';
import type { FormEvent, KeyboardEvent, MutableRefObject, ReactNode } from 'react';
import type { TranslationKeys } from '~/hooks';
import {
  useGetStartupConfig,
  prefetchAdminReviewCard,
  useAdminReviewCardQuery,
  useAdminReviewQueueQuery,
  useSaveAdminReviewMutation,
  useUndoAdminReviewMutation,
} from '~/data-provider';
import { getModelLabel, COURSE_MODEL_NAME } from '~/components/SidePanel/Agents/ModelCards';
import FilePreviewDialog from '~/components/Chat/Messages/Content/FilePreviewDialog';
import MarkdownLite from '~/components/Chat/Messages/Content/MarkdownLite';
import { rightAnswerFor } from './answers';
import { useLocalize } from '~/hooks';
import { cn } from '~/utils';

const RIVAL_PROVIDER = 'Azure OpenAI';
const PROGRESS_ID = 'review-progress';
const KEYS_ID = 'review-keys';
const DOCS_ID = 'review-documents';
const QUESTION_ID = 'review-question';

/** Active only while focus is inside the card, never while typing (WCAG 2.1.4). */
const KEY_PICKS: Record<string, ReviewPick> = { '1': 'A', '2': 'B', '3': 'same', '4': 'bad' };

const KEY_HINTS: [string, TranslationKeys][] = [
  ['1', 'com_ui_review_answer_a'],
  ['2', 'com_ui_review_answer_b'],
  ['3', 'com_ui_review_same'],
  ['4', 'com_ui_review_bad'],
  ['Enter', 'com_ui_review_save'],
  ['S', 'com_ui_review_skip'],
  ['U', 'com_ui_review_undo'],
];

const SIDES = [
  { side: 'A', labelKey: 'com_ui_review_answer_a', key: '1' },
  { side: 'B', labelKey: 'com_ui_review_answer_b', key: '2' },
] as const;

const OTHER_PICKS = [
  { pick: 'same', labelKey: 'com_ui_review_same', key: '3' },
  { pick: 'bad', labelKey: 'com_ui_review_bad', key: '4' },
] as const;

type Notice = { text: string; undoable: boolean };

const pillClass = (on: boolean) =>
  cn(
    'inline-flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-sm focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring-primary',
    on
      ? 'border-text-primary bg-surface-active-alt font-medium text-text-primary'
      : 'border-border-medium bg-surface-primary text-text-primary hover:bg-surface-hover',
  );

function Kbd({ children, hidden = false }: { children: ReactNode; hidden?: boolean }) {
  return (
    <kbd
      aria-hidden={hidden || undefined}
      className="rounded border border-b-2 border-border-medium bg-surface-primary px-1 font-mono text-xs font-normal text-text-primary"
    >
      {children}
    </kbd>
  );
}

const formatAsked = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

function NewTabLink({ href, children }: { href: string; children: ReactNode }) {
  const localize = useLocalize();
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="underline decoration-1 underline-offset-2 hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring-primary"
    >
      {children}
      <span className="sr-only"> {localize('com_ui_canvas_new_tab')}</span>
      <span aria-hidden="true"> ↗</span>
    </a>
  );
}

function AgentLinks({ agents }: { agents: AdminReviewAgent[] }) {
  const localize = useLocalize();
  if (agents.length === 0) {
    return null;
  }
  return (
    <ul
      aria-label={localize('com_ui_review_agents')}
      className="mt-3 flex flex-wrap justify-center gap-2"
    >
      {agents.map((agent) => (
        <li
          key={agent.id}
          className="rounded-lg border border-border-medium px-3 py-1.5 text-sm text-text-primary"
        >
          <NewTabLink href={`/c/new?agent_id=${encodeURIComponent(agent.id)}`}>
            {agent.name}
          </NewTabLink>
        </li>
      ))}
    </ul>
  );
}

type ReviewDocument = NonNullable<AdminReviewCard['documents']>[number];

/** The agent's documents; each opens in the file viewer, so an answer can be checked against it. */
function Documents({ documents }: { documents: ReviewDocument[] }) {
  const localize = useLocalize();
  const [doc, setDoc] = useState<ReviewDocument | null>(null);
  const [open, setOpen] = useState(false);
  if (documents.length === 0) {
    return null;
  }
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
      <span id={DOCS_ID} className="text-text-secondary">
        {localize('com_ui_review_documents')}
      </span>
      <ul aria-labelledby={DOCS_ID} className="flex flex-wrap gap-2">
        {documents.map((file) => (
          <li key={file.fileId}>
            <button
              type="button"
              onClick={() => {
                setDoc(file);
                setOpen(true);
              }}
              className="inline-flex max-w-xs items-center gap-1.5 rounded-lg border border-border-medium px-2.5 py-1 text-text-primary hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring-primary"
            >
              <FileText className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{file.name}</span>
            </button>
          </li>
        ))}
      </ul>
      {doc && (
        <FilePreviewDialog
          open={open}
          onOpenChange={setOpen}
          fileName={doc.name}
          fileId={doc.fileId}
          fileType={doc.textOnly === true ? 'text/plain' : undefined}
          notice={doc.textOnly === true ? localize('com_ui_review_text_only') : undefined}
        />
      )}
    </div>
  );
}

function Meta({ item, askedAt }: { item: AdminReviewQueueItem; askedAt: string }) {
  const localize = useLocalize();
  return (
    <div className="flex flex-wrap gap-3 text-xs text-text-secondary">
      <span>{item.agentName}</span>
      <span>{localize('com_ui_review_asked', { 0: formatAsked(askedAt) })}</span>
      {item.shared !== true && (
        <NewTabLink href={`/c/${encodeURIComponent(item.conversationId)}`}>
          {localize('com_ui_review_open_conversation')}
        </NewTabLink>
      )}
    </div>
  );
}

/**
 * Takes focus on mount only when the tester's last action moved them here. A loading card keeps
 * the flag so the question heading takes focus once the answers arrive.
 */
function useFocusOnArrival(focusNext: MutableRefObject<boolean>, keepFlag = false) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusNext.current) {
      focusNext.current = keepFlag;
      ref.current?.focus();
    }
  }, [focusNext, keepFlag]);
  return ref;
}

function CaughtUp({
  agents,
  focusNext,
}: {
  agents: AdminReviewAgent[];
  focusNext: MutableRefObject<boolean>;
}) {
  const localize = useLocalize();
  const ref = useFocusOnArrival(focusNext);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="rounded-xl border border-border-medium p-6 text-center text-text-secondary focus:outline-none"
    >
      <h2 className="mb-1 text-base font-semibold text-text-primary">
        {localize('com_ui_review_done_title')}
      </h2>
      <p>{localize('com_ui_review_done')}</p>
      <AgentLinks agents={agents} />
    </div>
  );
}

function CardPending({
  item,
  focusNext,
  failed,
  onRetry,
  onSkip,
}: {
  item: AdminReviewQueueItem;
  focusNext: MutableRefObject<boolean>;
  failed: boolean;
  onRetry: () => void;
  onSkip: () => void;
}) {
  const localize = useLocalize();
  const ref = useFocusOnArrival(focusNext, true);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="rounded-xl border border-border-medium p-4 focus:outline-none"
    >
      <Meta item={item} askedAt={item.askedAt} />
      {failed ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {localize('com_ui_review_card_error')}
          </p>
          <Button type="button" variant="outline" onClick={onRetry}>
            {localize('com_ui_retry')}
          </Button>
          <Button type="button" variant="outline" onClick={onSkip}>
            {localize('com_ui_review_skip')}
          </Button>
        </div>
      ) : (
        <>
          <p role="status" className="mt-3 text-sm text-text-secondary">
            {localize('com_ui_review_loading_answer')}
          </p>
          <div className="mt-3 grid gap-3 md:grid-cols-2" aria-hidden="true">
            {SIDES.map(({ side }) => (
              <div
                key={side}
                className="rounded-xl border-2 border-dashed border-border-medium p-3"
              >
                <div className="my-2 h-2.5 rounded bg-surface-tertiary motion-safe:animate-pulse" />
                <div className="my-2 h-2.5 w-4/5 rounded bg-surface-tertiary motion-safe:animate-pulse" />
                <div className="my-2 h-2.5 w-3/5 rounded bg-surface-tertiary motion-safe:animate-pulse" />
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function ReviewForm({
  item,
  card,
  focusNext,
  saving,
  saveFailed,
  canUndo,
  onSave,
  onSkip,
  onUndo,
}: {
  item: AdminReviewQueueItem;
  card: AdminReviewCard;
  focusNext: MutableRefObject<boolean>;
  saving: boolean;
  saveFailed: boolean;
  canUndo: boolean;
  onSave: (input: AdminReviewInput) => void;
  onSkip: () => void;
  onUndo: () => void;
}) {
  const localize = useLocalize();
  const [pick, setPick] = useState<ReviewPick | null>(null);
  const [reasons, setReasons] = useState<ReviewReason[]>([]);
  const [why, setWhy] = useState('');
  const [error, setError] = useState<{ key: TranslationKeys; n: number } | null>(null);
  const [focusReasonTick, setFocusReasonTick] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstPickRef = useRef<HTMLInputElement>(null);
  const firstReasonRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusNext.current) {
      focusNext.current = false;
      headingRef.current?.focus();
    }
  }, [focusNext]);

  useEffect(() => {
    if (focusReasonTick > 0) {
      firstReasonRef.current?.focus();
    }
  }, [focusReasonTick]);

  const showError = (key: TranslationKeys) => setError((prev) => ({ key, n: (prev?.n ?? 0) + 1 }));

  const choose = (next: ReviewPick, moveFocus: boolean) => {
    if (next !== pick) {
      setReasons([]);
    }
    setPick(next);
    setError(null);
    if (moveFocus) {
      setFocusReasonTick((tick) => tick + 1);
    }
  };

  const toggleReason = (reason: ReviewReason) => {
    setError(null);
    setReasons((prev) =>
      prev.includes(reason) ? prev.filter((r) => r !== reason) : [...prev, reason],
    );
  };

  const submit = () => {
    if (saving) {
      return;
    }
    if (pick == null) {
      showError('com_ui_review_error_pick');
      firstPickRef.current?.focus();
      return;
    }
    if (reasons.length === 0 && !why.trim()) {
      showError('com_ui_review_error_reason');
      firstReasonRef.current?.focus();
      return;
    }
    onSave({ pick, reasons, why: why.trim() || undefined });
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    submit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    const target = event.target as HTMLElement;
    if (
      !event.currentTarget.contains(target) ||
      target.tagName === 'TEXTAREA' ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey
    ) {
      return;
    }
    const key = event.key.toLowerCase();
    const keyPick = KEY_PICKS[key];
    if (keyPick) {
      event.preventDefault();
      choose(keyPick, true);
    } else if (key === 's') {
      event.preventDefault();
      onSkip();
    } else if (key === 'u' && canUndo) {
      event.preventDefault();
      onUndo();
    } else if (key === 'enter' && target.closest('button, a') == null) {
      event.preventDefault();
      submit();
    }
  };

  const rightAnswer = rightAnswerFor(card.agentId, card.question);
  const other = pick === 'A' ? 'B' : 'A';
  const reasonLabel = (reason: ReviewReason) =>
    localize(`com_ui_review_reason_${reason}` as TranslationKeys, { 0: pick ?? '', 1: other });
  const errorKey: TranslationKeys | null =
    error?.key ?? (saveFailed ? 'com_ui_review_error_save' : null);
  const errorText = errorKey ? localize(errorKey) : '';

  return (
    <form
      noValidate
      onSubmit={handleSubmit}
      onKeyDown={handleKeyDown}
      aria-labelledby={QUESTION_ID}
      aria-describedby={KEYS_ID}
      className="rounded-xl border border-border-medium p-4 motion-safe:animate-fade-in motion-safe:[animation-duration:180ms]"
    >
      <Meta item={item} askedAt={card.askedAt} />
      <h2
        id={QUESTION_ID}
        ref={headingRef}
        tabIndex={-1}
        className="my-3 text-lg font-semibold text-text-primary focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring-primary"
      >
        {card.question}
      </h2>
      {rightAnswer && (
        <p className="mb-3 text-sm text-text-secondary">
          {localize('com_ui_review_right_answer', { 0: rightAnswer })}
        </p>
      )}
      <Documents documents={card.documents ?? []} />
      <fieldset className="min-w-0">
        <legend className="mb-2 font-semibold text-text-primary">
          {localize('com_ui_review_which')}
        </legend>
        <div className="grid gap-3 md:grid-cols-2">
          {SIDES.map(({ side, labelKey, key }, index) => (
            <div
              key={side}
              onClick={() => choose(side, false)}
              className={cn(
                'min-w-0 cursor-pointer rounded-xl border-2 p-3 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring-primary',
                pick === side
                  ? 'border-text-primary bg-surface-active-alt'
                  : 'border-border-medium hover:bg-surface-hover',
              )}
            >
              <label className="flex cursor-pointer items-center gap-2 font-semibold text-text-primary">
                <input
                  ref={index === 0 ? firstPickRef : undefined}
                  type="radio"
                  name="pick"
                  value={side}
                  checked={pick === side}
                  onChange={() => choose(side, false)}
                  className="size-4"
                />
                {localize(labelKey)}
                <Kbd hidden>{key}</Kbd>
                {pick === side && (
                  <span className="ml-auto text-xs font-semibold">
                    {localize('com_ui_review_your_pick')}
                  </span>
                )}
              </label>
              <div className="mt-2 text-sm text-text-primary">
                <MarkdownLite content={card.answers[side]} codeExecution={false} />
              </div>
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {OTHER_PICKS.map(({ pick: value, labelKey, key }) => (
            <label key={value} className={pillClass(pick === value)}>
              <input
                type="radio"
                name="pick"
                value={value}
                checked={pick === value}
                onChange={() => choose(value, false)}
                className="size-4"
              />
              {localize(labelKey)}
              <Kbd hidden>{key}</Kbd>
            </label>
          ))}
        </div>
      </fieldset>

      {pick != null && (
        <div className="mt-4 border-t border-border-light pt-3">
          <fieldset>
            <legend className="mb-2 font-semibold text-text-primary">
              {localize('com_ui_review_why')}
            </legend>
            <div className="flex flex-wrap gap-2">
              {reasonsFor(pick).map((reason, index) => (
                <label key={reason} className={pillClass(reasons.includes(reason))}>
                  <input
                    ref={index === 0 ? firstReasonRef : undefined}
                    type="checkbox"
                    checked={reasons.includes(reason)}
                    onChange={() => toggleReason(reason)}
                    className="size-4"
                  />
                  {reasonLabel(reason)}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="mt-3 grid max-w-xl gap-1 text-sm font-semibold text-text-primary">
            {localize('com_ui_review_more')}
            <textarea
              value={why}
              rows={2}
              maxLength={REVIEW_WHY_MAX}
              onChange={(event) => {
                setError(null);
                setWhy(event.target.value);
              }}
              className="resize-y rounded-lg border border-border-input bg-surface-primary px-2 py-1.5 font-normal text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring-primary"
            />
          </label>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={saving}>
          {localize('com_ui_review_save')}
        </Button>
        <Button type="button" variant="outline" onClick={onSkip}>
          {localize('com_ui_review_skip')}
        </Button>
        {errorText && (
          <p key={error?.n ?? 0} role="alert" className="text-sm text-red-700 dark:text-red-300">
            {errorText}
          </p>
        )}
      </div>
    </form>
  );
}

/**
 * Testers compare their own Gies replies with GPT-6.2 Sol's answer to the same question, blind:
 * which side is Gies is revealed only after the pick is saved. Picks feed the course model's training.
 */
export default function Testing() {
  const localize = useLocalize();
  const queryClient = useQueryClient();
  const { data: startupConfig } = useGetStartupConfig();
  const queue = useAdminReviewQueueQuery();
  const save = useSaveAdminReviewMutation();
  const undo = useUndoAdminReviewMutation();
  const [order, setOrder] = useState<AdminReviewQueueItem[]>([]);
  const [reviewed, setReviewed] = useState(0);
  const [saved, setSaved] = useState<AdminReviewQueueItem[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const focusNext = useRef(false);

  useEffect(() => {
    if (queue.data) {
      setOrder(queue.data.items);
      setReviewed(queue.data.reviewed);
    }
  }, [queue.data]);

  const current = order[0];
  const nextId = order[1]?.messageId;
  const card = useAdminReviewCardQuery(current?.messageId);

  useEffect(() => {
    if (nextId && !card.isFetching) {
      prefetchAdminReviewCard(queryClient, nextId);
    }
  }, [nextId, card.isFetching, queryClient]);

  const total = queue.data?.total ?? 0;

  const moveTo = (nextOrder: AdminReviewQueueItem[]) => {
    focusNext.current = true;
    save.reset();
    setOrder(nextOrder);
  };

  const handleSave = (input: AdminReviewInput) => {
    if (current == null) {
      return;
    }
    save.mutate(
      { messageId: current.messageId, input },
      {
        onSuccess: ({ giesSide, rivalModel }) => {
          const rival = getModelLabel(startupConfig?.modelSpecs?.list, RIVAL_PROVIDER, rivalModel);
          setNotice({
            text: localize('com_ui_review_saved', {
              0: giesSide,
              1: COURSE_MODEL_NAME,
              2: giesSide === 'A' ? 'B' : 'A',
              3: rival,
            }),
            undoable: true,
          });
          setSaved((prev) => [...prev, current]);
          setReviewed((count) => count + 1);
          const rest = order.slice(1);
          moveTo(rest);
          /** The queue sends 50 at a time; fetch the next batch when this one runs out. */
          if (rest.length === 0 && total > reviewed + 1) {
            queue.refetch();
          }
        },
      },
    );
  };

  const handleSkip = () => {
    if (current == null) {
      return;
    }
    setNotice({ text: localize('com_ui_review_skipped'), undoable: false });
    moveTo([...order.slice(1), current]);
  };

  const handleUndo = () => {
    const last = saved[saved.length - 1];
    if (last == null || undo.isLoading) {
      return;
    }
    undo.mutate(last.messageId, {
      onSuccess: () => {
        setSaved((prev) => prev.slice(0, -1));
        setReviewed((count) => count - 1);
        setNotice({ text: localize('com_ui_review_undone'), undoable: false });
        moveTo([last, ...order]);
      },
      onError: () => setNotice({ text: localize('com_ui_review_undo_failed'), undoable: true }),
    });
  };

  if (queue.isLoading) {
    return (
      <p role="status" className="text-text-secondary">
        {localize('com_ui_loading')}
      </p>
    );
  }

  if (queue.isError || queue.data == null) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="text-red-700 dark:text-red-300">
          {localize('com_ui_review_load_error')}
        </p>
        <Button type="button" variant="outline" onClick={() => queue.refetch()}>
          {localize('com_ui_retry')}
        </Button>
      </div>
    );
  }

  const { agents } = queue.data;

  if (total === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border-medium p-6 text-center text-text-secondary">
        <h2 className="mb-1 text-base font-semibold text-text-primary">
          {localize('com_ui_review_empty_title')}
        </h2>
        <p>{localize('com_ui_review_empty')}</p>
        <AgentLinks agents={agents} />
      </div>
    );
  }

  const renderCurrent = () => {
    if (current == null) {
      if (queue.isFetching) {
        return (
          <p role="status" className="text-text-secondary">
            {localize('com_ui_loading')}
          </p>
        );
      }
      return <CaughtUp agents={agents} focusNext={focusNext} />;
    }
    if (card.data == null) {
      return (
        <CardPending
          key={current.messageId}
          item={current}
          focusNext={focusNext}
          failed={card.isError}
          onRetry={() => card.refetch()}
          onSkip={handleSkip}
        />
      );
    }
    return (
      <ReviewForm
        key={current.messageId}
        item={current}
        card={card.data}
        focusNext={focusNext}
        saving={save.isLoading}
        saveFailed={save.isError}
        canUndo={saved.length > 0}
        onSave={handleSave}
        onSkip={handleSkip}
        onUndo={handleUndo}
      />
    );
  };

  return (
    <div>
      <p className="mb-4 text-text-secondary">{localize('com_ui_review_intro')}</p>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <label htmlFor={PROGRESS_ID} className="font-semibold text-text-primary">
          {localize('com_ui_review_progress', { 0: reviewed, 1: total })}
        </label>
        <progress
          id={PROGRESS_ID}
          max={total}
          value={reviewed}
          className="h-2.5 w-56 appearance-none overflow-hidden rounded-full bg-surface-tertiary [&::-moz-progress-bar]:bg-[var(--illini-orange-deep)] [&::-webkit-progress-bar]:bg-surface-tertiary [&::-webkit-progress-value]:bg-[var(--illini-orange-deep)]"
        />
        <p
          id={KEYS_ID}
          className="flex flex-wrap items-center gap-2 text-xs text-text-secondary md:ml-auto"
        >
          {localize('com_ui_review_keys')}
          {KEY_HINTS.map(([key, labelKey]) => (
            <span key={key} className="inline-flex items-center gap-1">
              <Kbd>{key}</Kbd>
              {localize(labelKey)}
            </span>
          ))}
        </p>
      </div>
      {renderCurrent()}
      <div
        role="status"
        className="mt-3 flex min-h-[1.5rem] flex-wrap items-center gap-2 text-sm text-text-secondary"
      >
        {notice?.text}
        {notice?.undoable && saved.length > 0 && (
          <button
            type="button"
            onClick={handleUndo}
            className="rounded px-1 font-medium text-text-primary underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring-primary"
          >
            {localize('com_ui_review_undo')}
          </button>
        )}
      </div>
    </div>
  );
}
