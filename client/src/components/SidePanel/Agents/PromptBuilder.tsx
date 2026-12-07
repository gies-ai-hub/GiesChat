import { useLayoutEffect, useRef, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { useFormContext } from 'react-hook-form';
import { isEphemeralAgentId } from 'librechat-data-provider';
import {
  Button,
  OGDialog,
  OGDialogTitle,
  OGDialogContent,
  OGDialogDescription,
} from '@librechat/client';
import type {
  AdminPromptBuilderAnswer,
  AdminPromptBuilderRequest,
  AdminPromptBuilderQuestion,
} from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks/useLocalize';
import type { PromptVersion } from './PromptCompare';
import type { AgentForm } from '~/common';
import {
  useGetStartupConfig,
  useWritePromptBuilderMutation,
  useAskPromptBuilderQuestionsMutation,
} from '~/data-provider';
import PromptCompare from './PromptCompare';
import { getModelLabel } from './ModelCards';
import { useLocalize } from '~/hooks';
import { cn } from '~/utils';

/** Compare runs through Test models, which only reaches this endpoint. */
const TEST_PROVIDER = 'Azure OpenAI';
const FALLBACK_MODEL = 'gpt-6-luna';

const STEPS: { label: TranslationKeys; title: TranslationKeys }[] = [
  { label: 'com_ui_prompt_builder_label_describe', title: 'com_ui_prompt_builder_title_describe' },
  {
    label: 'com_ui_prompt_builder_label_questions',
    title: 'com_ui_prompt_builder_title_questions',
  },
  { label: 'com_ui_prompt_builder_label_draft', title: 'com_ui_prompt_builder_title_draft' },
  { label: 'com_ui_prompt_builder_label_compare', title: 'com_ui_prompt_builder_title_compare' },
];

const inputClass =
  'w-full rounded-lg border border-border-input bg-transparent px-3 py-2 text-sm text-text-primary placeholder:text-text-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring-primary';
const labelClass = 'mb-1 block text-sm font-medium text-text-primary';
const hintClass = 'mb-1 text-xs text-text-secondary';

type Step = 1 | 2 | 3 | 4;
type Pending = 'questions' | 'write' | 'rewrite' | null;
type Field = 'request' | 'changes' | 'draft';
/** `''` lets GiesChat decide, a number picks that option, `'other'` sends the typed answer. */
type Pick = { choice: string; other: string };
type Draft = { label: string; text: string };

/** The work in progress. It outlives a close, so reopening resumes; only Use clears it. */
type Work = {
  step: Step;
  mode: 'improve' | 'new';
  current: string;
  request: string;
  questions: AdminPromptBuilderQuestion[];
  picks: Pick[];
  /** Every AI draft, plus any edit the professor made before the next one replaced it. */
  drafts: Draft[];
  written: number;
  draft: string;
  revising: boolean;
  changes: string;
  documents: number;
};

const EMPTY: Work = {
  step: 1,
  mode: 'improve',
  current: '',
  request: '',
  questions: [],
  picks: [],
  drafts: [],
  written: 0,
  draft: '',
  revising: false,
  changes: '',
  documents: 0,
};

type PromptBuilderProps = {
  triggerRef: React.RefObject<HTMLButtonElement>;
  onUse: (text: string) => void;
  /** Called once the dialog has closed and focus is back, so the message is heard. */
  onAnnounce: (message: string) => void;
};

/**
 * Writes an agent's instructions from the professor's description, a few follow-up answers and
 * the agent's documents, and compares versions side by side. It never saves: Use only fills
 * the Instructions box, and the builder's Save is still the only write.
 */
export default function PromptBuilder({ triggerRef, onUse, onAnnounce }: PromptBuilderProps) {
  const localize = useLocalize();
  const { getValues } = useFormContext<AgentForm>();
  const { data: startupConfig } = useGetStartupConfig();
  const ask = useAskPromptBuilderQuestionsMutation();
  const write = useWritePromptBuilderMutation();
  const [open, setOpen] = useState(false);
  const [work, setWork] = useState<Work>(EMPTY);
  const [pending, setPending] = useState<Pending>(null);
  const [invalid, setInvalid] = useState<Field | null>(null);
  const [status, setStatus] = useState('');
  /** Compare stays mounted once opened, so its questions and answers survive Back. */
  const [comparing, setComparing] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const againRef = useRef<HTMLButtonElement>(null);
  const fieldRefs = useRef<Partial<Record<Field, HTMLTextAreaElement | null>>>({});
  const focusStep = useRef(false);
  const token = useRef(0);
  const keys = useRef({ questions: '', draft: '' });
  const snapshot = useRef<string | null>(null);
  const closing = useRef({ message: '', reset: false });
  const latest = useRef(work);
  latest.current = work;

  const { step, mode, questions, picks, drafts, draft, revising } = work;
  const patch = (next: Partial<Work>) => setWork((prev) => ({ ...prev, ...next }));

  useLayoutEffect(() => {
    if (focusStep.current) {
      focusStep.current = false;
      headingRef.current?.focus();
    }
  }, [step]);

  useLayoutEffect(() => {
    if (revising) {
      fieldRefs.current.changes?.focus();
    }
  }, [revising]);

  const goTo = (next: Step) => {
    focusStep.current = true;
    if (next === 4) {
      setComparing(true);
    }
    setStatus('');
    setInvalid(null);
    patch({ step: next });
  };

  /** Drops any request still in flight, so a late answer can't move the professor. */
  const settle = () => {
    token.current += 1;
    setPending(null);
  };

  const refuse = (field: Field) => {
    setInvalid(field);
    fieldRefs.current[field]?.focus();
  };

  const savedAgentId = () => {
    const id = getValues('id');
    return id && !isEphemeralAgentId(id) ? id : undefined;
  };

  const base = (): AdminPromptBuilderRequest => {
    const { name, description } = getValues();
    return {
      agent_id: savedAgentId(),
      request: work.request,
      current: mode === 'improve' ? work.current : undefined,
      name: name ?? '',
      description: description ?? '',
    };
  };

  const answers = (): AdminPromptBuilderAnswer[] =>
    questions.flatMap((item, index) => {
      const pick = picks[index];
      let answer = '';
      if (pick?.choice === 'other') {
        answer = pick.other.trim();
      } else if (pick?.choice) {
        answer = item.options[Number(pick.choice)] ?? '';
      }
      return answer ? [{ question: item.question, answer }] : [];
    });

  /** Runs one call; its result is ignored if the professor moved on or closed meanwhile. */
  const start = <T,>(
    kind: Exclude<Pending, null>,
    progress: TranslationKeys,
    mutate: (handlers: { onSuccess: (data: T) => void; onError: () => void }) => void,
    done: (data: T) => void,
  ) => {
    if (pending != null) {
      return;
    }
    const mine = ++token.current;
    setPending(kind);
    setStatus(localize(progress));
    mutate({
      onSuccess: (data) => {
        if (mine === token.current) {
          setPending(null);
          done(data);
        }
      },
      onError: () => {
        if (mine === token.current) {
          setPending(null);
          setStatus(localize('com_ui_prompt_builder_error'));
        }
      },
    });
  };

  /** Keeps the professor's edit of the previous draft as its own version before replacing it. */
  const addDraft = (text: string) =>
    setWork((prev) => {
      const edited =
        prev.drafts.length > 0 &&
        prev.draft.trim() !== '' &&
        !prev.drafts.some((item) => item.text === prev.draft);
      const kept = edited
        ? [
            {
              label: localize('com_ui_prompt_builder_edit_of', { 0: prev.written }),
              text: prev.draft,
            },
          ]
        : [];
      const written = prev.written + 1;
      const made = { label: localize('com_ui_prompt_builder_draft_n', { 0: written }), text };
      return { ...prev, written, draft: text, drafts: [...prev.drafts, ...kept, made] };
    });

  const toQuestions = () => {
    if (!work.request.trim()) {
      refuse('request');
      return;
    }
    const key = JSON.stringify([mode, mode === 'improve' ? work.current.trim() : '', work.request]);
    if (key === keys.current.questions && questions.length > 0) {
      goTo(2);
      return;
    }
    start(
      'questions',
      'com_ui_prompt_builder_asking',
      (handlers) => ask.mutate(base(), handlers),
      (data: { questions: AdminPromptBuilderQuestion[]; documents: number }) => {
        keys.current.questions = key;
        patch({
          questions: data.questions,
          picks: data.questions.map(() => ({ choice: '', other: '' })),
          documents: data.documents,
        });
        goTo(2);
      },
    );
  };

  const toDraft = () => {
    const given = answers();
    const key = JSON.stringify([keys.current.questions, given]);
    if (key === keys.current.draft && drafts.length > 0) {
      goTo(3);
      return;
    }
    start(
      'write',
      'com_ui_prompt_builder_writing',
      (handlers) => write.mutate({ ...base(), answers: given }, handlers),
      (data: { instructions: string; documents: number }) => {
        keys.current.draft = key;
        addDraft(data.instructions);
        patch({ documents: data.documents });
        goTo(3);
      },
    );
  };

  const rewrite = () => {
    if (!work.changes.trim()) {
      refuse('changes');
      return;
    }
    start(
      'rewrite',
      'com_ui_prompt_builder_rewriting',
      (handlers) =>
        write.mutate({ ...base(), answers: answers(), draft, changes: work.changes }, handlers),
      (data: { instructions: string }) => {
        fieldRefs.current.draft?.focus();
        const label = localize('com_ui_prompt_builder_draft_n', { 0: latest.current.written + 1 });
        addDraft(data.instructions);
        patch({ revising: false, changes: '' });
        setStatus('');
        setTimeout(() => setStatus(localize('com_ui_prompt_builder_rewritten', { 0: label })), 250);
      },
    );
  };

  const cancelRewrite = () => {
    settle();
    setStatus('');
    setInvalid(null);
    againRef.current?.focus();
    patch({ revising: false });
  };

  const back = () => {
    settle();
    goTo((step - 1) as Step);
  };

  const openBuilder = () => {
    const instructions = getValues('instructions') ?? '';
    if (snapshot.current == null) {
      patch({ mode: instructions.trim() ? 'improve' : 'new', current: instructions });
      snapshot.current = instructions;
    } else if (work.current === snapshot.current) {
      patch({ current: instructions });
      snapshot.current = instructions;
    }
    setOpen(true);
  };

  const onOpenChange = (next: boolean) => {
    if (next) {
      openBuilder();
      return;
    }
    settle();
    setStatus('');
    setComparing(false);
    setOpen(false);
  };

  const finish = (text: string | null) => {
    if (text != null) {
      onUse(text);
    }
    closing.current = {
      message: localize(
        text != null ? 'com_ui_prompt_builder_replaced' : 'com_ui_prompt_builder_kept',
      ),
      reset: text != null,
    };
    settle();
    setComparing(false);
    setOpen(false);
  };

  const useDraft = () => {
    if (!draft.trim()) {
      refuse('draft');
      return;
    }
    finish(draft);
  };

  /** Inside the Edit dialog the generic opener restore loses to its focus trap, so do it here. */
  const afterClose = (event: Event) => {
    event.preventDefault();
    triggerRef.current?.focus();
    const { message, reset } = closing.current;
    closing.current = { message: '', reset: false };
    if (reset) {
      keys.current = { questions: '', draft: '' };
      snapshot.current = null;
      setInvalid(null);
      setWork(EMPTY);
    }
    if (message) {
      setTimeout(() => onAnnounce(message), 150);
    }
  };

  const fieldProps = (field: Field, hint: string) => ({
    ref: (node: HTMLTextAreaElement | null) => {
      fieldRefs.current[field] = node;
    },
    'aria-invalid': invalid === field ? true : undefined,
    'aria-describedby': invalid === field ? `${hint} pb-${field}-error` : hint,
  });

  const fieldError = (field: Field, key: TranslationKeys) =>
    invalid === field && (
      <p id={`pb-${field}-error`} className="mt-1 text-sm text-text-destructive">
        {localize(key)}
      </p>
    );

  const requiredMark = (
    <span className="text-text-destructive" aria-hidden="true">
      {' *'}
    </span>
  );

  const compareVersions = (): PromptVersion[] => {
    const live = getValues('instructions') ?? '';
    const list: PromptVersion[] = drafts.map((item, index) => ({
      id: `d${index}`,
      label: item.label,
      text: item.text,
    }));
    if (draft.trim() && !drafts.some((item) => item.text === draft)) {
      list.push({ id: 'edited', label: localize('com_ui_prompt_builder_edited'), text: draft });
    }
    return live.trim()
      ? [
          {
            id: 'current',
            label: localize('com_ui_prompt_builder_current_version'),
            text: live,
            current: true,
          },
          ...list,
        ]
      : list;
  };

  const modelNote = () => {
    const { provider, model } = getValues();
    const providerValue = typeof provider === 'string' ? provider : provider?.value;
    const own = providerValue === TEST_PROVIDER && !!model;
    const testModel = own ? (model as string) : FALLBACK_MODEL;
    const label = getModelLabel(startupConfig?.modelSpecs?.list, TEST_PROVIDER, testModel);
    const which = localize(
      own ? 'com_ui_prompt_builder_compare_model' : 'com_ui_prompt_builder_compare_model_fallback',
      { 0: label },
    );
    const docs = localize(
      savedAgentId()
        ? 'com_ui_prompt_builder_compare_docs'
        : 'com_ui_prompt_builder_compare_docs_new',
    );
    return { testModel, note: `${which} ${docs}` };
  };

  const primary: Record<
    1 | 2 | 3,
    { run: () => void; busy: Pending; idle: TranslationKeys; busyKey: TranslationKeys }
  > = {
    1: {
      run: toQuestions,
      busy: 'questions',
      idle: 'com_ui_prompt_builder_next',
      busyKey: 'com_ui_prompt_builder_asking_short',
    },
    2: {
      run: toDraft,
      busy: 'write',
      idle: 'com_ui_prompt_builder_write',
      busyKey: 'com_ui_prompt_builder_writing_short',
    },
    3: {
      run: useDraft,
      busy: null,
      idle: 'com_ui_prompt_builder_use',
      busyKey: 'com_ui_prompt_builder_use',
    },
  };
  const action = step < 4 ? primary[step as 1 | 2 | 3] : null;
  const actionBusy = action?.busy != null && pending === action.busy;
  const versions = comparing ? compareVersions() : [];
  const compare = comparing ? modelNote() : null;

  const renderStep = () => {
    if (step === 1) {
      return (
        <>
          <fieldset className="mb-4 min-w-0 border-0 p-0">
            <legend className={labelClass}>{localize('com_ui_prompt_builder_start_from')}</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(['improve', 'new'] as const).map((value) => (
                <label
                  key={value}
                  className={cn(
                    'flex cursor-pointer gap-2 rounded-lg border p-3 text-sm',
                    mode === value
                      ? 'border-border-heavy bg-surface-tertiary'
                      : 'border-border-light',
                  )}
                >
                  <input
                    type="radio"
                    name="pb-mode"
                    value={value}
                    checked={mode === value}
                    onChange={() => patch({ mode: value })}
                    aria-labelledby={`pb-mode-${value}`}
                    aria-describedby={`pb-mode-${value}-hint`}
                    className="mt-0.5"
                  />
                  <span>
                    <span id={`pb-mode-${value}`} className="block font-medium text-text-primary">
                      {localize(`com_ui_prompt_builder_${value}`)}
                    </span>
                    <span
                      id={`pb-mode-${value}-hint`}
                      className="block text-xs text-text-secondary"
                    >
                      {localize(`com_ui_prompt_builder_${value}_hint`)}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          {mode === 'improve' && (
            <div className="mb-4">
              <label htmlFor="pb-current" className={labelClass}>
                {localize('com_ui_prompt_builder_current')}
              </label>
              <p id="pb-current-hint" className={hintClass}>
                {localize('com_ui_prompt_builder_current_hint')}
              </p>
              <textarea
                id="pb-current"
                rows={4}
                value={work.current}
                onChange={(event) => patch({ current: event.target.value })}
                aria-describedby="pb-current-hint"
                className={cn(inputClass, 'resize-y')}
              />
            </div>
          )}
          <div className="mb-2">
            <label htmlFor="pb-request" className={labelClass}>
              {localize('com_ui_prompt_builder_request')}
              {requiredMark}
            </label>
            <p id="pb-request-hint" className={hintClass}>
              {localize('com_ui_prompt_builder_request_hint')}
            </p>
            <textarea
              id="pb-request"
              rows={4}
              required
              value={work.request}
              onChange={(event) => {
                setInvalid(null);
                patch({ request: event.target.value });
              }}
              {...fieldProps('request', 'pb-request-hint')}
              className={cn(inputClass, 'resize-y')}
            />
            {fieldError('request', 'com_ui_prompt_builder_request_error')}
          </div>
          <p className="text-xs text-text-secondary">
            {localize(
              savedAgentId()
                ? 'com_ui_prompt_builder_documents'
                : 'com_ui_prompt_builder_documents_new',
            )}
          </p>
        </>
      );
    }
    if (step === 2) {
      return (
        <>
          <p className="mb-3 text-sm text-text-secondary">
            {localize('com_ui_prompt_builder_questions_summary', { 0: work.documents })}
          </p>
          {questions.map((item, index) => {
            const pick = picks[index] ?? { choice: '', other: '' };
            const setPick = (next: Partial<Pick>) =>
              patch({
                picks: picks.map((entry, at) => (at === index ? { ...pick, ...next } : entry)),
              });
            const radio = (value: string, label: string) => (
              <label key={value} className="flex items-center gap-2 py-1 text-sm text-text-primary">
                <input
                  type="radio"
                  name={`pb-q${index}`}
                  value={value}
                  checked={pick.choice === value}
                  onChange={() => setPick({ choice: value })}
                />
                {label}
              </label>
            );
            return (
              <fieldset
                key={index}
                className="mb-3 min-w-0 rounded-lg border border-border-light px-3 pb-3 pt-1"
              >
                <legend className="px-1 text-sm font-semibold text-text-primary">
                  {item.question}
                </legend>
                {radio('', localize('com_ui_prompt_builder_decide'))}
                {item.options.map((option, at) => radio(String(at), option))}
                <div className="flex items-center gap-2 py-1">
                  <input
                    id={`pb-q${index}-other`}
                    type="radio"
                    name={`pb-q${index}`}
                    value="other"
                    checked={pick.choice === 'other'}
                    onChange={() => setPick({ choice: 'other' })}
                  />
                  <label
                    id={`pb-q${index}-other-label`}
                    htmlFor={`pb-q${index}-other`}
                    className="text-sm text-text-primary"
                  >
                    {localize('com_ui_prompt_builder_other')}
                  </label>
                  <input
                    type="text"
                    value={pick.other}
                    maxLength={300}
                    onChange={(event) => setPick({ choice: 'other', other: event.target.value })}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                      }
                    }}
                    aria-labelledby={`pb-q${index}-other-label`}
                    aria-describedby={`pb-q${index}-other-hint`}
                    className={cn(inputClass, 'h-8 py-1')}
                  />
                  <span id={`pb-q${index}-other-hint`} className="sr-only">
                    {localize('com_ui_prompt_builder_other_hint')}
                  </span>
                </div>
              </fieldset>
            );
          })}
        </>
      );
    }
    if (step === 3) {
      return (
        <>
          <p className="mb-3 text-sm text-text-secondary">
            {localize('com_ui_prompt_builder_draft_summary', {
              0: localize('com_ui_prompt_builder_draft_n', { 0: work.written }),
              1: work.documents,
            })}
          </p>
          <label htmlFor="pb-draft" className={labelClass}>
            {localize('com_ui_prompt_builder_draft')}
          </label>
          <p id="pb-draft-hint" className={hintClass}>
            {localize('com_ui_prompt_builder_draft_hint')}
          </p>
          <textarea
            id="pb-draft"
            rows={14}
            value={draft}
            onChange={(event) => {
              setInvalid(null);
              patch({ draft: event.target.value });
            }}
            {...fieldProps('draft', 'pb-draft-hint')}
            className={cn(inputClass, 'resize-y leading-relaxed')}
          />
          {fieldError('draft', 'com_ui_prompt_builder_draft_error')}
          {revising && (
            <fieldset
              id="pb-revise"
              className="border-border-input mt-3 min-w-0 rounded-lg border bg-surface-primary-alt p-3"
            >
              <legend className="px-1 text-sm font-semibold text-text-primary">
                {localize('com_ui_prompt_builder_again')}
              </legend>
              <label htmlFor="pb-changes" className={labelClass}>
                {localize('com_ui_prompt_builder_changes')}
                {requiredMark}
              </label>
              <p id="pb-changes-hint" className={hintClass}>
                {localize('com_ui_prompt_builder_changes_hint')}
              </p>
              <textarea
                id="pb-changes"
                rows={3}
                required
                value={work.changes}
                onChange={(event) => {
                  setInvalid(null);
                  patch({ changes: event.target.value });
                }}
                {...fieldProps('changes', 'pb-changes-hint')}
                className={cn(inputClass, 'resize-y')}
              />
              {fieldError('changes', 'com_ui_prompt_builder_changes_error')}
              <div className="mt-2 flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={cancelRewrite}>
                  {localize('com_ui_prompt_builder_cancel_rewrite')}
                </Button>
                <Button
                  type="button"
                  onClick={rewrite}
                  aria-disabled={pending === 'rewrite'}
                  aria-busy={pending === 'rewrite'}
                  className="aria-disabled:cursor-progress aria-disabled:opacity-70"
                >
                  {localize(
                    pending === 'rewrite'
                      ? 'com_ui_prompt_builder_rewriting_short'
                      : 'com_ui_prompt_builder_rewrite',
                  )}
                </Button>
              </div>
            </fieldset>
          )}
        </>
      );
    }
    return null;
  };

  const renderCompare = () => {
    if (!comparing || compare == null) {
      return null;
    }
    return (
      <div hidden={step !== 4}>
        {versions.length < 2 ? (
          <p className="text-sm text-text-secondary">
            {localize('com_ui_prompt_builder_one_version')}
          </p>
        ) : (
          <PromptCompare
            versions={versions}
            agentId={savedAgentId()}
            model={compare.testModel}
            modelNote={compare.note}
            starters={getValues('conversation_starters') ?? []}
            inputClass={inputClass}
            setStatus={setStatus}
            onUse={(version) => finish(version.current ? null : version.text)}
          />
        )}
      </div>
    );
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={openBuilder}
        className="border-border-input inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-xs font-medium text-text-primary transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring-primary"
      >
        <Sparkles className="size-3.5" aria-hidden="true" />
        {localize('com_ui_prompt_builder')}
      </button>
      <OGDialog open={open} onOpenChange={onOpenChange}>
        <OGDialogContent
          showCloseButton={false}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            headingRef.current?.focus();
          }}
          onCloseAutoFocus={afterClose}
          className={cn(
            'max-h-[90vh] w-11/12 overflow-y-auto p-6',
            step === 4 ? 'max-w-4xl' : 'max-w-2xl',
          )}
        >
          <div className="flex items-start justify-between gap-4">
            <OGDialogTitle className="text-xl font-semibold">
              {localize('com_ui_prompt_builder')}
            </OGDialogTitle>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label={localize('com_ui_prompt_builder_close')}
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-text-secondary hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring-primary"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
          <OGDialogDescription className="text-sm text-text-secondary">
            {localize('com_ui_prompt_builder_intro')}
          </OGDialogDescription>
          <ol aria-label={localize('com_ui_prompt_builder_progress')} className="mt-3 flex gap-2">
            {STEPS.map((item, index) => (
              <li
                key={item.label}
                aria-current={index + 1 === step ? 'step' : undefined}
                className={cn(
                  'flex-1 border-t-4 pt-1 text-xs',
                  index + 1 === step && 'border-border-heavy font-semibold text-text-primary',
                  index + 1 < step && 'border-border-medium text-text-secondary',
                  index + 1 > step && 'border-border-light text-text-secondary',
                )}
              >
                {`${index + 1} · ${localize(item.label)}`}
              </li>
            ))}
          </ol>
          <h3
            ref={headingRef}
            tabIndex={-1}
            className="mb-2 mt-4 text-base font-semibold text-text-primary focus:outline-none"
          >
            {localize('com_ui_prompt_builder_step', {
              0: step,
              1: localize(STEPS[step - 1].title),
            })}
          </h3>
          {renderStep()}
          {renderCompare()}
          <p role="status" className="mt-3 min-h-5 text-sm text-text-secondary">
            {status}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {step > 1 && (
              <Button type="button" variant="outline" onClick={back}>
                {localize('com_ui_back')}
              </Button>
            )}
            {step === 3 && (
              <Button
                ref={againRef}
                type="button"
                variant="outline"
                aria-expanded={revising}
                aria-controls={revising ? 'pb-revise' : undefined}
                onClick={() => (revising ? cancelRewrite() : patch({ revising: true }))}
              >
                <Sparkles className="mr-1 size-4" aria-hidden="true" />
                {localize('com_ui_prompt_builder_again')}
              </Button>
            )}
            <span className="flex-1" />
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {localize('com_ui_close')}
            </Button>
            {step === 3 && (
              <Button type="button" variant="outline" onClick={() => goTo(4)}>
                {localize('com_ui_prompt_builder_compare')}
              </Button>
            )}
            {action != null && (
              <Button
                type="button"
                onClick={action.run}
                aria-disabled={actionBusy}
                aria-busy={actionBusy}
                className="aria-disabled:cursor-progress aria-disabled:opacity-70"
              >
                {localize(actionBusy ? action.busyKey : action.idle)}
              </Button>
            )}
          </div>
        </OGDialogContent>
      </OGDialog>
    </>
  );
}
