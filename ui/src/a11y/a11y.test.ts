import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../ipc';
import { useSettings } from '../store/settings';
import { announce, endedText, useAnnounced } from './announce';
import { focusNextRegion } from './regions';

afterEach(() => {
  document.body.innerHTML = '';
  useSettings.setState({ settings: DEFAULT_SETTINGS });
});

describe('announcing', () => {
  it('speaks only when a screen reader is supported', () => {
    announce('one');
    expect(useAnnounced.getState().text).toBe('');
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, screenReader: true } });
    announce('two');
    const { turn } = useAnnounced.getState();
    announce('two');
    expect(useAnnounced.getState()).toEqual({ text: 'two', turn: turn + 1 });
  });

  it('says how a command ended', () => {
    expect(endedText(0)).toBe('Command finished');
    expect(endedText(127)).toBe('Command failed, exit code 127');
    expect(endedText(null)).toBe('Command ended');
  });
});

describe('moving between the parts of the window', () => {
  it('goes to the open tab, skips parts with nothing to focus, and wraps around', () => {
    document.body.innerHTML = `
      <header data-region="titlebar">
        <div role="tab" aria-selected="false" tabindex="-1">a</div>
        <div role="tab" aria-selected="true" tabindex="0">b</div>
      </header>
      <main data-region="terminal"></main>
      <aside data-region="panel"><button disabled>x</button><button>y</button></aside>`;
    focusNextRegion();
    expect(document.activeElement?.textContent).toBe('b');
    focusNextRegion(); // no terminal is open
    expect(document.activeElement?.textContent).toBe('y');
    focusNextRegion();
    expect(document.activeElement?.textContent).toBe('b');
  });
});
