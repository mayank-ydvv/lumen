// Builds crates/complete/specs.db from the withfig completion specs (MIT, see NOTICE):
// names, flags and one-line descriptions only. Run by a developer when updating the data:
//
//   node data/build-specs.mjs
//
// The app and normal builds never download or run the specs.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const VERSION = '2.692.3';
const SHA512 =
  'zxN7K8W+qWGc2ejWksd92xwAyCZ0faHvnk3c7jUoWkkk5e5iQf3/4mOLheFvYLoUWR5a36571VJ1DdyxmAWJZA==';
const MAX_BYTES = 5 * 1024 * 1024;
/** Cloud command lines with thousands of pages each: only their first levels. */
const SHALLOW = new Map([['aws', 1], ['gcloud', 1], ['az', 1]]);

const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, '../crates/complete/specs.db');
const work = realpathSync(mkdtempSync(join(tmpdir(), 'lumen-specs-')));

/** The command that runs `args` without network access. */
function offline(args) {
  if (process.platform === 'darwin') {
    return ['/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)(deny network*)', ...args]];
  }
  if (process.platform === 'linux') return ['unshare', ['--map-root-user', '--net', ...args]];
  throw new Error('run this on macOS or Linux: there is no network sandbox for it here');
}

try {
  const url = `https://registry.npmjs.org/@withfig/autocomplete/-/autocomplete-${VERSION}.tgz`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  const digest = createHash('sha512').update(archive).digest('base64');
  if (digest !== SHA512) throw new Error(`checksum mismatch: ${digest}`);
  const files = join(work, 'files');
  mkdirSync(files);
  writeFileSync(join(work, 'specs.tgz'), archive);
  execFileSync('tar', ['xzf', join(work, 'specs.tgz'), '-C', files]);

  const root = join(files, 'package/build');
  const reader = join(here, 'specs/read-specs.mjs');
  const [program, args] = offline([
    process.execPath,
    '--permission',
    `--allow-fs-read=${files}`,
    `--allow-fs-read=${reader}`,
    reader,
    root,
  ]);
  const run = spawnSync(program, args, { cwd: files, env: {}, maxBuffer: 512 * 1024 * 1024, encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`reader failed: ${run.stderr.slice(-2000)}`);
  const commands = run.stdout.trimEnd().split('\n').map((l) => JSON.parse(l));
  console.log(`${commands.length} commands; ${run.stderr.split('skipped').length - 1} skipped`);

  rmSync(target, { force: true });
  const db = new DatabaseSync(target);
  // kind: 0 command or subcommand, 1 option, 2 value. names: separated by spaces.
  // args: 1 takes a value, 2 files, 4 folders, 8 optional, 16 option works in subcommands too.
  // A node's children are the rows first..first+count; equal lists of children are shared
  // (clang and clang++). Row 0 holds the commands.
  db.exec(`PRAGMA page_size = 4096; PRAGMA journal_mode = OFF;
    CREATE TABLE node (id INTEGER PRIMARY KEY, kind INTEGER NOT NULL, names TEXT NOT NULL,
      about TEXT NOT NULL, args INTEGER NOT NULL, first INTEGER NOT NULL, count INTEGER NOT NULL) STRICT;
    BEGIN;`);
  const insert = db.prepare('INSERT INTO node VALUES (?, ?, ?, ?, ?, ?, ?)');
  const byName = (a, b) => (a.x.n[0] < b.x.n[0] ? -1 : 1);
  const children = (x, depth, deepest) => [
    ...(x.v ?? []).map((v) => ({ kind: 2, x: v })),
    ...(depth < deepest ? (x.o ?? []).map((o) => ({ kind: 1, x: o })) : []),
    ...(depth < deepest ? (x.s ?? []).map((c) => ({ kind: 0, x: c })) : []),
  ];
  let next = 1;
  const ranges = new Map();
  const place = (list, depth, deepest) => {
    if (list.length === 0) return [0, 0];
    const key = createHash('sha256').update(JSON.stringify([list, deepest - depth])).digest('hex');
    const known = ranges.get(key);
    if (known) return known;
    const range = [next, list.length];
    ranges.set(key, range);
    next += list.length;
    list.forEach(({ kind, x }, i) => {
      const deep = deepest ?? SHALLOW.get(x.n[0]) ?? 9;
      const [first, count] = place(children(x, depth, deep), depth + 1, deep);
      insert.run(range[0] + i, kind, x.n.join(' '), x.d, (x.a ?? 0) | (x.p ? 16 : 0), first, count);
    });
    return range;
  };
  const [first, count] = place(commands.map((x) => ({ kind: 0, x })).sort(byName), 0);
  insert.run(0, 0, '', '', 0, first, count);
  db.exec('COMMIT; VACUUM;');
  db.close();
  const { size } = statSync(target);
  console.log(`${next - 1} entries, ${(size / 1024 / 1024).toFixed(2)} MB`);
  if (size > MAX_BYTES) throw new Error('larger than 5 MB: trim SHALLOW or MAX_DEPTH');
} finally {
  rmSync(work, { recursive: true, force: true });
}
