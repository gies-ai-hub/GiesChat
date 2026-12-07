import { parseModelTestBody, runModelTest } from './modelTest';

const models = ['gpt-6-luna', 'gpt-6.2-sol'];

describe('parseModelTestBody with prompts', () => {
  it('lets both sides share a model when two different prompts are sent', () => {
    const input = parseModelTestBody(
      { models: ['gpt-6-luna', 'gpt-6-luna'], prompts: ['Old', 'New'], questions: ['Hi'] },
      models,
    );
    expect(input).toMatchObject({ models: ['gpt-6-luna', 'gpt-6-luna'], prompts: ['Old', 'New'] });
  });

  it('still refuses the same model without prompts, and identical prompts', () => {
    const same = { models: ['gpt-6-luna', 'gpt-6-luna'], questions: ['Hi'] };
    expect(parseModelTestBody(same, models)).toBe('Pick two different models');
    expect(parseModelTestBody({ ...same, prompts: ['Old ', 'Old'] }, models)).toBe(
      'Pick two different prompts',
    );
  });
});

describe('runModelTest with prompts', () => {
  it('gives each side its own prompt with the same document context', async () => {
    const ask = jest.fn(async (model: string, system: string) => ({ model, text: system, ms: 1 }));
    const [result] = await runModelTest({
      input: {
        instructions: 'unused',
        models: ['gpt-6-luna', 'gpt-6-luna'],
        prompts: ['Old prompt', 'New prompt'],
        questions: ['Grading?'],
      },
      inlineContext: 'Syllabus text',
      passagesFor: async () => '',
      ask,
    });
    expect(result.answers.map((answer) => answer.text)).toEqual([
      'Old prompt\n\nSyllabus text',
      'New prompt\n\nSyllabus text',
    ]);
  });
});
