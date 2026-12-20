import { buildQuestionsPrompt, parseQuestions } from './questions';

describe('parseQuestions', () => {
  it('trims, drops blank, too-long, duplicate and non-string items, and keeps at most 4', () => {
    const raw = {
      questions: [
        '  How is the Tesla case graded?  ',
        '',
        'x'.repeat(65),
        'how is the tesla case graded?',
        42,
        'What is due this week?',
        'Explain contribution margin',
        'Quiz me on chapter 4',
        'One too many',
      ],
    };
    expect(parseQuestions(raw)).toEqual([
      'How is the Tesla case graded?',
      'What is due this week?',
      'Explain contribution margin',
      'Quiz me on chapter 4',
    ]);
  });

  it('keeps five long test questions when given test limits', () => {
    const long = `${'Walk me through the bond price change step by step. '.repeat(3)}Why?`;
    const raw = { questions: [long, 'Two?', 'Three?', 'Four?', 'Five?', 'Six?'] };
    expect(parseQuestions(raw)).not.toContain(long);
    expect(parseQuestions(raw, { count: 5, maxLength: 500 })).toEqual([
      long,
      'Two?',
      'Three?',
      'Four?',
      'Five?',
    ]);
  });

  it('throws when nothing usable comes back', () => {
    expect(() => parseQuestions({ questions: ['', 'x'.repeat(80)] })).toThrow();
    expect(() => parseQuestions({ answer: 'no' })).toThrow();
  });
});

describe('buildQuestionsPrompt', () => {
  it('fences document excerpts, skips empty ones and counts what it quoted', () => {
    const { prompt, documents } = buildQuestionsPrompt({
      name: 'BADM 350 Case Coach',
      instructions: 'Coach students through the case studies.',
      documents: [
        { filename: 'syllabus.pdf', text: 'Case memos are due Fridays.' },
        { filename: 'scan.png', text: '   ' },
        { filename: 'rubric "v2".pdf', text: 'y'.repeat(5000) },
      ],
    });
    expect(documents).toBe(2);
    expect(prompt).toContain('Assistant name: BADM 350 Case Coach');
    expect(prompt).toContain('<document name="syllabus.pdf">\nCase memos are due Fridays.');
    expect(prompt).toContain(`<document name="rubric 'v2'.pdf">\n${'y'.repeat(1500)}\n</document>`);
    expect(prompt).not.toContain('scan.png');
  });
});
