import React, { useMemo, useEffect } from 'react';
import keyBy from 'lodash/keyBy';
import { ControlCombobox } from '@librechat/client';
import { ChevronLeft, RotateCcw } from 'lucide-react';
import { useFormContext, useWatch, Controller } from 'react-hook-form';
import {
  TEST_MODELS,
  needsTester,
  alternateName,
  getSettingsKeys,
  ADMIN_ONLY_PROVIDERS,
  getEndpointField,
  LocalStorageKeys,
  SettingDefinition,
  agentParamSettings,
  applyModelAwareDefaults,
} from 'librechat-data-provider';
import type * as t from 'librechat-data-provider';
import type { AgentForm, AgentModelPanelProps, StringOption } from '~/common';
import type { AgentModelDefault } from '~/utils';
import { componentMapping } from '~/components/SidePanel/Parameters/components';
import { useAdminAccess, useGetEndpointsQuery, useGetStartupConfig } from '~/data-provider';
import ModelCards, { getModelLabel } from './ModelCards';
import ModelTest from './ModelTest';
import FieldError from './FieldError';
import { useLiveAnnouncer } from '~/Providers';
import { useLocalize } from '~/hooks';
import { Panel } from '~/common';
import { cn, RETIRED_MODELS } from '~/utils';

/** The only provider Auto can pick models on; must match `MODEL_TEST_ENDPOINT`. */
const MODEL_TEST_PROVIDER = 'Azure OpenAI';

type ModelPanelProps = Pick<AgentModelPanelProps, 'models' | 'providers' | 'setActivePanel'> & {
  /** Lists models as described cards instead of a dropdown of ids. */
  modelCards?: boolean;
  /** Marks this provider + model with a "Default" badge on the cards. */
  defaultModel?: AgentModelDefault;
};

export default function ModelPanel({
  providers,
  setActivePanel,
  models: modelsData,
  modelCards = false,
  defaultModel,
}: ModelPanelProps) {
  const localize = useLocalize();
  const { data: startupConfig } = useGetStartupConfig();
  const { announcePolite } = useLiveAnnouncer();

  const { control, setValue } = useFormContext<AgentForm>();

  const model = useWatch({ control, name: 'model' });
  const autoModel = useWatch({ control, name: 'autoModel' });
  const agentId = useWatch({ control, name: 'id' });
  const instructions = useWatch({ control, name: 'instructions' });
  const providerOption = useWatch({ control, name: 'provider' });
  const modelParameters = useWatch({ control, name: 'model_parameters' });

  const provider = useMemo(() => {
    const value =
      typeof providerOption === 'string'
        ? providerOption
        : (providerOption as StringOption | undefined)?.value;
    return value ?? '';
  }, [providerOption]);

  const { canAdminAgents, isTester } = useAdminAccess();
  /** Admins and testers get admin-only providers; an agent already on one keeps it listed. */
  const offeredProviders = useMemo(
    () =>
      providers.filter((option) => {
        const value = String(typeof option === 'string' ? option : option.value);
        return canAdminAgents || isTester || value === provider || !ADMIN_ONLY_PROVIDERS.has(value);
      }),
    [providers, canAdminAgents, isTester, provider],
  );
  const models = useMemo(
    () => (provider ? (modelsData[provider] ?? []) : []),
    [modelsData, provider],
  );
  /** Test models only for testers; an agent already on one keeps it listed so it can move off. */
  const offeredModels = useMemo(
    () => (isTester ? models : models.filter((option) => !needsTester(option, model))),
    [isTester, models, model],
  );
  /**
   * Test models compares across providers under the server's rules: admin-only providers
   * for admins and testers, test models for testers.
   */
  const testOptions = useMemo(
    () =>
      offeredProviders.flatMap((option) => {
        const value = String(typeof option === 'string' ? option : option.value);
        if (ADMIN_ONLY_PROVIDERS.has(value) && !canAdminAgents && !isTester) {
          return [];
        }
        return (modelsData[value] ?? []).flatMap((id) =>
          RETIRED_MODELS.has(id) || (!isTester && TEST_MODELS.has(id))
            ? []
            : [{ provider: value, model: id }],
        );
      }),
    [offeredProviders, modelsData, canAdminAgents, isTester],
  );

  useEffect(() => {
    const _model = model ?? '';
    if (provider && _model) {
      const modelExists = models.includes(_model);
      if (!modelExists) {
        const newModels = modelsData[provider] ?? [];
        setValue('model', newModels[0] ?? '');
      }
      localStorage.setItem(LocalStorageKeys.LAST_AGENT_MODEL, _model);
      localStorage.setItem(LocalStorageKeys.LAST_AGENT_PROVIDER, provider);
    }

    if (provider && !_model) {
      setValue('model', models[0] ?? '');
    }
  }, [provider, models, modelsData, setValue, model]);

  /** Auto only picks between models on one endpoint, so another provider turns it off. */
  const offersAuto = modelCards && provider === MODEL_TEST_PROVIDER;
  useEffect(() => {
    if (provider && provider !== MODEL_TEST_PROVIDER && autoModel === true) {
      setValue('autoModel', false, { shouldDirty: true });
    }
  }, [provider, autoModel, setValue]);

  const { data: endpointsConfig = {} } = useGetEndpointsQuery();

  const bedrockRegions = useMemo(() => {
    return endpointsConfig?.[provider]?.availableRegions ?? [];
  }, [endpointsConfig, provider]);

  const endpointType = useMemo(
    () => getEndpointField(endpointsConfig, provider, 'type'),
    [provider, endpointsConfig],
  );

  const parameters = useMemo((): SettingDefinition[] => {
    const customParams = endpointsConfig[provider]?.customParams ?? {};
    const [combinedKey, endpointKey] = getSettingsKeys(endpointType ?? provider, model ?? '');
    const overriddenEndpointKey = customParams.defaultParamsEndpoint ?? endpointKey;
    const defaultParams =
      agentParamSettings[combinedKey] ?? agentParamSettings[overriddenEndpointKey] ?? [];
    const overriddenParams = endpointsConfig[provider]?.customParams?.paramDefinitions ?? [];
    const overriddenParamsMap = keyBy(overriddenParams, 'key');
    const modelAwareParams = applyModelAwareDefaults(
      defaultParams.filter((param) => param != null),
      overriddenEndpointKey,
      model ?? '',
    );
    return modelAwareParams.map(
      (param) => (overriddenParamsMap[param.key] as SettingDefinition) ?? param,
    );
  }, [endpointType, endpointsConfig, model, provider]);

  const setOption = (optionKey: keyof t.AgentModelParameters) => (value: t.AgentParameterValue) => {
    setValue(`model_parameters.${optionKey}`, value);
  };

  const handleResetParameters = () => {
    setValue('model_parameters', {} as t.AgentModelParameters);
    announcePolite({ message: localize('com_ui_model_parameters_reset'), isStatus: true });
  };

  return (
    <div className="mb-1 flex w-full flex-col gap-3 text-sm">
      <header className="grid grid-cols-[auto_1fr_auto] items-center gap-2 pt-1">
        <button
          type="button"
          onClick={() => setActivePanel(Panel.builder)}
          aria-label={localize('com_ui_back_to_builder')}
          className="inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl border border-border-light text-text-secondary transition-colors hover:bg-surface-secondary hover:text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring-primary"
        >
          <ChevronLeft className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
        </button>
        <h2 className="text-center text-base font-semibold text-text-primary">
          {localize('com_ui_model_parameters')}
        </h2>
        <span aria-hidden="true" className="h-10 w-10" />
      </header>
      <div>
        {/* Endpoint aka Provider for Agents */}
        <div className="mb-3">
          <label
            id="provider-label"
            className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-text-secondary"
            htmlFor="agent-provider-select"
          >
            {localize('com_ui_provider')} <span className="text-red-700 dark:text-red-400">*</span>
          </label>
          <Controller
            name="provider"
            control={control}
            rules={{ required: true, minLength: 1 }}
            render={({ field, fieldState: { error } }) => {
              const value =
                typeof field.value === 'string'
                  ? field.value
                  : ((field.value as StringOption)?.value ?? '');
              const display =
                typeof field.value === 'string'
                  ? field.value
                  : ((field.value as StringOption)?.label ?? '');

              return (
                <>
                  <ControlCombobox
                    selectedValue={value}
                    displayValue={alternateName[display] ?? display}
                    selectPlaceholder={localize('com_ui_select_provider')}
                    searchPlaceholder={localize('com_ui_select_search_provider')}
                    setValue={field.onChange}
                    items={offeredProviders.map((provider) => ({
                      label: typeof provider === 'string' ? provider : provider.label,
                      value: typeof provider === 'string' ? provider : provider.value,
                    }))}
                    className={cn(error ? 'border-2 border-red-500' : '')}
                    ariaLabel={localize('com_ui_provider')}
                    selectId="agent-provider-select"
                    isCollapsed={false}
                    showCarat={true}
                  />
                  {error && (
                    <FieldError id="agent-provider-error" fieldId="agent-provider-select">
                      {localize('com_ui_field_required')}
                    </FieldError>
                  )}
                </>
              );
            }}
          />
        </div>
        {/* Model */}
        <div className="mb-3">
          <label
            id="model-label"
            className={cn(
              'mb-1 block text-[11px] font-medium uppercase tracking-wide text-text-secondary',
              !provider && 'opacity-60',
            )}
            htmlFor={modelCards && provider ? undefined : 'agent-model-select'}
          >
            {localize('com_ui_model')} <span className="text-red-700 dark:text-red-400">*</span>
          </label>
          {modelCards && (
            <div className="mb-2 flex justify-end">
              <ModelTest
                options={testOptions}
                specs={startupConfig?.modelSpecs?.list}
                current={{ provider, model: model ?? '' }}
                agentId={agentId ?? ''}
                instructions={instructions ?? ''}
                onUse={(picked) => {
                  setValue('provider', picked.provider, { shouldDirty: true });
                  setValue('model', picked.model, { shouldDirty: true });
                  setValue('autoModel', false, { shouldDirty: true });
                  announcePolite({
                    message: localize('com_ui_model_test_used', {
                      model: getModelLabel(
                        startupConfig?.modelSpecs?.list,
                        picked.provider,
                        picked.model,
                      ),
                      provider: alternateName[picked.provider] ?? picked.provider,
                    }),
                    isStatus: true,
                  });
                }}
              />
            </div>
          )}
          <Controller
            name="model"
            control={control}
            rules={{ required: true, minLength: 1 }}
            render={({ field, fieldState: { error } }) => {
              if (modelCards && provider) {
                return (
                  <>
                    <ModelCards
                      provider={provider}
                      models={offeredModels}
                      specs={startupConfig?.modelSpecs?.list}
                      value={field.value || ''}
                      onChange={field.onChange}
                      defaultModel={defaultModel}
                      invalid={error != null}
                      errorId="agent-model-error"
                      {...(offersAuto
                        ? {
                            auto: autoModel === true,
                            onAutoChange: (on: boolean) =>
                              setValue('autoModel', on, { shouldDirty: true }),
                          }
                        : {})}
                    />
                    {error && (
                      <span
                        id="agent-model-error"
                        className="mt-1 text-xs text-red-700 dark:text-red-400"
                        role="alert"
                      >
                        {localize('com_ui_field_required')}
                      </span>
                    )}
                  </>
                );
              }
              return (
                <>
                  <ControlCombobox
                    selectedValue={field.value || ''}
                    selectPlaceholder={
                      provider
                        ? localize('com_ui_select_model')
                        : localize('com_ui_select_provider_first')
                    }
                    searchPlaceholder={localize('com_ui_select_model')}
                    setValue={field.onChange}
                    items={offeredModels.flatMap((model) =>
                      RETIRED_MODELS.has(model) && model !== field.value
                        ? []
                        : [{ label: model, value: model }],
                    )}
                    disabled={!provider}
                    className={cn('disabled:opacity-50', error ? 'border-2 border-red-500' : '')}
                    ariaLabel={localize('com_ui_model')}
                    selectId="agent-model-select"
                    isCollapsed={false}
                    showCarat={true}
                  />
                  {provider && error && (
                    <FieldError id="agent-model-error" fieldId="agent-model-select">
                      {localize('com_ui_field_required')}
                    </FieldError>
                  )}
                </>
              );
            }}
          />
        </div>
      </div>
      {/* Model Parameters */}
      {parameters && (
        <div className="h-auto max-w-full">
          <div className="grid grid-cols-2 gap-3">
            {/* This is the parent element containing all settings */}
            {/* Below is an example of an applied dynamic setting, each be contained by a div with the column span specified */}
            {parameters.map((setting) => {
              const Component = componentMapping[setting.component];
              if (!Component) {
                return null;
              }
              const { key, default: defaultValue, ...rest } = setting;

              if (key === 'region' && bedrockRegions.length) {
                rest.options = bedrockRegions;
              }

              return (
                <Component
                  key={key}
                  settingKey={key}
                  defaultValue={defaultValue}
                  {...rest}
                  setOption={setOption as t.TSetOption}
                  conversation={modelParameters as Partial<t.TConversation>}
                />
              );
            })}
          </div>
        </div>
      )}
      {/* Reset Parameters Button */}
      <button
        type="button"
        onClick={handleResetParameters}
        className="mt-2 inline-flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-border-light bg-transparent px-4 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-secondary hover:text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring-primary"
      >
        <RotateCcw className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
        {localize('com_ui_reset_var', { 0: localize('com_ui_model_parameters') })}
      </button>
    </div>
  );
}
