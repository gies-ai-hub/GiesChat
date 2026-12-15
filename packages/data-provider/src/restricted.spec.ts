import { needsAgentAdmin } from './restricted';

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
