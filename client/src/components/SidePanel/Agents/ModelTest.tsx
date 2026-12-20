import { useRef, useMemo, useState, useEffect } from 'react';
import { Scale, Sparkles, X } from 'lucide-react';
import { alternateName, isEphemeralAgentId } from 'librechat-data-provider';
import { Button, Spinner, OGDialog, OGDialogTitle, OGDialogContent } from '@librechat/client';
import type { TModelSpec, AdminModelTestAnswer } from 'librechat-data-provider';
import type { RefObject } from 'react';
import type { TranslationKeys } from '~/hooks/useLocalize';
import { useRunAdminModelTestMutation, useSuggestAdminQuestionsMutation } from '~/data-provider';
import { getModelLabel } from './ModelCards';
import { useLocalize } from '~/hooks';

/** Must match `MODEL_TEST_MAX_QUESTIONS` on the server. */
const MAX_QUESTIONS = 5;
const QUESTION_MAX = 500;
/** What the server assumes for an answer that names no provider. */
const DEFAULT_PROVIDER = 'Azure OpenAI';
const PROBLEM_ID = 'model-test-problem';
const HINT_ID = 'model-test-questions-hint';

export type TestModelOption = { provider: string; model: string };

type ModelTestProps = {
  /** Every model either side may run, in the order the pickers list them. */
  options: TestModelOption[];
  specs?: TModelSpec[];
  current: TestModelOption;
  agentId: string;
  instructions: string;
  onUse: (option: TestModelOption) => void;
};

type Row = { id: number; text: string };
type Problem = { message: string; field: 'model' | 'questions' };

const keyOf = (option: TestModelOption) => `${option.provider}|${option.model}`;
const isBlank = (row: Row) => row.text.trim() === '';
const errorText = 'text-red-600 dark:text-red-400';

export default function ModelTest({
  options,
  specs,
  current,
  agentId,
  instructions,
  onUse,
}: ModelTestProps) {
  const localize = useLocalize();
  const run = useRunAdminModelTestMutation();
  const draft = useSuggestAdminQuestionsMutation();
  const [open, setOpen] = useState(false);
  const [sideA, setSideA] = useState('');
  const [sideB, setSideB] = useState('');
  const [rows, setRows] = useState<Row[]>(() => [{ id: 0, text: '' }]);
  const [drafted, setDrafted] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const nextId = useRef(1);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const pendingFocus = useRef<number | 'add' | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const modelBRef = useRef<HTMLSelectElement>(null);

  const saved = agentId !== '' && !isEphemeralAgentId(agentId);
  const label = (option: TestModelOption) => getModelLabel(specs, option.provider, option.model);
  const byKey = useMemo(() => new Map(options.map((option) => [keyOf(option), option])), [options]);
  const groups = useMemo(() => {
    const grouped = new Map<string, TestModelOption[]>();
    for (const option of options) {
      grouped.set(option.provider, [...(grouped.get(option.provider) ?? []), option]);
    }
    return [...grouped.entries()];
  }, [options]);

  useEffect(() => {
    const target = pendingFocus.current;
    if (target == null) {
      return;
    }
    pendingFocus.current = null;
    if (target === 'add') {
      addRef.current?.focus();
      return;
    }
    document.getElementById(`model-test-question-${target}`)?.focus();
  }, [rows]);

  const makeRows = (texts: string[]) => texts.map((text) => ({ id: nextId.current++, text }));

  /** `replace` is the button; the automatic draft never overwrites what someone typed meanwhile. */
  const requestDraft = (replace: boolean) => {
    if (draft.isLoading) {
      return;
    }
    draft.mutate(
      { agent_id: saved ? agentId : undefined, instructions, purpose: 'test' },
      {
        onSuccess: ({ questions }) => {
          if (questions.length === 0 || (!replace && !rowsRef.current.every(isBlank))) {
            return;
          }
          setRows(makeRows(questions));
          setDrafted(true);
          setProblem(null);
        },
      },
    );
  };

  const openDialog = () => {
    const keys = options.map(keyOf);
    const currentKey = keyOf(current);
    const first = byKey.has(currentKey) ? currentKey : (keys[0] ?? '');
    setSideA(first);
    setSideB(keys.find((key) => key !== first) ?? '');
    setProblem(null);
    run.reset();
    setOpen(true);
    if ((saved || instructions.trim() !== '') && rows.every(isBlank)) {
      requestDraft(false);
    }
  };

  const start = () => {
    if (run.isLoading) {
      return;
    }
    const a = byKey.get(sideA);
    const b = byKey.get(sideB);
    const asked = rows.map((row) => row.text.trim()).filter(Boolean);
    if (a == null || b == null || sideA === sideB) {
      setProblem({ message: localize('com_ui_model_test_same'), field: 'model' });
      modelBRef.current?.focus();
      return;
    }
    if (asked.length === 0) {
      setProblem({ message: localize('com_ui_model_test_no_questions'), field: 'questions' });
      document.getElementById(`model-test-question-${rows[0]?.id}`)?.focus();
      return;
    }
    setProblem(null);
    run.mutate({
      agent_id: saved ? agentId : undefined,
      instructions,
      models: [a.model, b.model],
      providers: [a.provider, b.provider],
      questions: asked,
    });
  };

  const addRow = () => {
    if (rows.length >= MAX_QUESTIONS) {
      return;
    }
    const [row] = makeRows(['']);
    pendingFocus.current = row.id;
    setRows([...rows, row]);
  };

  const removeRow = (index: number) => {
    const next = rows[index + 1] ?? rows[index - 1];
    pendingFocus.current = next?.id ?? 'add';
    setRows(rows.filter((_, at) => at !== index));
  };

  const use = (answer: AdminModelTestAnswer) => {
    onUse({ provider: answer.provider ?? DEFAULT_PROVIDER, model: answer.model });
    setOpen(false);
  };

  const answerLabel = (answer: AdminModelTestAnswer) =>
    label({ provider: answer.provider ?? DEFAULT_PROVIDER, model: answer.model });

  const renderAnswer = (answer: AdminModelTestAnswer | undefined) => (
    <div className="whitespace-pre-wrap rounded-lg border border-border-light p-2 text-sm text-text-primary">
      {answer?.error != null ? (
        <span className={errorText}>{answer.error}</span>
      ) : (
        (answer?.text ?? '')
      )}
      {answer != null && (
        <span className="mt-1 block text-xs text-text-secondary">
          {localize('com_ui_model_test_time', {
            model: answerLabel(answer),
            seconds: (answer.ms / 1000).toFixed(1),
          })}
        </span>
      )}
    </div>
  );

  const modelInvalid = problem?.field === 'model';
  const pickers: {
    id: string;
    key: TranslationKeys;
    value: string;
    set: (key: string) => void;
    ref?: RefObject<HTMLSelectElement>;
  }[] = [
    { id: 'model-test-a', key: 'com_ui_model_test_a', value: sideA, set: setSideA },
    { id: 'model-test-b', key: 'com_ui_model_test_b', value: sideB, set: setSideB, ref: modelBRef },
  ];
  const selectClass =
    'w-full rounded-lg border border-border-light bg-surface-primary px-2 py-1.5 text-sm text-text-primary';
  const results = run.data?.results ?? [];
  let runKey: TranslationKeys =
    results.length > 0 ? 'com_ui_model_test_again' : 'com_ui_model_test_run';
  if (run.isLoading) {
    runKey = 'com_ui_model_test_running';
  }
  let status = '';
  if (run.isLoading) {
    status = localize('com_ui_model_test_progress');
  } else if (run.isSuccess) {
    const answers = results.flatMap((result) => result.answers);
    const failed = answers.filter((answer) => answer.error != null).length;
    status = localize(
      results.length === 1 ? 'com_ui_model_test_ready_one' : 'com_ui_model_test_ready_other',
      { count: results.length },
    );
    if (failed > 0) {
      status += ` ${localize('com_ui_model_test_failed', { failed, total: answers.length })}`;
    }
  }
  let hint = '';
  if (draft.isLoading) {
    hint = localize('com_ui_model_test_drafting');
  } else if (draft.isError) {
    hint = localize('com_ui_model_test_draft_error');
  } else if (drafted) {
    hint = localize('com_ui_model_test_drafted');
  }
  const atLimit = rows.length >= MAX_QUESTIONS;

  return (
    <>
      <Button ref={triggerRef} type="button" size="sm" variant="outline" onClick={openDialog}>
        <Scale className="mr-1 size-4" aria-hidden="true" />
        {localize('com_ui_model_test')}
      </Button>
      <OGDialog open={open} onOpenChange={setOpen}>
        <OGDialogContent
          className="max-h-[90vh] w-11/12 max-w-4xl overflow-y-auto"
          onCloseAutoFocus={(event: Event) => {
            /** Inside the Edit dialog the generic opener restore loses to its focus trap. */
            event.preventDefault();
            triggerRef.current?.focus();
          }}
        >
          <OGDialogTitle>{localize('com_ui_model_test')}</OGDialogTitle>
          <p className="text-sm text-text-secondary">
            {localize(saved ? 'com_ui_model_test_intro' : 'com_ui_model_test_intro_new')}
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {pickers.map((picker) => (
              <label key={picker.id} htmlFor={picker.id} className="text-sm text-text-secondary">
                {localize(picker.key)}
                <select
                  id={picker.id}
                  ref={picker.ref}
                  value={picker.value}
                  aria-invalid={picker.ref != null && modelInvalid ? true : undefined}
                  aria-describedby={picker.ref != null && modelInvalid ? PROBLEM_ID : undefined}
                  onChange={(event) => picker.set(event.target.value)}
                  className={selectClass}
                >
                  {groups.map(([provider, models]) => (
                    <optgroup key={provider} label={alternateName[provider] ?? provider}>
                      {models.map((option) => (
                        <option key={keyOf(option)} value={keyOf(option)}>
                          {label(option)}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <fieldset className="mt-3 min-w-0" aria-describedby={HINT_ID}>
            <legend className="float-left pt-1.5 text-sm font-medium text-text-primary">
              {localize('com_ui_model_test_questions', { max: MAX_QUESTIONS })}
            </legend>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => requestDraft(true)}
                aria-disabled={draft.isLoading}
                className="aria-disabled:opacity-50"
              >
                <Sparkles className="mr-1 size-4" aria-hidden="true" />
                {localize('com_ui_model_test_draft')}
              </Button>
              <Button
                ref={addRef}
                type="button"
                size="sm"
                variant="outline"
                onClick={addRow}
                aria-disabled={atLimit}
                className="aria-disabled:opacity-50"
              >
                {localize('com_ui_model_test_add')}
              </Button>
            </div>
            <p
              id={HINT_ID}
              role="status"
              className={`clear-both mt-1 text-sm ${draft.isError ? errorText : 'text-text-secondary'}`}
            >
              {draft.isLoading && (
                <Spinner className="mr-1 inline size-3.5 motion-reduce:!animate-none" />
              )}
              {hint}
            </p>
            <div className="mt-2 flex flex-col gap-2">
              {rows.map((row, index) => {
                const invalid = index === 0 && problem?.field === 'questions';
                return (
                  <div key={row.id} className="flex gap-2">
                    <input
                      id={`model-test-question-${row.id}`}
                      type="text"
                      value={row.text}
                      maxLength={QUESTION_MAX}
                      aria-label={localize('com_ui_model_test_question', { n: index + 1 })}
                      aria-invalid={invalid ? true : undefined}
                      aria-describedby={invalid ? PROBLEM_ID : undefined}
                      placeholder={localize('com_ui_model_test_placeholder')}
                      onChange={(event) =>
                        setRows((current) =>
                          current.map((entry) =>
                            entry.id === row.id ? { ...entry, text: event.target.value } : entry,
                          ),
                        )
                      }
                      className="w-full rounded-lg border border-border-light bg-surface-primary px-3 py-2 text-sm text-text-primary"
                    />
                    {rows.length > 1 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={localize('com_ui_model_test_remove', { n: index + 1 })}
                        onClick={() => removeRow(index)}
                      >
                        <X className="size-4" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </fieldset>
          {problem != null && (
            <p id={PROBLEM_ID} role="alert" className={`mt-2 text-sm ${errorText}`}>
              {problem.message}
            </p>
          )}
          {run.isError && (
            <p role="alert" className={`mt-2 text-sm ${errorText}`}>
              {localize('com_ui_model_test_error')}
            </p>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <p
              role="status"
              className="mr-auto flex items-center gap-2 text-sm text-text-secondary"
            >
              {run.isLoading && (
                <Spinner className="size-3.5 shrink-0 motion-reduce:!animate-none" />
              )}
              {status}
            </p>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {localize('com_ui_close')}
            </Button>
            <Button
              type="button"
              onClick={start}
              disabled={options.length < 2}
              aria-disabled={run.isLoading}
              className="aria-disabled:opacity-50"
            >
              {localize(runKey)}
            </Button>
          </div>
          {results.length > 0 && (
            <section aria-label={localize('com_ui_model_test_results')} className="mt-4">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {results.map((result, index) => (
                  <div key={index} className="contents">
                    <p className="text-sm font-semibold text-text-primary sm:col-span-2">
                      {`${index + 1}. ${result.question}`}
                    </p>
                    {renderAnswer(result.answers[0])}
                    {renderAnswer(result.answers[1])}
                  </div>
                ))}
              </div>
              <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(results[0]?.answers ?? []).map((answer, side) => (
                  <Button key={side} type="button" onClick={() => use(answer)}>
                    {localize('com_ui_model_test_use', { model: answerLabel(answer) })}
                  </Button>
                ))}
              </div>
              <p className="mt-2 text-xs text-text-secondary">
                {localize('com_ui_model_test_use_hint')}
              </p>
            </section>
          )}
        </OGDialogContent>
      </OGDialog>
    </>
  );
}
