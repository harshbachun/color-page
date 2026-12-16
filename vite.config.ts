import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// One web app, two pages:
//   /          the tablet app (this is all that ships; the Android WebView / tablet browser loads it)
//   /preview/  the PC-only simulated Galaxy Tab A9+ frame, which shows /?frame in an iframe.
// `host: true` also serves the app on the LAN, so a real tablet can open http://<pc-ip>:5180/.

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * On the PC the app is always seen inside the tablet frame, as in CodeDeck's simulator: a visit to /
 * from a loopback host (the PC's own browser or the Claude preview pane) is redirected to /preview/.
 * The frame's own iframe asks for /?frame, and a real tablet uses the LAN address, so both get the
 * bare app. /?bare opens the bare app on the PC on purpose (e.g. for devtools).
 */
function tabletFrameRedirect(): Plugin {
  return {
    name: 'tablet-frame-redirect',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.method !== 'GET' || !req.url) return next();
        const url = new URL(req.url, 'http://x');
        const host = (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase();
        const isAppEntry = url.pathname === '/' || url.pathname === '/index.html';
        if (!isAppEntry || !LOOPBACK.has(host) || url.searchParams.has('frame') || url.searchParams.has('bare')) return next();
        res.writeHead(302, { Location: '/preview/', 'Cache-Control': 'no-store' });
        res.end();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tabletFrameRedirect()],
  base: './',
  server: {
    port: 5180, strictPort: true, host: true, open: '/preview/',
    // The PC preview talks to the real companion (npm run companion) through these.
    proxy: {
      '/api': { target: `http://127.0.0.1:${process.env.CP_PORT || 47620}` },
      '/ws': { target: `ws://127.0.0.1:${process.env.CP_PORT || 47620}`, ws: true },
    },
  },
  build: {
    outDir: 'dist',
    // Only the tablet app is built; the preview frame is a dev tool.
    rollupOptions: { input: { app: 'index.html' } },
  },
});
