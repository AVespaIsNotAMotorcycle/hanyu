import { createHash } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { parseOrigins } from '../src/config.js';
import { inlineScriptHashes, securityHeaders } from '../src/security.js';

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

  // On a bare app: Express replaces the policy on its own 404 pages.
  const framing = (embedOrigins?: string[]) => {
    const app = express();
    app.use(securityHeaders({ production: false, embedOrigins }));
    app.use((_req, res) => void res.send('ok'));
    return async (path: string) => {
      const { headers } = await request(app).get(path);
      return {
        ancestors: /frame-ancestors ([^;]*)/.exec(
          headers['content-security-policy']!,
        )![1],
        legacy: headers['x-frame-options'],
      };
    };
  };
  const refused = { ancestors: "'none'", legacy: 'SAMEORIGIN' };

  it('let only the listed sites frame the embeds, and nobody the app', async () => {
    const get = framing(['https://example.com', 'https://example.org']);
    expect(await get('/embed/draw')).toEqual({
      ancestors: 'https://example.com https://example.org',
      legacy: undefined,
    });
    for (const path of ['/', '/embedded', '/privacy', '/api/embed/words']) {
      expect(await get(path)).toEqual(refused);
    }
  });

  it('keep the embeds unframeable when no site is listed', async () => {
    expect(await framing()('/embed/draw')).toEqual(refused);
  });
});

describe('parseOrigins', () => {
  it('keeps plain origins and drops anything else', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(parseOrigins(undefined)).toEqual([]);
    expect(parseOrigins('https://example.com/, http://localhost:4000')).toEqual(
      ['https://example.com', 'http://localhost:4000'],
    );
    expect(
      parseOrigins("*,example.com,https://a.com; script-src *,'self'"),
    ).toEqual([]);
    expect(error).toHaveBeenCalledTimes(4);
    error.mockRestore();
  });
});
