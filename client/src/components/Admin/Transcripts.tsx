import { useState } from 'react';
import {
  Table,
  Button,
  Switch,
  TableRow,
  OGDialog,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableCaption,
  OGDialogTemplate,
  useToastContext,
} from '@librechat/client';
import type { RefObject } from 'react';
import type { AdminAgentUsage, AdminTranscriptConversation } from 'librechat-data-provider';
import {
  useAdminAgentConversationsQuery,
  useUpdateAdminAgentTranscriptsMutation,
} from '~/data-provider';
import { formatMessageTime } from '~/hooks/Conversations/format';
import TranscriptReader from './TranscriptReader';
import QueryState from './QueryState';
import { useLocalize } from '~/hooks';

export type TranscriptStudent = { userId: string; name: string };

/** The author and co-admins flip the switch; collaborators and editors only read. */
const canFlip = (agent: AdminAgentUsage) => agent.isAuthor || agent.isCoAdmin;

/** Turning on is immediate; turning off asks, because older conversations stay hidden for good. */
export function TranscriptsSwitch({ agent }: { agent: AdminAgentUsage }) {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const update = useUpdateAdminAgentTranscriptsMutation();
  const [confirming, setConfirming] = useState(false);

  if (!canFlip(agent)) {
    return null;
  }

  const on = update.isLoading ? update.variables?.enabled === true : agent.transcripts != null;
  const switchId = `admin-transcripts-switch-${agent.agent_id}`;
  const save = (enabled: boolean) =>
    update.mutate(
      { agentId: agent.agent_id, enabled },
      {
        onError: () =>
          showToast({ message: localize('com_ui_admin_transcripts_save_error'), status: 'error' }),
      },
    );

  return (
    <div className="flex items-center gap-2" data-tour="admin-transcripts">
      <Switch
        id={switchId}
        aria-labelledby={`${switchId}-label`}
        checked={on}
        disabled={update.isLoading}
        onCheckedChange={(next) => (next ? save(true) : setConfirming(true))}
      />
      <label id={`${switchId}-label`} htmlFor={switchId} className="text-sm text-text-primary">
        {localize('com_ui_admin_transcripts')}
      </label>
      <OGDialog open={confirming} onOpenChange={setConfirming}>
        <OGDialogTemplate
          title={localize('com_ui_admin_transcripts_off_title')}
          className="max-w-[450px]"
          main={
            <p className="text-left text-sm">{localize('com_ui_admin_transcripts_off_body')}</p>
          }
          selection={{
            selectHandler: () => save(false),
            selectClasses: 'bg-red-700 hover:bg-red-800 text-white',
            selectText: localize('com_ui_admin_transcripts_turn_off'),
          }}
        />
      </OGDialog>
    </div>
  );
}

interface TranscriptsSectionProps {
  agent: AdminAgentUsage;
  /** Set by Read on the students table; `null` lists everyone. */
  student: TranscriptStudent | null;
  onClearStudent: () => void;
  headingRef?: RefObject<HTMLHeadingElement>;
}

export function TranscriptsSection({
  agent,
  student,
  onClearStudent,
  headingRef,
}: TranscriptsSectionProps) {
  const localize = useLocalize();
  const on = agent.transcripts != null;
  const query = useAdminAgentConversationsQuery(agent.agent_id, student?.userId, on);
  const [reading, setReading] = useState<AdminTranscriptConversation | null>(null);
  const rows = query.data?.pages.flatMap((page) => page.conversations) ?? [];

  const sourceLabel = (conversation: AdminTranscriptConversation) => {
    if (conversation.source === 'api') {
      return conversation.apiKeyName
        ? localize('com_ui_admin_source_key', { name: conversation.apiKeyName })
        : localize('com_ui_admin_source_api');
    }
    return localize(
      conversation.source === 'embed'
        ? 'com_ui_admin_source_embed'
        : 'com_ui_admin_source_gieschat',
    );
  };

  const offText = canFlip(agent)
    ? localize('com_ui_admin_transcripts_off_owner')
    : localize('com_ui_admin_transcripts_off');

  return (
    <section aria-labelledby="admin-transcripts-heading" className="mt-8">
      <h2
        id="admin-transcripts-heading"
        ref={headingRef}
        tabIndex={-1}
        className="mb-3 text-lg font-medium text-text-primary"
      >
        {localize('com_ui_admin_transcripts')}
      </h2>
      {!on || agent.transcripts == null ? (
        <p className="text-sm text-text-secondary">{offText}</p>
      ) : (
        <>
          <p className="mb-3 text-sm text-text-secondary">
            {localize('com_ui_admin_transcripts_on', {
              date: formatMessageTime(agent.transcripts.since),
            })}
          </p>
          {student != null && (
            <p className="mb-3 flex flex-wrap items-center gap-2 text-sm text-text-primary">
              {localize('com_ui_admin_transcripts_showing', { name: student.name })}
              <Button variant="outline" size="sm" onClick={onClearStudent}>
                {localize('com_ui_admin_transcripts_show_all')}
              </Button>
            </p>
          )}
          <QueryState
            isLoading={query.isLoading}
            error={query.error}
            isEmpty={rows.length === 0}
            emptyKey="com_ui_admin_transcripts_empty"
            errorKey="com_ui_admin_transcripts_error"
            onRetry={() => void query.refetch()}
          >
            <Table>
              <TableCaption className="sr-only">
                {localize('com_ui_admin_transcripts_caption', { name: agent.name })}
              </TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{localize('com_ui_admin_col_student')}</TableHead>
                  <TableHead scope="col">{localize('com_ui_admin_col_started')}</TableHead>
                  <TableHead scope="col" className="text-right">
                    {localize('com_ui_admin_col_messages')}
                  </TableHead>
                  <TableHead scope="col">{localize('com_ui_admin_col_source')}</TableHead>
                  <TableHead scope="col">{localize('com_ui_admin_col_actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((conversation) => {
                  const name =
                    conversation.student.name || localize('com_ui_admin_transcript_student');
                  const started = formatMessageTime(conversation.createdAt);
                  return (
                    <TableRow key={conversation.conversationId}>
                      <TableCell className="font-medium text-text-primary">{name}</TableCell>
                      <TableCell className="whitespace-nowrap text-text-secondary">
                        {started}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {conversation.messageCount}
                      </TableCell>
                      <TableCell className="text-text-secondary">
                        {sourceLabel(conversation)}
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setReading(conversation)}
                          aria-label={localize('com_ui_admin_transcripts_read_named', {
                            name,
                            date: started,
                          })}
                        >
                          {localize('com_ui_admin_transcripts_read')}
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {query.hasNextPage === true && (
              <Button
                variant="outline"
                className="mt-3"
                disabled={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
              >
                {localize('com_ui_admin_transcripts_older')}
              </Button>
            )}
          </QueryState>
          <TranscriptReader
            agentId={agent.agent_id}
            agentName={agent.name}
            conversation={reading}
            onClose={() => setReading(null)}
          />
        </>
      )}
    </section>
  );
}
