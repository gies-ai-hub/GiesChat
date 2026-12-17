import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/extend-expect';
import type { TModelSpec } from 'librechat-data-provider';
import ModelCards, { getModelGuide, getModelLabel, modelName, orderModels } from '../ModelCards';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
}));

const specs = [
  {
    name: 'gieschat-general-56',
    label: 'GPT-6 Luna',
    description: 'Fast all-rounder — quick answers.',
    preset: { endpoint: 'Azure OpenAI', model: 'gpt-6-luna' },
  },
  {
    name: 'gieschat-claude-sonnet-5',
    label: 'Claude Sonnet 5',
    description: 'Quick and sharp.',
    preset: { endpoint: 'anthropic', model: 'claude-sonnet-5' },
  },
] as TModelSpec[];

const models = ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-5.6-terra'];
const defaultModel = { provider: 'Azure OpenAI', model: 'gpt-6-luna' };

describe('getModelGuide', () => {
  it('matches a spec on provider and model', () => {
    expect(getModelGuide(specs, 'Azure OpenAI', 'gpt-6-luna')).toEqual({
      label: 'GPT-6 Luna',
      description: 'Fast all-rounder — quick answers.',
    });
  });

  it('does not borrow a spec from another provider', () => {
    expect(getModelGuide(specs, 'Azure OpenAI', 'claude-sonnet-5')).toEqual({
      label: 'claude-sonnet-5',
      description: undefined,
    });
  });
});

describe('orderModels', () => {
  it('moves the default model to the front and leaves the rest in place', () => {
    expect(orderModels(['a', 'b', 'c'], 'c')).toEqual(['c', 'a', 'b']);
    expect(orderModels(['a', 'b'], 'zzz')).toEqual(['a', 'b']);
    expect(orderModels(['a', 'b'])).toEqual(['a', 'b']);
  });

  it('hides retired models unless the agent is still on one', () => {
    expect(orderModels(['gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6-sol', 'gpt-5.6-terra'])).toEqual([
      'gpt-6.2-sol',
    ]);
    expect(orderModels(['gpt-6.2-sol', 'gpt-6-sol'], undefined, 'gpt-6-sol')).toEqual([
      'gpt-6.2-sol',
      'gpt-6-sol',
    ]);
  });
});

describe('ModelCards', () => {
  it('renders one card per model with the spec description, fallback guide, retired line, or name only', () => {
    render(
      <ModelCards
        provider="Azure OpenAI"
        models={[...models, 'gpt-7-preview']}
        specs={specs}
        value="gpt-5.6-terra"
        onChange={jest.fn()}
        defaultModel={defaultModel}
      />,
    );
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(4);
    expect(radios[0]).toHaveAttribute('value', 'gpt-6-luna');
    expect(screen.getByText('GPT-5.6 Terra')).toBeInTheDocument();
    expect(screen.getByText('Fast all-rounder — quick answers.')).toBeInTheDocument();
    expect(screen.getByText('com_ui_model_guide_retired')).toBeInTheDocument();
    expect(screen.getByText('com_ui_model_default_badge')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /GPT-5\.6 Terra/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /GPT-6\.2 Sol/ })).not.toBeChecked();
    expect(screen.getByText('com_ui_model_guide_sol')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^gpt-7-preview$/ })).not.toBeChecked();
  });

  it('reports the picked model', () => {
    const onChange = jest.fn();
    render(
      <ModelCards
        provider="Azure OpenAI"
        models={models}
        specs={specs}
        value="gpt-5.6-terra"
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole('radio', { name: /GPT-6 Luna/ }));
    expect(onChange).toHaveBeenCalledWith('gpt-6-luna');
    expect(screen.queryByText('com_ui_model_default_badge')).not.toBeInTheDocument();
  });
});

describe('the Gies course model', () => {
  const gies = 'tinker://run:train:0/sampler_weights/gies-chat-02';

  it('keeps one name across checkpoints, describes itself and is marked admins only', () => {
    render(
      <ModelCards
        provider="GiesChat Course Agent"
        models={[gies]}
        value={gies}
        onChange={jest.fn()}
      />,
    );
    expect(screen.getByText('gies-chat-01')).toBeInTheDocument();
    expect(screen.queryByText(gies)).not.toBeInTheDocument();
    expect(screen.getByText('com_ui_model_guide_gies')).toBeInTheDocument();
    expect(screen.getByText('com_ui_model_admin_only_badge')).toBeInTheDocument();
  });

  it('never shows the tinker path as a name, whatever the provider', () => {
    expect(modelName(gies)).toBe('gies-chat-01');
    expect(modelName('gpt-6-luna')).toBe('gpt-6-luna');
    expect(getModelLabel(undefined, '', gies)).toBe('gies-chat-01');
  });

  it('puts no admin badge on other providers', () => {
    render(
      <ModelCards
        provider="Azure OpenAI"
        models={models}
        value="gpt-6-luna"
        onChange={jest.fn()}
      />,
    );
    expect(screen.queryByText('com_ui_model_admin_only_badge')).not.toBeInTheDocument();
  });
});
