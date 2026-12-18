import React, { useMemo, useEffect, useCallback, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button, useToastContext } from '@librechat/client';
import { useWatch, useForm, FormProvider } from 'react-hook-form';
import { useGetModelsQuery } from 'librechat-data-provider/react-query';
import {
  Tools,
  MemoryScope,
  SystemRoles,
  ResourceType,
  EModelEndpoint,
  EToolResources,
  PermissionBits,
  getEndpointField,
  resolveEndpointType,
  isAssistantsEndpoint,
  supportsNativeWebSearch,
} from 'librechat-data-provider';
import type { FieldNamesMarkedBoolean } from 'react-hook-form';
import type { Agent } from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks/useLocalize';
import type { AgentForm, StringOption, ExtendedFile } from '~/common';
import type { AgentModelDefault } from '~/utils';
import {
  useCreateAgentMutation,
  useUpdateAgentMutation,
  useGetAgentByIdQuery,
  useGetExpandedAgentByIdQuery,
  useUploadAgentAvatarMutation,
  useSaveAdminAgentWebsiteMutation,
} from '~/data-provider';
import { createProviderOption, getDefaultAgentFormValues } from '~/utils';
import { useResourcePermissions } from '~/hooks/useResourcePermissions';
import { useSelectAgent, useLocalize, useAuthContext } from '~/hooks';
import { useFileHandlingNoChatContext } from '~/hooks/Files/useFileHandling';
import { useAgentPanelContext } from '~/Providers/AgentPanelContext';
import AgentPanelSkeleton from './AgentPanelSkeleton';
import AdvancedPanel from './Advanced/AdvancedPanel';
import { Panel, isEphemeralAgent } from '~/common';
import AgentConfig from './AgentConfig';
import AgentSelect from './AgentSelect';
import AgentFooter from './AgentFooter';
import ModelPanel from './ModelPanel';

/* Helpers */
function getUpdateToastMessage(
  noVersionChange: boolean,
  avatarActionState: AgentForm['avatar_action'],
  name: string | null | undefined,
  localize: (key: TranslationKeys, vars?: Record<string, unknown>) => string,
): string | null {
  // If only avatar upload is pending (separate endpoint), suppress the no-changes toast.
  if (noVersionChange && avatarActionState === 'upload') {
    return null;
  }
  if (noVersionChange) {
    return localize('com_ui_no_changes');
  }
  return localize('com_assistants_update_success_name', { name: name ?? localize('com_ui_agent') });
}

/**
 * Normalizes the payload sent to the agent update/create endpoints.
 * Handles avatar reset requests for persistent agents independently of avatar uploads.
 * @param {AgentForm} data - Form data from the agent configuration form.
 * @param {string | null} [agent_id] - Agent identifier, if the agent already exists.
 * @returns {{ payload: Partial<AgentForm>; provider: string; model: string }} Payload metadata.
 */
export function composeAgentUpdatePayload(data: AgentForm, agent_id?: string | null) {
  const {
    name,
    artifacts,
    description,
    instructions,
    model: _model,
    model_parameters,
    provider: _provider,
    agent_ids,
    edges,
    subagents,
    end_after_tools,
    hide_sequential_outputs,
    stateful_code_sessions,
    recursion_limit,
    category,
    course,
    autoModel,
    support_contact,
    conversation_starters,
    tool_options,
    skills,
    skills_enabled,
    memory_scope,
    avatar_action: avatarActionState,
  } = data;

  /* stateful_code_sessions requires Code Interpreter; force it off on save when
   * execute_code is disabled so a stale opt-in can't silently reactivate later. */
  const normalizedStatefulCodeSessions =
    data.execute_code === true ? stateful_code_sessions : false;

  const shouldResetAvatar =
    avatarActionState === 'reset' && Boolean(agent_id) && !isEphemeralAgent(agent_id);
  const model = _model ?? '';
  const provider =
    (typeof _provider === 'string' ? _provider : (_provider as StringOption).value) ?? '';

  return {
    payload: {
      name,
      artifacts,
      description,
      instructions,
      model,
      provider,
      model_parameters,
      agent_ids,
      edges,
      subagents,
      end_after_tools,
      hide_sequential_outputs,
      stateful_code_sessions: normalizedStatefulCodeSessions,
      recursion_limit,
      category,
      course,
      ...(autoModel != null ? { autoModel } : {}),
      support_contact,
      conversation_starters: conversation_starters
        ?.map((question) => question.trim())
        .filter(Boolean),
      tool_options,
      skills,
      skills_enabled,
      /** A hidden stale 'agent' scope must not survive disabling memory —
       *  runtime partitioning keys off memory_scope alone. */
      memory_scope: data.memory === true ? memory_scope : MemoryScope.user,
      ...(shouldResetAvatar ? { avatar: null } : {}),
    },
    provider,
    model,
  } as const;
}

type UploadAvatarFn = (variables: { agent_id: string; formData: FormData }) => Promise<Agent>;

export interface PersistAvatarChangesParams {
  agentId?: string | null;
  avatarActionState: AgentForm['avatar_action'];
  avatarFile?: File | null;
  uploadAvatar: UploadAvatarFn;
}

/**
 * Uploads a new avatar when the form indicates an avatar upload is pending.
 * The helper ensures we only attempt uploads for persisted agents and when
 * the avatar action is explicitly set to "upload".
 * @returns {Promise<boolean>} Resolves true if an upload occurred, false otherwise.
 */
export async function persistAvatarChanges({
  agentId,
  avatarActionState,
  avatarFile,
  uploadAvatar,
}: PersistAvatarChangesParams): Promise<boolean> {
  if (!agentId || isEphemeralAgent(agentId)) {
    return false;
  }

  if (avatarActionState !== 'upload' || !avatarFile) {
    return false;
  }

  const formData = new FormData();
  formData.append('file', avatarFile, avatarFile.name);

  await uploadAvatar({
    agent_id: agentId,
    formData,
  });

  return true;
}

const AVATAR_ONLY_DIRTY_FIELDS = new Set(['avatar_action', 'avatar_file', 'avatar_preview']);
const IGNORED_DIRTY_FIELDS = new Set(['agent']);

const isNestedDirtyField = (
  value: FieldNamesMarkedBoolean<AgentForm>[keyof AgentForm],
): value is FieldNamesMarkedBoolean<AgentForm> => typeof value === 'object' && value !== null;

const evaluateDirtyFields = (
  fields: FieldNamesMarkedBoolean<AgentForm>,
): { sawDirty: boolean; onlyAvatarDirty: boolean } => {
  let sawDirty = false;

  for (const [key, value] of Object.entries(fields)) {
    if (!value) {
      continue;
    }

    if (IGNORED_DIRTY_FIELDS.has(key)) {
      continue;
    }

    if (isNestedDirtyField(value)) {
      const nested = evaluateDirtyFields(value);
      if (!nested.onlyAvatarDirty) {
        return { sawDirty: true, onlyAvatarDirty: false };
      }
      sawDirty = sawDirty || nested.sawDirty;
      continue;
    }

    sawDirty = true;

    if (AVATAR_ONLY_DIRTY_FIELDS.has(key)) {
      continue;
    }

    return { sawDirty: true, onlyAvatarDirty: false };
  }

  return { sawDirty, onlyAvatarDirty: true };
};

/**
 * Determines whether the dirty form state only contains avatar uploads/resets.
 * This enables short-circuiting the general agent update flow when only the avatar
 * needs to be uploaded.
 */
export const isAvatarUploadOnlyDirty = (
  dirtyFields?: FieldNamesMarkedBoolean<AgentForm>,
): boolean => {
  if (!dirtyFields) {
    return false;
  }

  const result = evaluateDirtyFields(dirtyFields);
  return result.sawDirty && result.onlyAvatarDirty;
};

/** Work in the builder that no save has persisted yet, so a host can confirm before closing. */
export interface UnsavedAgentChanges {
  /** The instructions were edited. */
  instructions: boolean;
  /** Any other field was edited. */
  fields: boolean;
  /** Documents staged for an agent that is not created yet. */
  documents: number;
  /** Websites staged for an agent that is not created yet. */
  websites: number;
}

/** Splits the form's dirty map into the instructions and everything else. */
export const getDirtyFieldKinds = (
  dirtyFields: FieldNamesMarkedBoolean<AgentForm>,
): Pick<UnsavedAgentChanges, 'instructions' | 'fields'> => {
  const { instructions, ...others } = dirtyFields;
  return { instructions: instructions === true, fields: evaluateDirtyFields(others).sawDirty };
};

interface AgentPanelProps {
  /** Fired after an agent is created, so a host (e.g. a dialog) can react. */
  onAgentCreated?: (agentId: string) => void;
  /** Stamped onto agents created here, so a host can later filter to its own builds. */
  createdVia?: string;
  /** Hides the agent switcher and the chat-navigation buttons, for hosts editing one agent. */
  hideAgentSelect?: boolean;
  /** Provider and model a blank form starts on, instead of the last used pair. */
  defaultModel?: AgentModelDefault;
  /** Shows the model picker as described cards instead of a dropdown. */
  modelCards?: boolean;
  /** How many File Context documents one agent may hold; the endpoint's limit otherwise. */
  documentLimit?: number;
  /** Shows the Websites section (dashboard dialogs only). */
  showWebsites?: boolean;
  /** Renders the dashboard's Transcripts setting for the agent in the form (dashboard dialogs only). */
  renderTranscripts?: (agentId: string, labelClass: string) => React.ReactNode;
  /** Called with the unsaved work whenever it changes, or null once everything is saved. */
  onUnsavedChange?: (unsaved: UnsavedAgentChanges | null) => void;
}

export default function AgentPanel({
  onAgentCreated,
  createdVia,
  hideAgentSelect,
  defaultModel,
  modelCards,
  documentLimit,
  showWebsites,
  renderTranscripts,
  onUnsavedChange,
}: AgentPanelProps = {}) {
  const localize = useLocalize();
  const { user } = useAuthContext();
  const { showToast } = useToastContext();
  const {
    activePanel,
    agentsConfig,
    setActivePanel,
    endpointsConfig,
    setCurrentAgentId,
    agent_id: current_agent_id,
    pendingContextFiles,
    setPendingContextFiles,
    pendingWebsites,
    setPendingWebsites,
  } = useAgentPanelContext();

  const { onSelect: onSelectAgent } = useSelectAgent();

  const modelsQuery = useGetModelsQuery({ refetchOnMount: 'always' });
  const basicAgentQuery = useGetAgentByIdQuery(current_agent_id);

  const { hasPermission, isLoading: permissionsLoading } = useResourcePermissions(
    ResourceType.AGENT,
    basicAgentQuery.data?._id || '',
  );

  const canEdit = hasPermission(PermissionBits.EDIT);

  const expandedAgentQuery = useGetExpandedAgentByIdQuery(current_agent_id ?? '', {
    enabled: !isEphemeralAgent(current_agent_id) && canEdit && !permissionsLoading,
  });

  const agentQuery = canEdit && expandedAgentQuery.data ? expandedAgentQuery : basicAgentQuery;

  const models = useMemo(() => modelsQuery.data ?? {}, [modelsQuery.data]);
  const methods = useForm<AgentForm>({
    defaultValues: getDefaultAgentFormValues(defaultModel),
    mode: 'onChange',
  });

  const {
    control,
    handleSubmit,
    reset,
    getValues,
    setValue,
    formState: { dirtyFields },
  } = methods;
  const { instructions: instructionsDirty, fields: fieldsDirty } = getDirtyFieldKinds(dirtyFields);
  const stagedDocuments = pendingContextFiles.length;
  const stagedWebsites = pendingWebsites.length;
  useEffect(() => {
    if (onUnsavedChange == null) {
      return;
    }
    const unsaved = instructionsDirty || fieldsDirty || stagedDocuments + stagedWebsites > 0;
    onUnsavedChange(
      unsaved
        ? {
            instructions: instructionsDirty,
            fields: fieldsDirty,
            documents: stagedDocuments,
            websites: stagedWebsites,
          }
        : null,
    );
  }, [onUnsavedChange, instructionsDirty, fieldsDirty, stagedDocuments, stagedWebsites]);
  const [isAvatarUploadInFlight, setIsAvatarUploadInFlight] = useState(false);
  const [isAttachingDocuments, setIsAttachingDocuments] = useState(false);
  const [contextUploads, setContextUploads] = useState<Map<string, ExtendedFile>>(new Map());
  /* Same provider → endpoint resolution as `useAgentFileConfig`, read from this form's
   * control because the FormProvider is rendered below this hook. */
  const providerOption = useWatch({ control, name: 'provider' });
  const providerValue =
    typeof providerOption === 'string' ? providerOption : (providerOption as StringOption)?.value;
  const { handleFiles: uploadContextFiles } = useFileHandlingNoChatContext(
    {
      additionalMetadata: { tool_resource: EToolResources.context },
      endpointOverride: providerValue || EModelEndpoint.agents,
      endpointTypeOverride: resolveEndpointType(
        endpointsConfig,
        EModelEndpoint.agents,
        providerValue,
      ),
      fileSetter: setContextUploads,
      fileLimit: documentLimit,
    },
    { files: contextUploads, setFiles: setContextUploads, conversation: null },
  );
  /**
   * Documents staged in File Context before the agent existed are uploaded here,
   * against the id the create call returned, before any host closes the panel.
   */
  const attachPendingDocuments = useCallback(
    async (agentId: string) => {
      if (pendingContextFiles.length === 0) {
        return;
      }
      const staged = pendingContextFiles.map((pending) => pending.file);
      setPendingContextFiles([]);
      setIsAttachingDocuments(true);
      try {
        await uploadContextFiles(staged, EToolResources.context, { agent_id: agentId });
      } finally {
        setIsAttachingDocuments(false);
      }
    },
    [pendingContextFiles, setPendingContextFiles, uploadContextFiles],
  );
  const saveWebsite = useSaveAdminAgentWebsiteMutation();
  /** Websites picked before the agent existed are read against the new id, one at a time. */
  const attachPendingWebsites = useCallback(
    async (agentId: string) => {
      if (pendingWebsites.length === 0) {
        return;
      }
      const staged = pendingWebsites;
      setPendingWebsites([]);
      setIsAttachingDocuments(true);
      try {
        for (const url of staged) {
          try {
            await saveWebsite.mutateAsync({ agentId, url });
          } catch (error) {
            console.error('[AgentPanel] Website save failed after create', error);
            showToast({ message: localize('com_agents_websites_failed'), status: 'error' });
          }
        }
      } finally {
        setIsAttachingDocuments(false);
      }
    },
    [pendingWebsites, setPendingWebsites, saveWebsite, showToast, localize],
  );
  const uploadAvatarMutation = useUploadAgentAvatarMutation({
    onSuccess: (updatedAgent) => {
      showToast({ message: localize('com_ui_upload_agent_avatar') });

      setValue('avatar_preview', updatedAgent.avatar?.filepath ?? '', { shouldDirty: false });
      setValue('avatar_file', null, { shouldDirty: false });
      setValue('avatar_action', null, { shouldDirty: false });

      const agentOption = getValues('agent');
      if (agentOption && typeof agentOption !== 'string') {
        setValue('agent', { ...agentOption, ...updatedAgent }, { shouldDirty: false });
      }
    },
    onError: () => {
      showToast({ message: localize('com_ui_upload_error'), status: 'error' });
    },
  });

  const handleAvatarUpload = useCallback(
    async (agentId?: string | null) => {
      const avatarActionState = getValues('avatar_action');
      const avatarFile = getValues('avatar_file');
      if (!agentId || isEphemeralAgent(agentId) || avatarActionState !== 'upload' || !avatarFile) {
        return false;
      }

      setIsAvatarUploadInFlight(true);
      try {
        return await persistAvatarChanges({
          agentId,
          avatarActionState,
          avatarFile,
          uploadAvatar: uploadAvatarMutation.mutateAsync,
        });
      } catch (error) {
        console.error('[AgentPanel] Avatar upload failed', error);
        throw error;
      } finally {
        setIsAvatarUploadInFlight(false);
      }
    },
    [getValues, uploadAvatarMutation],
  );
  const agent_id = useWatch({ control, name: 'id' });
  const previousVersionRef = useRef<number | undefined>();

  const allowedProviders = useMemo(
    () => new Set(agentsConfig?.allowedProviders),
    [agentsConfig?.allowedProviders],
  );

  const providers = useMemo(
    () =>
      Object.keys(endpointsConfig ?? {})
        .filter(
          (key) =>
            !isAssistantsEndpoint(key) &&
            (allowedProviders.size > 0 ? allowedProviders.has(key) : true) &&
            key !== EModelEndpoint.agents,
        )
        .map((provider) => createProviderOption(provider)),
    [endpointsConfig, allowedProviders],
  );

  /* Mutations */
  const update = useUpdateAgentMutation({
    onMutate: () => {
      // Store the current version before mutation
      previousVersionRef.current = agentQuery.data?.version;
    },
    onSuccess: async (data) => {
      const avatarActionState = getValues('avatar_action');
      const noVersionChange =
        previousVersionRef.current !== undefined && data.version === previousVersionRef.current;
      const toastMessage = getUpdateToastMessage(
        noVersionChange,
        avatarActionState,
        data.name,
        localize,
      );
      if (toastMessage) {
        showToast({ message: toastMessage, status: noVersionChange ? 'info' : undefined });
      }

      const agentOption = getValues('agent');
      if (agentOption && typeof agentOption !== 'string') {
        setValue('agent', { ...agentOption, ...data }, { shouldDirty: false });
      }

      try {
        await handleAvatarUpload(data.id ?? agent_id);
      } catch (error) {
        console.error('[AgentPanel] Avatar upload failed after update', error);
        showToast({
          message: localize('com_agents_avatar_upload_error'),
          status: 'error',
        });
      }

      if (avatarActionState === 'reset') {
        setValue('avatar_action', null, { shouldDirty: false });
        setValue('avatar_file', null, { shouldDirty: false });
        setValue('avatar_preview', '', { shouldDirty: false });
      }

      // Clear the ref after use
      previousVersionRef.current = undefined;
    },
    onError: (err) => {
      const error = err as Error;
      showToast({
        message: `${localize('com_agents_update_error')}${
          error.message ? ` ${localize('com_ui_error')}: ${error.message}` : ''
        }`,
        status: 'error',
      });
    },
  });

  const create = useCreateAgentMutation({
    onSuccess: async (data) => {
      setCurrentAgentId(data.id);
      showToast({
        message: `${localize('com_assistants_create_success')} ${
          data.name ?? localize('com_ui_agent')
        }`,
      });

      try {
        await handleAvatarUpload(data.id);
      } catch (error) {
        console.error('[AgentPanel] Avatar upload failed after create', error);
        showToast({
          message: localize('com_agents_avatar_upload_error'),
          status: 'error',
        });
      }

      await attachPendingDocuments(data.id);
      await attachPendingWebsites(data.id);
      onAgentCreated?.(data.id);
    },
    onError: (err) => {
      const error = err as Error;
      showToast({
        message: `${localize('com_agents_create_error')}${
          error.message ? ` ${localize('com_ui_error')}: ${error.message}` : ''
        }`,
        status: 'error',
      });
    },
  });

  const onSubmit = useCallback(
    async (data: AgentForm) => {
      const tools = data.tools ?? [];

      if (data.execute_code === true) {
        tools.push(Tools.execute_code);
      }
      if (data.file_search === true) {
        tools.push(Tools.file_search);
      }
      if (data.memory === true) {
        tools.push(Tools.memory);
      }

      const {
        payload: composedPayload,
        provider,
        model,
      } = composeAgentUpdatePayload(data, agent_id);

      /** OpenAI-family providers use the native `web_search` request param instead of
       *  LibreChat's search-provider tool, so the toggle works without Serper/Firecrawl keys */
      const nativeWebSearch = supportsNativeWebSearch(
        getEndpointField(endpointsConfig, provider, 'type') ?? provider,
      );
      if (!nativeWebSearch && data.web_search === true) {
        tools.push(Tools.web_search);
      }
      const basePayload = nativeWebSearch
        ? {
            ...composedPayload,
            model_parameters: {
              ...composedPayload.model_parameters,
              web_search: data.web_search === true,
            },
          }
        : composedPayload;

      if (agent_id) {
        if (data.avatar_action === 'upload' && isAvatarUploadOnlyDirty(dirtyFields)) {
          try {
            const uploaded = await handleAvatarUpload(agent_id);
            if (!uploaded) {
              showToast({
                message: localize('com_agents_avatar_upload_error'),
                status: 'error',
              });
            }
          } catch (error) {
            console.error('[AgentPanel] Avatar upload failed for avatar-only submission', error);
            showToast({
              message: localize('com_agents_avatar_upload_error'),
              status: 'error',
            });
          }
          return;
        }
        update.mutate({ agent_id, data: { ...basePayload, tools } });
        return;
      }

      if (!provider || !model) {
        return showToast({
          message: localize('com_agents_missing_provider_model'),
          status: 'error',
        });
      }
      if (!data.name) {
        return showToast({
          message: localize('com_agents_missing_name'),
          status: 'error',
        });
      }

      create.mutate({
        ...basePayload,
        model,
        tools,
        provider,
        ...(createdVia != null ? { createdVia } : {}),
      });
    },
    [
      agent_id,
      create,
      createdVia,
      dirtyFields,
      endpointsConfig,
      handleAvatarUpload,
      update,
      showToast,
      localize,
    ],
  );

  const handleSelectAgent = useCallback(() => {
    if (agent_id) {
      onSelectAgent(agent_id);
    }
  }, [agent_id, onSelectAgent]);

  const canEditAgent = useMemo(() => {
    if (!agentQuery.data?.id) {
      return true;
    }

    if (user?.role === SystemRoles.ADMIN) {
      return true;
    }

    return canEdit;
  }, [agentQuery.data?.id, user?.role, canEdit]);

  return (
    <FormProvider {...methods}>
      <form
        onSubmit={handleSubmit(onSubmit)}
        className="scrollbar-gutter-stable flex flex-1 flex-col px-3 pb-3 pt-2"
        aria-label="Agent configuration form"
      >
        <div className="flex-1">
          <div className="flex w-full flex-wrap gap-2">
            {/* ponytail: hidden, not unmounted — AgentSelect owns the effect that hydrates
                the form from the fetched agent, so removing it renders an empty form and a
                save would wipe the agent. */}
            <div className={hideAgentSelect === true ? 'hidden' : 'w-full'}>
              <AgentSelect
                createMutation={create}
                agentQuery={agentQuery}
                setCurrentAgentId={setCurrentAgentId}
                selectedAgentId={agentQuery.isInitialLoading ? null : (current_agent_id ?? null)}
              />
            </div>
            {agent_id && hideAgentSelect !== true && (
              <div className="flex w-full gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full justify-center"
                  onClick={() => {
                    reset(getDefaultAgentFormValues(defaultModel));
                    setCurrentAgentId(undefined);
                  }}
                  disabled={agentQuery.isInitialLoading}
                  aria-label={localize('com_ui_create_new_agent')}
                >
                  <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
                  {localize('com_ui_create_new_agent')}
                </Button>
                <Button
                  variant="submit"
                  disabled={isEphemeralAgent(agent_id) || agentQuery.isInitialLoading}
                  onClick={(e) => {
                    e.preventDefault();
                    handleSelectAgent();
                  }}
                  aria-label={localize('com_ui_select_agent')}
                >
                  {localize('com_ui_select')}
                </Button>
              </div>
            )}
          </div>
          {agentQuery.isInitialLoading && <AgentPanelSkeleton />}
          {!canEditAgent && !agentQuery.isInitialLoading && (
            <div className="flex h-[30vh] w-full items-center justify-center">
              <div className="text-center">
                <h2 className="text-token-text-primary m-2 text-xl font-semibold">
                  {localize('com_agents_not_available')}
                </h2>
                <p className="text-token-text-secondary">{localize('com_agents_no_access')}</p>
              </div>
            </div>
          )}
          {canEditAgent && !agentQuery.isInitialLoading && activePanel === Panel.model && (
            <ModelPanel
              models={models}
              providers={providers}
              setActivePanel={setActivePanel}
              modelCards={modelCards}
              defaultModel={defaultModel}
            />
          )}
          {canEditAgent && !agentQuery.isInitialLoading && activePanel === Panel.builder && (
            <AgentConfig
              documentLimit={documentLimit}
              showWebsites={showWebsites}
              renderTranscripts={renderTranscripts}
            />
          )}
          {canEditAgent && !agentQuery.isInitialLoading && activePanel === Panel.advanced && (
            <AdvancedPanel />
          )}
        </div>
        {canEditAgent && !agentQuery.isInitialLoading && (
          <AgentFooter
            createMutation={create}
            updateMutation={update}
            isAvatarUploading={
              isAvatarUploadInFlight || uploadAvatarMutation.isLoading || isAttachingDocuments
            }
            activePanel={activePanel}
            setActivePanel={setActivePanel}
            setCurrentAgentId={setCurrentAgentId}
          />
        )}
      </form>
    </FormProvider>
  );
}
