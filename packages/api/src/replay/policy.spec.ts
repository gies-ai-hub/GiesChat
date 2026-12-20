import { isAllowedUrl, resolveUrl } from './policy';

const app = 'http://localhost:3080';

describe('replay URL policy', () => {
  it.each(['http://localhost:3080/agents', '/c/new', 'about:blank', 'ws://localhost:3080/socket'])(
    'allows %s',
    (url) => {
      expect(isAllowedUrl(url, app)).toBe(true);
    },
  );

  it.each([
    'https://evil.example',
    'http://localhost:3081',
    'http://127.0.0.1:3080',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'data:text/html,x',
    'http://169.254.169.254/',
    'http://localhost:3080@evil.example',
    '//evil.example/x',
    'not a url at all %%%',
  ])('refuses %s', (url) => {
    expect(isAllowedUrl(url, app)).toBe(false);
  });

  it('resolves a bare path against the app', () => {
    expect(resolveUrl('/agents', app)?.href).toBe('http://localhost:3080/agents');
  });
});
