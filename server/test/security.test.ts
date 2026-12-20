import { createHash } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { inlineScriptHashes } from '../src/security.js';

describe('inlineScriptHashes', () => {
  it('hashes inline scripts and skips external and empty ones', () => {
    const html = `<script>const a = 1;</script>
      <script type="module" src="/a.js"></script>
      <script src="/b.js"></script>
      <script> </script>`;

    const hashes = inlineScriptHashes(html);

    expect(hashes).toHaveLength(1);
    const expected = createHash('sha256')
      .update('const a = 1;')
      .digest('base64');
    expect(hashes[0]).toBe(`'sha256-${expected}'`);
  });
});

describe('security headers', () => {
  it('are on every response, including errors', async () => {
    const res = await request(createApp()).get('/api/health');

    expect(res.status).toBe(401);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toMatch(
      /default-src 'self'.*frame-ancestors 'none'/,
    );
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
