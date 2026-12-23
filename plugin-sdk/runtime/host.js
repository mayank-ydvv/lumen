// Starts a plugin's main script in a thread of its own, so that a loop in it can't stop Lumen's
// window, and passes messages between the two. The thread keeps this page's rules.
(() => {
  'use strict';
  const lumen = window.parent;
  const at = (path) => JSON.stringify(new URL(path, window.location.href).href);
  // Not a module thread: Chromium starts none of those from a page without an origin.
  const start = `importScripts(${at('/-/lumen.js')});
import(${at(document.currentScript.dataset.main)}).then(
  () => postMessage({ lumen: 1, type: 'ready' }),
  () => postMessage({ lumen: 1, type: 'broken' }),
);`;
  const address = URL.createObjectURL(new Blob([start], { type: 'text/javascript' }));
  const plugin = new Worker(address);
  plugin.onmessage = (event) => lumen.postMessage(event.data, '*');
  window.addEventListener('message', (event) => {
    if (event.source === lumen) plugin.postMessage(event.data);
  });
})();
