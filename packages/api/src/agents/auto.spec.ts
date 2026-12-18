import { AUTO_MODELS, pickAutoModel, previousStudentText } from './auto';

const reply = (choice: string, status = 200) =>
  new Response(JSON.stringify({ answers: { model: { type: 'choice', choice } } }), { status });

describe('pickAutoModel', () => {
  const key = process.env.AZURE_OPENAI_API_KEY;
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    process.env.AZURE_OPENAI_API_KEY = 'test-key';
    fetchSpy = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
    process.env.AZURE_OPENAI_API_KEY = key;
  });

  it('maps fast to Luna and deep to Sol', async () => {
    fetchSpy.mockResolvedValueOnce(reply('fast')).mockResolvedValueOnce(reply('deep'));
    expect(await pickAutoModel('When is the midterm?')).toBe(AUTO_MODELS.fast);
    expect(await pickAutoModel('Compute the NPV and IRR')).toBe(AUTO_MODELS.deep);
  });

  it('sends the previous student message with the latest one', async () => {
    fetchSpy.mockResolvedValueOnce(reply('deep'));
    await pickAutoModel('now at 7%', 'Compute the NPV at 9%');
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(body.model).toBe('decision-1-1');
    expect(body.state).toBe(
      'Previous student message: Compute the NPV at 9%\nLatest student message: now at 7%',
    );
    expect(fetchSpy.mock.calls[0][1].headers['api-key']).toBe('test-key');
  });

  it.each([
    ['an error status', () => fetchSpy.mockResolvedValueOnce(reply('deep', 500))],
    ['a network failure', () => fetchSpy.mockRejectedValueOnce(new Error('timeout'))],
    ['an unknown choice', () => fetchSpy.mockResolvedValueOnce(reply('claude'))],
  ])('keeps the agent model on %s', async (_label, arrange) => {
    arrange();
    expect(await pickAutoModel('hi')).toBeNull();
  });

  it('makes no call without a key or a message', async () => {
    expect(await pickAutoModel('   ')).toBeNull();
    delete process.env.AZURE_OPENAI_API_KEY;
    expect(await pickAutoModel('hi')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('previousStudentText', () => {
  const thread = [
    { messageId: 'u1', isCreatedByUser: true, text: 'Compute the NPV' },
    { messageId: 'a1', parentMessageId: 'u1', isCreatedByUser: false, text: 'NPV is $38k' },
  ];

  it('walks up from the parent to the nearest student message', () => {
    expect(previousStudentText(thread, 'a1')).toBe('Compute the NPV');
  });

  it('returns nothing for a new conversation', () => {
    expect(previousStudentText([], undefined)).toBeUndefined();
    expect(previousStudentText(thread, 'missing')).toBeUndefined();
  });
});
