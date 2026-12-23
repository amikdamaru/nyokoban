// NYOKOBAN bootstrap: start the game and register the service worker (offline + installable).
import { NyokobanApp } from './app.js';
import { APP_VERSION } from './version.js';

const app = new NyokobanApp();
window.nyokoban = app; // handy for debugging in DevTools
document.getElementById('versionInfo').textContent = `Build ${APP_VERSION}`;

app.start().catch((err) => {
  console.error(err);
  const el = document.getElementById('loading');
  el.hidden = false;
  el.textContent = 'Failed to start NYOKOBAN. Please reload.';
});

if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  // a new version took over: reload once so the page and cache match (progress is already saved)
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then((reg) => { reg.update().catch(() => {}); })
      .catch((e) => console.warn('SW registration failed', e));
  });
}
