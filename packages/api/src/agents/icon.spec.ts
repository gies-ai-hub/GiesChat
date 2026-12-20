import { iconPrompt, generateAgentIcon, generateAgentIcons, AgentIconError } from './icon';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

const reply = (status: number, body: unknown) =>
  ({
    ok: status < 400,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  }) as Response;

describe('iconPrompt', () => {
  it('needs a name', () => {
    expect(iconPrompt({ name: '   ', description: 'Corporate finance' })).toBeNull();
  });

  it('puts the name and description in the fixed style', () => {
    const prompt = iconPrompt({ name: ' FIN 221\n Coach ', description: 'Bond pricing' });
    expect(prompt).toContain('about: FIN 221 Coach: Bond pricing.');
    expect(prompt).toContain('No text');
  });

  it('caps the subject', () => {
    const prompt = iconPrompt({ name: 'x'.repeat(1000) }) ?? '';
    expect(prompt).toContain(`about: ${'x'.repeat(400)}.`);
  });
});

describe('generateAgentIcon', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>;
  beforeAll(() => {
    process.env.AZURE_OPENAI_API_KEY = 'test-key';
  });
  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch');
  });
  afterEach(() => fetchSpy.mockRestore());

  it('returns the PNG and names the deployment in the body', async () => {
    fetchSpy.mockResolvedValue(reply(200, { data: [{ b64_json: PNG.toString('base64') }] }));
    await expect(generateAgentIcon({ name: 'FIN 221' })).resolves.toEqual(PNG);
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(body).toMatchObject({ model: 'flux-2-pro', width: 512, height: 512 });
  });

  it.each([
    [429, 'Too many requests', 'busy'],
    [400, '{"error":"Content moderation flagged the prompt"}', 'blocked'],
    [500, 'oops', 'failed'],
  ])('maps %s to %s', async (status, body, reason) => {
    fetchSpy.mockResolvedValue(reply(status, body));
    await expect(generateAgentIcon({ name: 'FIN 221' })).rejects.toEqual(
      new AgentIconError(reason as AgentIconError['reason']),
    );
  });

  it('rejects anything that is not a PNG', async () => {
    fetchSpy.mockResolvedValue(reply(200, { data: [{ b64_json: 'aGVsbG8=' }] }));
    await expect(generateAgentIcon({ name: 'FIN 221' })).rejects.toBeInstanceOf(AgentIconError);
  });

  it('sends nothing without a name', async () => {
    await expect(generateAgentIcon({ name: '' })).rejects.toBeInstanceOf(AgentIconError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('generateAgentIcons', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>;
  const ok = () => reply(200, { data: [{ b64_json: PNG.toString('base64') }] });
  beforeAll(() => {
    process.env.AZURE_OPENAI_API_KEY = 'test-key';
  });
  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch');
  });
  afterEach(() => fetchSpy.mockRestore());

  it('draws one image per requested icon', async () => {
    fetchSpy.mockImplementation(async () => ok());
    await expect(generateAgentIcons({ name: 'FIN 221' }, 4)).resolves.toEqual([PNG, PNG, PNG, PNG]);
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });

  it('keeps the icons that succeeded', async () => {
    fetchSpy
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(reply(429, 'Too many requests'))
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(reply(500, 'oops'));
    await expect(generateAgentIcons({ name: 'FIN 221' }, 4)).resolves.toEqual([PNG, PNG]);
  });

  it('throws the first reason when every call fails', async () => {
    fetchSpy
      .mockResolvedValueOnce(reply(400, 'content policy'))
      .mockResolvedValueOnce(reply(429, 'Too many requests'));
    await expect(generateAgentIcons({ name: 'FIN 221' }, 2)).rejects.toEqual(
      new AgentIconError('blocked'),
    );
  });
});
