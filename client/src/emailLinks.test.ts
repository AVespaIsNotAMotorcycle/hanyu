import { describe, expect, it } from 'vitest';
import { parseEmailLink } from './emailLinks';

describe('parseEmailLink', () => {
  it('reads the page and token', () => {
    expect(parseEmailLink('/verify-email', '?token=abc_-1')).toEqual({
      page: 'verify-email',
      token: 'abc_-1',
    });
    expect(parseEmailLink('/reset-password/', '?token=xyz')).toEqual({
      page: 'reset-password',
      token: 'xyz',
    });
  });

  it('still opens the page without a token', () => {
    expect(parseEmailLink('/reset-password', '')).toEqual({
      page: 'reset-password',
      token: '',
    });
  });

  it('ignores every other address', () => {
    expect(parseEmailLink('/', '?token=abc')).toBeNull();
    expect(parseEmailLink('/settings', '')).toBeNull();
    expect(parseEmailLink('/verify-email/extra', '')).toBeNull();
  });
});
