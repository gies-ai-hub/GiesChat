import {
  buildBuilderPrompt,
  parseBuilderBody,
  parseBuilderQuestions,
  parseBuilderInstructions,
} from './prompt';

describe('parseBuilderBody', () => {
  it('needs a request, and changes whenever a draft is sent', () => {
    expect(parseBuilderBody({ request: '  ' }, 'questions')).toBe(
      'Describe what the agent should do',
    );
    expect(parseBuilderBody({ request: 'Coach', draft: 'You are…' }, 'write')).toBe(
      'Say what should change',
    );
  });

  it('keeps answered questions only, and drops answers and drafts on the questions step', () => {
    const body = {
      request: ' Coach BADM 350 cases ',
      answers: [
        { question: 'Tone?', answer: 'Socratic' },
        { question: 'Graded work?', answer: '' },
      ],
      draft: 'You are…',
      changes: 'Shorter',
    };
    const write = parseBuilderBody(body, 'write');
    expect(write).toMatchObject({
      request: 'Coach BADM 350 cases',
      answers: [{ question: 'Tone?', answer: 'Socratic' }],
      draft: 'You are…',
      changes: 'Shorter',
    });
    expect(parseBuilderBody(body, 'questions')).toMatchObject({ answers: [], draft: '' });
  });
});

describe('buildBuilderPrompt', () => {
  it('labels each part and fences the documents', () => {
    const input = parseBuilderBody(
      {
        request: 'Coach the cases',
        current: 'Be helpful.',
        answers: [{ question: 'Tone?', answer: 'Socratic' }],
      },
      'write',
    );
    if (typeof input === 'string') {
      throw new Error(input);
    }
    const { prompt, documents } = buildBuilderPrompt(input, [
      { filename: 'syllabus.pdf', text: 'Memos are due Fridays.' },
    ]);
    expect(documents).toBe(1);
    expect(prompt).toContain('What the professor wants:\nCoach the cases');
    expect(prompt).toContain('Current prompt:\nBe helpful.');
    expect(prompt).toContain("Professor's answers:\n- Tone? Socratic");
    expect(prompt).toContain('<document name="syllabus.pdf">\nMemos are due Fridays.');
    expect(prompt).not.toContain('Draft to revise');
  });
});

describe('parseBuilderQuestions', () => {
  it('tidies, drops bad items and caps questions and options at 3', () => {
    const raw = {
      questions: [
        {
          question: ' How much help on graded memos? ',
          options: ['Feedback only', 'Feedback only', 'Outline', 'None', 'More'],
        },
        { question: 42 },
        { question: 'x'.repeat(200), options: [] },
        { question: 'Tone?' },
        { question: 'Q3', options: ['a'] },
        { question: 'Q4', options: ['b'] },
      ],
    };
    expect(parseBuilderQuestions(raw)).toEqual([
      { question: 'How much help on graded memos?', options: ['Feedback only', 'Outline', 'None'] },
      { question: 'Tone?', options: [] },
      { question: 'Q3', options: ['a'] },
    ]);
  });

  it('throws when nothing usable comes back', () => {
    expect(() => parseBuilderQuestions({ questions: [{ question: '' }] })).toThrow();
    expect(() => parseBuilderQuestions({ nope: true })).toThrow();
  });
});

describe('parseBuilderInstructions', () => {
  it('returns trimmed text and rejects empty output', () => {
    expect(parseBuilderInstructions({ instructions: '  You are…  ' })).toBe('You are…');
    expect(() => parseBuilderInstructions({ instructions: '   ' })).toThrow();
  });
});
