// Lumen's side of the conversation inside a plugin's sandbox. It runs before the plugin's own
// code and defines `lumen` (see ../index.d.ts). It holds no secrets and grants nothing: every
// call is checked again outside the sandbox.
(() => {
  'use strict';
  // The page rules can't stop these from reaching a server, so they go. A frame inside this one
  // could bring them back, but has an origin of its own that can't be looked into.
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport']) {
    Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false });
  }

  const host = window.parent;
  const send = (message) => host.postMessage({ lumen: 1, ...message }, '*');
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
    const root = document.documentElement;
    root.style.colorScheme = theme.kind;
    for (const name of ['background', 'surface', 'text', 'muted', 'accent', 'border']) {
      root.style.setProperty(`--lumen-${name}`, theme[name]);
    }
    for (const watcher of themeWatchers) watcher(theme);
  }

  window.addEventListener('message', (event) => {
    if (event.source !== host || !event.data || event.data.lumen !== 1) return;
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
  // Lumen's key for the next part of the window works here too.
  window.addEventListener('keydown', (event) => {
    if (event.key === 'F6' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      send({ type: 'leave' });
    }
  });
  // Commands are sent only after this, when the plugin's script has registered them.
  window.addEventListener('load', () => send({ type: 'ready' }));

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
  Object.defineProperty(window, 'lumen', { value: Object.freeze(lumen) });
})();
