import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import helmet from 'helmet';
import type { RequestHandler } from 'express';

/** 'sha256-…' sources for the inline scripts in an HTML page. */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  // Only scripts without a src: those are the ones CSP has to vouch for.
  for (const match of html.matchAll(
    /<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g,
  )) {
    const body = match[1]!;
    if (body.trim()) {
      hashes.push(
        `'sha256-${createHash('sha256').update(body).digest('base64')}'`,
      );
    }
  }
  return hashes;
}

/**
 * Security headers (helmet) with a Content-Security-Policy that allows only
 * this origin. The theme script in index.html is inline, so it's allowed by
 * hash rather than with 'unsafe-inline'. React and hanzi-writer set style
 * attributes, so styles do allow inline.
 *
 * No other site may frame the app, except its /embed pages, which only the
 * sites in `embedOrigins` may.
 */
export function securityHeaders({
  indexHtmlPath,
  production,
  embedOrigins = [],
}: {
  /** The built index.html, whose inline scripts are allowed by hash. */
  indexHtmlPath?: string;
  production: boolean;
  embedOrigins?: readonly string[];
}): RequestHandler {
  let html = '';
  if (indexHtmlPath) {
    try {
      html = readFileSync(indexHtmlPath, 'utf8');
    } catch {
      // Not built (tests, API-only): no inline scripts to allow.
    }
  }
  const headers = (framedBy: readonly string[]) =>
    helmet({
      // The older header can't name a site, and would block the ones allowed.
      xFrameOptions: framedBy.length === 0,
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", ...inlineScriptHashes(html)],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          mediaSrc: ["'self'", 'blob:', 'data:'],
          fontSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          workerSrc: ["'self'"],
          manifestSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: framedBy.length ? [...framedBy] : ["'none'"],
          // Would break plain-http local testing.
          upgradeInsecureRequests: production ? [] : null,
        },
      },
    });
  const app = headers([]);
  const embeds = headers(embedOrigins);
  return (req, res, next) =>
    (req.path.startsWith('/embed/') ? embeds : app)(req, res, next);
}
