import type { TApiCall, TReportStep } from 'librechat-data-provider';

let mockApiListener: ((call: TApiCall) => void) | undefined;

jest.mock('librechat-data-provider', () => ({
  onApiCall: (listener: (call: TApiCall) => void) => {
    mockApiListener = listener;
    return () => {
      mockApiListener = undefined;
    };
  },
}));

type Steps = typeof import('../steps');
type Location = { pathname: string; search: string };

const at = '2026-12-20T09:00:00.000Z';
let steps: Steps;
let stops: Array<() => void> = [];

/** A fresh copy of the module, as a new page load would get. */
const load = (): Steps => {
  let fresh: Steps | undefined;
  jest.isolateModules(() => {
    fresh = jest.requireActual<Steps>('../steps');
  });
  return fresh as Steps;
};

const makeRouter = (pathname: string, search = '') => {
  let subscriber: ((state: { location: Location }) => void) | undefined;
  return {
    state: { location: { pathname, search } },
    subscribe: (fn: (state: { location: Location }) => void) => {
      subscriber = fn;
      return () => {
        subscriber = undefined;
      };
    },
    go: (path: string, query = '') => subscriber?.({ location: { pathname: path, search: query } }),
  };
};

const start = (router: ReturnType<typeof makeRouter>) => {
  const stop = steps.startStepLog(router);
  stops.push(stop);
  return stop;
};

const mount = (html: string): HTMLElement => {
  document.body.innerHTML = html;
  return document.body;
};

const kinds = (kind: TReportStep['kind']) => steps.readSteps().filter((s) => s.kind === kind);

beforeEach(() => {
  window.sessionStorage.clear();
  steps = load();
});

afterEach(() => {
  stops.forEach((stop) => stop());
  stops = [];
  document.body.innerHTML = '';
});

describe('step log', () => {
  it('keeps the newest 50', () => {
    for (let i = 0; i < 60; i++) {
      steps.recordStep({ at, kind: 'page', path: '/p' + i });
    }
    const saved = steps.readSteps();
    expect(saved).toHaveLength(50);
    expect(saved[0]).toEqual({ at, kind: 'page', path: '/p10' });
  });

  it('survives a reload', () => {
    steps.recordStep({ at, kind: 'page', path: '/admin' });
    expect(JSON.parse(window.sessionStorage.getItem('gieschat:steps') ?? '[]')).toEqual([
      { at, kind: 'page', path: '/admin' },
    ]);

    steps = load();
    expect(steps.readSteps()).toEqual([{ at, kind: 'page', path: '/admin' }]);
  });

  it('falls back to memory when storage throws', () => {
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });

    expect(() => steps.recordStep({ at, kind: 'page', path: '/embed/k' })).not.toThrow();
    expect(steps.readSteps()).toEqual([{ at, kind: 'page', path: '/embed/k' }]);
  });

  it('names a control from aria-label, then labelledby, then text', () => {
    const body = mount(`
      <button id="a" aria-label="Edit agent">E</button>
      <span id="lbl">Share with class</span><button id="b" aria-labelledby="lbl">S</button>
      <button id="c">  Save \n agent </button>
      <button id="d" aria-label="${'x'.repeat(200)}"></button>`);
    const name = (id: string) => steps.controlName(body.querySelector('#' + id));
    expect(name('a')).toEqual({ role: 'button', name: 'Edit agent' });
    expect(name('b')).toEqual({ role: 'button', name: 'Share with class' });
    expect(name('c')).toEqual({ role: 'button', name: 'Save agent' });
    expect(name('d')?.name).toHaveLength(80);
  });

  it('names the button when the click lands on its icon', () => {
    const body = mount('<button aria-label="Edit agent"><svg><path d="M0 0"/></svg></button>');
    expect(steps.controlName(body.querySelector('path'))).toEqual({
      role: 'button',
      name: 'Edit agent',
    });
  });

  it('ignores text boxes', () => {
    const body = mount('<label for="t">What happened?</label><textarea id="t"></textarea>');
    start(makeRouter('/admin'));
    const box = body.querySelector('textarea') as HTMLTextAreaElement;

    box.click();
    box.value = 'my password is hunter2';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));

    expect(steps.readSteps()).toEqual([{ at: expect.any(String), kind: 'page', path: '/admin' }]);
    expect(JSON.stringify(steps.readSteps())).not.toContain('hunter2');
  });

  it('records pages from the router, without the query', () => {
    const router = makeRouter('/admin');
    start(router);
    router.go('/agents', '?q=my+private+search');
    router.go('/agents', '?q=another');
    router.go('/reset', '?token=abc');

    expect(kinds('page').map((s) => (s.kind === 'page' ? s.path : ''))).toEqual([
      '/admin',
      '/agents',
      '/reset',
    ]);
    expect(JSON.stringify(steps.readSteps())).not.toMatch(/private|token|abc/);
  });

  it('records API calls and errors', () => {
    start(makeRouter('/admin'));
    mockApiListener?.({ method: 'PATCH', path: '/api/agents/a1', status: 500, ms: 2140 });
    window.dispatchEvent(new ErrorEvent('error', { message: 'x'.repeat(300) }));

    expect(kinds('api')).toEqual([
      {
        at: expect.any(String),
        kind: 'api',
        method: 'PATCH',
        path: '/api/agents/a1',
        status: 500,
        ms: 2140,
      },
    ]);
    const [error] = kinds('error');
    expect(error.kind === 'error' && error.message).toHaveLength(200);
  });

  it("starts over on the login page, so the next account never gets the last one's steps", () => {
    const router = makeRouter('/c/new');
    start(router);
    steps.recordStep({ at, kind: 'click', role: 'link', name: 'Previous user chat' });
    router.go('/login');
    router.go('/c/new');

    expect(steps.readSteps().map((s) => s.kind + (s.kind === 'page' ? ' ' + s.path : ''))).toEqual([
      'page /login',
      'page /c/new',
    ]);
  });

  it('keeps one copy of a repeated poll or error, so polling cannot push out real actions', () => {
    const body = mount('<button>Upload</button>');
    start(makeRouter('/c/new'));
    const preview = { method: 'GET', path: '/api/files/f1/preview', status: 200, ms: 12 };
    const jobs = { method: 'GET', path: '/api/agents/chat/active', status: 200, ms: 9 };
    for (let i = 0; i < 20; i++) {
      mockApiListener?.(preview);
      if (i % 2 === 0) {
        mockApiListener?.(jobs);
      }
    }
    for (let i = 0; i < 5; i++) {
      window.dispatchEvent(
        new ErrorEvent('error', { message: 'ResizeObserver loop limit exceeded' }),
      );
    }
    (body.querySelector('button') as HTMLButtonElement).click();
    mockApiListener?.(preview);

    const label = (s: TReportStep) => {
      if (s.kind === 'api') {
        return s.path;
      }
      return s.kind === 'click' ? s.name : s.kind;
    };
    const summary = steps.readSteps().map(label);
    expect(summary).toEqual([
      'page',
      '/api/agents/chat/active',
      '/api/files/f1/preview',
      'error',
      'Upload',
      '/api/files/f1/preview',
    ]);
  });

  it('never names a control inside a message by its text', () => {
    const body = mount(`
      <div class="message-content"><p>
        <a href="https://zoom.us/j/1?pwd=secret">https://zoom.us/j/1?pwd=secret</a>
        <button aria-label="Copy code">c</button>
      </p></div>`);
    start(makeRouter('/c/abc'));

    expect(steps.controlName(body.querySelector('a'))).toEqual({
      role: 'link',
      name: 'link in a message',
    });
    expect(steps.controlName(body.querySelector('button'))).toEqual({
      role: 'button',
      name: 'Copy code',
    });
    (body.querySelector('a') as HTMLAnchorElement).dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );
    expect(JSON.stringify(steps.readSteps())).not.toContain('secret');
  });

  it('starting twice records each click once', () => {
    const body = mount('<button>Save</button>');
    const router = makeRouter('/admin');
    const stop = start(router);
    stop();
    start(router);

    (body.querySelector('button') as HTMLButtonElement).click();

    expect(kinds('click')).toEqual([
      { at: expect.any(String), kind: 'click', role: 'button', name: 'Save' },
    ]);
    expect(kinds('page')).toHaveLength(1);
  });
});
