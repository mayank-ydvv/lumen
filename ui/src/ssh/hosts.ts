/** Saved SSH hosts: ids, how a pane refers to one, and the checks the core also makes. */
import type { SshHost } from '../ipc/bindings';

/** A pane opened on a saved host has the profile `ssh:<host id>`. */
const PREFIX = 'ssh:';

export const sshProfile = (hostId: string): string => `${PREFIX}${hostId}`;

/** The host id of an SSH pane's profile, else `undefined`. */
export function sshHostId(profile: string | null | undefined): string | undefined {
  return profile?.startsWith(PREFIX) ? profile.slice(PREFIX.length) : undefined;
}

const plain = (v: string) => !v.startsWith('-') && !/[\s\p{Cc}]/u.test(v);

/** Same rules as the core: a plain host name or address, never something `ssh` reads as an option. */
export function validHost(host: string): boolean {
  return (
    host.length > 0 && host.length <= 255 && plain(host) && /^[\p{L}\p{N}.\-_:[\]%]+$/u.test(host)
  );
}

export function validUser(user: string): boolean {
  return user.length <= 128 && plain(user) && !user.includes('@');
}

/** What's wrong with a host, in words for the editor; `undefined` if it can be saved. */
export function hostProblem(h: SshHost): string | undefined {
  const user = h.user ?? '';
  if (h.host.trim() === '') return 'Enter a host name or address.';
  if (!validHost(h.host))
    return 'The host name can only have letters, digits, dots, dashes and colons.';
  if (!validUser(user)) return 'The user name can’t start with “-” or contain spaces or “@”.';
  if (h.systemSsh !== true && user === '') return 'Enter the user to log in as.';
  if (!Number.isInteger(h.port) || h.port < 1 || h.port > 65535) return 'The port must be 1–65535.';
  if (h.auth.kind === 'key' && h.auth.path.trim() === '') return 'Enter the path of the key file.';
  return undefined;
}

/** A new host's id: short and unique among `existing`. */
export function newHostId(existing: readonly SshHost[]): string {
  let n = existing.length + 1;
  while (existing.some((h) => h.id === `host-${String(n)}`)) n++;
  return `host-${String(n)}`;
}

export function blankHost(existing: readonly SshHost[]): SshHost {
  return {
    id: newHostId(existing),
    name: `Server ${String(existing.length + 1)}`,
    host: '',
    port: 22,
    user: '',
    auth: { kind: 'agent' },
    systemSsh: false,
  };
}
