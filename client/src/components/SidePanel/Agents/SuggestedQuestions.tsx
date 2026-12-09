import { useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useController, useFormContext } from 'react-hook-form';
import { Constants, isEphemeralAgentId } from 'librechat-data-provider';
import type { AgentForm } from '~/common';
import { useSuggestAdminQuestionsMutation } from '~/data-provider';
import { useLocalize } from '~/hooks';

const QUESTION_MAX_LENGTH = 64;
const QUESTION_SLOTS = Number(Constants.MAX_CONVO_STARTERS);
const inputClass =
  'h-9 w-full rounded-lg border border-border-input bg-transparent px-3 text-sm text-text-primary placeholder:text-text-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring-primary';

const toBoxes = (values: string[] | undefined) =>
  Array.from({ length: QUESTION_SLOTS }, (_, i) => values?.[i] ?? '');

/** Trailing blanks dropped so clearing a box you just typed in leaves the form clean. */
const fromBoxes = (boxes: string[]) => {
  const next = [...boxes];
  while (next.length > 0 && next[next.length - 1] === '') {
    next.pop();
  }
  return next;
};

const statusOf = (error: unknown) =>
  (error as { response?: { status?: number } })?.response?.status;

/**
 * Four labelled boxes, plus a button that drafts them from the instructions and the
 * agent's saved documents. Drafting only fills the form; Save is the only write.
 */
export default function SuggestedQuestions({ labelClass }: { labelClass: string }) {
  const localize = useLocalize();
  const { control, getValues } = useFormContext<AgentForm>();
  const { field } = useController({ control, name: 'conversation_starters' });
  const suggest = useSuggestAdminQuestionsMutation();
  const generateRef = useRef<HTMLButtonElement>(null);
  const [previous, setPrevious] = useState<string[] | null>(null);
  const [status, setStatus] = useState('');
  const boxes = toBoxes(field.value);

  const setBox = (index: number, value: string) => {
    const next = [...boxes];
    next[index] = value;
    field.onChange(fromBoxes(next));
  };

  const generate = () => {
    if (suggest.isLoading) {
      return;
    }
    const { id, instructions, name, description } = getValues();
    setStatus('');
    suggest.mutate(
      {
        agent_id: id && !isEphemeralAgentId(id) ? id : undefined,
        instructions: instructions ?? '',
        name: name ?? '',
        description: description ?? '',
      },
      {
        onSuccess: ({ questions, documents }) => {
          setPrevious(fromBoxes(boxes));
          field.onChange(questions);
          setStatus(
            documents > 0
              ? localize('com_ui_suggested_questions_generated_docs', {
                  0: questions.length,
                  1: documents,
                })
              : localize('com_ui_suggested_questions_generated', { 0: questions.length }),
          );
        },
        onError: (error) =>
          setStatus(
            localize(
              statusOf(error) === 400
                ? 'com_ui_suggested_questions_need_input'
                : 'com_ui_suggested_questions_error',
            ),
          ),
      },
    );
  };

  const undo = () => {
    generateRef.current?.focus();
    field.onChange(previous ?? []);
    setPrevious(null);
    setStatus(localize('com_ui_suggested_questions_restored'));
  };

  const generateLabel = suggest.isLoading
    ? localize('com_ui_suggested_questions_generating')
    : localize(
        suggest.isSuccess
          ? 'com_ui_suggested_questions_generate_again'
          : 'com_ui_suggested_questions_generate',
      );

  return (
    <fieldset className="mb-3 min-w-0 border-0 p-0" aria-describedby="suggested-questions-hint">
      <legend className={labelClass}>{localize('com_ui_suggested_questions')}</legend>
      <p id="suggested-questions-hint" className="mb-2 text-xs text-text-secondary">
        {localize('com_ui_suggested_questions_hint')}
      </p>
      <div className="mb-1 flex items-center gap-2">
        <button
          ref={generateRef}
          type="button"
          onClick={generate}
          aria-disabled={suggest.isLoading}
          aria-busy={suggest.isLoading}
          className="border-border-input inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm text-text-primary hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring-primary aria-disabled:cursor-progress aria-disabled:opacity-70"
        >
          <Sparkles className="size-4" aria-hidden="true" />
          {generateLabel}
        </button>
        {previous != null && (
          <button
            type="button"
            onClick={undo}
            className="rounded px-2 py-1.5 text-sm text-text-primary underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring-primary"
          >
            {localize('com_ui_undo')}
          </button>
        )}
      </div>
      <p role="status" className="mb-2 min-h-4 text-xs text-text-secondary">
        {status}
      </p>
      <div className="grid gap-2">
        {boxes.map((value, index) => (
          <div key={index}>
            <label
              htmlFor={`suggested-question-${index}`}
              className="mb-1 block text-xs text-text-secondary"
            >
              {localize('com_ui_suggested_question_n', { 0: index + 1 })}
            </label>
            <input
              id={`suggested-question-${index}`}
              type="text"
              value={value}
              maxLength={QUESTION_MAX_LENGTH}
              placeholder={
                index === 0
                  ? localize('com_ui_suggested_questions_placeholder')
                  : localize('com_ui_optional')
              }
              onChange={(event) => setBox(index, event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                }
              }}
              className={inputClass}
            />
          </div>
        ))}
      </div>
    </fieldset>
  );
}
