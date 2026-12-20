import http from 'http';
import type { AddressInfo } from 'net';
import type { BetaToolUseBlock } from '@anthropic-ai/sdk/resources/beta';
import { ReplayBrowser } from './driver';

const chromiumPath = process.env.REPLAY_CHROMIUM_PATH;
const suite = chromiumPath ? describe : describe.skip;

const listen = (server: http.Server) =>
  new Promise<number>((resolve) =>
    server.listen(0, () => resolve((server.address() as AddressInfo).port)),
  );

suite('ReplayBrowser', () => {
  let appServer: http.Server;
  let otherServer: http.Server;
  let appUrl: string;
  let otherUrl: string;
  let otherHits = 0;
  let browser: ReplayBrowser;
  const actions: string[] = [];
  const frames: string[] = [];
  let callId = 0;

  const call = (name: string, input: Record<string, unknown>) =>
    browser.toolResult({
      type: 'tool_use',
      id: `toolu_${++callId}`,
      name,
      input,
      toolset_name: 'browser',
    } as unknown as BetaToolUseBlock);

  const text = (result: { content?: unknown }) => JSON.stringify(result.content);

  beforeAll(async () => {
    otherServer = http.createServer((_req, res) => {
      otherHits++;
      res.end('away');
    });
    otherUrl = `http://127.0.0.1:${await listen(otherServer)}`;
    appServer = http.createServer((req, res) => {
      if (req.url?.startsWith('/api/save')) {
        res.statusCode = 500;
        return res.end('{"message":"boom"}');
      }
      res.setHeader('content-type', 'text/html');
      res.end(`<!doctype html><html lang="en"><title>Agents</title><body>
        <button aria-label="Save" onclick="fetch('/api/save?draft=1',{method:'POST'})">S</button>
        <a href="${otherUrl}/away">Away</a>
        <img src="${otherUrl}/x.png" alt="">
      </body></html>`);
    });
    appUrl = `http://localhost:${await listen(appServer)}`;
    browser = await ReplayBrowser.open({
      appUrl,
      cookies: [],
      executablePath: chromiumPath,
      onAction: (line) => actions.push(line),
      onFrame: (jpeg) => frames.push(jpeg),
    });
    await call('navigate', { url: `${appUrl}/agents` });
  }, 30000);

  afterAll(async () => {
    await browser?.close();
    appServer?.close();
    otherServer?.close();
  });

  it('read_page lists the Save button with a ref', async () => {
    const result = await call('read_page', { filter: 'interactive' });
    expect(text(result)).toMatch(/button \\"Save\\" \[ref_\d+\]/);
  });

  it('clicking the ref calls the API and read_network shows the 500', async () => {
    const page = text(await call('read_page', {}));
    const ref = page.match(/button \\"Save\\" \[(ref_\d+)\]/)?.[1];
    const click = await call('left_click', { target: { type: 'ref', ref } });
    expect(click.is_error).toBeFalsy();
    expect(text(await call('read_network', {}))).toContain('POST /api/save → 500');
  });

  it('navigate to another host is refused and the run can continue', async () => {
    const refused = await call('navigate', { url: `${otherUrl}/away` });
    expect(refused.is_error).toBe(true);
    const shot = await call('screenshot', {});
    expect(shot.is_error).toBeFalsy();
  });

  it('off-origin requests are aborted, including page-started navigation', async () => {
    const page = text(await call('read_page', {}));
    const ref = page.match(/link \\"Away\\" \[(ref_\d+)\]/)?.[1];
    await call('left_click', { target: { type: 'ref', ref } });
    await call('wait', { duration: 1 });
    expect(otherHits).toBe(0);
  });

  it('a stale ref gets the re-read message', async () => {
    const result = await call('left_click', { target: { type: 'ref', ref: 'ref_999' } });
    expect(result.is_error).toBe(true);
    expect(text(result)).toContain('ref_999 is stale or not found on the current page');
  });

  it('onAction logs the click by its label and frames reach the live view', () => {
    expect(actions).toContain('Opened /agents');
    expect(actions).toContain('Clicked button “Save”');
    expect(frames.length).toBeGreaterThan(0);
  });
});
