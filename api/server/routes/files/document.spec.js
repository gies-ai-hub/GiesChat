/**
 * Opening a document GiesChat keeps as extracted text (`source: 'text'`) through the download
 * route: the uploader, the agent's people and testers who can chat with it get the original (or
 * the text); a student who can only chat with the agent does not.
 */

jest.mock('@librechat/data-schemas', () => ({
  logger: { warn: jest.fn(), debug: jest.fn(), error: jest.fn(), info: jest.fn() },
  SystemCapabilities: { MANAGE_AGENTS: 'manage:agents', TEST_FEATURES: 'test:features' },
}));

jest.mock('@librechat/api', () => ({
  refreshS3FileUrls: jest.fn(),
  resolveUploadErrorMessage: jest.fn(),
  verifyAgentUploadPermission: jest.fn(),
}));

const mockFindFileById = jest.fn();
const mockGetFiles = jest.fn();
const mockGetAgents = jest.fn();
jest.mock('~/models', () => ({
  findFileById: (...args) => mockFindFileById(...args),
  getFiles: (...args) => mockGetFiles(...args),
  getAgents: (...args) => mockGetAgents(...args),
  batchUpdateFiles: jest.fn(),
}));

jest.mock('~/server/services/Files/process', () => ({
  filterFile: jest.fn(),
  processFileUpload: jest.fn(),
  processDeleteRequest: jest.fn(),
  processAgentFileUpload: jest.fn(),
}));

jest.mock('~/server/services/Files/strategies', () => ({
  getStrategyFunctions: jest.fn((source) =>
    source === 'azure_blob'
      ? { getDownloadStream: async () => require('stream').Readable.from(['%PDF-1.4 syllabus']) }
      : {},
  ),
}));

jest.mock('~/server/controllers/assistants/helpers', () => ({ getOpenAIClient: jest.fn() }));

const mockCapabilities = new Set();
jest.mock('~/server/middleware/roles/capabilities', () => ({
  hasCapability: jest.fn(async (_user, capability) => mockCapabilities.has(capability)),
}));

jest.mock('~/server/services/PermissionService', () => ({
  checkPermission: jest.fn(async ({ requiredPermission }) => requiredPermission === 1),
  getEffectivePermissions: jest.fn().mockResolvedValue(1),
}));

jest.mock('~/server/utils/files', () => ({
  cleanFileName: (name) => name,
  getContentDisposition: (name) => `attachment; filename="${name}"`,
}));

jest.mock('~/cache', () => ({
  getLogStores: jest.fn(() => ({ get: jest.fn(), set: jest.fn() })),
}));

const express = require('express');
const request = require('supertest');
const filesRouter = require('./files');

const PROF = 'prof-1';
const SYLLABUS = {
  file_id: 'syllabus',
  user: PROF,
  filename: 'Syllabus.pdf',
  source: 'text',
  filepath: 'document_parser',
  metadata: { original: { source: 'azure_blob', filepath: 'https://blob/uploads/syllabus.pdf' } },
};
const AGENT = {
  _id: 'agent-oid',
  id: 'agent_fin199',
  author: PROF,
  collaborators: ['collab-1'],
  tool_resources: { context: { file_ids: ['syllabus'] } },
};

const open = (userId, file = SYLLABUS) => {
  mockGetFiles.mockResolvedValue([file]);
  const app = express();
  app.use((req, _res, next) => {
    req.user = { id: userId, role: 'USER' };
    next();
  });
  app.use('/files', filesRouter);
  return request(app)
    .get(`/files/download/${userId}/${file.file_id}`)
    .buffer(true)
    .parse((res, done) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => done(null, body));
    });
};

describe('GET /files/download for a document kept as text', () => {
  beforeEach(() => {
    mockCapabilities.clear();
    mockGetAgents.mockResolvedValue([AGENT]);
    mockFindFileById.mockResolvedValue({ ...SYLLABUS, text: 'Week 1: time value of money' });
  });

  it('refuses a student who can only chat with the agent', async () => {
    const res = await open('student-1');
    expect(res.status).toBe(403);
  });

  it('gives a tester who can chat with the agent the original PDF', async () => {
    mockCapabilities.add('test:features');
    const res = await open('tester-1');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.body).toBe('%PDF-1.4 syllabus');
  });

  it('gives a collaborator the original PDF', async () => {
    const res = await open('collab-1');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
  });

  it('sends the text when no original was kept', async () => {
    const res = await open(PROF, { ...SYLLABUS, metadata: {} });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/plain/);
    expect(res.body).toBe('Week 1: time value of money');
  });
});
