import { memo, useId, useRef, useState, useEffect, useCallback } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';
import { Spinner, useToastContext } from '@librechat/client';
import { mergeFileConfig, fileConfig as defaultFileConfig } from 'librechat-data-provider';
import type { AgentAvatar, AgentIconFailure } from 'librechat-data-provider';
import type { IconStatus } from './IconChoices';
import type { TranslationKeys } from '~/hooks/useLocalize';
import type { AgentForm } from '~/common';
import { useGetFileConfig, useGenerateAgentIconMutation } from '~/data-provider';
import { AgentAvatarRender, NoImage, AvatarMenu } from './Images';
import IconChoices from './IconChoices';
import IconPicker from './IconPicker';
import { useLocalize } from '~/hooks';
import { cn } from '~/utils';

const ICON_ERRORS: Record<AgentIconFailure, TranslationKeys> = {
  name: 'com_ui_generate_icon_name_first',
  limit: 'com_ui_generate_icon_limit',
  busy: 'com_ui_generate_icon_busy',
  blocked: 'com_ui_generate_icon_blocked',
  failed: 'com_ui_generate_icon_failed',
};

const iconFailure = (error: unknown): AgentIconFailure =>
  (error as { response?: { data?: { reason?: AgentIconFailure } } } | null)?.response?.data
    ?.reason ?? 'failed';

const pngFile = (base64: string) =>
  new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], 'icon.png', {
    type: 'image/png',
  });

function Avatar({ avatar }: { avatar: AgentAvatar | null }) {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const { control, setValue, getValues, setError } = useFormContext<AgentForm>();
  const statusId = useId();
  const generateIcon = useGenerateAgentIconMutation();
  const busy = generateIcon.isLoading;
  const [status, setStatus] = useState<IconStatus>({ text: '' });
  const [choices, setChoices] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const avatarRef = useRef<HTMLButtonElement>(null);
  const startTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(startTimer.current), []);
  const avatarPreview = useWatch({ control, name: 'avatar_preview' }) ?? '';
  const avatarAction = useWatch({ control, name: 'avatar_action' });
  const { data: fileConfig = defaultFileConfig } = useGetFileConfig({
    select: (data) => mergeFileConfig(data),
  });

  // Derive whether agent has a remote avatar from the avatar prop
  const hasRemoteAvatar = Boolean(avatar?.filepath);

  useEffect(() => {
    if (avatarAction) {
      return;
    }

    if (avatar?.filepath && avatarPreview !== avatar.filepath) {
      setValue('avatar_preview', avatar.filepath);
    }

    if (!avatar?.filepath && avatarPreview !== '') {
      setValue('avatar_preview', '');
    }
  }, [avatar?.filepath, avatarAction, avatarPreview, setValue]);

  const [showIconPicker, setShowIconPicker] = useState(false);

  const applyFile = useCallback(
    (file: File) => {
      const sizeLimit = fileConfig.avatarSizeLimit ?? 0;

      if (sizeLimit && file.size > sizeLimit) {
        const limitInMb = sizeLimit / (1024 * 1024);
        const displayLimit = Number.isInteger(limitInMb)
          ? limitInMb
          : parseFloat(limitInMb.toFixed(1));
        showToast({
          message: localize('com_ui_upload_invalid_var', { 0: displayLimit }),
          status: 'error',
        });
        return;
      }

      const reader = new FileReader();
      reader.onloadend = () => {
        setValue('avatar_file', file, { shouldDirty: true });
        setValue('avatar_preview', (reader.result as string) ?? '', { shouldDirty: true });
        setValue('avatar_action', 'upload', { shouldDirty: true });
      };
      reader.readAsDataURL(file);
    },
    [fileConfig.avatarSizeLimit, localize, setValue, showToast],
  );

  const handleFileChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (!file) {
        return;
      }
      applyFile(file);
    },
    [applyFile],
  );

  /**
   * The start message waits for the menu to close: focus returning to the avatar button
   * would otherwise cut it off. Inside the picker the name field sits behind the dialog,
   * so a missing name is reported in the picker's own status line instead.
   */
  const generate = useCallback(
    (inPicker: boolean) => {
      const name = getValues('name');
      if (!name) {
        const message = localize('com_ui_generate_icon_name_first');
        if (inPicker) {
          setStatus({ text: message, error: true });
          return;
        }
        requestAnimationFrame(() =>
          setError('name', { type: 'manual', message }, { shouldFocus: true }),
        );
        return;
      }
      setStatus({ text: '' });
      clearTimeout(startTimer.current);
      startTimer.current = setTimeout(
        () => setStatus({ text: localize('com_ui_generate_icon_working') }),
        150,
      );
      generateIcon.mutate(
        { name, description: getValues('description') ?? undefined },
        {
          onSuccess: ({ images }) => {
            clearTimeout(startTimer.current);
            setChoices(images);
            setPicking(true);
            setStatus({ text: inPicker ? localize('com_ui_generate_icon_new') : '' });
          },
          onError: (error) => {
            clearTimeout(startTimer.current);
            setStatus({ text: localize(ICON_ERRORS[iconFailure(error)]), error: true });
          },
        },
      );
    },
    [generateIcon, getValues, localize, setError],
  );

  const handleGenerate = useCallback(() => {
    if (choices.length > 0) {
      setStatus({ text: '' });
      setPicking(true);
      return;
    }
    generate(false);
  }, [choices.length, generate]);

  const handleUse = useCallback(
    (image: string) => {
      applyFile(pngFile(image));
      setPicking(false);
      setStatus({ text: localize('com_ui_generate_icon_ready') });
    },
    [applyFile, localize],
  );

  const closePicker = useCallback(() => {
    setPicking(false);
    setStatus({ text: '' });
  }, []);

  const handleReset = useCallback(() => {
    const remoteAvatarExists = Boolean(avatar?.filepath);
    setValue('avatar_preview', '', { shouldDirty: true });
    setValue('avatar_file', null, { shouldDirty: true });
    setValue('avatar_action', remoteAvatarExists ? 'reset' : null, { shouldDirty: true });
    setStatus({ text: '' });
  }, [avatar?.filepath, setValue]);

  const hasIcon = Boolean(avatarPreview) || hasRemoteAvatar;
  const canReset = hasIcon;

  return (
    <>
      <div className="flex w-full flex-col items-center justify-center">
        <AvatarMenu
          trigger={
            <button
              ref={avatarRef}
              type="button"
              className="relative h-20 w-20 rounded-full outline-none ring-offset-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:cursor-progress"
              aria-label={localize('com_ui_change_agent_avatar')}
              aria-describedby={busy ? statusId : undefined}
            >
              {avatarPreview ? <AgentAvatarRender url={avatarPreview} /> : <NoImage />}
              {busy && (
                <span
                  className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-full bg-white/80 dark:bg-black/70"
                  aria-hidden="true"
                >
                  <Spinner className="size-7" />
                </span>
              )}
            </button>
          }
          handleFileChange={handleFileChange}
          onChooseIcon={() => setShowIconPicker(true)}
          onGenerate={handleGenerate}
          generateLabel={localize(
            choices.length > 0 ? 'com_ui_generate_icon_again' : 'com_ui_generate_icon',
          )}
          busy={busy}
          onReset={handleReset}
          canReset={canReset}
        />
        <p
          id={statusId}
          role="status"
          className={cn(
            '-mx-2 w-24 text-center text-[11px] leading-tight',
            !picking && status.text && 'mt-1.5',
            status.error ? 'text-red-600 dark:text-red-400' : 'text-text-secondary',
          )}
        >
          {picking ? '' : status.text}
        </p>
      </div>
      {picking && (
        <IconChoices
          images={choices}
          busy={busy}
          status={status}
          returnFocus={avatarRef}
          onMore={() => generate(true)}
          onUse={handleUse}
          onClose={closePicker}
        />
      )}
      {showIconPicker && (
        <IconPicker onClose={() => setShowIconPicker(false)} onApply={applyFile} />
      )}
    </>
  );
}

const MemoizedAvatar = memo(
  Avatar,
  (prevProps, nextProps) => prevProps.avatar?.filepath === nextProps.avatar?.filepath,
);
MemoizedAvatar.displayName = 'Avatar';

export default MemoizedAvatar;
