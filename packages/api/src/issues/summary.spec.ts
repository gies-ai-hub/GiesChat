import { filedByFor, parseBrowser } from './summary';

test('parseBrowser names browser and OS', () => {
  expect(
    parseBrowser(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36',
    ),
  ).toBe('Chrome on Windows');
  expect(
    parseBrowser(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    ),
  ).toBe('Safari on macOS');
  expect(
    parseBrowser(
      'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/159.0 Safari/537.36 Edg/159.0',
    ),
  ).toBe('Edge on Windows');
  expect(
    parseBrowser(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1',
    ),
  ).toBe('Safari on iOS');
  expect(parseBrowser(undefined)).toBe('Unknown browser');
});

test('filedByFor: guest, staff, instructor, student with netid', () => {
  expect(filedByFor({ provider: 'guest', email: 'x@illinois.edu' }, false, undefined)).toEqual({
    kind: 'guest',
    browser: 'Unknown browser',
  });
  expect(
    filedByFor({ provider: 'openid', role: 'ADMIN', email: 'Boss@illinois.edu' }, false).kind,
  ).toBe('staff');
  expect(
    filedByFor({ provider: 'openid', role: 'USER', email: 'prof@illinois.edu' }, true).kind,
  ).toBe('instructor');
  expect(
    filedByFor({ provider: 'openid', role: 'USER', email: 'JDoe2@Illinois.edu' }, false),
  ).toMatchObject({
    kind: 'student',
    netid: 'jdoe2',
  });
  expect(
    filedByFor({ provider: 'local', email: 'someone@gmail.com' }, false).netid,
  ).toBeUndefined();
});
