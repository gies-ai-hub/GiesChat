import React, { Fragment, useEffect, useCallback } from 'react';
import {
  Table,
  TableRow,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableCaption,
} from '@librechat/client';
import type { AdminAgentUsage, AdminAgentDraft, AdminDashboardView } from 'librechat-data-provider';
import type { AgentPeopleLists } from './Drafts/CollaboratorsDialog';
import type { AgentActionHandlers } from './AgentActions';
import type { TranslationKeys } from '~/hooks';
import { useAdminAgentUsageQuery } from '~/data-provider';
import { formatLastActivity } from './activity';
import AgentActions from './AgentActions';
import { DraftsPanel } from './Drafts';
import { useLocalize } from '~/hooks';
import QueryState from './QueryState';

type CallerRole = 'owner' | 'coAdmin' | 'collaborator' | 'editor';

/** Anyone else in the dashboard scope reached it through an Editor share. */
const roleOf = (agent: AdminAgentUsage): CallerRole => {
  if (agent.isAuthor) {
    return 'owner';
  }
  if (agent.isCoAdmin) {
    return 'coAdmin';
  }
  return agent.isCollaborator ? 'collaborator' : 'editor';
};

const NEUTRAL_CHIP = 'border-border-light bg-surface-tertiary text-text-primary';

const ROLE_CHIPS: Record<CallerRole, { label: TranslationKeys; className: string }> = {
  owner: {
    label: 'com_ui_admin_role_owner',
    className:
      'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-200',
  },
  coAdmin: {
    label: 'com_ui_admin_role_coadmin',
    className:
      'border-indigo-200 bg-indigo-50 text-indigo-800 dark:border-indigo-900 dark:bg-indigo-950 dark:text-indigo-200',
  },
  collaborator: { label: 'com_ui_admin_role_collaborator', className: NEUTRAL_CHIP },
  editor: { label: 'com_ui_role_editor', className: NEUTRAL_CHIP },
};

interface AgentUsageTableProps extends AgentActionHandlers {
  groupId: string;
  days: number;
  /** `admin` lists every owner's agents, with an Owner column in place of Status. */
  view?: AdminDashboardView;
  /** The agent whose drafts row is open; the dashboard owns it so a card can open it too. */
  expandedId: string | null;
  onSelectAgent: (agent: AdminAgentUsage) => void;
  onEditDraft: (draftId: string, agent: AdminAgentUsage) => void;
  onTestLink: (draft: AdminAgentDraft, agent: AdminAgentUsage) => void;
  onOpenDraft: (draftId: string) => void;
  onManageCollaborators: (agent: AdminAgentUsage, people: AgentPeopleLists) => void;
}

export default function AgentUsageTable({
  groupId,
  days,
  view,
  expandedId,
  onSelectAgent,
  onEditDraft,
  onTestLink,
  onOpenDraft,
  onManageCollaborators,
  ...actions
}: AgentUsageTableProps) {
  const localize = useLocalize();
  const params = { days, ...(groupId ? { groupId } : {}), ...(view ? { view } : {}) };
  const { data, isLoading, error, refetch } = useAdminAgentUsageQuery(params);

  const handleRetry = useCallback(() => {
    void refetch();
  }, [refetch]);

  /** A card's drafts icon opens a row further down the page, so bring it into view. */
  useEffect(() => {
    if (expandedId != null) {
      document.getElementById(`drafts-${expandedId}`)?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [expandedId]);

  const agents = data?.agents ?? [];
  /** Ranks agents against the busiest one in view, so a chart repeating this column isn't needed. */
  const maxConversations = Math.max(1, ...agents.map((agent) => agent.conversationCount));

  return (
    <QueryState
      isLoading={isLoading}
      error={error}
      isEmpty={agents.length === 0}
      emptyKey="com_ui_admin_agents_empty"
      errorKey="com_ui_admin_agents_error"
      onRetry={handleRetry}
    >
      {/* Tight cells and buttons so a row fits the dashboard column on a laptop. ponytail: the
          chat's wide-table class gives a visible scrollbar for narrower windows, since the
          app-wide one is 0.1em tall. */}
      <div data-tour="admin-agent-table" className="markdown-table-wrapper">
        <Table unwrapped className="[&_td]:px-2 [&_th]:px-2">
          <TableCaption className="sr-only">
            {localize(view ? 'com_ui_admin_all_agents_caption' : 'com_ui_admin_agents_caption')}
          </TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{localize('com_ui_admin_col_agent')}</TableHead>
              {view && <TableHead scope="col">{localize('com_ui_admin_col_owner')}</TableHead>}
              <TableHead scope="col">{localize('com_ui_admin_col_course')}</TableHead>
              {!view && <TableHead scope="col">{localize('com_ui_admin_col_status')}</TableHead>}
              <TableHead scope="col" className="text-right">
                {localize('com_ui_admin_col_conversations')}
              </TableHead>
              <TableHead scope="col" className="text-right">
                {localize('com_ui_admin_col_students')}
              </TableHead>
              <TableHead scope="col" className="text-right">
                {localize('com_ui_admin_col_messages')}
              </TableHead>
              <TableHead scope="col">{localize('com_ui_admin_col_last_activity')}</TableHead>
              <TableHead scope="col" className="w-px text-right">
                <span className="sr-only">{localize('com_ui_admin_col_actions')}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {agents.map((agent) => (
              <Fragment key={agent.agent_id}>
                <TableRow>
                  <TableCell>
                    <button
                      type="button"
                      className="rounded text-left font-medium text-text-primary underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring-primary dark:focus-visible:outline-border-heavy"
                      aria-label={localize('com_ui_admin_view_progress', { name: agent.name })}
                      onClick={() => onSelectAgent(agent)}
                    >
                      {agent.name}
                    </button>
                  </TableCell>
                  {view && (
                    <TableCell>
                      <span
                        className="block font-medium text-text-primary"
                        title={agent.owner?.email || undefined}
                      >
                        {agent.owner?.name || localize('com_ui_admin_owner_unknown')}
                      </span>
                      {agent.owner?.email && <span className="sr-only">{agent.owner.email}</span>}
                    </TableCell>
                  )}
                  <TableCell className="whitespace-nowrap text-text-secondary">
                    {agent.course != null && agent.course !== ''
                      ? agent.course
                      : localize('com_ui_none')}
                  </TableCell>
                  {!view && (
                    <TableCell className="whitespace-nowrap">
                      <span className="flex flex-wrap items-center gap-1">
                        <span className="rounded-full border border-green-200 bg-green-50 px-2 text-[11px] font-semibold text-green-900 dark:border-green-900 dark:bg-green-950 dark:text-green-200">
                          {localize('com_ui_admin_status_production', { version: agent.version })}
                        </span>
                        {agent.draftCount > 0 && (
                          <span className="rounded-full border border-orange-200 bg-orange-50 px-2 text-[11px] font-semibold text-orange-800 dark:border-orange-900 dark:bg-orange-950 dark:text-orange-300">
                            {localize(
                              agent.draftCount === 1
                                ? 'com_ui_admin_status_drafts_one'
                                : 'com_ui_admin_status_drafts_other',
                              { count: agent.draftCount },
                            )}
                          </span>
                        )}
                        <span
                          className={`rounded-full border px-2 text-[11px] font-semibold ${ROLE_CHIPS[roleOf(agent)].className}`}
                        >
                          {localize(ROLE_CHIPS[roleOf(agent)].label)}
                        </span>
                      </span>
                    </TableCell>
                  )}
                  <TableCell className="text-right tabular-nums">
                    <span className="flex items-center justify-end gap-2">
                      <span
                        className="h-1.5 w-9 overflow-hidden rounded-full bg-surface-secondary"
                        aria-hidden="true"
                      >
                        <span
                          data-usage-bar
                          className="block h-full rounded-full bg-[#2a78d6] dark:bg-[#3987e5]"
                          style={{
                            width: `${(agent.conversationCount / maxConversations) * 100}%`,
                          }}
                        />
                      </span>
                      {agent.conversationCount}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{agent.userCount}</TableCell>
                  <TableCell className="text-right tabular-nums">{agent.messageCount}</TableCell>
                  <TableCell className="whitespace-nowrap text-text-secondary">
                    {formatLastActivity(agent.lastActivity) ?? localize('com_ui_none')}
                  </TableCell>
                  <TableCell className="text-right">
                    <AgentActions
                      className="gap-0 [&_button]:px-1.5"
                      agent={agent}
                      draftsExpanded={expandedId === agent.agent_id}
                      {...actions}
                    />
                  </TableCell>
                </TableRow>
                {expandedId === agent.agent_id && (
                  <TableRow id={`drafts-${agent.agent_id}`}>
                    <TableCell colSpan={8} className="bg-surface-secondary p-2">
                      <DraftsPanel
                        agent={agent}
                        onEditDraft={(draftId) => onEditDraft(draftId, agent)}
                        onTestLink={(draft) => onTestLink(draft, agent)}
                        onOpenInChat={onOpenDraft}
                        onManageCollaborators={onManageCollaborators}
                      />
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </div>
    </QueryState>
  );
}
