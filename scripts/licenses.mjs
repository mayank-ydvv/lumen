// Writes ui/public/licenses.txt: the licence of everything that ends up in the app, which most
// of them ask for. Runs before every release build (`pnpm build:ui`); needs no network.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const root = join(import.meta.dirname, '..');
const run = (program, args) =>
  execFileSync(program, args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    stdio: ['ignore', 'pipe', 'inherit'],
    shell: process.platform === 'win32', // pnpm is a .cmd there
  });

/** Every library the app is built from, for this system: { name, licence, folder }. */
function crates() {
  const host = /host: (\S+)/.exec(run('rustc', ['-vV']))[1];
  // A universal macOS app holds both kinds; they use the same libraries.
  const meta = JSON.parse(
    run('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', host]),
  );
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const packages = new Map(meta.packages.map((p) => [p.id, p]));
  const app = meta.packages.find((p) => p.name === 'lumen');
  const seen = new Set([app.id]);
  const queue = [app.id];
  while (queue.length > 0) {
    for (const dep of nodes.get(queue.pop()).deps) {
      // Tests and build scripts are not in the app.
      if (seen.has(dep.pkg) || !dep.dep_kinds.some((k) => k.kind === null)) continue;
      seen.add(dep.pkg);
      queue.push(dep.pkg);
    }
  }
  return [...seen]
    .map((id) => packages.get(id))
    .filter((p) => p.source !== null) // not Lumen's own
    .map((p) => ({
      name: `${p.name} ${p.version}`,
      licence: p.license ?? 'see its text',
      folder: dirname(p.manifest_path),
    }));
}

function modules() {
  const list = JSON.parse(
    run('pnpm', ['--filter', '@lumen/ui', 'licenses', 'list', '--prod', '--json']),
  );
  return Object.values(list)
    .flat()
    .flatMap((p) =>
      p.paths.map((folder, i) => ({
        name: `${p.name} ${p.versions[i] ?? p.versions[0]}`,
        licence: p.license,
        folder,
      })),
    );
}

const texts = new Map(); // text → the libraries it came with
const without = [];
const all = [...crates(), ...modules()].sort((a, b) => a.name.localeCompare(b.name));
for (const { name, licence, folder } of all) {
  const files = [folder, join(folder, 'libgit2')].flatMap((place) =>
    existsSync(place)
      ? readdirSync(place, { withFileTypes: true })
          .filter((f) => f.isFile() && /^(licen[cs]e|copying|notice|unlicense)/i.test(f.name))
          .map((f) => join(place, f.name))
      : [],
  );
  if (files.length === 0) without.push(`${name}: ${licence}`);
  for (const file of files) {
    const text = readFileSync(file, 'utf8').replaceAll('\r\n', '\n').trim();
    texts.set(text, [...(texts.get(text) ?? []), `${name} (${licence})`]);
  }
}

const line = '='.repeat(80);
const out = [
  readFileSync(join(root, 'NOTICE'), 'utf8').trim(),
  ...(without.length > 0
    ? [`These name their licence but come without its text:\n\n${without.join('\n')}`]
    : []),
  ...[...texts].map(([text, users]) => `${users.join('\n')}\n\n${text}`),
].join(`\n\n${line}\n\n`);
mkdirSync(join(root, 'ui/public'), { recursive: true });
writeFileSync(join(root, 'ui/public/licenses.txt'), `${out}\n`);
console.log(`licences: ${all.length} libraries, ${texts.size} texts, ${without.length} without`);
