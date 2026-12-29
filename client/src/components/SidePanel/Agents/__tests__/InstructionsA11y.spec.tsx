import React, { useEffect } from 'react';
import { act, render, screen } from '@testing-library/react';
import { useForm, FormProvider } from 'react-hook-form';
import '@testing-library/jest-dom/extend-expect';
import type { UseFormReturn } from 'react-hook-form';
import type { AgentForm } from '~/common';
import Instructions from '../Instructions';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
}));
jest.mock('../PromptBuilder', () => () => null);
jest.mock('@ariakit/react/menu', () => ({
  MenuButton: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props} />,
}));
jest.mock('@librechat/client', () => ({
  Button: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props} />,
  DropdownPopup: ({ trigger }: { trigger: React.ReactNode }) => <>{trigger}</>,
  OGDialog: () => null,
  OGDialogClose: () => null,
  OGDialogContent: () => null,
  OGDialogHeader: () => null,
  OGDialogTitle: () => null,
}));

let form: UseFormReturn<AgentForm>;

function Harness() {
  const methods = useForm<AgentForm>({ defaultValues: { instructions: '' } });
  useEffect(() => {
    form = methods;
  }, [methods]);
  return (
    <FormProvider {...methods}>
      <Instructions />
    </FormProvider>
  );
}

describe('Instructions', () => {
  it('does not claim to be required, since an agent saves without instructions', () => {
    render(<Harness />);
    const field = screen.getByRole('textbox', { name: 'com_ui_instructions' });
    expect(field).not.toHaveAttribute('aria-required');
    expect(field).not.toBeRequired();
  });

  it('ties an error to the field', () => {
    render(<Harness />);
    const field = screen.getByRole('textbox', { name: 'com_ui_instructions' });
    expect(field).not.toHaveAttribute('aria-describedby');

    act(() => form.setError('instructions', { type: 'manual' }));
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription('com_ui_field_required');
  });
});
