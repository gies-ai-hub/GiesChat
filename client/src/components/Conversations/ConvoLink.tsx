import React from 'react';
import { cn } from '~/utils';

interface ConvoLinkProps {
  isActiveConvo: boolean;
  isPopoverActive: boolean;
  title: string | null;
  onRename: () => void;
  isSmallScreen: boolean;
  localize: (key: any, options?: any) => string;
  children: React.ReactNode;
  /** Short visible labels after the title, e.g. the agent's name or "via BADM 350 site". */
  tags?: string[];
}

const ConvoLink: React.FC<ConvoLinkProps> = ({
  isActiveConvo,
  isPopoverActive,
  title,
  onRename,
  isSmallScreen,
  localize,
  children,
  tags = [],
}) => {
  return (
    <div
      className={cn(
        'flex min-w-0 grow items-center gap-2 overflow-hidden rounded-lg px-2',
        isActiveConvo || isPopoverActive ? 'bg-surface-active-alt' : '',
      )}
      title={title ?? undefined}
      style={{ width: '100%' }}
    >
      {children}
      <div
        className="relative flex-1 grow overflow-hidden whitespace-nowrap"
        style={{ textOverflow: 'clip' }}
        onDoubleClick={(e) => {
          if (isSmallScreen) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          onRename();
        }}
      >
        {title || localize('com_ui_untitled')}
        <div
          className={cn(
            'pointer-events-none absolute bottom-0 right-0 top-0 w-20 bg-gradient-to-l',
            isActiveConvo || isPopoverActive
              ? 'from-surface-active-alt'
              : 'from-surface-primary-alt from-0% to-transparent group-hover:from-surface-active-alt group-hover:from-0%',
          )}
          aria-hidden="true"
        />
      </div>
      {tags.length > 0 && (
        <span className="flex max-w-[45%] shrink-0 gap-1 overflow-hidden">
          {tags.map((tag) => (
            <span
              key={tag}
              className="min-w-0 truncate rounded border border-border-light px-1 text-[11px] leading-4 text-text-secondary"
            >
              {tag}
            </span>
          ))}
        </span>
      )}
    </div>
  );
};

export default ConvoLink;
