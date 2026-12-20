import { chromium } from 'playwright-core';
import {
  BetaAbstractBrowserToolset20260801,
  ToolError,
} from '@anthropic-ai/sdk/helpers/beta/toolsets';
import type { Browser, BrowserContext, Page, Request } from 'playwright-core';
import type {
  BetaToolsetCallContext,
  BetaBrowserNavigateResult,
  BetaScreenshotResult,
} from '@anthropic-ai/sdk/helpers/beta/toolsets';
import type {
  BetaBrowserFindInput,
  BetaBrowserKeyInput,
  BetaBrowserLeftClickInput,
  BetaBrowserNavigateInput,
  BetaBrowserReadPageInput,
  BetaBrowserScrollInput,
  BetaBrowserTypeInput,
  BetaBrowserWaitInput,
} from '@anthropic-ai/sdk/resources/beta';
import { isAllowedUrl, resolveUrl } from './policy';

export type ReplayCookie = Parameters<BrowserContext['addCookies']>[0][number];

export type ReplayBrowserOptions = {
  /** GiesChat's own origin; the browser can reach nothing else. */
  appUrl: string;
  cookies: ReplayCookie[];
  executablePath?: string;
  /** One plain line per action, for the admin's live log. */
  onAction: (text: string) => void;
  /** A JPEG (base64) of the page after actions, for the live view. */
  onFrame: (jpegBase64: string) => void;
};

type StateChange =
  | { type: 'navigation_refused' }
  | { type: 'dialog_dismissed'; kind: string; message?: string };
type PageItem = { ref: string; role: string; name: string; state: string };

const PAGE_TEXT_LIMIT = 50_000;
const FRAME_EVERY_MS = 1500;
const NETWORK_KEEP = 100;
const SCROLL_STEP: Record<string, [number, number]> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};
const KEY_NAMES: Record<string, string> = {
  ctrl: 'Control',
  control: 'Control',
  cmd: 'Meta',
  meta: 'Meta',
  super: 'Meta',
  alt: 'Alt',
  option: 'Alt',
  shift: 'Shift',
  return: 'Enter',
  enter: 'Enter',
  esc: 'Escape',
  escape: 'Escape',
  tab: 'Tab',
  space: 'Space',
  backspace: 'Backspace',
  delete: 'Delete',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  home: 'Home',
  end: 'End',
};

/**
 * Tags the visible controls (plus alerts and status messages) with data-replay-ref and returns them.
 * A string, not a function, so test coverage tooling can never inject counters into page code.
 */
const READ_PAGE_SCRIPT = `(() => {
  document.querySelectorAll('[data-replay-ref]').forEach((el) => el.removeAttribute('data-replay-ref'));
  const selector = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=switch], [role=tab], [role=menuitem], [role=option], [role=radio], [role=combobox], [role=textbox], [role=alert], [role=status]';
  const implicitRole = (el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'a') return 'link';
    if (tag === 'select') return 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'button' || tag === 'summary') return 'button';
    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'checkbox' || type === 'radio') return type;
      if (['button', 'submit', 'reset'].includes(type)) return 'button';
      return 'textbox';
    }
    return tag;
  };
  const items = [];
  for (const el of document.querySelectorAll(selector)) {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if ((rect.width === 0 && rect.height === 0) || style.visibility === 'hidden' || style.display === 'none') continue;
    const role = el.getAttribute('role') || implicitRole(el);
    const labelledBy = (el.getAttribute('aria-labelledby') || '')
      .split(' ').map((id) => (document.getElementById(id) || {}).textContent || '').join(' ');
    const isButtonInput = el.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes(el.type);
    const name = (el.getAttribute('aria-label') || labelledBy.trim() || (el.labels && el.labels[0] && el.labels[0].textContent) ||
      el.innerText || (isButtonInput ? el.value : '') || el.getAttribute('placeholder') || el.getAttribute('title') || '')
      .replace(/\\s+/g, ' ').trim().slice(0, 80);
    const states = [];
    const checked = el.getAttribute('aria-checked') || el.getAttribute('aria-pressed') || (el.type === 'checkbox' || el.type === 'radio' ? String(el.checked) : null);
    if (checked === 'true') states.push('on');
    if (checked === 'false') states.push('off');
    if (el.getAttribute('aria-expanded')) states.push(el.getAttribute('aria-expanded') === 'true' ? 'expanded' : 'collapsed');
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') states.push('disabled');
    const ref = 'ref_' + (items.length + 1);
    el.setAttribute('data-replay-ref', ref);
    items.push({ ref, role, name, state: states.join(', ') });
  }
  return items;
})()`;

const describeItem = (item: PageItem) =>
  `${item.role} "${item.name}"${item.state ? ` (${item.state})` : ''} [${item.ref}]`;

const toKey = (text: string) =>
  text
    .split('+')
    .map((part) => KEY_NAMES[part.trim().toLowerCase()] ?? part.trim())
    .join('+');

const shortError = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split('\n')[0].slice(0, 300);

/**
 * Playwright behind the browser toolset: one tab on GiesChat's origin, every other request refused,
 * service workers and popups blocked, dialogs dismissed. Members it does not define are sent to
 * Claude as disabled; that only holds while no subclass overrides execute().
 */
export class ReplayBrowser extends BetaAbstractBrowserToolset20260801 {
  private stateChanges: StateChange[] = [];
  private labels = new Map<string, string>();
  private network: string[] = [];
  private started = new Map<Request, number>();
  private lastFrameAt = 0;

  private constructor(
    private readonly opts: ReplayBrowserOptions,
    private readonly browser: Browser,
    private readonly page: Page,
  ) {
    const self: { current?: ReplayBrowser } = {};
    super({
      browserState: () => self.current!.state(),
      urlPolicy: (_ctx, url) => {
        if (!isAllowedUrl(url, opts.appUrl)) {
          throw new ToolError('blocked: only GiesChat can be opened');
        }
      },
      configs: { read_network: { enabled: true } },
    });
    self.current = this;
  }

  static async open(opts: ReplayBrowserOptions): Promise<ReplayBrowser> {
    const browser = await chromium.launch({
      executablePath: opts.executablePath,
      env: { ...process.env, LD_PRELOAD: '' },
    });
    try {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 1,
        serviceWorkers: 'block',
      });
      await context.addCookies(opts.cookies);
      const page = await context.newPage();
      const driver = new ReplayBrowser(opts, browser, page);
      await driver.watch(context);
      return driver;
    } catch (error) {
      await browser.close().catch(() => undefined);
      throw error;
    }
  }

  async close(): Promise<void> {
    await super.close();
    await this.browser.close().catch(() => undefined);
  }

  protected async navigate(
    _ctx: BetaToolsetCallContext,
    input: BetaBrowserNavigateInput,
  ): Promise<BetaBrowserNavigateResult> {
    const target = resolveUrl(input.url, this.opts.appUrl);
    if (!target) {
      throw new ToolError('blocked: only GiesChat can be opened');
    }
    try {
      const response = await this.page.goto(target.href, { waitUntil: 'load', timeout: 20_000 });
      await this.acted(`Opened ${new URL(this.page.url()).pathname}`);
      const result: BetaBrowserNavigateResult = {
        url: this.page.url(),
        status: response?.status(),
        title: await this.page.title(),
      };
      return result;
    } catch (error) {
      throw new ToolError(`Couldn't open ${target.pathname}: ${shortError(error)}`);
    }
  }

  protected async screenshot(): Promise<BetaScreenshotResult> {
    const data = (await this.page.screenshot({ type: 'jpeg', quality: 70 })).toString('base64');
    this.sendFrame(data);
    return { data, mediaType: 'image/jpeg' } as BetaScreenshotResult;
  }

  protected async left_click(
    _ctx: BetaToolsetCallContext,
    input: BetaBrowserLeftClickInput,
  ): Promise<void> {
    const { target } = input;
    if (target.type === 'coordinate') {
      await this.page.mouse.click(target.x, target.y);
      await this.acted(`Clicked at ${target.x}, ${target.y}`);
      return;
    }
    const element = this.page.locator(`[data-replay-ref="${target.ref}"]`);
    if ((await element.count()) === 0) {
      throw new ToolError(
        `Error: ${target.ref} is stale or not found on the current page. Re-read the page to get fresh references.`,
      );
    }
    try {
      await element.first().click({ timeout: 5000 });
    } catch (error) {
      throw new ToolError(`Couldn't click ${target.ref}: ${shortError(error)}`);
    }
    await this.acted(`Clicked ${this.labels.get(target.ref) ?? target.ref}`);
  }

  protected async type_(_ctx: BetaToolsetCallContext, input: BetaBrowserTypeInput): Promise<void> {
    await this.page.keyboard.type(input.text);
    await this.acted(`Typed ${input.text.length} characters`);
  }

  protected async key(_ctx: BetaToolsetCallContext, input: BetaBrowserKeyInput): Promise<void> {
    const keys = input.text.split(' ').filter(Boolean).map(toKey);
    for (let i = 0; i < Math.min(input.repeat ?? 1, 20); i++) {
      for (const k of keys) {
        await this.page.keyboard.press(k);
      }
    }
    await this.acted(`Pressed ${keys.join(' ')}`);
  }

  protected async scroll(
    _ctx: BetaToolsetCallContext,
    input: BetaBrowserScrollInput,
  ): Promise<void> {
    const amount = (input.scroll_amount ?? 3) * 100;
    const target = input.target as { x?: number; y?: number } | undefined;
    await this.page.mouse.move(target?.x ?? 640, target?.y ?? 400);
    const [dx, dy] = SCROLL_STEP[input.scroll_direction] ?? [0, 1];
    await this.page.mouse.wheel(dx * amount, dy * amount);
    await this.acted(`Scrolled ${input.scroll_direction}`);
  }

  protected async wait(_ctx: BetaToolsetCallContext, input: BetaBrowserWaitInput): Promise<void> {
    await this.page.waitForTimeout(Math.min(Math.max(input.duration ?? 1, 0), 30) * 1000);
  }

  protected async read_page(
    _ctx: BetaToolsetCallContext,
    _input: BetaBrowserReadPageInput,
  ): Promise<string> {
    const lines = (await this.items()).map(describeItem);
    const text = lines.join('\n') || '(no controls on this page)';
    return text.length > PAGE_TEXT_LIMIT ? `${text.slice(0, PAGE_TEXT_LIMIT)}\n(truncated)` : text;
  }

  protected async find(_ctx: BetaToolsetCallContext, input: BetaBrowserFindInput): Promise<string> {
    const words = input.query.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (await this.items())
      .map(describeItem)
      .filter((line) => words.every((word) => line.toLowerCase().includes(word)))
      .slice(0, 20);
    return matches.join('\n') || `Nothing on this page matches "${input.query}".`;
  }

  protected async read_network(): Promise<string> {
    const until = Date.now() + 2000;
    while (this.started.size > 0 && Date.now() < until) {
      await this.page.waitForTimeout(100);
    }
    const lines = this.network.splice(0);
    return lines.join('\n') || '(empty)';
  }

  private async items(): Promise<PageItem[]> {
    const items = (await this.page.evaluate(READ_PAGE_SCRIPT)) as PageItem[];
    this.labels = new Map(items.map((item) => [item.ref, `${item.role} “${item.name}”`]));
    return items;
  }

  private async state() {
    const title = await this.page.title().catch(() => '');
    return {
      tabs: [{ tab_id: 'tab-1', title, url: this.page.url(), active: true }],
      state_changes: this.stateChanges.splice(0),
    };
  }

  /** Logs an action and sends a fresh frame. Each action member calls it, so the SDK sees which members exist. */
  private async acted(text: string) {
    this.opts.onAction(text);
    await this.frame();
  }

  private async frame() {
    if (Date.now() - this.lastFrameAt < FRAME_EVERY_MS) {
      return;
    }
    try {
      const jpeg = await this.page.screenshot({ type: 'jpeg', quality: 50 });
      this.sendFrame(jpeg.toString('base64'));
    } catch {
      // ponytail: a missed frame only delays the live view; the next action sends one
    }
  }

  private sendFrame(jpegBase64: string) {
    this.lastFrameAt = Date.now();
    this.opts.onFrame(jpegBase64);
  }

  private isApiCall(url: string) {
    const target = resolveUrl(url, this.opts.appUrl);
    return (
      !!target &&
      target.origin === new URL(this.opts.appUrl).origin &&
      target.pathname.startsWith('/api/')
    );
  }

  private async watch(context: BrowserContext) {
    const { appUrl } = this.opts;
    await context.route('**/*', async (route) => {
      const request = route.request();
      const refuse = () => {
        if (request.isNavigationRequest() && request.frame() === this.page.mainFrame()) {
          this.stateChanges.push({ type: 'navigation_refused' });
        }
        return route.abort('blockedbyclient');
      };
      if (!isAllowedUrl(request.url(), appUrl)) {
        return refuse();
      }
      if (!request.isNavigationRequest()) {
        return route.continue();
      }
      // Playwright routes only the first URL of a redirect chain, so a page load follows its redirects
      // here, checking each hop before it is requested.
      // ponytail: the page keeps the first URL after a same-origin redirect, and hops after the first
      // are sent as GET; fine for GiesChat's SPA, revisit if a redirecting form post needs replaying.
      try {
        let url = request.url();
        for (let hop = 0; hop < 5; hop++) {
          const response = await route.fetch(
            hop ? { url, method: 'GET', maxRedirects: 0 } : { maxRedirects: 0 },
          );
          const status = response.status();
          const location =
            status >= 300 && status < 400 ? response.headers()['location'] : undefined;
          if (!location) {
            return route.fulfill({ response });
          }
          url = new URL(location, url).href;
          if (!isAllowedUrl(url, appUrl)) {
            break;
          }
        }
        return refuse();
      } catch {
        return route.abort('failed').catch(() => undefined);
      }
    });
    await context.routeWebSocket(/.*/, (ws) => {
      if (isAllowedUrl(ws.url(), appUrl)) {
        ws.connectToServer();
      } else {
        ws.close({ code: 1008, reason: 'blocked: only GiesChat can be reached' });
      }
    });
    context.on('page', (popup) => {
      if (popup !== this.page) {
        popup.close().catch(() => undefined);
      }
    });
    this.page.on('dialog', (dialog) => {
      this.stateChanges.push({
        type: 'dialog_dismissed',
        kind: dialog.type(),
        message: dialog.message(),
      });
      dialog.dismiss().catch(() => undefined);
    });
    this.page.on('request', (request) => {
      if (this.isApiCall(request.url())) {
        this.started.set(request, Date.now());
      }
    });
    const done = (request: Request, status: number) => {
      const startedAt = this.started.get(request);
      if (startedAt === undefined) {
        return;
      }
      this.started.delete(request);
      const path = new URL(request.url()).pathname;
      this.network.push(`${request.method()} ${path} → ${status} (${Date.now() - startedAt} ms)`);
      this.network.splice(0, Math.max(0, this.network.length - NETWORK_KEEP));
    };
    this.page.on('requestfinished', async (request) => {
      const response = await request.response().catch(() => null);
      done(request, response?.status() ?? 0);
    });
    this.page.on('requestfailed', (request) => done(request, 0));
  }
}
