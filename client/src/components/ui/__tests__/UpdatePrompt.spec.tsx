import '@testing-library/jest-dom/extend-expect';
import { act, render, screen, fireEvent } from '@testing-library/react';
import UpdatePrompt, { entryScript } from '../UpdatePrompt';

const mockAnnounce = jest.fn();

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
}));

jest.mock('~/Providers', () => ({
  useLiveAnnouncer: () => ({ announcePolite: mockAnnounce }),
}));

const page = (src: string) =>
  `<!doctype html><html><head><script type="module" crossorigin src="${src}"></script></head><body></body></html>`;

const serve = (src: string) => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => page(src) });
};

/** Lets the interval fire, then the fetch and parse settle. */
const pass = async (ms: number) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  await act(async () => {
    await Promise.resolve();
  });
};

describe('UpdatePrompt', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockAnnounce.mockClear();
    document.head.innerHTML =
      '<script type="module" crossorigin src="./assets/index.OLD.js"></script>';
  });

  afterEach(() => {
    jest.useRealTimers();
    document.head.innerHTML = '';
  });

  it('reads the entry script from a page', () => {
    const doc = new DOMParser().parseFromString(page('./assets/index.NEW.js'), 'text/html');
    expect(entryScript(doc)).toBe('./assets/index.NEW.js');
  });

  it('stays hidden while the deployed build is the one running', async () => {
    serve('./assets/index.OLD.js');
    render(<UpdatePrompt />);
    await pass(11 * 60 * 1000);
    expect(global.fetch).toHaveBeenCalledWith('index.html', { cache: 'no-store' });
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('does not check before 10 minutes have passed', async () => {
    serve('./assets/index.NEW.js');
    render(<UpdatePrompt />);
    await pass(9 * 60 * 1000);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('asks to reload once a newer build is deployed, and Later hides it until the next check', async () => {
    serve('./assets/index.NEW.js');
    render(<UpdatePrompt />);
    await pass(11 * 60 * 1000);
    expect(screen.getByRole('region', { name: 'com_ui_update_title' })).toBeInTheDocument();
    expect(mockAnnounce).toHaveBeenCalledWith({ message: 'com_ui_update_title', isStatus: true });
    expect(document.activeElement).toBe(document.body);

    fireEvent.click(screen.getByRole('button', { name: 'com_ui_later' }));
    expect(screen.queryByRole('region')).not.toBeInTheDocument();

    await pass(11 * 60 * 1000);
    expect(screen.getByRole('region', { name: 'com_ui_update_title' })).toBeInTheDocument();
  });

  it('never checks a page with no module entry script', async () => {
    document.head.innerHTML = '';
    serve('./assets/index.NEW.js');
    render(<UpdatePrompt />);
    await pass(11 * 60 * 1000);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
