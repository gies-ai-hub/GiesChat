import { useRef, useState, useEffect } from 'react';
import { X } from 'lucide-react';
import { PrincipalType } from 'librechat-data-provider';
import { Button, OGDialogTitle, useToastContext } from '@librechat/client';
import type {
  TPrincipal,
  AdminUserRef,
  AdminAgentUsage,
  AdminTransferRole,
} from 'librechat-data-provider';
import type { FormEvent } from 'react';
import UnifiedPeopleSearch from '~/components/Sharing/PeoplePicker/UnifiedPeopleSearch';
import { useTransferAdminAgentMutation } from '~/data-provider';
import { NotificationSeverity } from '~/common';
import { useLocalize } from '~/hooks';

interface TransferProps {
  agent: AdminAgentUsage;
  /** Everyone who already owns the agent, the caller included; none of them can be picked. */
  ownerIds: string[];
  onBack: () => void;
  /** Called once the server has saved the transfer, with what the caller became. */
  onDone: (then: AdminTransferRole) => void;
}

/** Long enough to read who was emailed. */
const TOAST_MS = 9000;
const THEN: AdminTransferRole[] = ['owner', 'coAdmin', 'leave'];
const THEN_KEYS = {
  owner: {
    label: 'com_ui_admin_transfer_then_owner',
    hint: 'com_ui_admin_transfer_then_owner_hint',
    change: 'com_ui_admin_transfer_change_owner',
  },
  coAdmin: {
    label: 'com_ui_admin_transfer_then_coadmin',
    hint: 'com_ui_admin_transfer_then_coadmin_hint',
    change: 'com_ui_admin_transfer_change_coadmin',
  },
  leave: {
    label: 'com_ui_admin_transfer_then_leave',
    hint: 'com_ui_admin_transfer_then_leave_hint',
    change: 'com_ui_admin_transfer_change_leave',
  },
} as const;

const listNames = (people: AdminUserRef[]) =>
  new Intl.ListFormat(undefined, { type: 'conjunction' }).format(
    people.map((person) => person.name || person.email),
  );

/**
 * The People dialog's second step: hand the agent to one or more people with accounts, and
 * choose whether the caller stays an owner, becomes a co-admin or leaves. Nothing is sent
 * until Transfer; Back keeps the People step's unsaved edits.
 */
export default function Transfer({ agent, ownerIds, onBack, onDone }: TransferProps) {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const transfer = useTransferAdminAgentMutation();
  const [picked, setPicked] = useState<AdminUserRef[]>([]);
  const [then, setThen] = useState<AdminTransferRole>('coAdmin');
  const [error, setError] = useState<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const searchRef = useRef<HTMLDivElement>(null);
  const focusSearch = () => searchRef.current?.querySelector('input')?.focus();

  useEffect(() => titleRef.current?.focus(), []);

  /** Only someone who has signed in can own an agent: the server grants by account. */
  const add = (principals: TPrincipal[]) => {
    const taken = new Set([...ownerIds, ...picked.map((person) => person.id)]);
    const added: AdminUserRef[] = [];
    for (const principal of principals) {
      const name = principal.name ?? principal.email ?? '';
      if (principal.type !== PrincipalType.USER || !principal.id) {
        setError(localize('com_ui_admin_collaborators_needs_account', { name }));
        continue;
      }
      if (!taken.has(principal.id)) {
        taken.add(principal.id);
        added.push({ id: principal.id, name, email: principal.email ?? '' });
      }
    }
    if (added.length > 0) {
      setPicked((current) => [...current, ...added]);
      setError(null);
    }
  };

  const remove = (id: string) => {
    setPicked((current) => current.filter((person) => person.id !== id));
    focusSearch();
  };

  const names = listNames(picked);
  const count = picked.length;
  const submitLabel = (() => {
    if (count === 0) {
      return localize('com_ui_admin_transfer_submit');
    }
    if (then === 'owner') {
      return count === 1
        ? localize('com_ui_admin_transfer_add_one', { name: names })
        : localize('com_ui_admin_transfer_add_other', { count });
    }
    return count === 1
      ? localize('com_ui_admin_transfer_to_one', { name: names })
      : localize('com_ui_admin_transfer_to_other', { count });
  })();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (count === 0) {
      setError(localize('com_ui_admin_transfer_pick'));
      focusSearch();
      return;
    }
    transfer.mutate(
      { agentId: agent.agent_id, userIds: picked.map((person) => person.id), me: then },
      {
        onSuccess: () => {
          const shared =
            count === 1 ? 'com_ui_admin_transfer_shared_one' : 'com_ui_admin_transfer_shared_other';
          const key = then === 'owner' ? shared : 'com_ui_admin_transfer_done';
          showToast({
            message: localize(key, { names, name: agent.name }),
            severity: NotificationSeverity.SUCCESS,
            duration: TOAST_MS,
          });
          onDone(then);
        },
        onError: () =>
          showToast({
            message: localize('com_ui_admin_transfer_error'),
            severity: NotificationSeverity.ERROR,
          }),
      },
    );
  };

  return (
    <form onSubmit={submit} noValidate className="grid gap-3">
      <OGDialogTitle ref={titleRef} tabIndex={-1} className="outline-none">
        {localize('com_ui_admin_transfer_title', { name: agent.name })}
      </OGDialogTitle>
      <p className="text-sm text-text-secondary">{localize('com_ui_admin_transfer_intro')}</p>
      <div ref={searchRef}>
        <UnifiedPeopleSearch
          label={localize('com_ui_admin_transfer_search_label')}
          onAddPeople={add}
          placeholder={localize('com_ui_admin_collaborators_search')}
          typeFilter={[PrincipalType.USER]}
          excludeIds={[...ownerIds, ...picked.map((person) => person.id)]}
        />
        {error != null && (
          <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
      </div>
      {count > 0 && (
        <ul
          aria-label={localize('com_ui_admin_transfer_new_owners')}
          className="divide-y divide-border-light"
        >
          {picked.map((person) => (
            <li key={person.id} className="flex items-center gap-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-text-primary">{person.name}</span>
                <span className="block truncate text-xs text-text-secondary">{person.email}</span>
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => remove(person.id)}
                aria-label={localize('com_ui_admin_collaborators_remove', { name: person.name })}
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <fieldset>
        <legend className="mb-1 text-sm font-medium text-text-primary">
          {localize('com_ui_admin_transfer_then')}
        </legend>
        {THEN.map((option) => (
          <label key={option} className="flex cursor-pointer items-start gap-2 py-1 text-sm">
            <input
              type="radio"
              name="transfer-then"
              value={option}
              checked={then === option}
              onChange={() => setThen(option)}
              className="mt-1"
            />
            <span>
              <span className="block font-medium text-text-primary">
                {localize(THEN_KEYS[option].label)}
              </span>
              <span className="block text-xs text-text-secondary">
                {localize(THEN_KEYS[option].hint)}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <section
        aria-labelledby="transfer-changes"
        className="rounded-lg border border-border-light bg-surface-secondary p-3"
      >
        <h3 id="transfer-changes" className="text-sm font-medium text-text-primary">
          {localize('com_ui_admin_transfer_changes')}
        </h3>
        <ul className="mt-1 list-disc pl-5 text-sm text-text-secondary">
          <li>
            {localize('com_ui_admin_transfer_change_powers', {
              names: count > 0 ? names : localize('com_ui_admin_transfer_someone'),
            })}
          </li>
          <li>{localize(THEN_KEYS[then].change)}</li>
          <li>{localize('com_ui_admin_transfer_change_same')}</li>
          <li>
            {localize(
              count === 1
                ? 'com_ui_admin_transfer_change_email'
                : 'com_ui_admin_transfer_change_email_other',
              { names: count > 0 ? names : localize('com_ui_admin_transfer_someone') },
            )}
          </li>
        </ul>
      </section>
      <div className="flex justify-between gap-2">
        <Button type="button" variant="outline" onClick={onBack} disabled={transfer.isLoading}>
          {localize('com_ui_back')}
        </Button>
        <Button type="submit" disabled={transfer.isLoading}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
