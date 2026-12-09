import React, { useState } from 'react';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@testing-library/react';
import type { TFeedback } from 'librechat-data-provider';
import Feedback from '../Feedback';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
}));

/** Feedback as HoverButtons uses it: the saved rating comes back in as a prop. */
function Harness({ onFeedback }: { onFeedback: jest.Mock }) {
  const [feedback, setFeedback] = useState<TFeedback | undefined>();
  return (
    <Feedback
      isLast={true}
      feedback={feedback}
      handleFeedback={({ feedback: fb }) => {
        onFeedback(fb);
        setFeedback(fb);
      }}
    />
  );
}

describe('Feedback buttons', () => {
  it('opens a named list while unrated, then becomes a pressed toggle that removes the rating', async () => {
    const user = userEvent.setup();
    const onFeedback = jest.fn();
    render(<Harness onFeedback={onFeedback} />);

    const up = screen.getByRole('button', { name: 'com_ui_feedback_positive' });
    expect(up).toHaveAttribute('aria-haspopup', 'dialog');
    expect(up).toHaveAttribute('aria-expanded', 'false');
    expect(up).not.toHaveAttribute('aria-pressed');

    await user.click(up);
    await screen.findByRole('dialog', { name: 'com_ui_feedback_positive' });
    await user.click(screen.getByRole('button', { name: 'com_ui_feedback_tag_accurate_reliable' }));
    expect(onFeedback).toHaveBeenLastCalledWith(expect.objectContaining({ rating: 'thumbsUp' }));

    /** Same node, so focus (returned by Ariakit in a real browser) stays on it. */
    const rated = screen.getByRole('button', { name: 'com_ui_feedback_positive' });
    expect(rated).toBe(up);
    expect(rated).toHaveAttribute('aria-pressed', 'true');
    expect(rated).not.toHaveAttribute('aria-haspopup');
    expect(rated).not.toHaveAttribute('aria-expanded');
    expect(screen.queryByRole('button', { name: 'com_ui_feedback_negative' })).toBeNull();

    await user.click(rated);
    expect(onFeedback).toHaveBeenLastCalledWith(undefined);
    expect(screen.getByRole('button', { name: 'com_ui_feedback_negative' })).toBeInTheDocument();
  });
});
