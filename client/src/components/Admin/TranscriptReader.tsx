import download from 'downloadjs';
import {
  Button,
  Spinner,
  OGDialog,
  OGDialogTitle,
  OGDialogHeader,
  OGDialogContent,
} from '@librechat/client';
import type { AdminTranscriptMessage, AdminTranscriptConversation } from 'librechat-data-provider';
import { formatMessageText, formatMessageTime } from '~/hooks/Conversations/format';
import { useAdminAgentTranscriptQuery } from '~/data-provider';
import { useLocalize } from '~/hooks';
import { cn } from '~/utils';

interface TranscriptReaderProps {
  agentId: string;
  agentName: string;
  /** The conversation to show; `null` keeps the dialog closed. */
  conversation: AdminTranscriptConversation | null;
  onClose: () => void;
}

const fileSafe = (text: string) => text.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');

/** One conversation as the student saw it, with a time on every message. */
export default function TranscriptReader({
  agentId,
  agentName,
  conversation,
  onClose,
}: TranscriptReaderProps) {
  const localize = useLocalize();
  const { data, isLoading, error } = useAdminAgentTranscriptQuery(
    agentId,
    conversation?.conversationId ?? null,
  );

  const studentName = conversation?.student.name || localize('com_ui_admin_transcript_student');
  const title = localize('com_ui_admin_transcript_title', {
    student: studentName,
    agent: agentName,
  });
  const senderOf = (message: AdminTranscriptMessage) =>
    message.isCreatedByUser ? studentName : agentName;

  const handleDownload = () => {
    if (!data || !conversation) {
      return;
    }
    const body = data.messages.map((message) =>
      formatMessageText({
        message: { sender: senderOf(message), text: message.text, createdAt: message.createdAt },
        format: 'md',
        localize,
      }),
    );
    const name = fileSafe(`${studentName} ${agentName} ${conversation.createdAt.slice(0, 10)}`);
    download([`# ${title}`, ...body].join('\n\n'), `${name}.md`, 'text/markdown');
  };

  return (
    <OGDialog open={conversation != null} onOpenChange={(open) => !open && onClose()}>
      <OGDialogContent className="w-11/12 max-w-3xl">
        <OGDialogHeader>
          <OGDialogTitle>{title}</OGDialogTitle>
        </OGDialogHeader>
        {conversation != null && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="m-0 text-sm text-text-secondary">
              {localize('com_ui_admin_transcript_meta', {
                date: formatMessageTime(conversation.createdAt),
                count: data?.messages.length ?? conversation.messageCount,
              })}
            </p>
            <Button variant="outline" onClick={handleDownload} disabled={!data}>
              {localize('com_ui_admin_transcript_download')}
            </Button>
          </div>
        )}
        {isLoading && (
          <div role="status" className="my-6 flex justify-center">
            <Spinner className="size-5" />
            <span className="sr-only">{localize('com_ui_loading')}</span>
          </div>
        )}
        {error != null && (
          <p role="alert" className="text-sm text-text-secondary">
            {localize('com_ui_admin_transcript_error')}
          </p>
        )}
        {data && (
          <ol
            tabIndex={0}
            aria-label={localize('com_ui_admin_transcript_messages')}
            className="m-0 max-h-[60vh] list-none space-y-4 overflow-y-auto rounded-lg p-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring-primary"
          >
            {data.messages.map((message) => (
              <li key={message.messageId}>
                <p className="m-0 mb-1 text-xs text-text-secondary">
                  {senderOf(message)} ·{' '}
                  <time dateTime={message.createdAt}>{formatMessageTime(message.createdAt)}</time>
                </p>
                <p
                  className={cn(
                    'm-0 whitespace-pre-wrap text-sm text-text-primary',
                    message.isCreatedByUser && 'rounded-xl bg-surface-tertiary px-3 py-2',
                    message.error && 'text-red-700 dark:text-red-400',
                  )}
                >
                  {message.text}
                </p>
              </li>
            ))}
          </ol>
        )}
      </OGDialogContent>
    </OGDialog>
  );
}
