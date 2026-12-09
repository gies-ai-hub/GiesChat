jest.mock('@librechat/api', () => ({
  generateShortLivedToken: jest.fn(),
  searchRagFiles: jest.fn(),
}));

jest.mock('@librechat/data-schemas', () => ({
  logger: {
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

jest.mock('~/models', () => ({
  getFiles: jest.fn().mockResolvedValue([]),
}));

jest.mock('~/server/services/Files/permissions', () => ({
  filterFilesByAgentAccess: jest.fn((options) => Promise.resolve(options.files)),
}));

const { createFileSearchTool } = require('~/app/clients/tools/util/fileSearch');
const { generateShortLivedToken, searchRagFiles } = require('@librechat/api');

const hit = (file_id, content, distance, page) => [
  { page_content: content, metadata: { file_id, source: `/path/to/${file_id}.pdf`, page } },
  distance,
];

describe('fileSearch.js - tuple return validation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.RAG_API_URL = 'http://localhost:8000';
  });

  describe('error cases should return tuple with undefined as second value', () => {
    it('should return tuple when no files provided', async () => {
      const fileSearchTool = await createFileSearchTool({
        userId: 'user1',
        files: [],
      });

      const result = await fileSearchTool.func({ query: 'test query' });

      expect(Array.isArray(result)).toBe(true);
      expect(result).toHaveLength(2);
      expect(result[0]).toBe('No files to search. Instruct the user to add files for the search.');
      expect(result[1]).toBeUndefined();
    });

    it('should return tuple when JWT token generation fails', async () => {
      generateShortLivedToken.mockReturnValue(null);

      const fileSearchTool = await createFileSearchTool({
        userId: 'user1',
        files: [{ file_id: 'file-1', filename: 'test.pdf' }],
      });

      const result = await fileSearchTool.func({ query: 'test query' });

      expect(Array.isArray(result)).toBe(true);
      expect(result).toHaveLength(2);
      expect(result[0]).toBe('There was an error authenticating the file search request.');
      expect(result[1]).toBeUndefined();
    });

    it('should return tuple when the search fails', async () => {
      generateShortLivedToken.mockReturnValue('mock-jwt-token');
      searchRagFiles.mockResolvedValue(null);

      const fileSearchTool = await createFileSearchTool({
        userId: 'user1',
        files: [{ file_id: 'file-1', filename: 'test.pdf' }],
      });

      const result = await fileSearchTool.func({ query: 'test query' });

      expect(Array.isArray(result)).toBe(true);
      expect(result).toHaveLength(2);
      expect(result[0]).toBe('No results found or errors occurred while searching the files.');
      expect(result[1]).toBeUndefined();
    });

    it('should return tuple when the search finds nothing', async () => {
      generateShortLivedToken.mockReturnValue('mock-jwt-token');
      searchRagFiles.mockResolvedValue([]);

      const fileSearchTool = await createFileSearchTool({
        userId: 'user1',
        files: [{ file_id: 'file-1', filename: 'test.pdf' }],
      });

      const [message, artifact] = await fileSearchTool.func({ query: 'test query' });

      expect(message).toMatch(/^No content found in the files/);
      expect(artifact).toBeUndefined();
    });
  });

  describe('success cases should return tuple with artifact object', () => {
    it('should return tuple with formatted results and sources artifact', async () => {
      generateShortLivedToken.mockReturnValue('mock-jwt-token');
      searchRagFiles.mockResolvedValue([
        hit('file-123', 'This is test content from the document', 0.2, 1),
        hit('file-123', 'Additional relevant content', 0.35, 2),
      ]);

      const fileSearchTool = await createFileSearchTool({
        userId: 'user1',
        files: [{ file_id: 'file-123', filename: 'test.pdf' }],
        entity_id: 'agent-456',
      });

      const result = await fileSearchTool.func({ query: 'test query' });

      expect(Array.isArray(result)).toBe(true);
      expect(result).toHaveLength(2);

      const [formattedString, artifact] = result;

      expect(typeof formattedString).toBe('string');
      expect(formattedString).toContain('File: file-123.pdf');
      expect(formattedString).toContain('Relevance:');
      expect(formattedString).toContain('This is test content from the document');
      expect(formattedString).toContain('Additional relevant content');

      expect(artifact).toBeDefined();
      expect(artifact).toHaveProperty('file_search');
      expect(artifact.file_search).toHaveProperty('sources');
      expect(artifact.file_search).toHaveProperty('fileCitations', false);
      expect(Array.isArray(artifact.file_search.sources)).toBe(true);
      expect(artifact.file_search.sources.length).toBe(2);

      const source = artifact.file_search.sources[0];
      expect(source).toMatchObject({
        type: 'file',
        fileId: 'file-123',
        fileName: 'file-123.pdf',
        content: expect.any(String),
        relevance: expect.any(Number),
        pages: [1],
        pageRelevance: { 1: expect.any(Number) },
      });
    });

    it('should include file citations in description when enabled', async () => {
      generateShortLivedToken.mockReturnValue('mock-jwt-token');
      searchRagFiles.mockResolvedValue([hit('file-789', 'Content with citations', 0.15, 3)]);

      const fileSearchTool = await createFileSearchTool({
        userId: 'user1',
        files: [{ file_id: 'file-789', filename: 'doc.pdf' }],
        fileCitations: true,
      });

      const result = await fileSearchTool.func({ query: 'test query' });

      expect(Array.isArray(result)).toBe(true);
      expect(result).toHaveLength(2);

      const [formattedString, artifact] = result;

      expect(formattedString).toContain('Anchor:');
      expect(formattedString).toContain('\\ue202turn0file0');
      expect(artifact.file_search.fileCitations).toBe(true);
    });

    it('should search every file in one call and keep the ranked order', async () => {
      generateShortLivedToken.mockReturnValue('mock-jwt-token');
      searchRagFiles.mockResolvedValue([
        hit('file-2', 'Content from file 2', 0.15, 1),
        hit('file-1', 'Content from file 1', 0.25, 1),
      ]);

      const fileSearchTool = await createFileSearchTool({
        userId: 'user1',
        entity_id: 'agent_123',
        files: [
          { file_id: 'file-1', filename: 'file1.pdf', fromAgent: true },
          { file_id: 'file-2', filename: 'file2.pdf' },
        ],
      });

      const [formattedString, artifact] = await fileSearchTool.func({ query: 'test query' });

      expect(searchRagFiles).toHaveBeenCalledTimes(1);
      expect(searchRagFiles).toHaveBeenCalledWith({
        token: 'mock-jwt-token',
        userId: 'user1',
        entityId: 'agent_123',
        fileIds: ['file-1', 'file-2'],
        query: 'test query',
      });
      expect(formattedString).toContain('file-1.pdf');
      expect(formattedString).toContain('file-2.pdf');
      expect(artifact.file_search.sources.map((s) => s.fileId)).toEqual(['file-2', 'file-1']);
    });
  });
});
