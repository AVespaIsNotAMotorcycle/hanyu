import type { CapacitorConfig } from '@capacitor/cli';

// Development shell: the app loads the web app from CAP_SERVER_URL (default:
// the live site), so `/api` calls and the session cookie stay same-origin.
// For live reload, run `npm run dev:host` and set CAP_SERVER_URL to
// http://<this computer's LAN address>:5173. A bundled, offline-first build
// needs a different auth and API setup (see ROADMAP.md, Mobile Apps).
const url = process.env.CAP_SERVER_URL ?? 'https://hanyu.quellen.io';

const config: CapacitorConfig = {
  appId: 'dev.quellen.hanyu',
  appName: 'Hanyu',
  webDir: 'dist',
  server: { url, cleartext: url.startsWith('http://') },
};

export default config;
