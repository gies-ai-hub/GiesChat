import { verdictFor, reasonsFor, PICK_REASONS, BAD_REASONS, SAME_REASONS } from './review';

describe('verdictFor', () => {
  it('names the model the tester picked, whichever side it sat on', () => {
    expect(verdictFor('A', 'A')).toBe('gies');
    expect(verdictFor('B', 'A')).toBe('rival');
    expect(verdictFor('B', 'B')).toBe('gies');
    expect(verdictFor('A', 'B')).toBe('rival');
  });

  it('keeps ties and both-bad independent of the order', () => {
    expect(verdictFor('same', 'B')).toBe('same');
    expect(verdictFor('bad', 'A')).toBe('both_bad');
  });
});

describe('reasonsFor', () => {
  it('offers reasons that fit the pick', () => {
    expect(reasonsFor('A')).toBe(PICK_REASONS);
    expect(reasonsFor('same')).toBe(SAME_REASONS);
    expect(reasonsFor('bad')).toBe(BAD_REASONS);
  });
});
