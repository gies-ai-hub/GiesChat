/** The model a tester's Gies reply is compared against, blind, on the Testing tab. */
export const REVIEW_RIVAL_MODEL = 'gpt-6.2-sol';

export const REVIEW_PICKS = ['A', 'B', 'same', 'bad'] as const;
export type ReviewPick = (typeof REVIEW_PICKS)[number];

/** Stored in model terms, never as A/B, so the random order never leaks into training data. */
export const REVIEW_VERDICTS = ['gies', 'rival', 'same', 'both_bad'] as const;
export type ReviewVerdict = (typeof REVIEW_VERDICTS)[number];

/** Relative to the picked answer: `other_*` describes the one that lost. */
export const PICK_REASONS = [
  'more_accurate',
  'other_wrong',
  'other_refused',
  'other_incomplete',
  'clearer',
  'shorter',
] as const;
export const SAME_REASONS = ['both_right', 'same_content'] as const;
export const BAD_REASONS = ['both_wrong', 'both_refused', 'both_incomplete'] as const;
export type ReviewReason =
  | (typeof PICK_REASONS)[number]
  | (typeof SAME_REASONS)[number]
  | (typeof BAD_REASONS)[number];

export const REVIEW_WHY_MAX = 1000;

export function reasonsFor(pick: ReviewPick): readonly ReviewReason[] {
  if (pick === 'same') {
    return SAME_REASONS;
  }
  return pick === 'bad' ? BAD_REASONS : PICK_REASONS;
}

/** `pick` is what the tester saw; the verdict says which model that was. */
export function verdictFor(pick: ReviewPick, giesSide: 'A' | 'B'): ReviewVerdict {
  if (pick === 'same') {
    return 'same';
  }
  if (pick === 'bad') {
    return 'both_bad';
  }
  return pick === giesSide ? 'gies' : 'rival';
}
