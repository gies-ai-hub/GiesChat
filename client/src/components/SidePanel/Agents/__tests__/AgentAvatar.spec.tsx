/**
 * @jest-environment jsdom
 */
/* eslint-disable i18next/no-literal-string */
import { render, fireEvent, waitFor } from '@testing-library/react';
import { FormProvider, useForm, type UseFormReturn } from 'react-hook-form';
import type { AgentForm } from '~/common';
import AgentAvatar from '../AgentAvatar';

jest.mock('@librechat/client', () => ({
  Spinner: () => null,
  useToastContext: () => ({
    showToast: jest.fn(),
  }),
}));

type IconCallbacks = {
  onSuccess: (data: { images: string[] }) => void;
  onError: (e: unknown) => void;
};
const mockMutate = jest.fn();

jest.mock('~/data-provider', () => ({
  useGetFileConfig: () => ({
    data: { avatarSizeLimit: 1024 * 1024 },
  }),
  useGenerateAgentIconMutation: () => ({ isLoading: false, mutate: mockMutate }),
}));

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
}));

jest.mock('../Images', () => ({
  AgentAvatarRender: () => <div data-testid="avatar-render" />,
  NoImage: () => <div data-testid="no-avatar" />,
  AvatarMenu: ({
    onReset,
    onGenerate,
    generateLabel,
  }: {
    onReset: () => void;
    onGenerate: () => void;
    generateLabel: string;
  }) => (
    <>
      <button type="button" data-testid="reset-avatar" onClick={onReset}>
        Reset
      </button>
      <button type="button" data-testid="generate-avatar" onClick={onGenerate}>
        {generateLabel}
      </button>
    </>
  ),
}));

type ChoicesProps = {
  images: string[];
  status: { text: string };
  onUse: (image: string) => void;
  onMore: () => void;
  onClose: () => void;
};

jest.mock('../IconChoices', () => ({
  __esModule: true,
  default: ({ images, status, onUse, onMore, onClose }: ChoicesProps) => (
    <div data-testid="icon-choices">
      {images.map((image, index) => (
        <button key={image} type="button" onClick={() => onUse(image)}>
          use {index + 1}
        </button>
      ))}
      <button type="button" onClick={onMore}>
        more
      </button>
      <button type="button" onClick={onClose}>
        cancel
      </button>
      <p data-testid="choices-status">{status.text}</p>
    </div>
  ),
}));

const defaultFormValues: AgentForm = {
  agent: undefined,
  id: 'agent_123',
  name: 'Agent',
  description: null,
  instructions: null,
  model: 'gpt-4',
  model_parameters: {
    temperature: 1,
    maxContextTokens: null,
    max_context_tokens: null,
    max_output_tokens: null,
    top_p: 1,
    frequency_penalty: 0,
    presence_penalty: 0,
  },
  tools: [],
  provider: 'openai',
  agent_ids: [],
  edges: [],
  end_after_tools: false,
  hide_sequential_outputs: false,
  recursion_limit: undefined,
  category: 'general',
  support_contact: undefined,
  artifacts: '',
  execute_code: false,
  file_search: false,
  web_search: false,
  avatar_file: null,
  avatar_preview: '',
  avatar_action: null,
};

describe('AgentAvatar reset menu', () => {
  it('clears preview and file state when reset is triggered', () => {
    let methodsRef: UseFormReturn<AgentForm> | undefined;
    const Wrapper = () => {
      methodsRef = useForm<AgentForm>({
        defaultValues: {
          ...defaultFormValues,
          avatar_preview: 'data:image/png;base64,abc',
          avatar_file: new File(['avatar'], 'avatar.png', { type: 'image/png' }),
          avatar_action: 'upload',
        },
      });

      return (
        <FormProvider {...methodsRef}>
          <AgentAvatar
            avatar={{
              filepath: 'https://example.com/current.png',
              source: 's3',
            }}
          />
        </FormProvider>
      );
    };

    const { getByTestId } = render(<Wrapper />);
    fireEvent.click(getByTestId('reset-avatar'));

    if (!methodsRef) {
      throw new Error('Form methods were not initialized');
    }

    expect(methodsRef.getValues('avatar_preview')).toBe('');
    expect(methodsRef.getValues('avatar_file')).toBeNull();
    expect(methodsRef.getValues('avatar_action')).toBe('reset');
  });
});

describe('AgentAvatar generate icon', () => {
  const FIRST = 'iVBORw0KGgo=';
  const SECOND = 'iVBORw0KGgoAAAA=';
  let methods: UseFormReturn<AgentForm> | undefined;

  const renderAvatar = (name: string) => {
    const Wrapper = () => {
      methods = useForm<AgentForm>({
        defaultValues: { ...defaultFormValues, name, description: 'Bond pricing' },
      });
      return (
        <FormProvider {...methods}>
          <input {...methods.register('name')} aria-label="name" />
          <AgentAvatar avatar={null} />
        </FormProvider>
      );
    };
    return render(<Wrapper />);
  };

  beforeEach(() => mockMutate.mockReset());

  it('asks for a name and sends nothing when the name is empty', async () => {
    const { getByTestId, getByLabelText } = renderAvatar('');
    fireEvent.click(getByTestId('generate-avatar'));
    await waitFor(() =>
      expect(methods?.getFieldState('name').error?.message).toBe('com_ui_generate_icon_name_first'),
    );
    expect(getByLabelText('name')).toHaveFocus();
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it('opens the choices and previews the one picked', async () => {
    mockMutate.mockImplementation((_vars, { onSuccess }: IconCallbacks) =>
      onSuccess({ images: [FIRST, SECOND] }),
    );
    const { getByTestId, getByRole, getByText, queryByTestId } = renderAvatar('FIN 221 Coach');
    fireEvent.click(getByTestId('generate-avatar'));
    expect(mockMutate.mock.calls[0][0]).toEqual({
      name: 'FIN 221 Coach',
      description: 'Bond pricing',
    });
    expect(getByTestId('icon-choices')).toBeInTheDocument();
    expect(methods?.getValues('avatar_preview')).toBe('');

    fireEvent.click(getByText('use 2'));
    await waitFor(() =>
      expect(methods?.getValues('avatar_preview')).toBe(`data:image/png;base64,${SECOND}`),
    );
    expect(methods?.getValues('avatar_action')).toBe('upload');
    expect(queryByTestId('icon-choices')).not.toBeInTheDocument();
    expect(getByRole('status')).toHaveTextContent('com_ui_generate_icon_ready');
    expect(getByTestId('generate-avatar')).toHaveTextContent('com_ui_generate_icon_again');
  });

  it('reopens the same choices without drawing again, and draws more on request', () => {
    mockMutate.mockImplementation((_vars, { onSuccess }: IconCallbacks) =>
      onSuccess({ images: [FIRST, SECOND] }),
    );
    const { getByTestId, getByText, queryByTestId } = renderAvatar('FIN 221 Coach');
    fireEvent.click(getByTestId('generate-avatar'));
    fireEvent.click(getByText('cancel'));
    expect(queryByTestId('icon-choices')).not.toBeInTheDocument();
    expect(methods?.getValues('avatar_preview')).toBe('');

    fireEvent.click(getByTestId('generate-avatar'));
    expect(getByTestId('icon-choices')).toBeInTheDocument();
    expect(mockMutate).toHaveBeenCalledTimes(1);

    fireEvent.click(getByText('more'));
    expect(mockMutate).toHaveBeenCalledTimes(2);
    expect(getByTestId('choices-status')).toHaveTextContent('com_ui_generate_icon_new');
  });

  it('names the problem in the status line when the server refuses', () => {
    mockMutate.mockImplementation((_vars, { onError }: IconCallbacks) =>
      onError({ response: { data: { reason: 'blocked' } } }),
    );
    const { getByTestId, getByRole } = renderAvatar('FIN 221 Coach');
    fireEvent.click(getByTestId('generate-avatar'));
    expect(getByRole('status')).toHaveTextContent('com_ui_generate_icon_blocked');
    expect(methods?.getValues('avatar_preview')).toBe('');
  });
});
