# Releasing Lumen

A release starts with a tag and ends with a person: the workflow builds everything and leaves a **draft**. Nothing is
public, and no installed Lumen updates, until you press *Publish* on GitHub.

## Every time
1. Set the new version in `Cargo.toml` (`[workspace.package]`, the only place), run `cargo check` so that `Cargo.lock`
   follows, and commit.
2. `git tag v1.2.3 && git push origin v1.2.3`. A tag that doesn't match the version stops the release.
3. When the *Release* workflow is done, open the draft, edit its notes (the app shows them as plain text), try the
   installers, and publish.

## A Mac installer made on your own Mac
0.1.0 was made this way, because GitHub had no Mac free. The first two lines keep your user name out of the program.
```bash
export RUSTFLAGS="--remap-path-prefix=$HOME/.cargo=/cargo --remap-path-prefix=$PWD=/lumen --remap-path-prefix=$HOME/.rustup=/rustup"
export CFLAGS="-ffile-prefix-map=$HOME/.cargo=/cargo" CXXFLAGS="-ffile-prefix-map=$HOME/.cargo=/cargo"
CI=true APPLE_SIGNING_IDENTITY=- pnpm tauri build --bundles app,dmg
strings -a target/release/lumen | grep -c "$USER"   # must be 0
gh release create v1.2.3 --draft --verify-tag target/release/bundle/dmg/*.dmg
```
The *Release* workflow built the installer too, but GitHub refused to let it create the release page ("Resource not accessible by
integration"). Create the draft first, as above, and it should only add files; that wasn't tried to the end.

## Once: the update key
Lumen installs only updates signed with this key. **Lose it, and installed copies can never update again. Leak it, and
someone else can sign updates.** Keep a copy offline.

1. Make the pair on your own computer, with a password: `pnpm tauri signer generate -w ~/lumen-update.key`
2. On GitHub, in the repository's *Settings → Secrets and variables → Actions*:
   - Secret `TAURI_SIGNING_PRIVATE_KEY`: the content of `~/lumen-update.key`
   - Secret `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: its password
   - Variable `LUMEN_UPDATE_KEY`: the content of `~/lumen-update.key.pub`

Without the variable a release works, but has no updates at all, and *Settings → About* doesn't offer any.
Updates are read from the repository's latest published release, so **the repository must be public** for them to work.

## Once: certificates
| System | Without it | What to get |
|---|---|---|
| macOS | macOS blocks the downloaded app until the user allows it in *System Settings → Privacy & Security* | Apple Developer Program (paid per year), a *Developer ID Application* certificate. Secrets: `APPLE_CERTIFICATE` (the `.p12` in base64), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD` (an app-specific one), `APPLE_TEAM_ID` |
| Windows | SmartScreen warns about an unknown publisher | A code-signing certificate or service. Not built into the workflow yet, because each kind needs its own steps |
| Linux | nothing | |

## How updates are protected
- The update must be signed with the key, and the signature names the version it was made for. So neither a changed file
  nor an old build passed off as a new one is installed.
- The list of versions and the download come over `https`.
- Lumen looks only on a click, and installs only on a second one.

## Trying it without publishing anything
`scripts/release-config.mjs` and a debug build with `LUMEN_UPDATE_KEY` and `LUMEN_UPDATE_URL` pointing at a server on
your own computer do the whole round. Debug builds accept `http` for that; release builds don't.
