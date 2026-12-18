import { useRef, useState } from 'react';
import { useRecoilValue } from 'recoil';
import { FlaskConical } from 'lucide-react';
import {
  Button,
  OGDialog,
  OGDialogTitle,
  OGDialogContent,
  OGDialogDescription,
} from '@librechat/client';
import type { FormEvent } from 'react';
import type { AdminTester } from 'librechat-data-provider';
import {
  useAdminTestersQuery,
  useAddAdminTesterMutation,
  useRemoveAdminTesterMutation,
} from '~/data-provider';
import { getResponseStatus } from '~/utils/errors';
import { ILLINOIS_EMAIL } from '~/utils/email';
import { useLocalize } from '~/hooks';
import store from '~/store';

const EMAIL_ID = 'admin-testers-email';
const HINT_ID = 'admin-testers-hint';
const ERROR_ID = 'admin-testers-error';
const LIST_ID = 'admin-testers-list';

/** Admin tab only: who holds `test:features`, with add-by-email and remove. */
export default function Testers() {
  const localize = useLocalize();
  const user = useRecoilValue(store.user);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  /** About the email field: drives `aria-invalid`. */
  const [emailError, setEmailError] = useState('');
  /** A request that failed for reasons the field can't fix (a Remove, or a server error). */
  const [actionError, setActionError] = useState('');
  const [status, setStatus] = useState('');
  /** Remounts the field's alert, so the same message twice is still announced. */
  const [attempt, setAttempt] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const { data, isLoading, isError } = useAdminTestersQuery({ enabled: open });
  const add = useAddAdminTesterMutation();
  const remove = useRemoveAdminTesterMutation();
  const testers = data?.testers ?? [];

  const clearMessages = () => {
    setEmailError('');
    setActionError('');
    setStatus('');
  };

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    setEmail('');
    clearMessages();
  };

  const failField = (message: string) => {
    setEmailError(message);
    setAttempt((count) => count + 1);
    inputRef.current?.focus();
  };

  const handleAdd = (event: FormEvent) => {
    event.preventDefault();
    if (add.isLoading) {
      return;
    }
    clearMessages();
    const address = email.trim().toLowerCase();
    if (!ILLINOIS_EMAIL.test(address)) {
      return failField(localize('com_ui_admin_testers_invalid'));
    }
    if (testers.some((tester) => tester.email === address)) {
      return failField(localize('com_ui_admin_testers_already', { email: address }));
    }
    add.mutate(address, {
      onSuccess: ({ tester }) => {
        setEmail('');
        setStatus(localize('com_ui_admin_testers_added', { name: tester.name }));
        inputRef.current?.focus();
      },
      onError: (err) => {
        const code = getResponseStatus(err);
        if (code === 404) {
          return failField(localize('com_ui_admin_testers_no_account', { email: address }));
        }
        if (code === 400) {
          return failField(localize('com_ui_admin_testers_invalid'));
        }
        setActionError(localize('com_ui_admin_testers_add_failed', { email: address }));
      },
    });
  };

  const handleRemove = (tester: AdminTester) => {
    if (remove.isLoading) {
      return;
    }
    clearMessages();
    remove.mutate(tester.id, {
      onSuccess: () => {
        setStatus(localize('com_ui_admin_testers_removed', { name: tester.name }));
        inputRef.current?.focus();
      },
      onError: () =>
        setActionError(localize('com_ui_admin_testers_remove_failed', { name: tester.name })),
    });
  };

  return (
    <OGDialog open={open} onOpenChange={handleOpenChange}>
      <Button
        variant="outline"
        data-tour="admin-testers"
        aria-haspopup="dialog"
        onClick={() => handleOpenChange(true)}
      >
        <FlaskConical className="mr-2 size-4" aria-hidden="true" />
        {localize('com_ui_admin_testers_button')}
      </Button>
      <OGDialogContent
        className="w-11/12 max-w-lg"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <OGDialogTitle>{localize('com_ui_admin_testers_title')}</OGDialogTitle>
        <OGDialogDescription className="leading-relaxed">
          {localize('com_ui_admin_testers_description')}
        </OGDialogDescription>

        <h3 id={LIST_ID} className="mt-3 text-sm font-medium text-text-primary">
          {localize('com_ui_admin_testers_list')}
        </h3>
        {isLoading && (
          <p role="status" className="mt-1 text-sm text-text-secondary">
            {localize('com_ui_admin_testers_loading')}
          </p>
        )}
        {isError && (
          <p role="alert" className="mt-1 text-sm text-text-destructive">
            {localize('com_ui_admin_testers_load_error')}
          </p>
        )}
        {data != null && testers.length === 0 && (
          <p className="mt-1 text-sm text-text-secondary">
            {localize('com_ui_admin_testers_empty')}
          </p>
        )}
        {testers.length > 0 && (
          <ul aria-labelledby={LIST_ID} className="mt-1 rounded-lg border border-border-light">
            {testers.map((tester) => (
              <li
                key={tester.id}
                className="flex items-center justify-between gap-3 border-b border-border-light px-3 py-2 text-sm last:border-b-0"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium text-text-primary">
                    {tester.name}
                    {tester.email === user?.email && (
                      <>
                        {' '}
                        <span className="text-xs font-normal text-text-secondary">
                          ({localize('com_ui_admin_digest_you')})
                        </span>
                      </>
                    )}
                  </span>
                  <span className="block truncate text-xs text-text-secondary">{tester.email}</span>
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-disabled={remove.isLoading || undefined}
                  aria-label={localize('com_ui_admin_testers_remove', {
                    name: tester.name,
                    email: tester.email,
                  })}
                  onClick={() => handleRemove(tester)}
                >
                  {localize('com_ui_admin_testers_remove_button')}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <p role="alert" className="mt-1 min-h-5 text-sm text-text-destructive">
          {actionError}
        </p>

        <form onSubmit={handleAdd} noValidate className="mt-2">
          <label htmlFor={EMAIL_ID} className="block text-sm font-medium text-text-primary">
            {localize('com_ui_admin_testers_email_label')}
          </label>
          <p id={HINT_ID} className="text-xs text-text-secondary">
            {localize('com_ui_admin_testers_hint')}
          </p>
          <div className="mt-1 flex gap-2">
            <input
              ref={inputRef}
              id={EMAIL_ID}
              type="email"
              autoComplete="off"
              value={email}
              aria-invalid={emailError !== '' || undefined}
              aria-describedby={`${HINT_ID} ${ERROR_ID}`}
              onChange={(event) => setEmail(event.target.value)}
              className="flex-1 rounded-lg border border-border-medium bg-transparent px-3 py-2 text-sm text-text-primary"
            />
            <Button type="submit" variant="submit" aria-disabled={add.isLoading || undefined}>
              {localize('com_ui_admin_testers_add')}
            </Button>
          </div>
          <p
            key={attempt}
            id={ERROR_ID}
            role="alert"
            className="mt-1 min-h-5 text-sm text-text-destructive"
          >
            {emailError}
          </p>
          <p role="status" className="min-h-5 text-sm text-text-secondary">
            {status}
          </p>
        </form>
      </OGDialogContent>
    </OGDialog>
  );
}
