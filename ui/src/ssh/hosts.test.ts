import { describe, expect, it } from 'vitest';
import {
  blankHost,
  hostProblem,
  newHostId,
  sshHostId,
  sshProfile,
  validHost,
  validUser,
} from './hosts';

describe('ssh hosts', () => {
  it('round-trips the pane profile', () => {
    expect(sshHostId(sshProfile('host-3'))).toBe('host-3');
    expect(sshHostId('zsh')).toBeUndefined();
    expect(sshHostId(undefined)).toBeUndefined();
  });

  it('accepts host names and addresses, refuses option-like or odd values', () => {
    for (const h of ['example.com', '10.0.0.1', '::1', '[fe80::1%en0]', 'my_box-2']) {
      expect(validHost(h), h).toBe(true);
    }
    for (const h of ['', '-oProxyCommand=x', 'a b', 'a;b', '$(id)', 'a\nb']) {
      expect(validHost(h), h).toBe(false);
    }
    expect(validUser('deploy')).toBe(true);
    expect(validUser('')).toBe(true);
    for (const u of ['-l', 'a b', 'a@b']) expect(validUser(u), u).toBe(false);
  });

  it('explains what blocks saving', () => {
    const h = blankHost([]);
    expect(hostProblem(h)).toMatch(/host name/);
    expect(hostProblem({ ...h, host: 'example.com' })).toMatch(/user/);
    expect(hostProblem({ ...h, host: 'example.com', user: 'me' })).toBeUndefined();
    expect(hostProblem({ ...h, host: 'example.com', systemSsh: true })).toBeUndefined();
    expect(hostProblem({ ...h, host: 'x', user: 'me', port: 0 })).toMatch(/port/);
    expect(hostProblem({ ...h, host: 'x', user: 'me', auth: { kind: 'key', path: ' ' } })).toMatch(
      /key/,
    );
  });

  it('makes unique ids', () => {
    const a = blankHost([]);
    expect(newHostId([a, { ...a, id: 'host-2' }])).toBe('host-3');
  });
});
