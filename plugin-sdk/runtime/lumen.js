// Lumen's side of the conversation inside a plugin's sandbox. It runs before the plugin's own
// code and defines `lumen` (see ../index.d.ts). It holds no secrets and grants nothing: every
// call is checked again outside the sandbox. A plugin's main script has it in a thread without a
// page (see host.js), its panel in the page itself.
(() => {
  'use strict';
  // The page rules can't stop the first three from reaching a server, and `caches` could keep
  // data. So they go. A frame inside this one could bring them back, but has an origin of its own
  // that can't be looked into. (`webkit`, which leads to Tauri's port on macOS and Linux, can't
  // be removed. Tauri refuses whatever comes without the key that only Lumen's own page has.)
  const gone = ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport', 'caches'];
  for (const name of gone) {
    Object.defineProperty(globalThis, name, {
      value: undefined,
      writable: false,
      configurable: false,
    });
  }

  const page = typeof document === 'object';
  const host = page ? window.parent : null;
  const send = (message) => {
    if (page) host.postMessage({ lumen: 1, ...message }, '*');
    else postMessage({ lumen: 1, ...message });
  };
  const waiting = new Map();
  const commands = new Map();
  const themeWatchers = new Set();
  let nextCall = 1;
  let theme = null;

  const call = (name, args) =>
    new Promise((resolve, reject) => {
      const id = nextCall++;
      waiting.set(id, { resolve, reject });
      send({ type: 'call', id, name, args });
    });

  const text = (err) => String((err && err.message) || err).slice(0, 500);

  async function run({ run: id, command }) {
    try {
      const handler = commands.get(command);
      if (!handler) throw new Error(`The plugin has no code for the command "${command}".`);
      await handler();
      send({ type: 'done', run: id });
    } catch (err) {
      send({ type: 'done', run: id, error: text(err) });
    }
  }

  function applyTheme(next) {
    theme = Object.freeze(next);
    if (page) {
      const { style } = document.documentElement;
      style.colorScheme = theme.kind;
      for (const name of ['background', 'surface', 'text', 'muted', 'accent', 'border']) {
        style.setProperty(`--lumen-${name}`, theme[name]);
      }
    }
    for (const watcher of themeWatchers) watcher(theme);
  }

  addEventListener('message', (event) => {
    if ((page && event.source !== host) || !event.data || event.data.lumen !== 1) return;
    const message = event.data;
    if (message.type === 'run') void run(message);
    else if (message.type === 'theme') applyTheme(message.theme);
    else if (message.type === 'answer') {
      const call = waiting.get(message.id);
      waiting.delete(message.id);
      if (!call) return;
      if (message.error === undefined) call.resolve(message.value);
      else call.reject(new Error(message.error));
    }
  });
  if (page) {
    // Lumen's key for the next part of the window works here too.
    addEventListener('keydown', (event) => {
      if (event.key === 'F6' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        send({ type: 'leave' });
      }
    });
    addEventListener('load', () => send({ type: 'ready' }));
  }

  const lumen = {
    onCommand: (id, handler) => void commands.set(String(id), handler),
    lastCommand: () => call('lastCommand', {}),
    insert: (value) => call('insert', { text: String(value) }),
    notify: (value) => call('notify', { text: String(value) }),
    openPanel: () => call('openPanel', {}),
    onTheme(watcher) {
      themeWatchers.add(watcher);
      if (theme) watcher(theme);
      return () => void themeWatchers.delete(watcher);
    },
  };
  Object.defineProperty(globalThis, 'lumen', { value: Object.freeze(lumen) });
})();
