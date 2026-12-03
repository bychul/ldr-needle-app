import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Offline support when served as a standalone PWA (skipped inside embedded previews).
// iPad Safari ignores user-scalable=no; block its page pinch too (the plan grid zooms with its own handlers).
for (const ev of ['gesturestart', 'gesturechange']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
// No browser long-press menu (새로고침/공유/인쇄/번역…) inside the app, except in typing fields.
document.addEventListener('contextmenu', (e) => { if (!(e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]'))) e.preventDefault(); });
// Desktop: no page zoom with Ctrl + wheel either.
window.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });

if ('serviceWorker' in navigator && window.self === window.top && import.meta.env.PROD && location.protocol.startsWith('http')) {
  // A new build takes over at once (sw.js: skipWaiting + clients.claim); reload once so the page runs the new code.
  // Check for a new build at start and whenever the app comes back to the foreground.
  const hadController = !!navigator.serviceWorker.controller
  let reloaded = false
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload() } })
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    const check = () => reg.update().catch(() => {})
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check() })
    check()
  }).catch(() => {})
}
