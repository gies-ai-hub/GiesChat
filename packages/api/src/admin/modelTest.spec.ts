import type { ModelTestEndpoint } from './modelTest';
import {
  runModelTest,
  callTestModel,
  stripReasoning,
  parseModelTestBody,
  anthropicTestEndpoint,
} from './modelTest';

const azure: ModelTestEndpoint = {
  provider: 'Azure OpenAI',
  baseURL: 'https://azure.test/v1',
  apiKey: 'az',
  models: ['gpt-6-luna', 'gpt-6.2-sol'],
};
const claude: ModelTestEndpoint = {
  provider: 'anthropic',
  baseURL: 'https://foundry.test/anthropic',
  apiKey: 'an',
  models: ['claude-sonnet-5-5'],
  format: 'anthropic',
};
const gies: ModelTestEndpoint = {
  provider: 'GiesChat Course Agent',
  baseURL: 'https://tinker.test/v1',
  apiKey: 'tk',
  models: ['tinker://gies'],
};
const endpoints = [azure, claude, gies];

describe('parseModelTestBody', () => {
  it('lets both sides share a model when two different prompts are sent', () => {
    const input = parseModelTestBody(
      { models: ['gpt-6-luna', 'gpt-6-luna'], prompts: ['Old', 'New'], questions: ['Hi'] },
      endpoints,
    );
    expect(input).toMatchObject({ models: ['gpt-6-luna', 'gpt-6-luna'], prompts: ['Old', 'New'] });
  });

  it('still refuses the same model without prompts, and identical prompts', () => {
    const same = { models: ['gpt-6-luna', 'gpt-6-luna'], questions: ['Hi'] };
    expect(parseModelTestBody(same, endpoints)).toBe('Pick two different models');
    expect(parseModelTestBody({ ...same, prompts: ['Old ', 'Old'] }, endpoints)).toBe(
      'Pick two different prompts',
    );
  });

  it('defaults both sides to Azure OpenAI and resolves each side to its own endpoint', () => {
    const plain = parseModelTestBody(
      { models: ['gpt-6-luna', 'gpt-6.2-sol'], questions: ['Hi'] },
      endpoints,
    );
    expect(plain).toMatchObject({ endpoints: [azure, azure] });
    const mixed = parseModelTestBody(
      {
        models: ['claude-sonnet-5-5', 'tinker://gies'],
        providers: ['anthropic', 'GiesChat Course Agent'],
        questions: ['Hi'],
      },
      endpoints,
    );
    expect(mixed).toMatchObject({ endpoints: [claude, gies] });
  });

  it('refuses a model on a provider that does not serve it, or a provider not offered', () => {
    const body = { models: ['claude-sonnet-5-5', 'gpt-6-luna'], questions: ['Hi'] };
    expect(parseModelTestBody(body, endpoints)).toBe('Unknown model');
    expect(
      parseModelTestBody(
        {
          ...body,
          models: ['gpt-6-luna', 'tinker://gies'],
          providers: ['Azure OpenAI', 'GiesChat Course Agent'],
        },
        [azure, claude],
      ),
    ).toBe('Unknown model');
  });
});

describe('runModelTest with prompts', () => {
  it('gives each side its own prompt with the same document context', async () => {
    const ask = jest.fn(async (_endpoint: ModelTestEndpoint, model: string, system: string) => ({
      model,
      text: system,
      ms: 1,
    }));
    const [result] = await runModelTest({
      input: {
        instructions: 'unused',
        models: ['gpt-6-luna', 'gpt-6-luna'],
        endpoints: [azure, azure],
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

describe('anthropicTestEndpoint', () => {
  it('reads the proxy, key and model list, and is off without a usable key', () => {
    expect(
      anthropicTestEndpoint({
        ANTHROPIC_API_KEY: 'an',
        ANTHROPIC_REVERSE_PROXY: 'https://foundry.test/anthropic/',
        ANTHROPIC_MODELS: 'claude-sonnet-5-5, claude-haiku-5-5',
      }),
    ).toEqual({
      provider: 'anthropic',
      baseURL: 'https://foundry.test/anthropic',
      apiKey: 'an',
      models: ['claude-sonnet-5-5', 'claude-haiku-5-5'],
      format: 'anthropic',
    });
    expect(
      anthropicTestEndpoint({ ANTHROPIC_API_KEY: 'user_provided', ANTHROPIC_MODELS: 'x' }),
    ).toBeNull();
    expect(anthropicTestEndpoint({ ANTHROPIC_MODELS: 'x' })).toBeNull();
  });
});

describe('callTestModel', () => {
  const reply = (body: unknown) =>
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify(body)));

  afterEach(() => jest.restoreAllMocks());

  it('calls Claude through the Messages API with the system prompt on its own', async () => {
    const fetchSpy = reply({ content: [{ type: 'text', text: 'Ten percent a day.' }] });
    const answer = await callTestModel({
      endpoint: claude,
      model: 'claude-sonnet-5-5',
      system: 'You coach FIN 199.',
      question: 'Late policy?',
    });
    expect(answer).toMatchObject({
      model: 'claude-sonnet-5-5',
      provider: 'anthropic',
      text: 'Ten percent a day.',
    });
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://foundry.test/anthropic/v1/messages');
    expect((init?.headers as Record<string, string>)['x-api-key']).toBe('an');
    expect(JSON.parse(String(init?.body))).toEqual({
      model: 'claude-sonnet-5-5',
      max_tokens: 1500,
      system: 'You coach FIN 199.',
      messages: [{ role: 'user', content: 'Late policy?' }],
    });
  });

  it('strips the Gies model reasoning and sends it max_tokens', async () => {
    const fetchSpy = reply({
      choices: [
        { message: { content: '<think>Check the syllabus.</think>\n\nTen percent a day.' } },
      ],
    });
    const answer = await callTestModel({
      endpoint: gies,
      model: 'tinker://gies',
      system: '',
      question: 'Late policy?',
    });
    expect(answer.text).toBe('Ten percent a day.');
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body))).toMatchObject({
      max_tokens: 1500,
      messages: [{ role: 'user', content: 'Late policy?' }],
    });
  });

  it('keeps max_completion_tokens for Azure OpenAI', async () => {
    const fetchSpy = reply({ choices: [{ message: { content: 'Ten percent a day.' } }] });
    await callTestModel({ endpoint: azure, model: 'gpt-6-luna', system: 'S', question: 'Q' });
    expect(fetchSpy.mock.calls[0][0]).toBe('https://azure.test/v1/chat/completions');
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body))).toMatchObject({
      max_completion_tokens: 1500,
    });
  });
});

describe('stripReasoning', () => {
  it('drops everything up to a closing think tag, and leaves plain answers alone', () => {
    expect(stripReasoning('Let me see.</think>Answer')).toBe('Answer');
    expect(stripReasoning('Plain answer')).toBe('Plain answer');
  });
});
