import { needsAgentAdmin, needsTester, TEST_MODELS } from './restricted';

describe('needsAgentAdmin', () => {
  it('requires an admin to move an agent onto the course agent provider', () => {
    expect(needsAgentAdmin('GiesChat Course Agent')).toBe(true);
    expect(needsAgentAdmin('GiesChat Course Agent', 'Azure OpenAI')).toBe(true);
  });

  it('lets anyone keep an agent on it or use any other provider', () => {
    expect(needsAgentAdmin('GiesChat Course Agent', 'GiesChat Course Agent')).toBe(false);
    expect(needsAgentAdmin('Azure OpenAI', 'GiesChat Course Agent')).toBe(false);
    expect(needsAgentAdmin(undefined, 'GiesChat Course Agent')).toBe(false);
    expect(needsAgentAdmin(null)).toBe(false);
  });
});

describe('needsTester', () => {
  const testModels = new Set(['gpt-6.3-nova']);

  it('requires a tester to move an agent onto a test model', () => {
    expect(needsTester('gpt-6.3-nova', undefined, testModels)).toBe(true);
    expect(needsTester('gpt-6.3-nova', 'gpt-6-luna', testModels)).toBe(true);
  });

  it('lets anyone keep an agent on a test model or pick any other model', () => {
    expect(needsTester('gpt-6.3-nova', 'gpt-6.3-nova', testModels)).toBe(false);
    expect(needsTester('gpt-6-luna', 'gpt-6.3-nova', testModels)).toBe(false);
    expect(needsTester(undefined, 'gpt-6.3-nova', testModels)).toBe(false);
    expect(needsTester(null, undefined, testModels)).toBe(false);
  });

  it('checks the shipped list by default', () => {
    for (const model of TEST_MODELS) {
      expect(needsTester(model)).toBe(true);
    }
    expect(needsTester('gpt-6-luna')).toBe(TEST_MODELS.has('gpt-6-luna'));
  });
});
