import { describe, expect, it } from 'vitest';
import core from '../../../src-tauri/src/ipc/mod.rs?raw';
import { IPC_SCHEMA } from '.';

// Regression: the core moved to IPC schema 3 while the UI still expected 2, and every other
// test mocks both sides, so nothing noticed until the real app was started.
describe('IPC_SCHEMA', () => {
  it('matches the core', () => {
    const declared = /pub const IPC_SCHEMA: u32 = (\d+);/.exec(core)?.[1];
    expect(Number(declared)).toBe(IPC_SCHEMA);
  });
});
