// Before a release build: checks that the tag names the version in Cargo.toml, and writes
// src-tauri/tauri.release.conf.json, the settings only a release has. With an update key
// (LUMEN_UPDATE_KEY, the public half) the bundles are signed for the updater; without one the
// release has no updates.
//   GITHUB_REF_NAME=v1.2.3 node scripts/release-config.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const at = (path) => new URL(`../${path}`, import.meta.url);
const version = /^\[workspace\.package\][^[]*?^version = "([^"]+)"/ms.exec(
  readFileSync(at('Cargo.toml'), 'utf8'),
)?.[1];
const tag = process.env.GITHUB_REF_NAME;
if (tag !== `v${version}`) {
  console.error(`The tag is ${tag}, but Cargo.toml says ${version}, so it should be v${version}.`);
  process.exit(1);
}

const pubkey = process.env.LUMEN_UPDATE_KEY?.trim();
if (pubkey && !process.env.TAURI_SIGNING_PRIVATE_KEY) {
  console.error('LUMEN_UPDATE_KEY is set, but the secret TAURI_SIGNING_PRIVATE_KEY isn’t.');
  process.exit(1);
}
const config = pubkey
  ? { bundle: { createUpdaterArtifacts: true }, plugins: { updater: { pubkey } } }
  : {};
writeFileSync(at('src-tauri/tauri.release.conf.json'), `${JSON.stringify(config, null, 2)}\n`);
console.log(`Lumen ${version}, ${pubkey ? 'with updates' : 'without updates: no update key'}`);
