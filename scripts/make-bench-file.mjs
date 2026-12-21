// Writes a 100 MB text file of mixed ASCII, ANSI colours and wide characters to the OS
// temp dir, for the "cat a 100 MB file without freezing the UI" benchmark.
// Usage: node scripts/make-bench-file.mjs [sizeInMB]
import { createWriteStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sizeMb = Number(process.argv[2] ?? 100);
const target = sizeMb * 1024 * 1024;
const path = join(tmpdir(), `lumen-bench-${sizeMb}mb.txt`);

const lines = [
  'plain ascii line: the quick brown fox jumps over the lazy dog 0123456789',
  '\x1b[31mred\x1b[0m \x1b[32mgreen\x1b[0m \x1b[1;34mbold blue\x1b[0m \x1b[38;5;208m256-colour\x1b[0m',
  'wide characters: 日本語のテキスト 中文文本 한국어 텍스트 🙂🚀✨',
  '\x1b[38;2;245;196;81mtruecolour\x1b[0m │ box ─┼─ drawing ═╬═ ░▒▓█',
];
const block = Buffer.from(Array.from({ length: 256 }, (_, i) => `${i} ${lines[i % lines.length]}\n`).join(''));

const out = createWriteStream(path);
let written = 0;
function writeMore() {
  while (written < target) {
    written += block.length;
    if (!out.write(block)) {
      out.once('drain', writeMore);
      return;
    }
  }
  out.end(() => console.log(`${path} (${(written / 1024 / 1024).toFixed(1)} MB)`));
}
writeMore();
