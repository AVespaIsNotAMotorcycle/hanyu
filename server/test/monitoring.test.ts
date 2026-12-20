import { describe, expect, it } from 'vitest';
import { initMonitoring, scrubEvent } from '../src/monitoring.js';

describe('scrubEvent', () => {
  it('removes bodies, cookies, headers, and the user, and keeps the error', () => {
    const event = scrubEvent({
      message: 'boom',
      user: { id: '1', email: 'a@b.co' },
      request: {
        method: 'POST',
        url: 'https://example.com/api/auth/sign-in',
        data: { password: 'hunter2hunter2' },
        cookies: { hanyu_session: 'token' },
        headers: { cookie: 'hanyu_session=token' },
        query_string: 'tz=America/Los_Angeles',
      },
    });

    expect(event.message).toBe('boom');
    expect(event.request).toEqual({
      method: 'POST',
      url: 'https://example.com/api/auth/sign-in',
    });
    expect(event.user).toBeUndefined();
  });
});

describe('initMonitoring', () => {
  it('stays off without a DSN', () => {
    expect(initMonitoring(null, 'test')).toBe(false);
  });
});
