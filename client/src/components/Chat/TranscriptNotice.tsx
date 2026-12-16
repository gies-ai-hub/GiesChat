import { memo } from 'react';
import { useConversationAgent, useLocalize } from '~/hooks';
import { useChatContext } from '~/Providers';

/**
 * Tells students, before they type, that the agent's people can read the conversation.
 * Plain text in reading order, not a live region: it is a standing fact, not news.
 */
function TranscriptNotice() {
  const localize = useLocalize();
  const { conversation } = useChatContext();
  const agent = useConversationAgent(conversation);
  if (agent?.transcripts?.enabled !== true) {
    return null;
  }
  return (
    <p className="m-0 px-2 pb-2 text-center text-xs text-text-secondary">
      {localize('com_ui_transcript_notice')}
    </p>
  );
}

export default memo(TranscriptNotice);
