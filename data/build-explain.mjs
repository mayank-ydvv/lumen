// Builds crates/learn/explain.db from the tldr pages (CC BY 4.0, see NOTICE): what each
// command is for, with examples. Run by a developer when updating the data:
//
//   node data/build-explain.mjs
//
// The app and normal builds never download anything. Flags come from specs.db instead.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const COMMIT = '7f369035a99cbf8cfc3f3fe289dc1fbe301a2548';
/** Of the pages themselves: GitHub may pack the same commit differently another day. */
const SHA256 = 'df318e113addbd318b5a4f8b41708f1180aec579f3616c4420cad3abce8131d5';
const MAX_COMPRESSED = 3 * 1024 * 1024;
/** Folder → number stored; the app looks at its own system first, then at `common`. */
const SYSTEMS = { common: 0, linux: 1, osx: 2, windows: 3 };

const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, '../crates/learn/explain.db');
const work = mkdtempSync(join(tmpdir(), 'lumen-explain-'));

/** `{{[-m|--message]}}` offers two spellings. Flags: the short one, because macOS's own tools
 * lack the long ones. Subcommands (`[i|install]`): the long one. */
const oneSpelling = (command) =>
  command.replace(/\{\{\[([^\]{}|]+)\|([^\]{}]+)\]\}\}/g, (_, short, long) =>
    short.startsWith('-') ? short : long.split('|').at(-1),
  );

/** `E[x]tract` marks the letter of the flag; read as a sentence it is just "Extract". */
const plain = (what) => {
  const text = what.replace(/\[(\w)\](?=\w)|(?<=\w)\[(\w)\]/g, '$1$2');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** One page: its title, what the command does, and `[what, command]` examples. */
function read(text) {
  const lines = text.split(/\r?\n/);
  const name = lines.find((l) => l.startsWith('# '))?.slice(2).trim();
  const about = lines
    .filter((l) => l.startsWith('> '))
    .map((l) => l.slice(2).trim())
    .filter((l) => !/^(More information|See also|Homepage|Note: More information)\b/.test(l))
    .join(' ');
  const examples = [];
  let what = '';
  for (const line of lines) {
    if (line.startsWith('- ')) what = line.slice(2).replace(/:$/, '').trim();
    else if (/^`.*`$/.test(line) && what) {
      examples.push([plain(what), oneSpelling(line.slice(1, -1).trim())]);
      what = '';
    }
  }
  return { name, about, examples };
}

try {
  const url = `https://codeload.github.com/tldr-pages/tldr/tar.gz/${COMMIT}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  writeFileSync(join(work, 'pages.tgz'), Buffer.from(await response.arrayBuffer()));
  const files = join(work, 'files');
  mkdirSync(files);
  execFileSync('tar', ['xzf', join(work, 'pages.tgz'), '-C', files, '--strip-components', '1']);

  const hash = createHash('sha256');
  const pages = [];
  for (const [folder, os] of Object.entries(SYSTEMS)) {
    for (const file of readdirSync(join(files, 'pages', folder)).sort()) {
      const path = join(files, 'pages', folder, file);
      if (!file.endsWith('.md') || !statSync(path).isFile()) continue;
      const text = readFileSync(path, 'utf8');
      hash.update(`${folder}/${file}\0${text}\0`);
      pages.push({ os, ...read(text) });
    }
  }
  const digest = hash.digest('hex');
  if (digest !== SHA256) throw new Error(`checksum mismatch: ${digest}`);

  rmSync(target, { force: true });
  const db = new DatabaseSync(target);
  // examples: one per line, what it does and the command separated by a tab.
  db.exec(`PRAGMA page_size = 4096; PRAGMA journal_mode = OFF;
    CREATE TABLE page (name TEXT NOT NULL, os INTEGER NOT NULL, about TEXT NOT NULL,
      examples TEXT NOT NULL, PRIMARY KEY (name, os)) STRICT, WITHOUT ROWID;
    BEGIN;`);
  const insert = db.prepare('INSERT OR IGNORE INTO page VALUES (?, ?, ?, ?)');
  const clean = (s) => s.replace(/\p{Cc}+/gu, ' ');
  let kept = 0;
  for (const { name, os, about, examples } of pages) {
    if (!name || !about) continue;
    const text = examples.map(([what, command]) => `${clean(what)}\t${clean(command)}`).join('\n');
    insert.run(clean(name), os, clean(about), text);
    kept += 1;
  }
  db.exec('COMMIT; VACUUM;');
  db.close();
  const raw = readFileSync(target);
  const packed = gzipSync(raw, { level: 9 }).length;
  const mb = (n) => (n / 1024 / 1024).toFixed(2);
  console.log(`${kept} of ${pages.length} pages, ${mb(raw.length)} MB, ${mb(packed)} MB compressed`);
  if (packed > MAX_COMPRESSED) throw new Error('larger than 3 MB compressed: drop rare examples');
} finally {
  rmSync(work, { recursive: true, force: true });
}
