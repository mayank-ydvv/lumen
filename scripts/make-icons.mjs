// Makes the app icons for every system from the one logo, ui/src/design/logo.svg.
// Usage: node scripts/make-icons.mjs
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const icons = join(root, "src-tauri/icons");
const logo = readFileSync(join(root, "ui/src/design/logo.svg"), "utf8");
const temp = mkdtempSync(join(tmpdir(), "lumen-icons-"));

/** Draws the logo `size` wide in the middle of 1024 and copies the wanted files. */
function make(size, files) {
  const margin = (1024 - size) / 2;
  const inner = logo.replace(
    "<svg ",
    `<svg x="${margin}" y="${margin}" width="${size}" height="${size}" `,
  );
  const source = join(temp, `${size}.svg`);
  writeFileSync(
    source,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${inner}</svg>`,
  );
  const out = join(temp, String(size));
  execFileSync("pnpm", ["tauri", "icon", source, "--output", out], {
    cwd: root,
    stdio: "ignore",
  });
  for (const file of files) copyFileSync(join(out, file), join(icons, file));
}

try {
  make(824, ["icon.icns"]); // Apple's icons leave this margin, so all have one size in the Dock
  make(992, [
    "icon.ico",
    "icon.png",
    "32x32.png",
    "64x64.png",
    "128x128.png",
    "128x128@2x.png",
  ]);
} finally {
  rmSync(temp, { recursive: true });
}
