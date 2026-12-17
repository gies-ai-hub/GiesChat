import React, { useRef, useMemo, useEffect, useCallback } from 'react';
import { Dropdown } from '@librechat/client';
import { packRows, resolveLayout } from 'librechat-data-provider';
import type { AdminDashboardView, AdminAgentUsage } from 'librechat-data-provider';
import type { Option } from '@librechat/client';
import { useAdminAgentAnalyticsQuery, useAdminDashboardLayoutQuery } from '~/data-provider';
import { PANEL_ORDER, SPAN_CLASS, columnsFor, panelFor } from './registry';
import { useLiveAnnouncer } from '~/Providers';
import { useLocalize } from '~/hooks';
import QueryState from '../QueryState';
import Customize from './Customize';

/** Sentinel for "every agent". Must be non-empty: `Dropdown` renders an empty label for `''`. */
const ALL_AGENTS = 'all';
const AGENT_LABEL_ID = 'admin-analytics-agent-label';

interface AnalyticsSectionProps {
  /** Empty string means unfiltered, matching how the tables read the class filter. */
  groupId: string;
  days: number;
  /** Empty string means every source: GiesChat, embeds, and API keys together. */
  source: string;
  /** `admin` covers every owner's agents. */
  view?: AdminDashboardView;
  /** The agents the picker offers, in the dashboard's own order. */
  agents: AdminAgentUsage[];
  /** Empty string means every agent. */
  agentId: string;
  onAgentChange: (agentId: string) => void;
}

/**
 * Class-wide activity for the agents the caller can edit. Aggregate only — the
 * endpoint identifies no student, and neither does anything rendered here.
 *
 * Panels render from the caller's saved layout. A failed or absent layout resolves to
 * the default, which packs to exactly the grid this section used before it became
 * customizable — a display preference must never be able to take the analytics down.
 */
export default function AnalyticsSection({
  groupId,
  days,
  source,
  view,
  agents,
  agentId,
  onAgentChange,
}: AnalyticsSectionProps) {
  const localize = useLocalize();
  const { announcePolite } = useLiveAnnouncer();
  const headingRef = useRef<HTMLHeadingElement>(null);
  /** Named on a pick and spoken once its numbers settle, so first load and other filters stay quiet. */
  const announceFor = useRef<string | null>(null);

  /** An agent that left the list (deleted, or another view) falls back to every agent. */
  const picked = agents.find((agent) => agent.agent_id === agentId);
  const pickedId = picked?.agent_id ?? '';
  const params = {
    days,
    ...(groupId ? { groupId } : {}),
    ...(source ? { source } : {}),
    ...(pickedId ? { agentId: pickedId } : {}),
    ...(view ? { view } : {}),
  };
  /** Previous numbers stay up while a pick loads, so Customize and the panels never unmount under focus. */
  const { data, isLoading, isFetching, error, refetch } = useAdminAgentAnalyticsQuery(params, {
    keepPreviousData: true,
  });
  const { data: layoutData } = useAdminDashboardLayoutQuery();

  const agentOptions = useMemo<Option[]>(
    () => [
      { value: ALL_AGENTS, label: localize('com_ui_admin_analytics_all_agents') },
      ...agents.map((agent) => ({
        value: agent.agent_id,
        label:
          agent.owner != null
            ? `${agent.name} · ${agent.owner.name || agent.owner.email}`
            : agent.name,
      })),
    ],
    [agents, localize],
  );

  const handleAgentChange = useCallback(
    (value: string) => {
      const next = value === ALL_AGENTS ? '' : value;
      if (next === pickedId) {
        return;
      }
      announceFor.current = agentOptions.find((option) => option.value === value)?.label ?? '';
      onAgentChange(next);
    },
    [agentOptions, pickedId, onAgentChange],
  );

  useEffect(() => {
    if (announceFor.current == null || isFetching) {
      return;
    }
    const name = announceFor.current;
    announceFor.current = null;
    if (data == null) {
      return;
    }
    const showing = localize('com_ui_admin_analytics_showing', { name });
    announcePolite({
      message:
        data.conversationCount === 0
          ? `${showing} ${localize('com_ui_admin_analytics_empty')}`
          : showing,
      isStatus: true,
    });
  }, [data, isFetching, announcePolite, localize]);

  /** A failed load swaps the panels for the error, so focus left inside them lands on the heading. */
  useEffect(() => {
    if (error != null && document.activeElement === document.body) {
      headingRef.current?.focus();
    }
  }, [error]);

  const layout = useMemo(() => resolveLayout(layoutData?.panels, PANEL_ORDER), [layoutData]);

  const packed = useMemo(
    () =>
      packRows(
        layout.filter((panel) => panel.visible),
        (panel) => columnsFor(panel.id),
      ),
    [layout],
  );

  const handleRetry = useCallback(() => {
    void refetch();
  }, [refetch]);

  return (
    <section aria-labelledby="admin-analytics-heading" className="mb-8">
      <div data-tour="admin-analytics" className="mb-3 flex flex-wrap items-center gap-3">
        <h2
          id="admin-analytics-heading"
          ref={headingRef}
          tabIndex={-1}
          className="text-lg font-medium text-text-primary"
        >
          {picked != null
            ? localize('com_ui_admin_analytics_heading_agent', { name: picked.name })
            : localize(
                view ? 'com_ui_admin_analytics_heading_all' : 'com_ui_admin_analytics_heading',
              )}
        </h2>
        {/* Outside the data guard: a failed load must never unmount the control that caused it. */}
        {agents.length > 1 && (
          <div className="flex items-center gap-2">
            <span id={AGENT_LABEL_ID} className="text-sm text-text-secondary">
              {localize('com_ui_admin_analytics_agent')}
            </span>
            <Dropdown
              value={pickedId || ALL_AGENTS}
              options={agentOptions}
              onChange={handleAgentChange}
              aria-labelledby={AGENT_LABEL_ID}
              className="max-w-[16rem]"
              testId="admin-agent-select"
            />
          </div>
        )}
        {/* Nothing to arrange while the analytics are loading, forbidden, erroring, or empty. */}
        {data != null && (
          <div className="ml-auto">
            <Customize layout={layout} />
          </div>
        )}
      </div>
      <QueryState
        isLoading={isLoading}
        error={error}
        isEmpty={data != null && data.conversationCount === 0}
        emptyKey="com_ui_admin_analytics_empty"
        errorKey="com_ui_admin_analytics_error"
        onRetry={handleRetry}
      >
        {data != null && packed.length === 0 && (
          <p
            className="rounded-xl border border-border-light bg-surface-secondary px-4 py-10 text-center text-text-secondary"
            role="status"
          >
            {localize('com_ui_admin_panels_all_hidden')}
          </p>
        )}
        {data != null && packed.length > 0 && (
          <div aria-busy={isFetching} className="grid gap-3 lg:grid-cols-5">
            {packed.map(({ panel, columns }) => {
              const definition = panelFor(panel.id);
              if (definition === undefined) {
                return null;
              }
              const { Component } = definition;
              return (
                <div key={panel.id} className={SPAN_CLASS[columns]}>
                  <Component data={data} params={params} />
                </div>
              );
            })}
          </div>
        )}
      </QueryState>
    </section>
  );
}
