import type { ImageAddon, IImageAddonOptions } from '@xterm/addon-image';

/**
 * Inline images (iTerm2's protocol, used by `imgcat`, `chafa`, `timg`, `yazi`…).
 * Sixel is off: its decoder is WebAssembly, which the app's content-security policy doesn't
 * allow (see docs/QUESTIONS.md). Limits keep a flood of images from using unbounded memory.
 */
export const IMAGE_OPTIONS: IImageAddonOptions = {
  sixelSupport: false,
  iipSupport: true,
  /** One encoded image (base64), ~7 MB of file. */
  iipSizeLimit: 10_000_000,
  /** 4096 × 4096 pixels at most per image. */
  pixelLimit: 4096 * 4096,
  /** Decoded pixels kept per pane; the oldest images give way first (a placeholder remains). */
  storageLimit: 32,
  showPlaceholder: true,
};

let module: Promise<typeof import('@xterm/addon-image')> | undefined;

/** The image addon, fetched once (its own chunk) when the first pane is idle. */
export async function createImageAddon(): Promise<ImageAddon> {
  module ??= import('@xterm/addon-image');
  const { ImageAddon } = await module;
  return new ImageAddon(IMAGE_OPTIONS);
}

/** Runs `job` when the browser is idle (or after `timeout` ms), off the startup path. */
export function whenIdle(job: () => void, timeout = 1000): void {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(job, { timeout });
  else setTimeout(job, 50);
}
