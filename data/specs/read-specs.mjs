// Runs third-party spec files and prints plain data, one JSON line per command. Started only
// by build-specs.mjs, in a process without network, child processes or write access.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.argv[2];
const out = process.stdout;
// The specs need none of this.
for (const name of ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest']) delete globalThis[name];

const MAX_DEPTH = 4;
const list = (x) => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);
const text = (x) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : '');
const names = (x) => list(x).filter((n) => typeof n === 'string' && /^[^\s\p{Cc}]{1,60}$/u.test(n));

/** The first sentence, short enough for one line. */
function describe(x) {
  let d = text(x);
  const stop = d.search(/[.!?](\s|$)/);
  if (stop > 0) d = d.slice(0, stop);
  return d.length > 90 ? `${d.slice(0, 89).trimEnd()}…` : d;
}

/** Programs whose file arguments the specs leave to a function: 4 folders, 6 files too. */
const FILES = {
  cd: 4, pushd: 4, rmdir: 4, bash: 6, chgrp: 6, chmod: 6, chown: 6, diff: 6, node: 6, python: 6,
  python3: 6, sh: 6, source: 6, tar: 6, zsh: 6,
};

/** What an argument takes: 1 a value, 2 files, 4 folders, 8 optional. */
function argument(args) {
  const first = list(args)[0];
  if (typeof first !== 'object' || first === null) return { flags: 0, values: [] };
  let flags = 1;
  const generators = list(first.generators);
  const templates = [first, ...generators].flatMap((g) => list(g?.template));
  if (templates.includes('filepaths')) flags |= 2;
  if (templates.includes('folders')) flags |= 4;
  if ((flags & 6) === 0) {
    // Most file arguments are listed by a function, which isn't run; their names tell.
    const called = text(first.name);
    if (/\b(folder|dir|directory|directories)s?\b/i.test(called)) flags |= 4;
    if (/\b(file|path|filename|filepath|pathname)s?\b/i.test(called)) flags |= 6;
  }
  if (first.isOptional === true) flags |= 8;
  const values = list(first.suggestions)
    .map((s) => (typeof s === 'string' ? { n: names(s), d: '' } : { n: names(s?.name), d: describe(s?.description) }))
    .filter((s) => s.n.length > 0)
    .slice(0, 100);
  return { flags, values };
}

const loaded = new Map();
function load(path) {
  if (!/^[\w@.+/-]+$/.test(path) || path.includes('..')) return Promise.resolve(null);
  if (!loaded.has(path)) {
    loaded.set(
      path,
      import(pathToFileURL(join(root, `${path}.js`)).href)
        .then((m) => (typeof m.default === 'object' ? m.default : null))
        .catch(() => null),
    );
  }
  return loaded.get(path);
}

async function node(spec, depth, seen) {
  if (typeof spec !== 'object' || spec === null || spec.hidden === true || spec.deprecated) return null;
  const n = names(spec.name);
  if (n.length === 0) return null;
  let full = spec;
  if (typeof spec.loadSpec === 'string' && !seen.includes(spec.loadSpec)) {
    full = { ...((await load(spec.loadSpec)) ?? {}), ...spec };
    seen = [...seen, spec.loadSpec];
  }
  const { flags: own, values } = argument(full.args);
  // Any later argument may be the file (`grep pattern file`).
  const files = list(full.args).reduce((f, a) => f | (argument(a).flags & 6), 0);
  const flags = own | files | (depth === 0 ? (FILES[n[0]] ?? 0) : 0);
  const result = { n, d: describe(spec.description ?? full.description), a: flags };
  if (values.length > 0) result.v = values;
  const options = list(full.options)
    .filter((o) => typeof o === 'object' && o !== null && o.hidden !== true && !o.deprecated)
    .map((o) => {
      const arg = argument(o.args);
      const option = { n: names(o.name), d: describe(o.description), a: arg.flags };
      if (arg.values.length > 0) option.v = arg.values;
      if (o.isPersistent === true) option.p = 1;
      return option;
    })
    .filter((o) => o.n.length > 0);
  if (options.length > 0) result.o = options;
  if (depth < MAX_DEPTH) {
    const subs = [];
    for (const s of list(full.subcommands)) {
      const sub = await node(s, depth + 1, seen);
      if (sub) subs.push(sub);
    }
    if (subs.length > 0) result.s = subs;
  }
  return result;
}

const files = readdirSync(root)
  .filter((f) => f.endsWith('.js') && f !== 'index.js')
  .sort();
for (const file of files) {
  const name = file.slice(0, -3);
  const spec = await load(name);
  const found = spec && (await node(spec, 0, [name]));
  if (found) out.write(`${JSON.stringify(found)}\n`);
  else process.stderr.write(`skipped ${name}\n`);
}
