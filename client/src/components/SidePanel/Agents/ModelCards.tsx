import { ADMIN_ONLY_PROVIDERS, COURSE_AGENT_PROVIDER } from 'librechat-data-provider';
import type { TModelSpec } from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks/useLocalize';
import type { AgentModelDefault } from '~/utils';
import { useLocalize } from '~/hooks';
import { cn, RETIRED_MODELS } from '~/utils';

/** Models with no chat spec to borrow from get their name and line here. */
const FALLBACK_GUIDE: Record<string, { label: string; description: TranslationKeys }> = {
  'gpt-6.2-sol': { label: 'GPT-6.2 Sol', description: 'com_ui_model_guide_sol' },
  'gpt-6.1-terra': { label: 'GPT-6.1 Terra', description: 'com_ui_model_guide_terra' },
  'claude-sonnet-5-5': { label: 'Claude Sonnet 5.5', description: 'com_ui_model_guide_sonnet' },
  'claude-opus-5-5': { label: 'Claude Opus 5.5', description: 'com_ui_model_guide_opus' },
  'claude-haiku-5-5': { label: 'Claude Haiku 5.5', description: 'com_ui_model_guide_haiku' },
  'claude-sonnet-5': { label: 'Claude Sonnet 5', description: 'com_ui_model_guide_retired' },
  'claude-opus-4-8': { label: 'Claude Opus 4.8', description: 'com_ui_model_guide_retired' },
  'gpt-6.1-sol': { label: 'GPT-6.1 Sol', description: 'com_ui_model_guide_retired' },
  'gpt-6-sol': { label: 'GPT-6 Sol', description: 'com_ui_model_guide_retired' },
  'gpt-5.6-terra': { label: 'GPT-5.6 Terra', description: 'com_ui_model_guide_retired' },
};

/** Providers whose model id changes with each checkpoint name the model once, here. */
const PROVIDER_GUIDE: Record<string, { label: string; description: TranslationKeys }> = {
  [COURSE_AGENT_PROVIDER]: { label: 'Gies', description: 'com_ui_model_guide_gies' },
};

/** A Tinker checkpoint goes by its sampler name, the path's last segment (`gies-chat-01`). */
const checkpointName = (model: string) =>
  model.startsWith('tinker://') ? model.slice(model.lastIndexOf('/') + 1) : undefined;

/** What to show for a model id: a Tinker checkpoint's name, never its `tinker://` path. */
export const modelName = (model: string) => checkpointName(model) ?? model;

const fallbackGuide = (provider: string, model: string) => {
  const guide = FALLBACK_GUIDE[model] ?? PROVIDER_GUIDE[provider];
  const name = checkpointName(model);
  return guide && name ? { ...guide, label: name } : guide;
};

export type ModelGuide = { label: string; description?: string };

/** The chat spec for this provider + model, so the cards say what the model menu says. */
export function getModelGuide(
  specs: TModelSpec[] | undefined,
  provider: string,
  model: string,
): ModelGuide {
  const spec = specs?.find((s) => s.preset.endpoint === provider && s.preset.model === model);
  return { label: spec?.label ?? model, description: spec?.description };
}

/** What the model is called on screen: its chat spec's label, else the fallback guide, else the id. */
export function getModelLabel(
  specs: TModelSpec[] | undefined,
  provider: string,
  model: string,
): string {
  const guide = getModelGuide(specs, provider, model);
  return guide.description != null
    ? guide.label
    : (fallbackGuide(provider, model)?.label ?? modelName(guide.label));
}

/** The default model leads the list; the rest keep the endpoint's order. */
/** Default first; retired models only while the agent still uses one, so it can move off. */
export function orderModels(models: string[], defaultModel?: string, current?: string): string[] {
  const offered = models.filter((model) => model === current || !RETIRED_MODELS.has(model));
  if (defaultModel == null || !offered.includes(defaultModel)) {
    return offered;
  }
  return [defaultModel, ...offered.filter((model) => model !== defaultModel)];
}

type ModelCardsProps = {
  provider: string;
  models: string[];
  specs?: TModelSpec[];
  value: string;
  onChange: (model: string) => void;
  defaultModel?: AgentModelDefault;
  invalid?: boolean;
};

export default function ModelCards({
  provider,
  models,
  specs,
  value,
  onChange,
  defaultModel,
  invalid = false,
}: ModelCardsProps) {
  const localize = useLocalize();
  const isDefaultProvider = defaultModel?.provider === provider;
  return (
    <fieldset
      className={cn('flex flex-col gap-1.5 rounded-xl', invalid && 'ring-2 ring-red-500')}
      aria-describedby="model-cards-hint"
    >
      <legend className="sr-only">{localize('com_ui_model')}</legend>
      <p id="model-cards-hint" className="mb-1 text-xs text-text-secondary">
        {localize('com_ui_model_cards_hint')}
      </p>
      {orderModels(models, isDefaultProvider ? defaultModel?.model : undefined, value).map(
        (model) => {
          const guide = getModelGuide(specs, provider, model);
          const fallback = fallbackGuide(provider, model);
          const label = getModelLabel(specs, provider, model);
          const description =
            guide.description ?? (fallback ? localize(fallback.description) : undefined);
          const checked = model === value;
          const isDefault = isDefaultProvider && defaultModel?.model === model;
          return (
            <label
              key={model}
              className={cn(
                'relative block cursor-pointer rounded-xl border py-2 pl-9 pr-3 transition-colors hover:bg-surface-hover has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring-primary has-[:focus-visible]:ring-offset-2',
                checked
                  ? 'border-ring-primary bg-surface-tertiary'
                  : 'border-border-light bg-surface-primary',
              )}
            >
              <input
                type="radio"
                name="model-card"
                value={model}
                checked={checked}
                onChange={() => onChange(model)}
                className="absolute left-3 top-3"
              />
              <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-semibold text-text-primary">
                {label}
                {label !== model && checkpointName(model) == null && (
                  <span className="font-mono text-[11px] font-normal text-text-secondary">
                    {model}
                  </span>
                )}
                {ADMIN_ONLY_PROVIDERS.has(provider) && (
                  <span className="rounded-full border border-border-light bg-surface-tertiary px-2 text-[10px] font-bold uppercase tracking-wide text-text-primary">
                    {localize('com_ui_model_admin_only_badge')}
                  </span>
                )}
                {isDefault && (
                  <span className="rounded-full border border-orange-200 bg-orange-50 px-2 text-[10px] font-bold uppercase tracking-wide text-orange-800 dark:border-orange-900 dark:bg-orange-950 dark:text-orange-300">
                    {localize('com_ui_model_default_badge')}
                  </span>
                )}
              </span>
              {description && (
                <span className="mt-0.5 block text-xs leading-snug text-text-secondary">
                  {description}
                </span>
              )}
            </label>
          );
        },
      )}
    </fieldset>
  );
}
