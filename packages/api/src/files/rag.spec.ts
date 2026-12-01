jest.mock('@librechat/data-schemas', () => ({
  logger: {
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

jest.mock('~/crypto/jwt', () => ({
  generateShortLivedToken: jest.fn().mockReturnValue('mock-jwt-token'),
}));

jest.mock('axios', () => ({
  delete: jest.fn(),
  post: jest.fn(),
  isAxiosError: (error: { isAxiosError?: boolean }) => error?.isAxiosError === true,
  interceptors: {
    request: { use: jest.fn(), eject: jest.fn() },
    response: { use: jest.fn(), eject: jest.fn() },
  },
}));

import axios from 'axios';
import { deleteRagFile, searchRagFiles } from './rag';
import { logger } from '@librechat/data-schemas';
import { generateShortLivedToken } from '~/crypto/jwt';
import type { RagSearchHit } from './rag';

const mockedAxios = axios as jest.Mocked<typeof axios>;
const mockedLogger = logger as jest.Mocked<typeof logger>;
const mockedGenerateShortLivedToken = generateShortLivedToken as jest.MockedFunction<
  typeof generateShortLivedToken
>;

describe('deleteRagFile', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv };
    process.env.RAG_API_URL = 'http://localhost:8000';
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('when file is embedded and RAG_API_URL is configured', () => {
    it('should delete the document from RAG API successfully', async () => {
      const file = { file_id: 'file-123', embedded: true };
      mockedAxios.delete.mockResolvedValueOnce({ status: 200 });

      const result = await deleteRagFile({ userId: 'user123', file });

      expect(result).toBe(true);
      expect(mockedGenerateShortLivedToken).toHaveBeenCalledWith('user123');
      expect(mockedAxios.delete).toHaveBeenCalledWith('http://localhost:8000/documents', {
        headers: {
          Authorization: 'Bearer mock-jwt-token',
          'Content-Type': 'application/json',
          accept: 'application/json',
        },
        data: ['file-123'],
      });
      expect(mockedLogger.debug).toHaveBeenCalledWith(
        '[deleteRagFile] Successfully deleted document file-123 from RAG API',
      );
    });

    it('should return true and log warning when document is not found (404)', async () => {
      const file = { file_id: 'file-not-found', embedded: true };
      const error = new Error('Not Found') as Error & { response?: { status?: number } };
      error.response = { status: 404 };
      mockedAxios.delete.mockRejectedValueOnce(error);

      const result = await deleteRagFile({ userId: 'user123', file });

      expect(result).toBe(true);
      expect(mockedLogger.warn).toHaveBeenCalledWith(
        '[deleteRagFile] Document file-not-found not found in RAG API, may have been deleted already',
      );
    });

    it('should return false and log error on other errors', async () => {
      const file = { file_id: 'file-error', embedded: true };
      const error = new Error('Server Error') as Error & { response?: { status?: number } };
      error.response = { status: 500 };
      mockedAxios.delete.mockRejectedValueOnce(error);

      const result = await deleteRagFile({ userId: 'user123', file });

      expect(result).toBe(false);
      expect(mockedLogger.error).toHaveBeenCalledWith(
        '[deleteRagFile] Error deleting document from RAG API:',
        'Server Error',
      );
    });
  });

  describe('when file is not embedded', () => {
    it('should skip RAG deletion and return true', async () => {
      const file = { file_id: 'file-123', embedded: false };

      const result = await deleteRagFile({ userId: 'user123', file });

      expect(result).toBe(true);
      expect(mockedAxios.delete).not.toHaveBeenCalled();
      expect(mockedGenerateShortLivedToken).not.toHaveBeenCalled();
    });

    it('should skip RAG deletion when embedded is undefined', async () => {
      const file = { file_id: 'file-123' };

      const result = await deleteRagFile({ userId: 'user123', file });

      expect(result).toBe(true);
      expect(mockedAxios.delete).not.toHaveBeenCalled();
    });
  });

  describe('when RAG_API_URL is not configured', () => {
    it('should skip RAG deletion and return true', async () => {
      delete process.env.RAG_API_URL;
      const file = { file_id: 'file-123', embedded: true };

      const result = await deleteRagFile({ userId: 'user123', file });

      expect(result).toBe(true);
      expect(mockedAxios.delete).not.toHaveBeenCalled();
    });
  });

  describe('userId handling', () => {
    it('should return false when no userId is provided', async () => {
      const file = { file_id: 'file-123', embedded: true };

      const result = await deleteRagFile({ userId: '', file });

      expect(result).toBe(false);
      expect(mockedLogger.error).toHaveBeenCalledWith('[deleteRagFile] No user ID provided');
      expect(mockedAxios.delete).not.toHaveBeenCalled();
    });

    it('should return false when userId is undefined', async () => {
      const file = { file_id: 'file-123', embedded: true };

      const result = await deleteRagFile({ userId: undefined as unknown as string, file });

      expect(result).toBe(false);
      expect(mockedLogger.error).toHaveBeenCalledWith('[deleteRagFile] No user ID provided');
    });
  });
});

describe('searchRagFiles', () => {
  const originalEnv = process.env;
  const hit = (file_id: string, distance: number, user_id = 'agent_1'): RagSearchHit => [
    {
      page_content: `${file_id}@${distance}`,
      metadata: { file_id, user_id, source: `/x/${file_id}.pdf` },
    },
    distance,
  ];
  const search = (overrides: Partial<Parameters<typeof searchRagFiles>[0]> = {}) =>
    searchRagFiles({
      token: 'jwt',
      userId: 'user_1',
      entityId: 'agent_1',
      fileIds: ['a', 'b', 'c'],
      query: 'effect size',
      ...overrides,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv, RAG_API_URL: 'http://localhost:8000' };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('searches every file with one request', async () => {
    mockedAxios.post.mockResolvedValueOnce({ data: [hit('a', 0.1)] });

    await search();

    expect(mockedAxios.post).toHaveBeenCalledTimes(1);
    expect(mockedAxios.post).toHaveBeenCalledWith(
      'http://localhost:8000/query_multiple',
      { query: 'effect size', file_ids: ['a', 'b', 'c'], k: 50 },
      { headers: { Authorization: 'Bearer jwt', 'Content-Type': 'application/json' } },
    );
  });

  it('keeps at most five passages per file, as per-file queries did', async () => {
    const ranked = [
      ...[0.1, 0.11, 0.12, 0.13, 0.14, 0.15, 0.16].map((d) => hit('a', d)),
      hit('b', 0.2),
      hit('c', 0.3),
    ];
    mockedAxios.post.mockResolvedValueOnce({ data: ranked });

    const hits = await search();

    expect(hits?.map(([doc]) => doc.page_content)).toEqual([
      'a@0.1',
      'a@0.11',
      'a@0.12',
      'a@0.13',
      'a@0.14',
      'b@0.2',
      'c@0.3',
    ]);
  });

  it('stops at the limit', async () => {
    mockedAxios.post.mockResolvedValueOnce({
      data: ['a', 'b', 'c'].flatMap((f) => [0.1, 0.2, 0.3].map((d) => hit(f, d))),
    });

    const hits = await search({ limit: 4 });

    expect(hits).toHaveLength(4);
  });

  it('drops passages embedded under anyone but the caller or the agent', async () => {
    mockedAxios.post.mockResolvedValueOnce({
      data: [hit('a', 0.1, 'someone_else'), hit('b', 0.2, 'user_1'), hit('c', 0.3, 'agent_1')],
    });

    const hits = await search();

    expect(hits?.map(([doc]) => doc.metadata.file_id)).toEqual(['b', 'c']);
  });

  it('treats a 404 as no passages', async () => {
    mockedAxios.post.mockRejectedValueOnce({ isAxiosError: true, response: { status: 404 } });

    expect(await search()).toEqual([]);
  });

  it('resolves null when the request fails', async () => {
    mockedAxios.post.mockRejectedValueOnce(new Error('socket hang up'));

    expect(await search()).toBeNull();
  });

  it('sends nothing when there are no files', async () => {
    expect(await search({ fileIds: [] })).toEqual([]);
    expect(mockedAxios.post).not.toHaveBeenCalled();
  });
});
