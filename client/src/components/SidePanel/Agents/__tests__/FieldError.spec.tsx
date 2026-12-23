import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/extend-expect';
import FieldError from '../FieldError';

const FIELD_ID = 'agent-provider-select';
const ERROR_ID = 'agent-provider-error';
const MESSAGE = 'com_ui_field_required';
const HINT_ID = 'provider-hint';

function Harness({ error, hint }: { error: boolean; hint?: string }) {
  return (
    <>
      <button type="button" id={FIELD_ID} aria-describedby={hint} />
      {error && (
        <FieldError id={ERROR_ID} fieldId={FIELD_ID}>
          {MESSAGE}
        </FieldError>
      )}
    </>
  );
}

describe('FieldError', () => {
  it('marks its field invalid and described by the message while it shows', () => {
    const { rerender } = render(<Harness error={false} />);
    const field = screen.getByRole('button');
    expect(field).not.toHaveAttribute('aria-invalid');

    rerender(<Harness error={true} />);
    expect(screen.getByRole('alert')).toHaveAttribute('id', ERROR_ID);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(MESSAGE);

    rerender(<Harness error={false} />);
    expect(field).not.toHaveAttribute('aria-invalid');
    expect(field).not.toHaveAttribute('aria-describedby');
  });

  it('keeps a description the field already had', () => {
    const { rerender } = render(<Harness error={true} hint={HINT_ID} />);
    const field = screen.getByRole('button');
    expect(field).toHaveAttribute('aria-describedby', `${HINT_ID} ${ERROR_ID}`);

    rerender(<Harness error={false} hint={HINT_ID} />);
    expect(field).toHaveAttribute('aria-describedby', HINT_ID);
  });
});
