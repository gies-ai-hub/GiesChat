import React, { useRef, useMemo, useState, useEffect, useCallback } from 'react';
import { useRecoilValue } from 'recoil';
import { ArrowLeft, Bot, Shield, MessageSquare } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Dropdown,
  OGDialog,
  OGDialogTitle,
  OGDialogContent,
  OGDialogDescription,
  useToastContext,
} from '@librechat/client';
import { QueryKeys, Permissions, PermissionTypes } from 'librechat-data-provider';
import type {
  AdminAgentUsage,
  AdminAgentDraft,
  AdminStudentUsage,
  AdminDashboardView,
} from 'librechat-data-provider';
import type { Option } from '@librechat/client';
import type { UnsavedAgentChanges } from '~/components/SidePanel/Agents/AgentPanel';
import type { AgentPeopleLists } from './Drafts/CollaboratorsDialog';
import type { AgentActionHandlers } from './AgentActions';
import type { TranscriptStudent } from './Transcripts';
import type { DashboardTab } from './Views';
import AgentPanelSwitch from '~/components/SidePanel/Agents/AgentPanelSwitch';
import { CollaboratorsDialog, DraftUpdate } from './Drafts';
import { ADMIN_TOUR_STEPS, ADMIN_TOUR_OPTIONS } from './tour';
import { useTourOnReplay } from '~/components/Tour';
import { TranscriptsSetting, TranscriptsSection } from './Transcripts';
import {
  useAdminAccess,
  useAdminGroupsQuery,
  useAdminApiKeysQuery,
  useAdminAgentUsageQuery,
  useOpenAdminAgentChatMutation,
  useOpenAdminAgentDraftMutation,
  useUpdateAdminAgentTranscriptsMutation,
} from '~/data-provider';
import { useDocumentTitle, useHasAccess, useLocalize } from '~/hooks';
import Views, { VIEW_PANEL_ID, viewTabId } from './Views';
import Testing from './Testing';
import StudentProgressTable from './StudentProgressTable';
import AgentUsageTable from './AgentUsageTable';
import ShareWithClass from './ShareWithClass';
import WeeklyDigest from './WeeklyDigest';
import Testers from './Testers';
import EmbedDialog from './EmbedDialog';
import ApiAccessDialog from './ApiAccessDialog';
import AgentCards from './AgentCards';
import AgentLink from './AgentLink';
import AnalyticsSection from './Analytics';
import { NotificationSeverity, isEphemeralAgent } from '~/common';
import store from '~/store';

const DAY_WINDOWS = [7, 30, 90] as const;
/** Sentinel for "no class filter". Must be non-empty — `Dropdown` renders an empty label for `''`. */
const ALL_CLASSES = 'all';
/** Sentinel for "no source filter"; the analytics endpoint reads it as unfiltered too. */
const ALL_SOURCES = 'all';
const GROUP_PAGE_SIZE = 200;
/** Stamped on agents built here; the usage endpoint lists only these. Must match the server. */
const DASHBOARD_ORIGIN = 'dashboard';
/** Class agents start on this deployment; it is listed under the endpoint in librechat.yaml. */
const DASHBOARD_MODEL = { provider: 'Azure OpenAI', model: 'gpt-6-luna' };
/** Class agents may hold more File Context documents than a chat message may attach. */
const DASHBOARD_DOCUMENT_LIMIT = 100;

const BUILDER_DIALOG_CLASS = 'max-h-[90vh] w-11/12 max-w-3xl overflow-y-auto';

/** The drill-down lives in the URL, so browser back and the sidebar link return to the list. */
const AGENT_PARAM = 'agent';
/** `?view=admin` is the Admin tab: every owner's agents, for `manage:agents` holders. */
const VIEW_PARAM = 'view';
const NO_PEOPLE: AgentPeopleLists = {
  owners: [],
  pendingOwners: [],
  collaborators: [],
  pending: [],
  coAdmins: [],
  pendingCoAdmins: [],
};

/** Unsaved builder work held back by the discard prompt, and how to close its dialog. */
interface PendingDiscard {
  unsaved: UnsavedAgentChanges;
  isNew: boolean;
  close: () => void;
}

export default function AdminDashboard() {
  const localize = useLocalize();
  useDocumentTitle(`${localize('com_ui_admin_dashboard')} | GiesChat`);
  useTourOnReplay(ADMIN_TOUR_STEPS, ADMIN_TOUR_OPTIONS);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  /** The dashboard is open to every signed-in user; only the class list needs `read:groups`. */
  const {
    hasAdminAccess: canPickClass,
    canAdminAgents,
    isTester,
    isLoading: isCheckingAccess,
  } = useAdminAccess();
  const user = useRecoilValue(store.user);
  const canCreateAgents = useHasAccess({
    permissionType: PermissionTypes.AGENTS,
    permission: Permissions.CREATE,
  });

  const [groupId, setGroupId] = useState<string>(ALL_CLASSES);
  const [days, setDays] = useState<number>(30);
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedAgentId = searchParams.get(AGENT_PARAM);
  /** Trusts the URL while the capability check runs, so a reload does not flash My agents. */
  const view: AdminDashboardView | undefined =
    searchParams.get(VIEW_PARAM) === 'admin' && (canAdminAgents || isCheckingAccess)
      ? 'admin'
      : undefined;
  const showTesting = searchParams.get(VIEW_PARAM) === 'testing' && (isTester || isCheckingAccess);
  const tab: DashboardTab = showTesting ? 'testing' : view;
  const hasTabs = canAdminAgents || isTester;
  const viewParams = useMemo(() => {
    const params: Record<string, string> = {};
    if (view) {
      params[VIEW_PARAM] = view;
    }
    return params;
  }, [view]);
  const [editingAgent, setEditingAgent] = useState<AdminAgentUsage | null>(null);
  /** The production agent whose draft is open in the editor, so the editor can offer an update. */
  const [editingDraftOf, setEditingDraftOf] = useState<string | null>(null);
  const [embeddingAgent, setEmbeddingAgent] = useState<AdminAgentUsage | null>(null);
  const [apiAgent, setApiAgent] = useState<AdminAgentUsage | null>(null);
  /** Transcripts picked in the Build dialog, applied once the agent exists. */
  const [newAgentTranscripts, setNewAgentTranscripts] = useState(false);
  const transcriptsUpdate = useUpdateAdminAgentTranscriptsMutation();
  const { showToast } = useToastContext();
  const [draftsOpenFor, setDraftsOpenFor] = useState<string | null>(null);
  const [source, setSource] = useState<string>(ALL_SOURCES);
  /** Narrows the analytics only; kept here so it survives opening an agent and coming back. */
  const [analyticsAgent, setAnalyticsAgent] = useState('');
  const [isBuilding, setIsBuilding] = useState(false);
  const [collaboratorsFor, setCollaboratorsFor] = useState<{
    agent: AdminAgentUsage;
    people: AgentPeopleLists;
  } | null>(null);
  /** What the open builder holds unsaved; read only when it is about to close. */
  const unsavedWork = useRef<UnsavedAgentChanges | null>(null);
  const [discard, setDiscard] = useState<PendingDiscard | null>(null);
  const [isDiscardOpen, setIsDiscardOpen] = useState(false);
  const agentsSectionRef = useRef<HTMLElement>(null);
  const agentsHeadingRef = useRef<HTMLHeadingElement>(null);
  const studentsHeadingRef = useRef<HTMLHeadingElement>(null);
  const transcriptsHeadingRef = useRef<HTMLHeadingElement>(null);
  /** Read on a student row; kept with its agent so moving to another agent drops it. */
  const [transcriptStudent, setTranscriptStudent] = useState<
    (TranscriptStudent & { agentId: string }) | null
  >(null);
  /** Opening an agent or going back unmounts the focused control; this says where focus goes. */
  const refocus = useRef<'students' | AdminAgentUsage | null>(null);

  const { data: groupData, error: groupsError } = useAdminGroupsQuery(
    { limit: GROUP_PAGE_SIZE },
    { enabled: canPickClass },
  );

  /** The tables treat an empty string as "unfiltered", which is what `all` means here. */
  const groupFilter = groupId === ALL_CLASSES ? '' : groupId;

  /**
   * Same query key as the cards and table, so this costs no request. The list carries every
   * scoped agent whatever the filters; `keepPreviousData` holds the drill-down open while a
   * new class or window loads.
   */
  const { data: usageData } = useAdminAgentUsageQuery(
    { days, ...(groupFilter ? { groupId: groupFilter } : {}), ...(view ? { view } : {}) },
    { keepPreviousData: true },
  );
  const selectedAgent = useMemo(
    () => usageData?.agents.find((agent) => agent.agent_id === selectedAgentId) ?? null,
    [usageData, selectedAgentId],
  );
  const shownAgentId = selectedAgent?.agent_id ?? null;
  /** The latest row, so the builder's Transcripts setting reflects a flip it just saved. */
  const agentRow = (agentId: string) =>
    usageData?.agents.find((agent) => agent.agent_id === agentId);
  /** The Build dialog can also switch to an existing agent, which then saves on flip. */
  const renderNewAgentTranscripts = (agentId: string, labelClass: string) => {
    if (isEphemeralAgent(agentId)) {
      return (
        <TranscriptsSetting
          pending={newAgentTranscripts}
          onPendingChange={setNewAgentTranscripts}
          labelClass={labelClass}
        />
      );
    }
    const row = agentRow(agentId);
    return row != null ? <TranscriptsSetting agent={row} labelClass={labelClass} /> : null;
  };

  useEffect(() => {
    const target = refocus.current;
    refocus.current = null;
    const active = document.activeElement;
    if (target == null || (active != null && active !== document.body)) {
      return;
    }
    if (target === 'students') {
      studentsHeadingRef.current?.focus();
      return;
    }
    const label = localize('com_ui_admin_view_progress', { name: target.name });
    const buttons = agentsSectionRef.current?.querySelectorAll('button') ?? [];
    const row = Array.from(buttons).find((button) => button.getAttribute('aria-label') === label);
    (row ?? agentsHeadingRef.current)?.focus();
  }, [shownAgentId, localize]);

  /**
   * A deleted agent's row leaves with the refetched list, taking the focused delete button (the
   * confirm dialog hands focus back to it) with it. Then focus the list's heading.
   */
  const focusAfterDelete = useRef(false);
  useEffect(() => {
    if (!focusAfterDelete.current) {
      return;
    }
    focusAfterDelete.current = false;
    const active = document.activeElement;
    if (active == null || active === document.body) {
      agentsHeadingRef.current?.focus();
    }
  }, [usageData]);

  const classOptions = useMemo<Option[]>(() => {
    const groups = groupData?.groups ?? [];
    return [
      { value: ALL_CLASSES, label: localize('com_ui_admin_all_classes') },
      ...groups.map((group) => ({ value: group._id, label: group.name })),
    ];
  }, [groupData, localize]);

  const { data: apiKeyData } = useAdminApiKeysQuery(view);

  const sourceOptions = useMemo<Option[]>(
    () => [
      { value: ALL_SOURCES, label: localize('com_ui_admin_source_all') },
      { value: 'gieschat', label: localize('com_ui_admin_source_gieschat') },
      { value: 'embed', label: localize('com_ui_admin_source_embed') },
      { value: 'api', label: localize('com_ui_admin_source_api') },
      ...(apiKeyData?.keys ?? []).map((key) => ({
        value: key.id,
        label: localize('com_ui_admin_source_key', { name: key.name }),
      })),
    ],
    [apiKeyData, localize],
  );

  /** A revoked key leaves the list; fall back to every source rather than a blank label. */
  const sourceValue = sourceOptions.some((option) => option.value === source)
    ? source
    : ALL_SOURCES;

  /** ponytail: a hint, not pagination — add paging if anyone actually teaches 200+ classes. */
  const hasMoreClasses = (groupData?.total ?? 0) > (groupData?.groups.length ?? 0);

  const dayOptions = useMemo<Option[]>(
    () =>
      DAY_WINDOWS.map((window) => ({
        value: String(window),
        label: localize('com_ui_admin_last_days', { count: window }),
      })),
    [localize],
  );

  const handleDaysChange = useCallback((value: string) => {
    setDays(Number(value));
  }, []);

  const handleUnsavedChange = useCallback((unsaved: UnsavedAgentChanges | null) => {
    unsavedWork.current = unsaved;
  }, []);

  /** Escape, an outside click and the X all land here; unsaved work asks before it is lost. */
  const confirmClose =
    (isNew: boolean, onOpenChange: (open: boolean) => void) => (open: boolean) => {
      const unsaved = unsavedWork.current;
      if (open || unsaved == null) {
        onOpenChange(open);
        return;
      }
      setDiscard({
        unsaved,
        isNew,
        close: () => {
          unsavedWork.current = null;
          setIsDiscardOpen(false);
          onOpenChange(false);
        },
      });
      setIsDiscardOpen(true);
    };

  /**
   * Closing the builder refetches usage so an agent created here appears in the table
   * straight away, rather than only after a manual reload.
   */
  const handleBuilderOpenChange = useCallback(
    (open: boolean) => {
      setIsBuilding(open);
      if (!open) {
        setNewAgentTranscripts(false);
        queryClient.invalidateQueries([QueryKeys.adminAgentUsage]);
      }
    },
    [queryClient],
  );

  /**
   * The builder does not close itself, so without this a freshly created agent sits
   * behind an open dialog and the list never refreshes — the usage query opts out of
   * refetch-on-mount, so only this invalidation brings it back.
   *
   * Creating an agent does not switch the conversation to it either: with
   * `modelSpecs.prioritize`, a new chat starts on the default spec, so a professor who
   * builds an agent and types straight away is talking to the default model and its
   * instructions never apply. `agent_id` is an honoured deep-link param, which avoids
   * depending on the chat providers this route sits outside of.
   */
  const handleReadStudent = useCallback(
    (student: AdminStudentUsage) => {
      if (selectedAgentId == null) {
        return;
      }
      setTranscriptStudent({
        agentId: selectedAgentId,
        userId: student.userId,
        name: student.name,
      });
      transcriptsHeadingRef.current?.focus();
    },
    [selectedAgentId],
  );

  const openAgentChat = useCallback(
    (agentId: string) => navigate(`/c/new?agent_id=${encodeURIComponent(agentId)}`),
    [navigate],
  );

  /** Awaited so the chat it opens already shows students the transcripts notice. */
  const handleAgentCreated = useCallback(
    async (agentId: string) => {
      if (newAgentTranscripts) {
        try {
          await transcriptsUpdate.mutateAsync({ agentId, enabled: true });
        } catch {
          showToast({
            message: localize('com_ui_admin_transcripts_create_error'),
            status: 'error',
          });
        }
      }
      handleBuilderOpenChange(false);
      openAgentChat(agentId);
    },
    [
      localize,
      showToast,
      openAgentChat,
      transcriptsUpdate,
      newAgentTranscripts,
      handleBuilderOpenChange,
    ],
  );

  /** `owner` is set in the Admin view only; anyone else's agent is reached as an admin. */
  const ownedByOther = (agent: AdminAgentUsage | null) =>
    agent?.owner != null && agent.owner.id !== user?.id;

  const chatAccess = useOpenAdminAgentChatMutation();
  /** The chat lists only agents shared with the caller, so an admin is given viewer access first. */
  const handleOpenAgent = (agent: AdminAgentUsage) => {
    if (!ownedByOther(agent)) {
      openAgentChat(agent.agent_id);
      return;
    }
    chatAccess.mutate(agent.agent_id, {
      onSuccess: () => openAgentChat(agent.agent_id),
      onError: () =>
        showToast({
          message: localize('com_ui_admin_open_chat_error'),
          severity: NotificationSeverity.ERROR,
        }),
    });
  };

  /** A draft is an ordinary agent, so the existing edit dialog opens on its id; only the title changes. */
  const handleEditDraft = useCallback((draftId: string, agent: AdminAgentUsage) => {
    setEditingDraftOf(agent.agent_id);
    setEditingAgent({ ...agent, agent_id: draftId });
  }, []);

  const openDraft = useOpenAdminAgentDraftMutation();
  /** Find-or-create, so the same pencil starts a collaborator's draft and reopens it later. */
  const handleEditOwnDraft = useCallback(
    (agent: AdminAgentUsage) =>
      openDraft.mutate(agent.agent_id, {
        onSuccess: (result) => handleEditDraft(result.draft_id, agent),
      }),
    [openDraft, handleEditDraft],
  );

  /** The embed dialog only reads id, name, description and the live embed settings. */
  const handleTestLink = useCallback(
    (draft: AdminAgentDraft, agent: AdminAgentUsage) =>
      setEmbeddingAgent({ ...agent, agent_id: draft.draft_id, embed: draft.embed }),
    [],
  );

  const handleManageCollaborators = useCallback(
    (agent: AdminAgentUsage, people: AgentPeopleLists) => setCollaboratorsFor({ agent, people }),
    [],
  );

  /**
   * Reuses the builder's invalidation so a renamed or re-described agent refreshes in the
   * table on close. Unlike the create path, this must not navigate — the professor stays
   * on the dashboard.
   */
  const handleEditOpenChange = useCallback(
    (open: boolean) => {
      if (open) {
        return;
      }
      setEditingAgent(null);
      setEditingDraftOf(null);
      queryClient.invalidateQueries([QueryKeys.adminAgentUsage]);
      queryClient.invalidateQueries([QueryKeys.adminAgentDrafts]);
    },
    [queryClient],
  );

  /** Switching between agents replaces the entry, so one browser back always lands on the list. */
  const handleSelectAgent = useCallback(
    (agent: AdminAgentUsage) => {
      refocus.current = 'students';
      setSearchParams(
        { ...viewParams, [AGENT_PARAM]: agent.agent_id },
        { replace: selectedAgent != null },
      );
    },
    [setSearchParams, selectedAgent, viewParams],
  );

  const handleBack = useCallback(() => {
    refocus.current = selectedAgent;
    setSearchParams(viewParams);
  }, [setSearchParams, selectedAgent, viewParams]);

  const handleViewChange = useCallback(
    (next: DashboardTab) => {
      setDraftsOpenFor(null);
      setSearchParams(next ? { [VIEW_PARAM]: next } : {});
    },
    [setSearchParams],
  );

  /** One drafts row at a time. It lives in the table, so a card's toggle first leaves an open agent. */
  const handleToggleDrafts = useCallback(
    (agent: AdminAgentUsage) => {
      if (selectedAgent != null) {
        handleBack();
        setDraftsOpenFor(agent.agent_id);
        return;
      }
      setDraftsOpenFor((current) => (current === agent.agent_id ? null : agent.agent_id));
    },
    [selectedAgent, handleBack],
  );

  const handleAgentDeleted = useCallback(() => {
    focusAfterDelete.current = true;
    return queryClient.invalidateQueries([QueryKeys.adminAgentUsage]);
  }, [queryClient]);

  /** The same icon row sits on each agent card and each table row. */
  const agentActions: AgentActionHandlers = {
    onOpenAgent: handleOpenAgent,
    onEditAgent: setEditingAgent,
    onEditOwnDraft: handleEditOwnDraft,
    onEmbedAgent: setEmbeddingAgent,
    onApiAccess: setApiAgent,
    onToggleDrafts: handleToggleDrafts,
    onDeleted: handleAgentDeleted,
  };

  /** Nested in whichever builder dialog is open, so it stacks above it and traps focus there. */
  const discardConfirm = (
    <DiscardConfirm
      pending={discard}
      open={isDiscardOpen}
      onKeepEditing={() => setIsDiscardOpen(false)}
    />
  );

  /**
   * `Root` gives every route a fixed-height `overflow-hidden` shell and expects the
   * route to own its scrolling, the way the marketplace does. Without this container
   * everything below the fold is clipped outright.
   */
  return (
    <main
      data-testid="admin-scroll"
      className="h-full w-full overflow-y-auto text-text-primary md:scroll-pt-14"
    >
      <div className="mx-auto w-full max-w-5xl px-4 py-8">
        <header className="mb-6 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1
              id="admin-dashboard-heading"
              tabIndex={-1}
              className="text-2xl font-semibold text-text-primary"
            >
              {localize('com_ui_admin_dashboard')}
            </h1>
            <p className="mt-1 text-text-secondary">
              {localize(
                view
                  ? 'com_ui_admin_dashboard_description_all'
                  : 'com_ui_admin_dashboard_description',
              )}
            </p>
          </div>
        </header>

        {hasTabs && (
          <Views
            view={tab}
            onChange={handleViewChange}
            canAdmin={canAdminAgents}
            canReview={isTester}
          />
        )}

        <div
          id={VIEW_PANEL_ID}
          {...(hasTabs ? { role: 'tabpanel', 'aria-labelledby': viewTabId(tab) } : {})}
        >
          {showTesting ? (
            <Testing />
          ) : (
            <>
              <section
                className="mb-6 flex flex-wrap items-center gap-3"
                aria-label={localize('com_ui_admin_filters')}
              >
                <div data-tour="admin-filters" className="flex flex-wrap items-center gap-3">
                  <Dropdown
                    value={groupId}
                    options={classOptions}
                    onChange={setGroupId}
                    ariaLabel={localize('com_ui_admin_class')}
                    testId="admin-class-select"
                  />
                  <Dropdown
                    value={String(days)}
                    options={dayOptions}
                    onChange={handleDaysChange}
                    ariaLabel={localize('com_ui_admin_time_window')}
                    testId="admin-days-select"
                  />
                  <Dropdown
                    value={sourceValue}
                    options={sourceOptions}
                    onChange={setSource}
                    ariaLabel={localize('com_ui_admin_source')}
                    testId="admin-source-select"
                  />
                </div>
                <div className="ml-auto flex items-center gap-2">
                  {view == null && <WeeklyDigest agents={usageData?.agents ?? []} />}
                  {view === 'admin' && <Testers />}
                  {selectedAgent != null && (
                    <Button
                      variant="outline"
                      data-tour="admin-open-in-chat"
                      onClick={() => handleOpenAgent(selectedAgent)}
                    >
                      <MessageSquare className="mr-2 size-4" aria-hidden="true" />
                      {localize('com_ui_admin_open_in_chat')}
                    </Button>
                  )}
                  {/* Owner only: its role picker can hand out Owner, which includes delete. */}
                  {selectedAgent?.isAuthor === true && (
                    <ShareWithClass
                      agentId={selectedAgent.agent_id}
                      agentName={selectedAgent.name}
                      key={selectedAgent.agent_id}
                    />
                  )}
                  {canCreateAgents && (
                    <Button
                      variant="outline"
                      data-tour="admin-build-agent"
                      onClick={() => handleBuilderOpenChange(true)}
                    >
                      <Bot className="mr-2 size-4" aria-hidden="true" />
                      {localize('com_ui_admin_build_agent')}
                    </Button>
                  )}
                </div>
              </section>

              {groupsError != null && (
                <p role="alert" className="mb-4 text-sm text-text-secondary">
                  {localize('com_ui_admin_classes_error')}
                </p>
              )}

              {hasMoreClasses && (
                <p role="status" className="mb-4 text-sm text-text-secondary">
                  {localize('com_ui_admin_classes_truncated', {
                    count: groupData?.groups.length ?? GROUP_PAGE_SIZE,
                    total: groupData?.total ?? 0,
                  })}
                </p>
              )}

              {/* Class-wide, so it belongs with the agent list rather than a single student's drill-down. */}
              {selectedAgent == null && (
                <AnalyticsSection
                  groupId={groupFilter}
                  days={days}
                  source={sourceValue === ALL_SOURCES ? '' : sourceValue}
                  view={view}
                  agents={usageData?.agents ?? []}
                  agentId={analyticsAgent}
                  onAgentChange={setAnalyticsAgent}
                />
              )}

              {/* The Admin view lists every owner's agents, too many for the card strip. */}
              {(view == null || selectedAgent == null) && (
                <section ref={agentsSectionRef} aria-labelledby="admin-agents-heading">
                  <h2
                    id="admin-agents-heading"
                    ref={agentsHeadingRef}
                    tabIndex={-1}
                    className="mb-3 text-lg font-medium text-text-primary"
                  >
                    {localize(
                      view ? 'com_ui_admin_all_agents_heading' : 'com_ui_admin_agents_heading',
                    )}
                  </h2>
                  {view == null && (
                    <AgentCards
                      groupId={groupFilter}
                      days={days}
                      selectedAgentId={selectedAgent?.agent_id ?? null}
                      onSelectAgent={handleSelectAgent}
                      expandedId={draftsOpenFor}
                      {...agentActions}
                    />
                  )}
                  {selectedAgent == null && (
                    <AgentUsageTable
                      groupId={groupFilter}
                      days={days}
                      view={view}
                      onSelectAgent={handleSelectAgent}
                      expandedId={draftsOpenFor}
                      {...agentActions}
                      onEditDraft={handleEditDraft}
                      onTestLink={handleTestLink}
                      onOpenDraft={openAgentChat}
                      onManageCollaborators={handleManageCollaborators}
                    />
                  )}
                </section>
              )}

              {selectedAgent != null && (
                <section
                  aria-labelledby="admin-students-heading"
                  data-tour="admin-students"
                  className="mt-6"
                >
                  <Button variant="ghost" onClick={handleBack} className="mb-3 px-2">
                    <ArrowLeft className="mr-2 size-4" aria-hidden="true" />
                    {localize('com_ui_admin_back_to_agents')}
                  </Button>
                  <h2
                    id="admin-students-heading"
                    ref={studentsHeadingRef}
                    tabIndex={-1}
                    className="mb-3 text-lg font-medium text-text-primary"
                  >
                    {localize('com_ui_admin_students_heading', { name: selectedAgent.name })}
                  </h2>
                  {selectedAgent.owner != null && (
                    <p className="-mt-2 mb-3 text-sm text-text-secondary">
                      {localize('com_ui_admin_built_by', {
                        name: selectedAgent.owner.name || localize('com_ui_admin_owner_unknown'),
                        email: selectedAgent.owner.email,
                      })}
                    </p>
                  )}
                  <StudentProgressTable
                    agentId={selectedAgent.agent_id}
                    agentName={selectedAgent.name}
                    groupId={groupFilter}
                    days={days}
                    onRead={selectedAgent.transcripts != null ? handleReadStudent : undefined}
                  />
                  <TranscriptsSection
                    agent={selectedAgent}
                    student={
                      transcriptStudent?.agentId === selectedAgent.agent_id
                        ? transcriptStudent
                        : null
                    }
                    onClearStudent={() => setTranscriptStudent(null)}
                    headingRef={transcriptsHeadingRef}
                    onEdit={() => setEditingAgent(selectedAgent)}
                  />
                </section>
              )}
            </>
          )}
        </div>

        {canCreateAgents && (
          <OGDialog open={isBuilding} onOpenChange={confirmClose(true, handleBuilderOpenChange)}>
            <OGDialogContent className={BUILDER_DIALOG_CLASS}>
              <OGDialogTitle>{localize('com_agents_create')}</OGDialogTitle>
              <AgentPanelSwitch
                createdVia={DASHBOARD_ORIGIN}
                defaultModel={DASHBOARD_MODEL}
                modelCards
                documentLimit={DASHBOARD_DOCUMENT_LIMIT}
                showWebsites
                renderTranscripts={renderNewAgentTranscripts}
                onAgentCreated={handleAgentCreated}
                onUnsavedChange={handleUnsavedChange}
              />
              {discardConfirm}
            </OGDialogContent>
          </OGDialog>
        )}

        <EmbedDialog
          agent={embeddingAgent}
          onOpenChange={(open) => {
            if (!open) {
              setEmbeddingAgent(null);
            }
          }}
        />

        <ApiAccessDialog
          agent={apiAgent}
          view={view}
          onOpenChange={(open) => {
            if (!open) {
              setApiAgent(null);
            }
          }}
        />

        <CollaboratorsDialog
          agent={collaboratorsFor?.agent ?? null}
          people={collaboratorsFor?.people ?? NO_PEOPLE}
          onOpenChange={(open) => {
            if (!open) {
              setCollaboratorsFor(null);
            }
          }}
          onLeft={() => agentsHeadingRef.current?.focus()}
        />

        {/* Not gated on canCreateAgents: editing is authorised by the EDIT scope the server
            already applied to this list, not by the CREATE permission. */}
        <OGDialog
          open={editingAgent != null}
          onOpenChange={confirmClose(false, handleEditOpenChange)}
        >
          <OGDialogContent className={BUILDER_DIALOG_CLASS}>
            <OGDialogTitle>
              {localize('com_ui_admin_edit_agent_title', { name: editingAgent?.name ?? '' })}
            </OGDialogTitle>
            {editingDraftOf == null && ownedByOther(editingAgent) && (
              <p
                role="note"
                className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
              >
                <Shield className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                {localize('com_ui_admin_editing_as_admin', {
                  name: editingAgent?.owner?.name || localize('com_ui_admin_owner_unknown'),
                })}
              </p>
            )}
            {editingAgent != null && editingDraftOf == null && (
              <AgentLink
                agentId={editingAgent.agent_id}
                name={editingAgent.name}
                prepareOpen={
                  ownedByOther(editingAgent)
                    ? () => chatAccess.mutateAsync(editingAgent.agent_id)
                    : undefined
                }
              />
            )}
            {editingAgent != null && editingDraftOf != null && (
              <DraftUpdate
                agentId={editingDraftOf}
                draftId={editingAgent.agent_id}
                inEditor
                onUpdated={() => handleEditOpenChange(false)}
              />
            )}
            {editingAgent != null && (
              <AgentPanelSwitch
                key={editingAgent.agent_id}
                initialAgentId={editingAgent.agent_id}
                hideAgentSelect
                defaultModel={DASHBOARD_MODEL}
                modelCards
                documentLimit={DASHBOARD_DOCUMENT_LIMIT}
                showWebsites
                renderTranscripts={
                  editingDraftOf == null
                    ? (_agentId, labelClass) => (
                        <TranscriptsSetting
                          agent={agentRow(editingAgent.agent_id) ?? editingAgent}
                          labelClass={labelClass}
                        />
                      )
                    : undefined
                }
                onUnsavedChange={handleUnsavedChange}
              />
            )}
            {discardConfirm}
          </OGDialogContent>
        </OGDialog>
      </div>
    </main>
  );
}

/** Lists what would be lost, e.g. "typed instructions and 2 documents". */
function describeUnsaved(
  unsaved: UnsavedAgentChanges,
  localize: ReturnType<typeof useLocalize>,
): string {
  const { instructions, fields, documents, websites } = unsaved;
  const items: string[] = [];
  if (instructions) {
    items.push(localize('com_ui_admin_unsaved_instructions'));
  }
  if (fields) {
    items.push(
      localize(
        instructions ? 'com_ui_admin_unsaved_other_changes' : 'com_ui_admin_unsaved_changes',
      ),
    );
  }
  if (documents > 0) {
    items.push(
      localize(
        documents === 1
          ? 'com_ui_admin_unsaved_documents_one'
          : 'com_ui_admin_unsaved_documents_other',
        { count: documents },
      ),
    );
  }
  if (websites > 0) {
    items.push(
      localize(
        websites === 1
          ? 'com_ui_admin_unsaved_websites_one'
          : 'com_ui_admin_unsaved_websites_other',
        { count: websites },
      ),
    );
  }
  const single = !instructions && !fields && documents + websites === 1;
  return localize(single ? 'com_ui_admin_discard_body_one' : 'com_ui_admin_discard_body_other', {
    items: new Intl.ListFormat(undefined, { type: 'conjunction' }).format(items),
  });
}

function DiscardConfirm({
  pending,
  open,
  onKeepEditing,
}: {
  pending: PendingDiscard | null;
  open: boolean;
  onKeepEditing: () => void;
}) {
  const localize = useLocalize();
  const keepRef = useRef<HTMLButtonElement>(null);
  return (
    <OGDialog
      open={open && pending != null}
      onOpenChange={(next) => {
        if (!next) {
          onKeepEditing();
        }
      }}
    >
      <OGDialogContent
        role="alertdialog"
        showCloseButton={false}
        className="w-11/12 max-w-md"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          keepRef.current?.focus();
        }}
      >
        <OGDialogTitle>
          {localize(
            pending?.isNew === true
              ? 'com_ui_admin_discard_agent_title'
              : 'com_ui_admin_discard_changes_title',
          )}
        </OGDialogTitle>
        <OGDialogDescription>
          {pending != null ? describeUnsaved(pending.unsaved, localize) : null}
        </OGDialogDescription>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={pending?.close}>
            {localize('com_ui_admin_discard')}
          </Button>
          <Button ref={keepRef} variant="submit" onClick={onKeepEditing}>
            {localize('com_ui_admin_keep_editing')}
          </Button>
        </div>
      </OGDialogContent>
    </OGDialog>
  );
}
