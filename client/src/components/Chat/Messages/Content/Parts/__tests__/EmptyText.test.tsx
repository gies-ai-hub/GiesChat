import React from 'react';
import { render, screen } from '@testing-library/react';
import EmptyText from '../EmptyText';

jest.mock('~/hooks', () => {
  const mockEnglish: Record<string, string> = jest.requireActual('~/locales/en/translation.json');
  return { useLocalize: () => (key: string) => mockEnglish[key] };
});

describe('EmptyText — thinking cue', () => {
  it('says "Thinking" in words while the reply has not started', () => {
    render(<EmptyText />);
    expect(screen.getByText('Thinking')).toBeTruthy();
  });

  it('hides the animated dots from assistive technology and keeps the label exposed', () => {
    const { container } = render(<EmptyText />);
    const dots = container.querySelector('.thinking-dots');
    expect(dots).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('Thinking').closest('[aria-hidden]')).toBeNull();
  });

  it('is not a live region, because the chat already announces that the reply started', () => {
    const { container } = render(<EmptyText />);
    expect(container.querySelector('[role="status"], [aria-live], output')).toBeNull();
  });
});
