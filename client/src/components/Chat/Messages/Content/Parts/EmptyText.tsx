import { memo } from 'react';
import { useLocalize } from '~/hooks';

/**
 * Shown until a reply's first words arrive. Visual only: the chat's live announcer already says
 * "The AI has started their reply.", so a live region here would announce it twice.
 */
const EmptyTextPart = memo(() => {
  const localize = useLocalize();
  return (
    <div className="text-message flex min-h-[20px] flex-col items-start gap-3 overflow-visible">
      <p className="m-0 inline-flex items-center gap-2 text-text-secondary">
        {localize('com_ui_thinking_cue')}
        <span className="thinking-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
      </p>
    </div>
  );
});

export default EmptyTextPart;
