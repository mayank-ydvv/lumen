import { useEffect, useRef } from 'react';
import type { PluginInfo } from '../ipc/plugins';
import { useSettings } from '../store/settings';
import { focusedSession } from '../terminal/focused';
import { Bridge } from './bridge';
import { effectsFor, pageTheme } from './effects';
import { usePlugins } from './store';

/** A page may try this often in this time; some focus a field when they open. */
const MOST_GRABS = 5;
const GRAB_MS = 10_000;

/**
 * One page of a plugin, in a sandbox: it has an origin of its own, so it reaches neither
 * Lumen's page, commands and storage nor other plugins, and the core's page rules limit what it
 * loads. All it can do is send messages, which {@link Bridge} checks.
 */
export function Frame(props: {
  plugin: PluginInfo;
  kind: 'main' | 'panel';
  url: string;
  title: string;
  className: string;
  onBridge?: (bridge: Bridge | null) => void;
}) {
  const { plugin, kind, url, title, className, onBridge } = props;
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const theme = useSettings((s) => s.theme);
  const bridge = useRef<Bridge | null>(null);

  useEffect(() => {
    const page = {
      kind,
      // The page's origin is "null", which can't be named here. Only this frame gets it.
      post: (message: object) => frame.current?.contentWindow?.postMessage(message, '*'),
      focused: () => frame.current !== null && document.activeElement === frame.current,
    };
    const made = new Bridge(page, effectsFor(plugin));
    bridge.current = made;
    const onMessage = (event: MessageEvent) => {
      const from = frame.current?.contentWindow;
      if (from && event.source === from) made.receive(event.data);
    };
    window.addEventListener('message', onMessage);
    made.setTheme(pageTheme(useSettings.getState().theme));
    onBridge?.(made);
    return () => {
      window.removeEventListener('message', onMessage);
      made.dispose();
      bridge.current = null;
      onBridge?.(null);
    };
  }, [plugin, kind, onBridge]);

  useEffect(() => {
    bridge.current?.setTheme(pageTheme(theme));
  }, [theme]);

  // A page could take the keyboard by itself and read what was meant for the terminal. So it is
  // inert, which a page can't undo, until it is clicked or the keyboard is in its panel. The first
  // click only wakes it: a pointer that passes over it must not be enough.
  useEffect(() => {
    const page = frame.current;
    const around = box.current;
    if (kind === 'main' || !page || !around) return;
    const wake = () => {
      page.inert = false;
    };
    const rest = () => {
      if (document.activeElement !== page) page.inert = true;
    };
    const onPress = (e: MouseEvent) => {
      if (!page.inert) return;
      e.preventDefault(); // or the press takes the keyboard away again
      wake();
      page.focus();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' && e.key !== 'F6') rest(); // those may be on their way in
    };
    const onFocusIn = (e: FocusEvent) => {
      if (e.target === page) return; // the page taking it must not open the way for itself
      const panel = around.closest('[data-region]');
      if (e.target instanceof Node && panel?.contains(e.target)) wake();
      else rest();
    };
    around.addEventListener('mousedown', onPress);
    window.addEventListener('keydown', onKey, { capture: true });
    document.addEventListener('focusin', onFocusIn);
    return () => {
      around.removeEventListener('mousedown', onPress);
      window.removeEventListener('keydown', onKey, { capture: true });
      document.removeEventListener('focusin', onFocusIn);
    };
  }, [kind]);

  // Chromium sometimes forgets that a page is inert once it has a process of its own. Then the
  // keyboard goes back at once, and a page that keeps at it is stopped.
  const { id, name } = plugin;
  useEffect(() => {
    let grabs: number[] = [];
    const onBlur = () => {
      // The focus moves after this event.
      setTimeout(() => {
        const page = frame.current;
        if (!page?.inert || document.activeElement !== page) return;
        page.blur();
        focusedSession()?.focus();
        const now = Date.now();
        grabs = [...grabs.filter((at) => now - at < GRAB_MS), now];
        if (grabs.length < MOST_GRABS) return;
        usePlugins.getState().stop(id);
        usePlugins.getState().show({ from: name, text: 'Stopped. It kept taking the keyboard.' });
      });
    };
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
    };
  }, [id, name]);

  return (
    <div ref={box} className={className} title={kind === 'panel' ? 'Click to use' : undefined}>
      <iframe
        ref={frame}
        src={url}
        title={title}
        sandbox="allow-scripts"
        allow=""
        referrerPolicy="no-referrer"
        inert
        className="size-full border-0"
      />
    </div>
  );
}
