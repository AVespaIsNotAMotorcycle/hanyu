import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

// Signed-in behavior is covered in auth.test.ts, which needs a database.
describe('GET /api/health', () => {
  it('requires a session', async () => {
    const res = await request(createApp()).get('/api/health');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'Sign in required' });
  });
});

describe('unknown API routes', () => {
  it('require a session too, so routes cannot be probed', async () => {
    const res = await request(createApp()).get('/api/nope');

    expect(res.status).toBe(401);
  });
});

describe('malformed JSON', () => {
  it('returns a JSON 400', async () => {
    const res = await request(createApp())
      .post('/api/auth/sign-in')
      .set('Content-Type', 'application/json')
      .send('{"email":');

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('error');
  });
});

describe('GET /licenses', () => {
  it('serves data license texts without a session', async () => {
    const res = await request(createApp()).get('/licenses/ARPHICPL.txt');

    expect(res.status).toBe(200);
    expect(res.text).toMatch(/ARPHIC PUBLIC LICENSE/i);
  });
});

describe('GET /credits', () => {
  it('is public and names every data source with its license', async () => {
    const res = await request(createApp()).get('/credits');

    expect(res.status).toBe(200);
    expect(res.type).toBe('text/html');
    for (const text of ['CC-CEDICT', 'wordfreq', 'Make Me a Hanzi', 'Arphic']) {
      expect(res.text).toContain(text);
    }
  });
});

describe('public pages and the theme', () => {
  it("apply the device's chosen theme, the way the app does", async () => {
    const page = await request(createApp()).get('/credits');
    const script = await request(createApp()).get('/page-theme.js');

    expect(page.text).toContain('<script src="/page-theme.js"></script>');
    expect(page.text).toContain(":root[data-theme='dark']");
    expect(script.status).toBe(200);
    expect(script.type).toBe('text/javascript');
    expect(script.text).toContain("localStorage.getItem('hanyu.theme')");
  });
});

describe('GET /privacy and /terms', () => {
  it.each(['/privacy', '/terms'])('%s is public', async (path) => {
    const res = await request(createApp()).get(path);

    expect(res.status).toBe(200);
    expect(res.type).toBe('text/html');
  });
});
