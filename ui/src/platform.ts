export type Os = 'macos' | 'windows' | 'linux';

/** The OS the UI runs on, from the WebView's user agent. */
export function detectOs(userAgent: string = navigator.userAgent): Os {
  if (/Mac OS X|Macintosh/i.test(userAgent)) return 'macos';
  if (/Windows/i.test(userAgent)) return 'windows';
  return 'linux';
}

export const OS: Os = typeof navigator === 'undefined' ? 'linux' : detectOs();
