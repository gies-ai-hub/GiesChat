import { useEffect, useRef, useState } from 'react';
import {
  Button,
  OGDialog,
  OGDialogTitle,
  OGDialogContent,
  OGDialogDescription,
  useToastContext,
} from '@librechat/client';
import type { AppKey } from 'librechat-data-provider';
import { useSetAppKeyCapMutation } from '~/data-provider';
import { CAP_MIN, fieldClass, formatTokens } from './format';
import { NotificationSeverity } from '~/common';
import { useLocalize } from '~/hooks';

/** Admins only: one key's daily token cap, or back to the configured default. */
export default function AppKeyCapDialog({
  appKey,
  defaultCap,
  onClose,
}: {
  appKey: AppKey | null;
  defaultCap: number;
  onClose: () => void;
}) {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const setCap = useSetAppKeyCapMutation();
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (appKey != null) {
      setValue(String(appKey.dailyTokenCap));
      setInvalid(false);
    }
  }, [appKey]);

  const save = (cap: number | null) => {
    if (appKey == null) {
      return;
    }
    setCap.mutate(
      { keyId: appKey.id, dailyTokenCap: cap },
      {
        onSuccess: () => {
          showToast({
            message:
              cap == null
                ? localize('com_ui_app_keys_cap_reset', { name: appKey.name })
                : localize('com_ui_app_keys_cap_saved', {
                    name: appKey.name,
                    cap: formatTokens(cap),
                  }),
            severity: NotificationSeverity.SUCCESS,
          });
          onClose();
        },
        onError: () =>
          showToast({
            message: localize('com_ui_app_keys_error'),
            severity: NotificationSeverity.ERROR,
          }),
      },
    );
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const cap = Number(value);
    const ok = value.trim() !== '' && Number.isInteger(cap) && cap >= CAP_MIN;
    setInvalid(!ok);
    if (!ok) {
      inputRef.current?.focus();
      return;
    }
    save(cap);
  };

  const noteIds = invalid ? 'app-key-cap-error app-key-cap-hint' : 'app-key-cap-hint';

  return (
    <OGDialog open={appKey != null} onOpenChange={(next) => !next && onClose()}>
      <OGDialogContent
        className="w-11/12 max-w-md"
        onOpenAutoFocus={(event) => {
          /** Not "Use default", which would save at once. */
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <OGDialogTitle>
          {localize('com_ui_app_keys_cap_title', { name: appKey?.name ?? '' })}
        </OGDialogTitle>
        {appKey != null && (
          <form
            className="flex flex-col gap-4 text-sm text-text-primary"
            onSubmit={submit}
            noValidate
          >
            <OGDialogDescription className="text-sm text-text-secondary">
              {appKey.owner != null &&
                `${localize('com_ui_app_keys_cap_owner', { owner: appKey.owner.name })} `}
              {localize('com_ui_app_keys_cap_body', {
                cap: formatTokens(defaultCap),
                used: formatTokens(appKey.tokensToday),
              })}
            </OGDialogDescription>
            <div>
              <label htmlFor="app-key-cap" className="text-xs font-semibold">
                {localize('com_ui_app_keys_cap_label')}
              </label>
              <input
                ref={inputRef}
                id="app-key-cap"
                type="number"
                inputMode="numeric"
                min={CAP_MIN}
                step={1000}
                value={value}
                onChange={(event) => setValue(event.target.value)}
                aria-invalid={invalid}
                aria-required="true"
                aria-describedby={noteIds}
                className={fieldClass}
              />
              <p id="app-key-cap-hint" className="mt-1 text-xs text-text-secondary">
                {localize('com_ui_app_keys_cap_hint')}
              </p>
              {invalid && (
                <p
                  id="app-key-cap-error"
                  role="alert"
                  className="mt-1 text-xs text-red-700 dark:text-red-400"
                >
                  {localize('com_ui_app_keys_cap_error')}
                </p>
              )}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                className="mr-auto"
                disabled={setCap.isLoading}
                onClick={() => save(null)}
              >
                {localize('com_ui_app_keys_cap_default')}
              </Button>
              <Button type="button" variant="outline" onClick={onClose} disabled={setCap.isLoading}>
                {localize('com_ui_cancel')}
              </Button>
              <Button type="submit" disabled={setCap.isLoading}>
                {localize('com_ui_app_keys_cap_save')}
              </Button>
            </div>
          </form>
        )}
      </OGDialogContent>
    </OGDialog>
  );
}
