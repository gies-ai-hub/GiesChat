import { ReplayBrowser } from './driver';

type Wire = { configs?: Record<string, { enabled?: boolean }> };

describe('ReplayBrowser tool definition', () => {
  // The private constructor only stores its arguments; no browser is needed to read the definition.
  const Ctor = ReplayBrowser as unknown as new (...args: unknown[]) => ReplayBrowser;
  const wire = new Ctor({ appUrl: 'http://localhost:3080' }, {}, {}).toJSON() as Wire;

  it('tells Claude which members are off, so it never calls one that always fails', () => {
    for (const name of [
      'get_page_text',
      'hover',
      'double_click',
      'form_input',
      'new_tab',
      'zoom',
    ]) {
      expect(wire.configs?.[name]?.enabled).toBe(false);
    }
  });

  it('leaves the members the driver implements on', () => {
    for (const name of ['navigate', 'left_click', 'type', 'key', 'scroll', 'read_page', 'find']) {
      expect(wire.configs?.[name]?.enabled).not.toBe(false);
    }
    expect(wire.configs?.read_network?.enabled).toBe(true);
  });
});
