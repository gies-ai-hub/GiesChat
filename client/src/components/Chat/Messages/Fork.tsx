import React, { useId, useState } from 'react';
import * as Ariakit from '@ariakit/react';
import { useToastContext } from '@librechat/client';
import { ForkOptions } from 'librechat-data-provider';
import { useRecoilState, useRecoilValue } from 'recoil';
import { GitFork, InfoIcon, GitCommit, ListTree, GitBranchPlus } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { TranslationKeys } from '~/hooks';
import { useLocalize, useNavigateToConvo } from '~/hooks';
import { useForkConvoMutation } from '~/data-provider';
import { cn } from '~/utils';
import store from '~/store';

type ForkChoice = {
  setting: ForkOptions;
  label: TranslationKeys;
  info: TranslationKeys;
  Icon: LucideIcon;
  iconClassName?: string;
  isDefault?: boolean;
};

const forkChoices: ForkChoice[] = [
  {
    setting: ForkOptions.DIRECT_PATH,
    label: 'com_ui_fork_visible',
    info: 'com_ui_fork_info_visible',
    Icon: GitCommit,
    iconClassName: 'rotate-90',
  },
  {
    setting: ForkOptions.INCLUDE_BRANCHES,
    label: 'com_ui_fork_branches',
    info: 'com_ui_fork_info_branches',
    Icon: GitBranchPlus,
    iconClassName: 'rotate-180',
  },
  {
    setting: ForkOptions.TARGET_LEVEL,
    label: 'com_ui_fork_all_target',
    info: 'com_ui_fork_info_target',
    Icon: ListTree,
    isDefault: true,
  },
];

const checkboxes = [
  { key: 'split', label: 'com_ui_fork_split_target', info: 'com_ui_fork_info_start' },
  { key: 'remember', label: 'com_ui_fork_remember', info: 'com_ui_fork_info_remember' },
] as const;

const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black dark:focus-visible:ring-white';

export default function Fork({
  messageId,
  conversationId: _convoId,
  forkingSupported = false,
  latestMessageId,
  isLast = false,
}: {
  messageId: string;
  conversationId: string | null;
  forkingSupported?: boolean;
  latestMessageId?: string;
  isLast?: boolean;
}) {
  const id = useId();
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const embed = useRecoilValue(store.embed);
  const [remember, setRemember] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const { navigateToConvo } = useNavigateToConvo();
  const [forkSetting, setForkSetting] = useRecoilState(store.forkSetting);
  const [splitAtTarget, setSplitAtTarget] = useRecoilState(store.splitAtTarget);
  const [rememberGlobal, setRememberGlobal] = useRecoilState(store.rememberDefaultFork);
  const popoverStore = Ariakit.usePopoverStore({ placement: 'bottom-start' });

  const forkConvo = useForkConvoMutation({
    onSuccess: (data) => {
      navigateToConvo(data.conversation);
      showToast({
        message: localize('com_ui_fork_success'),
        status: 'success',
      });
    },
    onMutate: () => {
      showToast({
        message: localize('com_ui_fork_processing'),
        status: 'info',
      });
    },
    onError: (error) => {
      /** Rate limit error (429 status code) */
      const isRateLimitError =
        (error as any)?.response?.status === 429 ||
        (error as any)?.status === 429 ||
        (error as any)?.statusCode === 429;

      showToast({
        message: isRateLimitError
          ? localize('com_ui_fork_error_rate_limit')
          : localize('com_ui_fork_error'),
        status: 'error',
      });
    },
  });

  const conversationId = _convoId ?? '';
  /** Embedded chats are a single FAQ-style agent: students have no use for forks. */
  if (embed || !forkingSupported || !conversationId || !messageId) {
    return null;
  }

  const fork = (option: string) =>
    forkConvo.mutate({ messageId, conversationId, option, splitAtTarget, latestMessageId });

  const onPick = (option: ForkOptions) => {
    if (remember) {
      setRememberGlobal(true);
      setForkSetting(option);
    }
    popoverStore.hide();
    fork(option);
  };

  const choiceName = (choice: ForkChoice) =>
    choice.isDefault
      ? `${localize(choice.label)} (${localize('com_endpoint_default')})`
      : localize(choice.label);
  const remembered = forkChoices.find((choice) => choice.setting === forkSetting);
  /** With a remembered option the button forks straight away, so it names that action instead of a menu. */
  const directProps = rememberGlobal
    ? {
        'aria-label': remembered
          ? localize('com_ui_fork_with', { 0: localize(remembered.label) })
          : localize('com_ui_fork'),
        'aria-expanded': undefined,
        'aria-haspopup': undefined,
        'aria-controls': undefined,
      }
    : { 'aria-label': localize('com_ui_fork_open_menu') };

  const infoId = `${id}-info`;
  const checked = { split: splitAtTarget, remember };
  const onToggle = {
    split: setSplitAtTarget,
    remember: (value: boolean) => {
      if (value) {
        showToast({ message: localize('com_ui_fork_remember_checked'), status: 'info' });
      }
      setRemember(value);
    },
  };

  return (
    <>
      <Ariakit.PopoverDisclosure
        store={popoverStore}
        type="button"
        className={cn(
          'hover-button rounded-lg p-1.5 text-text-secondary-alt',
          'hover:bg-surface-hover hover:text-text-primary',
          'group-focus-within:visible group-hover:visible group-[.final-completion]:visible',
          !isLast &&
            'group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0',
          'aria-expanded:visible aria-expanded:bg-surface-hover aria-expanded:text-text-primary aria-expanded:opacity-100',
          focusRing,
        )}
        onClick={(e) => {
          if (rememberGlobal) {
            e.preventDefault();
            fork(forkSetting);
          }
        }}
        {...directProps}
      >
        <GitFork size="19" aria-hidden="true" />
      </Ariakit.PopoverDisclosure>
      <Ariakit.Popover
        store={popoverStore}
        gutter={10}
        className="popover-animate flex max-h-[var(--popover-available-height)] w-72 flex-col gap-3 overflow-y-auto rounded-2xl border border-border-medium bg-surface-secondary p-3 shadow-lg"
        style={{ outline: 'none', pointerEvents: 'auto', zIndex: 50 }}
        portal={true}
        unmountOnHide={true}
        aria-labelledby={`${id}-title`}
      >
        <div className="flex min-h-8 items-center gap-2">
          <h2 id={`${id}-title`} className="text-sm font-medium text-text-primary">
            {localize('com_ui_fork_from_message')}
          </h2>
          <button
            type="button"
            aria-label={localize('com_ui_fork_about')}
            aria-expanded={showInfo}
            aria-controls={infoId}
            onClick={() => setShowInfo((open) => !open)}
            className={cn(
              'ml-auto flex size-6 shrink-0 items-center justify-center rounded-md text-text-secondary hover:bg-surface-hover hover:text-text-primary',
              focusRing,
            )}
          >
            <InfoIcon className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div id={infoId} hidden={!showInfo}>
          <div className="flex flex-col gap-2 rounded-lg bg-surface-primary-alt p-2 text-xs text-text-secondary">
            <p>{localize('com_ui_fork_info_2')}</p>
            <p>{localize('com_ui_fork_info_3', { 0: localize('com_ui_fork_split_target') })}</p>
            <dl className="flex flex-col gap-2">
              {[...forkChoices, ...checkboxes].map((item) => (
                <div key={item.label}>
                  <dt className="font-medium text-text-primary">{localize(item.label)}</dt>
                  <dd id={`${id}-${item.label}`}>{localize(item.info)}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
        <Ariakit.PopoverDescription className="text-xs text-text-secondary">
          {localize('com_ui_fork_keeps_original')}
        </Ariakit.PopoverDescription>
        <div className="flex flex-col gap-1">
          {forkChoices.map((choice) => (
            <button
              key={choice.setting}
              type="button"
              aria-describedby={`${id}-${choice.label}`}
              onClick={() => onPick(choice.setting)}
              className={cn(
                'flex min-h-10 w-full items-center gap-2 rounded-lg border border-border-medium px-2 py-1.5 text-left text-sm text-text-primary transition-colors hover:bg-surface-hover',
                focusRing,
              )}
            >
              <choice.Icon
                className={cn('size-5 shrink-0 text-text-secondary', choice.iconClassName)}
                aria-hidden="true"
              />
              {choiceName(choice)}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-1">
          {checkboxes.map((box) => (
            <label
              key={box.key}
              className="flex min-h-6 cursor-pointer items-center gap-2 text-sm text-text-secondary hover:text-text-primary"
            >
              <input
                type="checkbox"
                checked={checked[box.key]}
                onChange={(e) => onToggle[box.key](e.target.checked)}
                aria-describedby={`${id}-${box.label}`}
                className="size-4 shrink-0 cursor-pointer"
              />
              {localize(box.label)}
            </label>
          ))}
        </div>
      </Ariakit.Popover>
    </>
  );
}
