import { useMemo } from 'react';
import { Input } from '@librechat/client';
import { Controller, useWatch, useFormContext } from 'react-hook-form';
import { EModelEndpoint, getEndpointField } from 'librechat-data-provider';
import type { TFile } from 'librechat-data-provider';
import type { ReactNode } from 'react';
import type { AgentForm, IconComponentTypes } from '~/common';
import AgentCategorySelector from './AgentCategorySelector';
import { useLocalize, useAgentCapabilities } from '~/hooks';
import { getIconKey, cn } from '~/utils';
import { useAgentFileEntries } from './Tools/hooks';
import { useAgentPanelContext } from '~/Providers';
import ToolsSection from './Tools/ToolsSection';
import { icons } from '~/hooks/Endpoint/Icons';
import Websites, { isWebsiteFile } from './Websites';
import { modelName } from './ModelCards';
import { useGetAgentFiles } from '~/data-provider';
import Instructions from './Instructions';
import FileContext from './FileContext';
import SuggestedQuestions from './SuggestedQuestions';
import SupportContact from './SupportContact';
import AgentAvatar from './AgentAvatar';
import { Panel } from '~/common';

const fieldClass = 'h-9';
const labelClass = 'mb-1 block text-[11px] font-medium uppercase tracking-wide text-text-secondary';

const selectWebsiteIds = (files: TFile[]) =>
  new Set(files.filter(isWebsiteFile).map((file) => file.file_id));

/**
 * Tool access is switched off across every agent builder for now (2026-07-31).
 * Flip to `true` to restore the unified Tool Library — nothing else needs changing.
 * File Context is deliberately unaffected; it is a separate section, not tool access.
 */
const TOOLS_ENABLED = false;

export default function AgentConfig({
  documentLimit,
  showWebsites = false,
  renderTranscripts,
}: {
  documentLimit?: number;
  showWebsites?: boolean;
  renderTranscripts?: (agentId: string, labelClass: string) => ReactNode;
} = {}) {
  const localize = useLocalize();
  const methods = useFormContext<AgentForm>();
  const { setActivePanel, endpointsConfig, agentsConfig } = useAgentPanelContext();
  const { contextEnabled } = useAgentCapabilities(agentsConfig?.capabilities);

  const {
    control,
    formState: { errors },
  } = methods;
  const provider = useWatch({ control, name: 'provider' });
  const model = useWatch({ control, name: 'model' });
  const autoModel = useWatch({ control, name: 'autoModel' });
  const modelLabel = autoModel === true ? localize('com_ui_model_auto') : model && modelName(model);
  const agent = useWatch({ control, name: 'agent' });
  const agent_id = useWatch({ control, name: 'id' });
  const { contextFiles } = useAgentFileEntries();
  /** Website copies are managed in their own section, not listed as documents. */
  const { data: websiteIds } = useGetAgentFiles(agent_id, { select: selectWebsiteIds });
  const documentFiles = useMemo(
    () =>
      websiteIds?.size ? contextFiles.filter(([fileId]) => !websiteIds.has(fileId)) : contextFiles,
    [contextFiles, websiteIds],
  );

  const providerValue = typeof provider === 'string' ? provider : provider?.value;
  let Icon: IconComponentTypes | null | undefined;
  let endpointType: EModelEndpoint | undefined;
  let endpointIconURL: string | undefined;
  let iconKey: string | undefined;

  if (providerValue !== undefined) {
    endpointType = getEndpointField(endpointsConfig, providerValue as string, 'type');
    endpointIconURL = getEndpointField(endpointsConfig, providerValue as string, 'iconURL');
    iconKey = getIconKey({
      endpoint: providerValue as string,
      endpointsConfig,
      endpointType,
      endpointIconURL,
    });
    Icon = icons[iconKey];
  }

  return (
    <div className="h-auto pt-1">
      {/* IDENTITY — flat header, always visible, avatar inline */}
      <div className="mb-3 mt-1 flex items-center gap-3">
        <div className="flex-shrink-0">
          <AgentAvatar avatar={agent?.['avatar'] ?? null} />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Controller
            name="name"
            rules={{ required: localize('com_ui_agent_name_is_required') }}
            control={control}
            render={({ field }) => (
              <div className="flex flex-col">
                <label htmlFor="name" className={labelClass}>
                  {localize('com_ui_name')}{' '}
                  <span className="text-red-700 dark:text-red-400" aria-hidden="true">
                    *
                  </span>
                </label>
                {/* `aria-label` keeps "Agent name", which contains the visible "Name" (e2e selects by it). */}
                <Input
                  {...field}
                  value={field.value ?? ''}
                  maxLength={256}
                  className={cn(fieldClass, 'font-medium')}
                  id="name"
                  type="text"
                  placeholder={localize('com_agents_name_example')}
                  aria-label={localize('com_ui_agent_name')}
                  aria-required="true"
                  aria-invalid={!!errors.name}
                  aria-describedby={errors.name ? 'agent-name-error' : undefined}
                />
                <p className="mt-1 text-[11px] text-text-secondary">
                  {localize('com_agents_required_note')}
                </p>
                {errors.name && (
                  <div
                    id="agent-name-error"
                    className="mt-1 text-xs text-red-600 dark:text-red-400"
                    role="alert"
                  >
                    {errors.name.message}
                  </div>
                )}
              </div>
            )}
          />
          <Controller
            name="description"
            control={control}
            render={({ field }) => (
              <div className="flex flex-col">
                <label htmlFor="description" className={labelClass}>
                  {localize('com_ui_description')}
                </label>
                <Input
                  {...field}
                  value={field.value ?? ''}
                  maxLength={512}
                  className={fieldClass}
                  id="description"
                  type="text"
                  placeholder={localize('com_agents_description_placeholder')}
                  aria-label={localize('com_ui_agent_description')}
                />
              </div>
            )}
          />
        </div>
      </div>

      {/* MODEL + CATEGORY — balanced 2-column grid */}
      <div className="mb-3 grid grid-cols-2 gap-2">
        <div className="flex min-w-0 flex-col">
          <label className={labelClass} id="agent-model-label">
            {localize('com_ui_model')}{' '}
            <span className="text-red-700 dark:text-red-400" aria-hidden="true">
              *
            </span>
          </label>
          {/* Named "Model, <model>": the label above has no form control of its own. */}
          <button
            type="button"
            aria-labelledby="agent-model-label agent-model-value"
            onClick={() => setActivePanel(Panel.model)}
            data-panel-opener={Panel.model}
            title={modelLabel || undefined}
            className={cn(
              'relative flex h-9 w-full min-w-0 items-center overflow-hidden rounded-lg border border-border-light bg-surface-secondary text-sm font-medium text-text-primary transition-colors hover:bg-surface-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring-primary',
              model != null && model ? 'px-1' : 'px-3',
            )}
          >
            <div className="flex w-full min-w-0 items-center gap-2">
              {Icon && (
                <div className="shadow-stroke relative flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-white text-black dark:bg-white">
                  <Icon
                    className="h-2/3 w-2/3"
                    endpoint={providerValue as string}
                    endpointType={endpointType}
                    iconURL={endpointIconURL}
                  />
                </div>
              )}
              <span id="agent-model-value" className="truncate">
                {modelLabel || localize('com_ui_select_model')}
              </span>
            </div>
          </button>
        </div>
        <div className="flex flex-col">
          <label className={labelClass} htmlFor="category-selector">
            {localize('com_ui_category')} <span className="text-red-700 dark:text-red-400">*</span>
          </label>
          <AgentCategorySelector className="w-full rounded-lg" />
        </div>
      </div>

      {/* COURSE — free-text label shown on the professor dashboard */}
      <div className="mb-3 flex flex-col">
        <label className={labelClass} htmlFor="course">
          {localize('com_ui_agent_course')}
        </label>
        <Controller
          name="course"
          control={control}
          render={({ field }) => (
            <Input
              {...field}
              value={field.value ?? ''}
              maxLength={64}
              className={fieldClass}
              id="course"
              type="text"
              placeholder={localize('com_agents_course_placeholder')}
              aria-label={localize('com_ui_agent_course')}
            />
          )}
        />
      </div>

      {/* INSTRUCTIONS */}
      <Instructions promptBuilder={showWebsites} />

      {/* SUGGESTED QUESTIONS — dashboard dialogs only; generation is dashboard-scoped */}
      {showWebsites && <SuggestedQuestions labelClass={labelClass} />}

      {/* TOOLS — unified built-ins / tools / actions / mcp / skills */}
      {TOOLS_ENABLED && <ToolsSection agentId={agent_id} />}

      {/* FILE CONTEXT — standalone section, separate from the tool library */}
      {contextEnabled && (
        <div className="mb-3">
          <FileContext
            agent_id={agent_id}
            files={documentFiles}
            fileLimit={documentLimit}
            canvasImport={showWebsites}
          />
        </div>
      )}

      {/* WEBSITES — dashboard dialogs only */}
      {showWebsites && (
        <div className="mb-3">
          <Websites agent_id={agent_id} />
        </div>
      )}

      {/* TRANSCRIPTS — dashboard dialogs only; the dashboard renders it */}
      {renderTranscripts?.(agent_id ?? '', labelClass)}

      {/* CONTACT FOR STUDENTS */}
      <div className="mb-3 flex flex-col">
        <span className={labelClass}>{localize('com_ui_support_contact_heading')}</span>
        <SupportContact />
      </div>
    </div>
  );
}
