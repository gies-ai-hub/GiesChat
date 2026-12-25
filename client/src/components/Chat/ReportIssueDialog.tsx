import { useEffect, useRef, useState } from 'react';
import { useRecoilValue } from 'recoil';
import { Bug, LoaderCircle } from 'lucide-react';
import { OGDialog, OGDialogContent, OGDialogHeader, OGDialogTitle } from '@librechat/client';
import { useSubmitIssueMutation } from '~/data-provider';
import { useLocalize, useAuthContext } from '~/hooks';
import { readSteps } from '~/utils/steps';
import { cn } from '~/utils';
import store from '~/store';

export default function ReportIssueDialog({ className }: { className?: string }) {
  const localize = useLocalize();
  const embed = useRecoilValue(store.embed);
  const { user } = useAuthContext();
  const notifyEmail = user?.provider !== 'guest' ? user?.email : undefined;
  const receivedRef = useRef<HTMLParagraphElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState('');
  /** Set when Submit is pressed with too short a description; cleared once it is long enough. */
  const [triedShort, setTriedShort] = useState(false);
  const [result, setResult] = useState<{
    reportId: string;
    diagnosis: string;
    confidence: string;
  } | null>(null);
  const [stepsSent, setStepsSent] = useState(0);
  const [notify, setNotify] = useState(false);
  const [notifiedTo, setNotifiedTo] = useState<string>();
  const submit = useSubmitIssueMutation();
  const resetSubmit = submit.reset;

  useEffect(() => {
    if (!open) {
      setDescription('');
      setTriedShort(false);
      setResult(null);
      setStepsSent(0);
      setNotify(false);
      setNotifiedTo(undefined);
      resetSubmit();
    }
  }, [open, resetSubmit]);

  useEffect(() => {
    if (result) {
      receivedRef.current?.focus();
    }
  }, [result]);

  const tooShort = description.trim().length < 10;
  const cannotSubmit = tooShort || submit.isLoading;
  const showTooShort = triedShort && tooShort;

  const handleSubmit = () => {
    if (tooShort && !submit.isLoading) {
      setTriedShort(true);
      descriptionRef.current?.focus();
      return;
    }
    if (cannotSubmit) {
      return;
    }
    const steps = readSteps();
    const sendNotify = notify && notifyEmail != null;
    submit.mutate(
      {
        description: description.trim(),
        route: window.location.pathname,
        userAgent: navigator.userAgent,
        occurredAt: new Date().toISOString(),
        embed: embed != null ? true : undefined,
        steps,
        notify: sendNotify || undefined,
      },
      {
        onSuccess: (data) => {
          setResult(data);
          setStepsSent(steps.length);
          setNotifiedTo(sendNotify ? notifyEmail : undefined);
        },
      },
    );
  };

  return (
    <>
      <button
        type="button"
        data-tour="report-issue"
        onClick={() => setOpen(true)}
        aria-label={localize('com_ui_report_issue')}
        title={localize('com_ui_report_issue')}
        className={cn(
          'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border-medium bg-surface-primary text-text-secondary transition-colors hover:border-[var(--illini-orange)] hover:text-[var(--illini-orange)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--illini-orange)]',
          className,
        )}
      >
        <Bug className="h-4 w-4" aria-hidden="true" />
      </button>
      <OGDialog open={open} onOpenChange={setOpen}>
        <OGDialogContent className="w-11/12 max-w-lg" aria-describedby={undefined}>
          <OGDialogHeader>
            <OGDialogTitle>{localize('com_ui_report_issue')}</OGDialogTitle>
          </OGDialogHeader>
          {result ? (
            <div className="space-y-4 text-sm text-text-primary">
              <div className="rounded-xl border border-green-500/30 bg-green-500/10 p-4">
                <p ref={receivedRef} tabIndex={-1} className="font-semibold outline-none">
                  {localize('com_ui_report_received')}
                </p>
                <p className="mt-1 text-text-secondary">
                  {localize('com_ui_report_reference', { reportId: result.reportId })}
                </p>
                {stepsSent > 0 && (
                  <p className="mt-1 text-text-secondary">
                    {localize('com_ui_report_steps_sent', { count: stepsSent })}
                  </p>
                )}
                {notifiedTo && (
                  <p className="mt-1 break-words text-text-secondary">
                    {localize('com_ui_report_notify_sent', { email: notifiedTo })}
                  </p>
                )}
              </div>
              <div>
                <p className="font-semibold">
                  {localize('com_ui_report_diagnosis', { confidence: result.confidence })}
                </p>
                <p className="mt-1 text-text-secondary">{result.diagnosis}</p>
              </div>
              <p className="text-xs text-text-tertiary">{localize('com_ui_report_privacy_note')}</p>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="w-full rounded-xl bg-[var(--illini-blue)] px-4 py-2 font-semibold text-white hover:opacity-90"
              >
                {localize('com_ui_done')}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="issue-description"
                  className="text-sm font-semibold text-text-primary"
                >
                  {localize('com_ui_report_what_happened')}
                </label>
                <textarea
                  ref={descriptionRef}
                  id="issue-description"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  maxLength={2000}
                  rows={6}
                  placeholder={localize('com_ui_report_placeholder')}
                  aria-invalid={showTooShort || undefined}
                  aria-describedby={
                    showTooShort
                      ? 'issue-description-error issue-description-hint'
                      : 'issue-description-hint'
                  }
                  className="mt-2 w-full resize-y rounded-xl border border-border-medium bg-surface-primary p-3 text-sm text-text-primary outline-none placeholder:text-text-tertiary focus:border-[var(--illini-orange)] focus:ring-1 focus:ring-[var(--illini-orange)]"
                />
                {showTooShort && (
                  <p
                    id="issue-description-error"
                    className="mt-1 text-xs font-semibold text-red-700 dark:text-red-400"
                  >
                    {localize('com_ui_report_too_short')}
                  </p>
                )}
                <div className="mt-1 flex justify-between gap-3 text-xs text-text-tertiary">
                  <span id="issue-description-hint">
                    {localize('com_ui_report_min_length')} {localize('com_ui_report_activity_note')}
                  </span>
                  <span>{description.length}/2000</span>
                </div>
              </div>
              {notifyEmail && (
                <div className="rounded-xl border border-border-medium px-3 py-2">
                  <div className="flex items-center gap-2">
                    <input
                      id="issue-notify"
                      type="checkbox"
                      checked={notify}
                      onChange={(event) => setNotify(event.target.checked)}
                      aria-describedby="issue-notify-hint"
                      className="size-4 shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--illini-orange)] focus-visible:ring-offset-2"
                    />
                    <label
                      htmlFor="issue-notify"
                      className="cursor-pointer py-1 text-sm font-semibold text-text-primary"
                    >
                      {localize('com_ui_report_notify_label')}
                    </label>
                  </div>
                  <p
                    id="issue-notify-hint"
                    className="ml-6 break-words text-xs text-text-secondary"
                  >
                    {localize('com_ui_report_notify_hint', { email: notifyEmail })}
                  </p>
                </div>
              )}
              {submit.isError && (
                <p
                  role="alert"
                  className="rounded-lg bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-400"
                >
                  {localize('com_ui_report_error')}
                </p>
              )}
              <button
                type="button"
                aria-disabled={cannotSubmit}
                aria-busy={submit.isLoading}
                onClick={handleSubmit}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-surface-submit px-4 py-2 font-semibold text-white transition-colors hover:bg-surface-submit-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
              >
                {submit.isLoading && (
                  <>
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                    <span className="sr-only">{localize('com_ui_submitting')}</span>
                  </>
                )}
                {localize('com_ui_report_submit')}
              </button>
            </div>
          )}
        </OGDialogContent>
      </OGDialog>
    </>
  );
}
