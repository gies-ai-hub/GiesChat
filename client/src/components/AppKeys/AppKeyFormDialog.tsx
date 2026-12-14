import { useEffect, useRef, useState } from 'react';
import {
  Button,
  OGDialog,
  OGDialogTitle,
  OGDialogContent,
  useToastContext,
} from '@librechat/client';
import type { AppKey, AppKeySecretResponse } from 'librechat-data-provider';
import { useCreateAppKeyMutation, useUpdateAppKeyMutation } from '~/data-provider';
import { NotificationSeverity } from '~/common';
import { APP_ID_PATTERN, NAME_MAX, fieldClass, focusRing, formatTokens } from './format';
import { useLocalize } from '~/hooks';
import { cn } from '~/utils';

type Mode = 'anyone' | 'illinois';

interface AppKeyFormDialogProps {
  open: boolean;
  /** Set to edit that key; absent makes a new one. */
  appKey?: AppKey;
  defaultCap: number;
  onClose: () => void;
  onCreated: (result: AppKeySecretResponse) => void;
}

/** New key and Edit key: a name, and who can use the app (anyone, or Illinois sign-in). */
export default function AppKeyFormDialog({
  open,
  appKey,
  defaultCap,
  onClose,
  onCreated,
}: AppKeyFormDialogProps) {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const create = useCreateAppKeyMutation();
  const update = useUpdateAppKeyMutation();
  const [name, setName] = useState('');
  const [mode, setMode] = useState<Mode>('anyone');
  const [audience, setAudience] = useState('');
  const [errors, setErrors] = useState<{ name?: boolean; audience?: boolean }>({});
  const nameRef = useRef<HTMLInputElement>(null);
  const audienceRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setName(appKey?.name ?? '');
      setMode(appKey?.audience ? 'illinois' : 'anyone');
      setAudience(appKey?.audience ?? '');
      setErrors({});
    }
  }, [open, appKey]);

  const busy = create.isLoading || update.isLoading;
  const fail = () =>
    showToast({ message: localize('com_ui_app_keys_error'), severity: NotificationSeverity.ERROR });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedAudience = audience.trim().toLowerCase();
    const next = {
      name: trimmedName === '' || trimmedName.length > NAME_MAX,
      audience: mode === 'illinois' && !APP_ID_PATTERN.test(trimmedAudience),
    };
    setErrors(next);
    if (next.name || next.audience) {
      (next.name ? nameRef : audienceRef).current?.focus();
      return;
    }
    const params = { name: trimmedName, audience: mode === 'illinois' ? trimmedAudience : null };
    if (appKey == null) {
      create.mutate(params, { onSuccess: onCreated, onError: fail });
      return;
    }
    update.mutate(
      { keyId: appKey.id, ...params },
      {
        onSuccess: () => {
          showToast({
            message: localize('com_ui_app_keys_saved'),
            severity: NotificationSeverity.SUCCESS,
          });
          onClose();
        },
        onError: fail,
      },
    );
  };

  /** The hint stays described while an error shows; the error is announced when it appears. */
  const describedBy = (field: 'name' | 'audience') =>
    errors[field] ? `app-key-${field}-error app-key-${field}-hint` : `app-key-${field}-hint`;
  const hintClass = 'mt-1 text-xs text-text-secondary';
  const errorClass = 'mt-1 text-xs text-red-700 dark:text-red-400';

  const option = (value: Mode, title: string, hint: string) => (
    <div className="flex gap-2 rounded-md border border-border-light p-2">
      <input
        type="radio"
        id={`app-key-mode-${value}`}
        name="app-key-mode"
        value={value}
        checked={mode === value}
        onChange={() => setMode(value)}
        aria-describedby={`app-key-mode-${value}-hint`}
        className={cn('mt-0.5 size-4 shrink-0 rounded-full', focusRing)}
      />
      <div>
        <label htmlFor={`app-key-mode-${value}`} className="font-medium">
          {title}
        </label>
        <p id={`app-key-mode-${value}-hint`} className="text-xs text-text-secondary">
          {hint}
        </p>
      </div>
    </div>
  );

  return (
    <OGDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <OGDialogContent className="w-11/12 max-w-lg">
        <OGDialogTitle>
          {localize(appKey == null ? 'com_ui_app_keys_new_title' : 'com_ui_app_keys_edit_title')}
        </OGDialogTitle>
        <form
          className="flex flex-col gap-4 text-sm text-text-primary"
          onSubmit={submit}
          noValidate
        >
          <div>
            <label htmlFor="app-key-name" className="text-xs font-semibold">
              {localize('com_ui_admin_api_name')}
            </label>
            <input
              ref={nameRef}
              id="app-key-name"
              value={name}
              maxLength={NAME_MAX}
              autoComplete="off"
              onChange={(event) => setName(event.target.value)}
              aria-invalid={errors.name === true}
              aria-required="true"
              aria-describedby={describedBy('name')}
              className={fieldClass}
            />
            <p id="app-key-name-hint" className={hintClass}>
              {localize('com_ui_app_keys_name_hint')}
            </p>
            {errors.name && (
              <p id="app-key-name-error" role="alert" className={errorClass}>
                {localize('com_ui_admin_api_name_error')}
              </p>
            )}
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-xs font-semibold">
              {localize('com_ui_app_keys_who')}
            </legend>
            {option(
              'anyone',
              localize('com_ui_app_keys_who_anyone'),
              localize('com_ui_app_keys_who_anyone_hint'),
            )}
            {option(
              'illinois',
              localize('com_ui_app_keys_who_illinois'),
              localize('com_ui_app_keys_who_illinois_hint'),
            )}
          </fieldset>

          {mode === 'illinois' && (
            <div>
              <label htmlFor="app-key-audience" className="text-xs font-semibold">
                {localize('com_ui_admin_api_audience')}
              </label>
              <input
                ref={audienceRef}
                id="app-key-audience"
                value={audience}
                autoComplete="off"
                spellCheck={false}
                placeholder="00000000-0000-0000-0000-000000000000"
                onChange={(event) => setAudience(event.target.value)}
                aria-invalid={errors.audience === true}
                aria-required="true"
                aria-describedby={describedBy('audience')}
                className={cn(fieldClass, 'font-mono')}
              />
              <p id="app-key-audience-hint" className={hintClass}>
                {localize('com_ui_app_keys_audience_hint')}
              </p>
              {errors.audience && (
                <p id="app-key-audience-error" role="alert" className={errorClass}>
                  {localize('com_ui_admin_api_audience_error')}
                </p>
              )}
            </div>
          )}

          {appKey == null && (
            <p className="text-xs text-text-secondary">
              {localize('com_ui_app_keys_new_note', { cap: formatTokens(defaultCap) })}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {localize('com_ui_cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {localize(appKey == null ? 'com_ui_admin_api_create' : 'com_ui_save')}
            </Button>
          </div>
        </form>
      </OGDialogContent>
    </OGDialog>
  );
}
