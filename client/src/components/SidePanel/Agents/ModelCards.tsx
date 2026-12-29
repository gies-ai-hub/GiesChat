import { useId } from 'react';
import { TEST_MODELS, ADMIN_ONLY_PROVIDERS, COURSE_AGENT_PROVIDER } from 'librechat-data-provider';
import type { TModelSpec } from 'librechat-data-provider';
import type { ReactNode } from 'react';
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
  'grok-4.7': { label: 'Grok 4.7', description: 'com_ui_model_guide_grok' },
  'gpt-6.1-sol': { label: 'GPT-6.1 Sol', description: 'com_ui_model_guide_retired' },
  'gpt-6-sol': { label: 'GPT-6 Sol', description: 'com_ui_model_guide_retired' },
  'gpt-5.6-terra': { label: 'GPT-5.6 Terra', description: 'com_ui_model_guide_retired' },
};

/** Providers whose model id changes with each checkpoint name the model once, here. */
const PROVIDER_GUIDE: Record<string, { label: string; description: TranslationKeys }> = {
  [COURSE_AGENT_PROVIDER]: { label: 'Gies', description: 'com_ui_model_guide_gies' },
};

/**
 * GiesChat's course model keeps one name while its `tinker://` path changes with each
 * checkpoint, so a better checkpoint is not a new model.
 * ponytail: every Tinker model is this one; key it by path if a second ever ships.
 */
export const COURSE_MODEL_NAME = 'gies-chat-01';
const checkpointName = (model: string) =>
  model.startsWith('tinker://') ? COURSE_MODEL_NAME : undefined;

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

/** What an Auto agent is saved on: the model a turn falls back to when the router can't pick. */
export const AUTO_FALLBACK_MODEL = 'gpt-6-luna';
/** Auto picks between models on this endpoint only. */
export const AUTO_PROVIDER = 'Azure OpenAI';

type ModelCardsProps = {
  provider: string;
  models: string[];
  specs?: TModelSpec[];
  value: string;
  onChange: (model: string) => void;
  defaultModel?: AgentModelDefault;
  invalid?: boolean;
  /** The id of the error shown below the cards while `invalid`. */
  errorId?: string;
  /** Offers the Auto card when set: true while the agent picks its model per message. */
  auto?: boolean;
  onAutoChange?: (auto: boolean) => void;
};

const pillClass = 'rounded-full border px-2 text-[10px] font-bold uppercase tracking-wide';

type CardProps = {
  id: string;
  value: string;
  checked: boolean;
  onSelect: () => void;
  label: string;
  meta?: ReactNode;
  description?: string;
};

/** One radio card, named by the model alone so arrow keys don't read the whole card. */
function Card({ id, value, checked, onSelect, label, meta, description }: CardProps) {
  return (
    <label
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
        value={value}
        checked={checked}
        onChange={onSelect}
        aria-labelledby={`${id}-name`}
        aria-describedby={
          cn(meta != null && `${id}-meta`, description && `${id}-desc`) || undefined
        }
        className="absolute left-3 top-3"
      />
      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-semibold text-text-primary">
        <span id={`${id}-name`}>{label}</span>
        {meta != null && (
          <span id={`${id}-meta`} className="flex flex-wrap items-center gap-x-2">
            {meta}
          </span>
        )}
      </span>
      {description && (
        <span id={`${id}-desc`} className="mt-0.5 block text-xs leading-snug text-text-secondary">
          {description}
        </span>
      )}
    </label>
  );
}

export default function ModelCards({
  provider,
  models,
  specs,
  value,
  onChange,
  defaultModel,
  invalid = false,
  errorId,
  auto = false,
  onAutoChange,
}: ModelCardsProps) {
  const localize = useLocalize();
  const id = useId();
  const isDefaultProvider = defaultModel?.provider === provider;
  return (
    <fieldset
      className={cn('flex flex-col gap-1.5 rounded-xl', invalid && 'ring-2 ring-red-500')}
      aria-describedby={cn('model-cards-hint', invalid && errorId)}
      aria-invalid={invalid || undefined}
    >
      <legend className="sr-only">{localize('com_ui_model')}</legend>
      <p id="model-cards-hint" className="mb-1 text-xs text-text-secondary">
        {localize('com_ui_model_cards_hint')}
      </p>
      {onAutoChange && (
        <Card
          id={`${id}-auto`}
          value="auto"
          checked={auto}
          onSelect={() => {
            onChange(AUTO_FALLBACK_MODEL);
            onAutoChange(true);
          }}
          label={localize('com_ui_model_auto')}
          meta={
            <>
              <span className="text-[11px] font-normal text-text-secondary">
                {localize('com_ui_model_auto_pair')}
              </span>
              <span
                className={cn(
                  pillClass,
                  'border-border-light bg-surface-tertiary text-text-primary',
                )}
              >
                {localize('com_ui_model_new_badge')}
              </span>
            </>
          }
          description={localize('com_ui_model_auto_description')}
        />
      )}
      {orderModels(models, isDefaultProvider ? defaultModel?.model : undefined, value).map(
        (model, index) => {
          const guide = getModelGuide(specs, provider, model);
          const fallback = fallbackGuide(provider, model);
          const label = getModelLabel(specs, provider, model);
          const showId = label !== model && checkpointName(model) == null;
          const adminOnly = ADMIN_ONLY_PROVIDERS.has(provider);
          const testing = TEST_MODELS.has(model);
          const isDefault = isDefaultProvider && defaultModel?.model === model;
          return (
            <Card
              key={model}
              id={`${id}-${index}`}
              value={model}
              checked={!auto && model === value}
              onSelect={() => {
                onChange(model);
                onAutoChange?.(false);
              }}
              label={label}
              meta={
                showId || adminOnly || testing || isDefault ? (
                  <>
                    {showId && (
                      <span className="font-mono text-[11px] font-normal text-text-secondary">
                        {model}
                      </span>
                    )}
                    {adminOnly && (
                      <span
                        className={cn(
                          pillClass,
                          'border-border-light bg-surface-tertiary text-text-primary',
                        )}
                      >
                        {localize('com_ui_model_admin_only_badge')}
                      </span>
                    )}
                    {testing && (
                      <span
                        className={cn(
                          pillClass,
                          'border-violet-200 bg-violet-50 text-violet-800 dark:border-violet-900 dark:bg-violet-950 dark:text-violet-300',
                        )}
                      >
                        {localize('com_ui_model_testing_badge')}
                      </span>
                    )}
                    {isDefault && (
                      <span
                        className={cn(
                          pillClass,
                          'border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-900 dark:bg-orange-950 dark:text-orange-300',
                        )}
                      >
                        {localize('com_ui_model_default_badge')}
                      </span>
                    )}
                  </>
                ) : undefined
              }
              description={
                guide.description ?? (fallback ? localize(fallback.description) : undefined)
              }
            />
          );
        },
      )}
    </fieldset>
  );
}
