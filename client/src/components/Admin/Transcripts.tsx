import { useEffect, useId, useRef, useState } from 'react';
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
  OGDialogTitle,
  OGDialogContent,
  useToastContext,
  OGDialogDescription,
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

type TranscriptsSettingProps = { labelClass: string } & (
  | { agent: AdminAgentUsage }
  | { agent?: undefined; pending: boolean; onPendingChange: (on: boolean) => void }
);

/**
 * The builder's Transcripts section. On a saved agent a flip saves at once (turning off
 * asks first, because older conversations stay hidden for good); on a new agent the
 * choice is held and applied when the agent is created.
 */
export function TranscriptsSetting(props: TranscriptsSettingProps) {
  const { agent, labelClass } = props;
  const id = useId();
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const update = useUpdateAdminAgentTranscriptsMutation();
  const [confirming, setConfirming] = useState(false);
  const switchRef = useRef<HTMLButtonElement>(null);

  if (agent != null && !canFlip(agent)) {
    return null;
  }

  const save = (enabled: boolean) =>
    agent != null &&
    update.mutate(
      { agentId: agent.agent_id, enabled },
      {
        onError: () =>
          showToast({ message: localize('com_ui_admin_transcripts_save_error'), status: 'error' }),
      },
    );

  const saved = agent?.transcripts ?? null;
  let on = saved != null;
  if (agent == null) {
    on = props.pending;
  } else if (update.isLoading) {
    on = update.variables?.enabled === true;
  }

  let state = localize('com_ui_admin_transcripts_setting_off');
  if (agent == null && on) {
    state = localize('com_ui_admin_transcripts_setting_pending');
  } else if (saved != null) {
    state = localize('com_ui_admin_transcripts_setting_on', {
      date: formatMessageTime(saved.since),
    });
  }

  const onCheckedChange = (next: boolean) => {
    /** `aria-disabled`, not `disabled`, so the switch keeps focus while it saves. */
    if (update.isLoading) {
      return;
    }
    if (agent == null) {
      props.onPendingChange(next);
      return;
    }
    if (next) {
      save(true);
      return;
    }
    setConfirming(true);
  };

  return (
    <div className="mb-3 flex flex-col">
      <span className={labelClass}>{localize('com_ui_admin_transcripts')}</span>
      <div className="flex flex-col gap-1.5 rounded-xl border border-border-light p-3">
        <div className="flex items-center gap-2">
          <Switch
            id={id}
            ref={switchRef}
            aria-labelledby={`${id}-label`}
            aria-describedby={`${id}-state`}
            checked={on}
            aria-disabled={update.isLoading}
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            onCheckedChange={onCheckedChange}
          />
          <label id={`${id}-label`} htmlFor={id} className="text-sm text-text-primary">
            {localize('com_ui_admin_transcripts_setting_label')}
          </label>
        </div>
        <p id={`${id}-state`} className="text-xs text-text-secondary">
          {state}
        </p>
      </div>
      <OGDialog open={confirming} onOpenChange={setConfirming}>
        <OGDialogContent
          role="alertdialog"
          showCloseButton={false}
          className="w-11/12 max-w-md"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            switchRef.current?.focus();
          }}
        >
          <OGDialogTitle>{localize('com_ui_admin_transcripts_off_title')}</OGDialogTitle>
          <OGDialogDescription>{localize('com_ui_admin_transcripts_off_body')}</OGDialogDescription>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirming(false)}>
              {localize('com_ui_cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirming(false);
                save(false);
              }}
            >
              {localize('com_ui_admin_transcripts_turn_off')}
            </Button>
          </div>
        </OGDialogContent>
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
  /** Opens the agent's builder, where the switch lives. */
  onEdit?: () => void;
}

export function TranscriptsSection({
  agent,
  student,
  onClearStudent,
  headingRef,
  onEdit,
}: TranscriptsSectionProps) {
  const localize = useLocalize();
  const on = agent.transcripts != null;
  const query = useAdminAgentConversationsQuery(agent.agent_id, student?.userId, on);
  const [reading, setReading] = useState<AdminTranscriptConversation | null>(null);
  const rows = query.data?.pages.flatMap((page) => page.conversations) ?? [];
  const ownHeadingRef = useRef<HTMLHeadingElement>(null);
  const heading = headingRef ?? ownHeadingRef;
  const readRefs = useRef<(HTMLButtonElement | null)[]>([]);
  /** The row count when Older conversations was pressed; its first new row takes focus. */
  const olderFrom = useRef<number | null>(null);
  const { isFetchingNextPage, hasNextPage } = query;

  useEffect(() => {
    if (olderFrom.current == null || isFetchingNextPage) {
      return;
    }
    const firstNew = readRefs.current[olderFrom.current];
    olderFrom.current = null;
    if (firstNew != null) {
      firstNew.focus();
    } else if (hasNextPage !== true) {
      heading.current?.focus();
    }
  }, [isFetchingNextPage, hasNextPage, rows.length, heading]);

  const loadOlder = () => {
    if (isFetchingNextPage) {
      return;
    }
    olderFrom.current = rows.length;
    void query.fetchNextPage();
  };

  const showAll = () => {
    onClearStudent();
    heading.current?.focus();
  };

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
        ref={heading}
        tabIndex={-1}
        className="mb-3 text-lg font-medium text-text-primary"
      >
        {localize('com_ui_admin_transcripts')}
      </h2>
      {!on || agent.transcripts == null ? (
        <>
          <p className="text-sm text-text-secondary">{offText}</p>
          {canFlip(agent) && onEdit != null && (
            <Button variant="outline" className="mt-3" onClick={onEdit}>
              {localize('com_ui_admin_edit_agent', { name: agent.name })}
            </Button>
          )}
        </>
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
              <Button variant="outline" size="sm" onClick={showAll}>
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
                {rows.map((conversation, index) => {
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
                          ref={(node: HTMLButtonElement | null) => {
                            readRefs.current[index] = node;
                          }}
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
            {hasNextPage === true && (
              <Button
                variant="outline"
                className="mt-3 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                aria-disabled={isFetchingNextPage}
                onClick={loadOlder}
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
