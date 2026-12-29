import { memo } from 'react';
import type { TConversation } from 'librechat-data-provider';
import { useConversationAgent, useLocalize } from '~/hooks';
import { useChatContext } from '~/Providers';

/** The chat textarea lists this id in `aria-describedby` while the notice shows. */
export const TRANSCRIPT_NOTICE_ID = 'transcript-notice';

/** Whether the notice shows for this conversation: its agent has transcripts on. */
export function useTranscriptNoticeShown(conversation?: TConversation | null): boolean {
  const agent = useConversationAgent(conversation);
  return agent?.transcripts?.enabled === true;
}

/**
 * Tells students, before they type, that the agent's people can read the conversation.
 * Plain text in reading order, not a live region: it is a standing fact, not news.
 */
function TranscriptNotice() {
  const localize = useLocalize();
  const { conversation } = useChatContext();
  if (!useTranscriptNoticeShown(conversation)) {
    return null;
  }
  return (
    <p id={TRANSCRIPT_NOTICE_ID} className="m-0 px-2 pb-2 text-center text-xs text-text-secondary">
      {localize('com_ui_transcript_notice')}
    </p>
  );
}

export default memo(TranscriptNotice);
