import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@librechat/client';
import type { AdminModelTestAnswer } from 'librechat-data-provider';
import { useRunAdminModelTestMutation } from '~/data-provider';
import { useLocalize } from '~/hooks';
import { cn } from '~/utils';

/** Must match `MODEL_TEST_MAX_QUESTIONS` on the server. */
const MAX_QUESTIONS = 5;
const QUESTION_MAX = 500;
const SIDES = ['A', 'B'] as const;

export type PromptVersion = {
  id: string;
  label: string;
  text: string;
  /** The instructions the agent has now; using it changes nothing. */
  current?: boolean;
};

type Row = { id: number; text: string };

type PromptCompareProps = {
  versions: PromptVersion[];
  agentId?: string;
  model: string;
  /** One sentence naming the model both sides answer on. */
  modelNote: string;
  starters: string[];
  inputClass: string;
  setStatus: (message: string) => void;
  onUse: (version: PromptVersion) => void;
};

/**
 * Step 4 of the prompt builder: the same questions to two versions of the instructions, on
 * one model, through the Test models request. Nothing is saved and no chat is created.
 */
export default function PromptCompare({
  versions,
  agentId,
  model,
  modelNote,
  starters,
  inputClass,
  setStatus,
  onUse,
}: PromptCompareProps) {
  const localize = useLocalize();
  const run = useRunAdminModelTestMutation();
  const nextId = useRef(0);
  const focusId = useRef<string | null>(null);
  const [picked, setPicked] = useState<[string, string]>([
    versions[0]?.id ?? '',
    versions[versions.length - 1]?.id ?? '',
  ]);
  const [rows, setRows] = useState<Row[]>(() => {
    const seed = starters.filter((text) => text.trim()).slice(0, MAX_QUESTIONS);
    return (seed.length > 0 ? seed : ['']).map((text) => ({ id: nextId.current++, text }));
  });
  const [missing, setMissing] = useState(false);
  /** The versions the shown answers came from, so changing a picker can't relabel them. */
  const [ran, setRan] = useState<PromptVersion[]>([]);

  useEffect(() => {
    if (focusId.current != null) {
      document.getElementById(focusId.current)?.focus();
      focusId.current = null;
    }
  }, [rows]);

  /** A new draft becomes version B, so the newest is one click from a run. */
  const newest = versions[versions.length - 1]?.id ?? '';
  useEffect(() => {
    setPicked(([a, b]) => (newest === a || newest === b ? [a, b] : [a, newest]));
  }, [newest]);

  const byId = (id: string) => versions.find((version) => version.id === id);
  const sides = picked.map(byId);

  /** Picking the other side's version swaps them, so the two can never match. */
  const pick = (side: 0 | 1, id: string) =>
    setPicked((current) => {
      const next: [string, string] = [...current];
      if (current[1 - side] === id) {
        next[1 - side] = current[side];
      }
      next[side] = id;
      return next;
    });

  const add = () => {
    if (rows.length >= MAX_QUESTIONS) {
      return;
    }
    const id = nextId.current++;
    focusId.current = `pb-test-q-${id}`;
    setRows((current) => [...current, { id, text: '' }]);
  };

  const remove = (index: number) => {
    const remaining = rows.filter((_, at) => at !== index);
    const neighbour = remaining[index] ?? remaining[index - 1];
    focusId.current =
      remaining.length > 1 && neighbour != null ? `pb-test-remove-${neighbour.id}` : 'pb-test-add';
    setRows(remaining);
    setStatus(localize('com_ui_prompt_builder_removed', { 0: index + 1 }));
  };

  const start = () => {
    const [a, b] = sides;
    if (run.isLoading || a == null || b == null) {
      return;
    }
    const questions = rows.map((row) => row.text.trim()).filter(Boolean);
    if (questions.length === 0) {
      setMissing(true);
      document.getElementById(`pb-test-q-${rows[0]?.id}`)?.focus();
      return;
    }
    setMissing(false);
    setRan([a, b]);
    setStatus(localize('com_ui_prompt_builder_running_status'));
    run.mutate(
      {
        agent_id: agentId,
        instructions: '',
        models: [model, model],
        prompts: [a.text, b.text],
        questions,
      },
      {
        onSuccess: ({ results }) => {
          const answers = results.flatMap((result) => result.answers);
          const failed = answers.filter((answer) => answer.error != null).length;
          let message = localize(
            results.length === 1 ? 'com_ui_model_test_ready_one' : 'com_ui_model_test_ready_other',
            { count: results.length },
          );
          if (failed > 0) {
            message += ` ${localize('com_ui_model_test_failed', { failed, total: answers.length })}`;
          }
          setStatus(`${message} ${localize('com_ui_prompt_builder_results_below')}`);
        },
        onError: () => setStatus(localize('com_ui_prompt_builder_error')),
      },
    );
  };

  const results = run.data?.results ?? [];
  const sideLabel = (side: number) =>
    localize('com_ui_prompt_builder_side', { 0: SIDES[side], 1: ran[side]?.label ?? '' });

  const renderAnswer = (answer: AdminModelTestAnswer | undefined, side: number) => (
    <div className="whitespace-pre-wrap rounded-lg border border-border-light p-2 text-sm text-text-primary">
      <span className="mb-1 block text-xs font-semibold text-text-secondary">
        {sideLabel(side)}
      </span>
      {answer?.error != null ? (
        <span className="text-text-destructive">{answer.error}</span>
      ) : (
        (answer?.text ?? '')
      )}
      {answer != null && (
        <span className="mt-1 block text-xs text-text-secondary">
          {localize('com_ui_model_test_time', {
            model: answer.model,
            seconds: (answer.ms / 1000).toFixed(1),
          })}
        </span>
      )}
    </div>
  );

  return (
    <div>
      <p className="mb-3 text-sm text-text-secondary">
        {`${localize('com_ui_prompt_builder_compare_intro')} ${modelNote}`}
      </p>
      <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {SIDES.map((letter, side) => (
          <label
            key={letter}
            htmlFor={`pb-version-${letter}`}
            className="text-sm font-medium text-text-primary"
          >
            {localize('com_ui_prompt_builder_version', { 0: letter })}
            <select
              id={`pb-version-${letter}`}
              value={picked[side]}
              onChange={(event) => pick(side as 0 | 1, event.target.value)}
              className={cn(inputClass, 'mt-1 h-9 font-normal')}
            >
              {versions.map((version) => (
                <option key={version.id} value={version.id}>
                  {version.label}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <fieldset className="mb-2 min-w-0 border-0 p-0" aria-describedby="pb-test-hint">
        <legend className="mb-1 text-sm font-medium text-text-primary">
          {localize('com_ui_prompt_builder_test_questions', { 0: MAX_QUESTIONS })}
        </legend>
        <p id="pb-test-hint" className="mb-2 text-xs text-text-secondary">
          {localize('com_ui_prompt_builder_test_hint')}
        </p>
        <div className="flex flex-col gap-2">
          {rows.map((row, index) => (
            <div key={row.id}>
              <label
                htmlFor={`pb-test-q-${row.id}`}
                className="mb-1 block text-xs text-text-secondary"
              >
                {localize('com_ui_model_test_question', { n: index + 1 })}
              </label>
              <div className="flex gap-2">
                <input
                  id={`pb-test-q-${row.id}`}
                  type="text"
                  value={row.text}
                  maxLength={QUESTION_MAX}
                  aria-invalid={missing && index === 0 ? true : undefined}
                  aria-describedby={missing && index === 0 ? 'pb-test-error' : undefined}
                  onChange={(event) => {
                    const text = event.target.value;
                    setMissing(false);
                    setRows((current) =>
                      current.map((entry) => (entry.id === row.id ? { ...entry, text } : entry)),
                    );
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                    }
                  }}
                  className={cn(inputClass, 'h-9')}
                />
                {rows.length > 1 && (
                  <Button
                    id={`pb-test-remove-${row.id}`}
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={localize('com_ui_model_test_remove', { n: index + 1 })}
                    onClick={() => remove(index)}
                  >
                    <X className="size-4" aria-hidden="true" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
        {missing && (
          <p id="pb-test-error" className="mt-1 text-sm text-text-destructive">
            {localize('com_ui_prompt_builder_test_error')}
          </p>
        )}
      </fieldset>
      <div className="mt-2 flex flex-wrap justify-between gap-2">
        <Button
          id="pb-test-add"
          type="button"
          size="sm"
          variant="outline"
          aria-disabled={rows.length >= MAX_QUESTIONS}
          onClick={add}
          className="aria-disabled:opacity-50"
        >
          {localize('com_ui_model_test_add')}
        </Button>
        <Button
          type="button"
          onClick={start}
          aria-disabled={run.isLoading}
          aria-busy={run.isLoading}
          className="aria-disabled:cursor-progress aria-disabled:opacity-70"
        >
          {localize(run.isLoading ? 'com_ui_prompt_builder_running' : 'com_ui_prompt_builder_run')}
        </Button>
      </div>
      {results.length > 0 && (
        <section aria-labelledby="pb-results-heading" className="mt-4">
          <h4 id="pb-results-heading" className="mb-2 text-sm font-semibold text-text-primary">
            {localize('com_ui_prompt_builder_results')}
          </h4>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {results.map((result, index) => (
              <div key={index} className="contents">
                <p className="mt-1 text-sm font-semibold text-text-primary sm:col-span-2">
                  {`${index + 1}. ${result.question}`}
                </p>
                {renderAnswer(result.answers[0], 0)}
                {renderAnswer(result.answers[1], 1)}
              </div>
            ))}
          </div>
          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {ran.map((version, side) => (
              <Button
                key={SIDES[side]}
                type="button"
                variant={version.current ? 'outline' : 'default'}
                onClick={() => onUse(version)}
              >
                {version.current
                  ? localize('com_ui_prompt_builder_keep')
                  : localize('com_ui_prompt_builder_use_version', { 0: version.label })}
              </Button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
