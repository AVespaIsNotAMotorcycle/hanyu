import { Router } from 'express';
import { PRIVACY, TERMS } from './legalPages.js';

// Public pages that need no sign-in: reachable from the sign-up form and from
// an app store listing, readable without the app. Plain server-rendered HTML
// (no scripts, so the CSP needs no exceptions), not part of the React app.

// The app's own tokens (client/src/index.css) and its theme rule: the system
// setting unless this device chose light or dark, which /page-theme.js reads
// from the same localStorage key the app writes (client/src/theme.ts).
const STYLE = `
:root { color-scheme: light dark; --bg: #fdfdfc; --ink: #2a2420; --muted: #6e6459; --line: #e5e2db; --accent: #b3261e; }
@media (prefers-color-scheme: dark) { :root:not([data-theme='light']) { --bg: #0b0a09; --ink: #efe8dc; --muted: #a99e90; --line: #2d2a26; --accent: #ef7a6a; } }
:root[data-theme='light'] { color-scheme: light; }
:root[data-theme='dark'] { color-scheme: dark; --bg: #0b0a09; --ink: #efe8dc; --muted: #a99e90; --line: #2d2a26; --accent: #ef7a6a; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 1rem/1.6 system-ui, -apple-system, 'PingFang SC', 'Noto Sans SC', sans-serif; }
main { max-width: 44rem; margin: 0 auto; padding: 1.5rem 1rem 3rem; }
h1 { font-size: 1.6rem; margin: 0 0 0.25rem; } h2 { font-size: 1.15rem; margin: 2rem 0 0.25rem; }
p, li { overflow-wrap: anywhere; } a { color: var(--accent); } .muted { color: var(--muted); }
table { border-collapse: collapse; width: 100%; font-size: 0.95rem; } th, td { text-align: left; vertical-align: top; padding: 0.5rem 0.5rem 0.5rem 0; border-bottom: 1px solid var(--line); }
`;

// A file rather than an inline script, so the CSP needs no exception for it.
const THEME_SCRIPT = `try {
  const theme = localStorage.getItem('hanyu.theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
} catch {}
`;

export function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );
}

/** A complete HTML page around trusted body markup. */
export function renderPage(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · 汉语 Hanyu</title>
<script src="/page-theme.js"></script>
<style>${STYLE}</style>
</head>
<body>
<main>
<p><a href="/">← 汉语 Hanyu</a></p>
${body}
</main>
</body>
</html>
`;
}

const CREDITS = `
<h1>Credits and licenses</h1>
<p class="muted">Hanyu is built on open data and open-source software. Here is what it uses and under what terms.</p>

<h2>Data</h2>
<table>
<thead><tr><th>Source</th><th>Used for</th><th>License</th></tr></thead>
<tbody>
<tr><td><a href="https://cc-cedict.org/">CC-CEDICT</a>, published by MDBG</td><td>Definitions, traditional forms, and syllable boundaries</td><td><a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>. Our changes: entries matched to syllabus words, definitions reordered to lead with everyday senses, some glosses added by hand. The derived word data is shared under the same license.</td></tr>
<tr><td><a href="https://github.com/rspeer/wordfreq">wordfreq</a> by Robyn Speer, including SUBTLEX-CH (Cai &amp; Brysbaert, 2010)</td><td>Word frequency, which orders new words</td><td><a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>. SUBTLEX is freely available data.</td></tr>
<tr><td><a href="https://github.com/skishore/makemeahanzi">Make Me a Hanzi</a> by skishore: <code>dictionary.txt</code></td><td>Character decompositions, radicals, and etymologies</td><td>LGPL-3.0-or-later (derived from Unihan and CJKlib). <a href="/licenses/MAKEMEAHANZI-LGPL.txt">License text</a></td></tr>
<tr><td>Make Me a Hanzi: <code>graphics.txt</code> (stroke data from the Arphic PL KaitiM GB and UKai fonts)</td><td>Handwriting practice</td><td>Arphic Public License. <a href="/licenses/ARPHICPL.txt">License text</a></td></tr>
<tr><td>HSK 3.0 syllabus (Center for Language Education and Cooperation / Chinese Testing International, November 2025)</td><td>Word, character, and grammar lists by level</td><td>Used as reference data; the syllabus document itself is not republished.</td></tr>
</tbody>
</table>
<p class="muted">The full license texts are served with the app, including <a href="/licenses/CC-BY-SA-4.0.txt">CC BY-SA 4.0</a> and <a href="/licenses/MAKEMEAHANZI-COPYING.txt">Make Me a Hanzi's notice</a>.</p>

<h2>Software</h2>
<ul>
<li><a href="https://hanziwriter.org/">Hanzi Writer</a> (MIT): the handwriting quiz.</li>
<li><a href="https://github.com/open-spaced-repetition/ts-fsrs">ts-fsrs</a> (MIT): the FSRS spaced-repetition scheduler.</li>
<li><a href="https://github.com/messense/jieba-rs">jieba</a> via <code>@node-rs/jieba</code> (MIT): splitting Chinese text into words.</li>
<li>React, Express, Mongoose, and the other open-source packages listed in the project's <code>package.json</code> files, under their own licenses.</li>
</ul>

<h2>Generated content</h2>
<ul>
<li>Reading passages, listening exercises, translation exercises, and conversation scenarios were written by Claude (Anthropic) and checked automatically against the HSK level and an answer key before they were added.</li>
<li>Conversation replies, corrections, lesson reports, and translation grading are produced by Claude (Anthropic) while you use the app.</li>
<li>Recorded read-aloud audio uses a Microsoft Azure neural text-to-speech voice, recorded in advance.</li>
</ul>
`;

export function pagesRouter() {
  const router = Router();
  router.get('/page-theme.js', (_req, res) => {
    res.type('js').send(THEME_SCRIPT);
  });
  const pages: Record<string, string> = {
    '/credits': renderPage('Credits and licenses', CREDITS),
    '/privacy': renderPage('Privacy policy', PRIVACY),
    '/terms': renderPage('Terms of service', TERMS),
  };
  for (const [path, html] of Object.entries(pages)) {
    router.get(path, (_req, res) => {
      res.type('html').send(html);
    });
  }
  return router;
}
