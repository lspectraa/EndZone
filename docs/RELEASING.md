# Releasing EndZone

EndZone's release builds and auto updater work exactly like Texture Manager 2's (TM2 `docs/app/publish.md`,
`.github/workflows/publish.yml` on `release/0.5.0`). Source of truth: `.github/workflows/publish.yml`. Decision record:
`docs/adr/ADR-013-auto-updater.md`.

## Triggers and jobs

The release workflow runs on exactly two triggers, and nothing else:

```yaml
on:
  workflow_dispatch:
  push:
    tags:
      - "v*"
```

- A pushed tag `vX.Y.Z` (the normal release), or
- **Actions → publish → Run workflow** (`workflow_dispatch`, a manual dry run).

Publishing the draft does not start another build. GitHub creates the git tag when a draft is
published if that tag does not exist yet, and that push matches the `v*` trigger. v0.1.0 did this:
the draft was published and `publish` immediately ran again on the new tag, then failed because
this repo's releases are immutable and the rebuild tried to delete an asset. Before the matrix
builds, `pin-release-tag` creates the missing `v` + `package.json` version tag with the workflow's
`GITHUB_TOKEN`. Pushes made with that token do not start workflows, and a tag that already exists
is not pushed again at publish time. If a run is itself that publish-time tag push, and the release
is already published, the build is skipped.

The PR CI (`.github/workflows/ci.yml`) is unchanged: one Linux workflow, `pull_request` only.

| Job | Runner | Output |
| --- | --- | --- |
| `publish-tauri` | Windows + macOS matrix | MSI; DMG arm64; DMG x64; draft GitHub release; desktop updater `latest.json` and `.sig` files |
| `check-updater-manifest` | Linux, after `publish-tauri` | Nothing; fails the run when `latest.json` misses a desktop platform |
| `build-android` | Linux, after `publish-tauri` | Unsigned arm64 APK, as the run's `android-unsigned-apk` artifact (7 days), never on the draft |
| `publish-android` | Linux, after `build-android` | Release-signed arm64 APK and `android-latest.json`, on the same draft |

The desktop job runs `npm ci` → `npm run sync:version` → `tauri-apps/tauri-action` with `includeUpdaterJson: true` and
`releaseDraft: true`. The matrix `args` end with `-- --locked`, so a release build can't quietly re-resolve
`Cargo.lock`:

| Runner | Args |
| --- | --- |
| `windows-latest` | `--bundles msi -- --locked` |
| `macos-latest` | `--target aarch64-apple-darwin --bundles app,dmg -- --locked` |
| `macos-latest` | `--target x86_64-apple-darwin --bundles app,dmg -- --locked` |

The Mac rows request `app` as well as `dmg`. The updater installs `EndZone.app.tar.gz`, and
tauri-bundler only builds that archive when `app` is a requested target. `--bundles dmg` alone
builds the disk image, deletes the `.app`, and writes no signature, so that job adds nothing to
`latest.json`. v0.2.0 was published that way: its manifest lists only `windows-x86_64` and
`windows-x86_64-msi`, and a Mac check fails because neither `darwin-aarch64-app` nor
`darwin-aarch64` is present. `check-updater-manifest` fails the workflow when the draft is missing
a desktop platform, a signature, or the file the manifest points at. That published v0.2.0 manifest
cannot be repaired; Macs update from the next release.

Runs for the same ref queue up instead of cancelling each other (`cancel-in-progress: false`): a cancelled publish
can leave a half-uploaded draft. The build jobs have a 45-minute limit, the others 5 to 15 minutes.

EndZone is a Cargo workspace, so the Rust cache (`workspaces: ". -> target"`) and the bundles live in the root
`target/`, not `src-tauri/target/` as in TM2.

There are no Linux release builds (TM2 has none either; see the open question in ADR-013). Linux developers still
build locally (`bundle.targets` stays `"all"`). Until Linux builds ship, the Linux app doesn't ask the updater and
Settings › Updates says no update is published for this device (Dec 6 audit, E8).

## Actions and token rights

- **Every action is pinned to a full commit SHA,** with its version in a comment, because a tag or branch can be moved
  to other code. To update one, look up the commit of the new version
  (`git ls-remote https://github.com/<owner>/<repo>.git`; for an annotated tag take the `^{}` line), read what changed,
  and change the SHA and the comment in every place at once. `dtolnay/rust-toolchain` is pinned to a commit of its
  `stable` branch and gets `toolchain: stable`, so Rust itself still follows the stable release.
- **The workflow token is read-only by default** (`contents: read`). `pin-release-tag`, `publish-tauri` and
  `publish-android` get `contents: write` to push the tag and fill the draft. `check-updater-manifest` only reads, but
  GitHub hides draft releases from a token that can't write. `publish-android` also gets `actions: read` for the
  unsigned APK.
- Only `pin-release-tag` leaves the token in the git configuration (`persist-credentials`), because it pushes.

`release_config_tests.rs` checks all of this (Dec 31 audit, E1).

## macOS signing

On macOS only, CI sets `APPLE_SIGNING_IDENTITY=-` before tauri-action. `bundle.macOS.signingIdentity` in
`src-tauri/tauri.conf.json` is also `"-"`, so a local `tauri build` on a Mac ad-hoc signs the same way.
`APPLE_SIGNING_IDENTITY` overrides the config value when a real Developer ID is supplied later. Windows and Android
jobs don't set it.

```mermaid
flowchart LR
  conf["tauri.conf.json signingIdentity -"] --> bundle["tauri-bundler macOS"]
  env["APPLE_SIGNING_IDENTITY=-"] --> bundle
  bundle --> app["EndZone.app"]
  app --> dmg["DMG"]
  app --> upd["EndZone.app.tar.gz"]
  app --> verify["codesign --verify --deep --strict"]
  upd --> verify
  dmg --> verify
```

- Without an identity, `tauri-bundler` skips signing the `.app`. The Mach-O is then only linker-signed, the bundle
  has no sealed `CodeResources`, and Apple Silicon Gatekeeper reports the quarantined app as **damaged** (TM2 issue
  #7, fixed in TM2 PR #8). Hardened runtime stays at Tauri's default (`true`).
- After the bundles are built, the macOS rows run the same check as TM2: `codesign --verify --deep --strict --verbose=2`,
  then `codesign -dv` must print a `Signature=` line. That runs on any loose `.app`, on the `.app` inside each updater
  `*.app.tar.gz`, and on the `.app` inside each DMG (mounted read-only with `hdiutil`). The updater archive must also
  have a non-empty sibling `.sig` (the minisign signature from `TAURI_SIGNING_PRIVATE_KEY`, same as TM2). A broken
  signature, an archive or DMG without an app, or no updater archive or DMG at all fails the job. As in TM2, this
  check runs after tauri-action has uploaded to the **draft** release; a failed check means: don't publish that draft.
- Ad-hoc signing is not notarization. Users get the unidentified-developer prompt (right-click → **Open**, or
  **System Settings → Privacy & Security → Open Anyway**). `xattr -cr "/Applications/EndZone.app"` is the fallback
  when macOS still says the app is damaged. That note is in the README and in both copies of the release notes.
- Developer ID and notarization are not configured. Do not add `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`,
  `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` or App Store Connect API key secrets until the owner enrolls in the
  Apple Developer Program.

## Android

`build-android` and `publish-android` run on every tag push and manual run, after the desktop jobs, so they create the
draft and the two never race. They are skipped when a desktop job fails or `pin-release-tag` skips the build.
Re-running the failed jobs then runs them too.

The release key can never be replaced, so the code that builds the app never runs next to it (Dec 31 audit, E1):

1. **`build-android` has no secrets.** It sets up JDK 17, the Android SDK and NDK r27c and builds with
   `npx tauri android build --apk --target aarch64 --ci -- --locked` (tauri-action `@v0` can't build Android) and
   `ENDZONE_ALLOW_UNSIGNED_RELEASE=1`. It fails unless that gives exactly one release APK, an unsigned one. Android
   doesn't install an unsigned APK.
2. **`publish-android` signs it** with `apksigner` from the runner image. GitHub's own checkout is the only action in
   this job; npm, cargo and Gradle don't run in it, and it uses no cache.

This keeps the key from third-party code. It doesn't vouch for the APK: what the build job makes is what gets signed.

Signing:

- **Every run needs all three secrets**, `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEY_ALIAS` and
  `ANDROID_KEYSTORE_PASSWORD`, a manual run too. Only the step "Sign the release APK" gets them. One password serves as
  store and key password, as in TM2. It goes to `apksigner` through the environment, never into a file. A line break
  after the alias or the password is ignored.
- **The keystore is a file only while `apksigner` runs** (`$RUNNER_TEMP/endzone-release.jks`). The step deletes it, also
  when signing fails. "Delete the Android signing key" right after it runs on a failure or a cancelled run too, before
  anything is uploaded.
- **There is no debug-signed fallback.** The job fails when a secret is missing, when the APK's signature doesn't
  verify, or when it has the Android debug certificate. To sideload a debug-signed release, build it
  yourself with `npm run android:build:sideload`.
- **The key can never change.** An installed copy only accepts an update signed with the same certificate. Keep an
  offline backup of the keystore and its password. The log shows the certificate's details (`apksigner verify
  --print-certs`). They are public, because every APK contains them. They should be the same for every release.

`publish-android` uploads `EndZone-X.Y.Z-android-aarch64.apk` to the draft release, then writes and uploads
`android-latest.json`:

```json
{
  "version": "X.Y.Z",
  "notes": "…the release notes…",
  "pub_date": "2026-12-06T00:00:00Z",
  "platforms": {
    "aarch64-linux-android": {
      "url": "https://github.com/lspectraa/EndZone/releases/download/vX.Y.Z/EndZone-X.Y.Z-android-aarch64.apk",
      "sha256": "…"
    }
  }
}
```

The Android app reads it from `releases/latest/download/android-latest.json`, so it only sees published releases.
The last step downloads both files from the draft and fails when the APK's SHA-256 is not the one in the manifest.
Published releases are immutable, so neither file can be added or replaced afterwards: publish only when this job is
green too.

Releases from before the first APK have no `android-latest.json`, so that request answers 404. The app treats a 404 on
the manifest (only there, not on the APK download) as "no update is published for this device", not as a failed check
(Dec 7 audit, E2).

## Version bump

`package.json` is the one version source. `npm run sync:version` copies it to the root `Cargo.toml`
(`[workspace.package]`), `src-tauri/tauri.conf.json`, the `endzone` and `endzone-core` entries in `Cargo.lock`, and
`package-lock.json`. It also runs as part of `beforeBuildCommand`, and `node scripts/sync-version.mjs --check` reports
drift without writing. The `versions_agree` test fails CI when the copies differ.

- If `crates/endzone-core/src/news/builtin.rs` changed since the last release, re-read each
  built-in publisher's RSS terms (the `terms_url` column) within the week before tagging, and
  record the date in the PR. Drop a row rather than ship a feed whose terms no longer fit.

1. Bump `"version"` in the root `package.json` (numeric `X.Y.Z` only: MSI rejects pre-release versions).
2. `npm run sync:version`, then commit and merge to `main`.
3. Tag `vX.Y.Z` (the same version) and push it, or run the workflow by hand. A manual run creates
   that tag itself when it is missing, so a later Publish click does not push it.
4. A person publishes the draft release after checking the artifacts. That click does not run the
   workflow again.

Each release must raise the version: the updater only offers newer versions, and Android derives `versionCode` from
it.

## Signing keys

The updater has its own key pair (minisign, made by the Tauri CLI). It has nothing to do with the macOS or Android
signing identities.

- **Private key:** `%USERPROFILE%\.tauri\endzone.key` (Windows) or `~/.tauri/endzone.key`. It never enters the repo
  (`.gitignore` blocks `*.key`, `*.jks` and `*.keystore`). CI gets it from the `TAURI_SIGNING_PRIVATE_KEY` secret and
  signs the updater artifacts (`.sig` files and `latest.json`).
- **Public key:** `src-tauri/tauri.conf.json` → `plugins.updater.pubkey`. The real key is committed (minisign key
  id `80FBB3F93893CC4E`), and installed apps verify every download with it. Changing it breaks updates for every
  existing install: those copies can't verify a release signed with another key. Don't re-run
  `setup:updater-signing -f` unless you mean to rotate the key. The `updater_config_is_pinned` test asserts the
  exact committed key (`COMMITTED_PUBKEY` in `release_config_tests.rs`), so an accidental change or a revert to
  the old placeholder fails CI.
- The key has **no password**, as in TM2. Never set `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: GitHub rejects empty
  secrets, and any value makes signing fail with "Wrong password".

Generate it once (Windows, from the repo root; TM2's documented way):

```powershell
npm run setup:updater-signing
```

That runs `npm run tauri signer generate -- -w $env:USERPROFILE\.tauri\endzone.key --ci -f` when no key exists,
writes the public key into `src-tauri/tauri.conf.json` (UTF-8, no BOM) and prints the action items. `--ci` with no
password flag is what creates a key with no password. Windows PowerShell 5.1 drops an explicit `-p ""`, and the CLI
then rejects `--password` for having no value. On macOS or Linux:

```sh
npm run tauri signer generate -- -w ~/.tauri/endzone.key --ci
```

then paste the single line of `~/.tauri/endzone.key.pub` as the `"pubkey"` value. Leave out `-f` when a key already
exists: it overwrites, and installed copies could no longer update. Back the private key up offline (password manager
or encrypted drive). If it is lost, installed copies can never receive signed updates again.

Local bundled builds (`npm run tauri build`) now need the key too, because `bundle.createUpdaterArtifacts` is on:

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content "$env:USERPROFILE\.tauri\endzone.key" -Raw).Trim()
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""
npm run tauri build
```

```sh
TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/endzone.key)" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" npm run tauri build
```

(An empty password variable is fine locally, as in TM2's README; it is only GitHub that can't store an empty secret.)

`cargo build -p endzone` and `npm run tauri build -- --debug --no-bundle` don't bundle, so they don't need it.

## Secrets

Names only; set them in the repo's **Settings → Secrets and variables → Actions**. They are the same names TM2 uses.

| Secret | What | Used by |
| --- | --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | Full contents of `endzone.key` | `publish-tauri` (updater signatures) |
| `ANDROID_KEYSTORE_BASE64` | Base64 of the release `.jks` | `publish-android` |
| `ANDROID_KEY_ALIAS` | Key alias in that keystore | `publish-android` |
| `ANDROID_KEYSTORE_PASSWORD` | Store password (also used as key password) | `publish-android` |

The Android secrets are in one step of that job ("Sign the release APK"), the updater key in one step of
`publish-tauri`. `GITHUB_TOKEN` is provided by Actions. It needs **Settings → Actions → General → Workflow permissions → Read and write**
to create the draft release. There is deliberately no `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` and no Apple secret.

## First release

1. Generate the updater key (above) and commit the `pubkey` change. The public key isn't secret.
2. Back up `endzone.key` offline.
3. Add `TAURI_SIGNING_PRIVATE_KEY` and the three Android keystore secrets. For `ANDROID_KEYSTORE_BASE64`, PowerShell:
   `[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\path\release.jks"))`; bash: `base64 -w0 release.jks`. Use the
   same keystore as any earlier release builds, so updates install over existing installs.
4. Set workflow permissions to **Read and write**.
5. Optional dry run: **Actions → publish → Run workflow**. It makes a draft and, if `vX.Y.Z` is not
   already a tag, creates that tag. Delete the draft afterwards, and delete the tag too if you do not
   want to keep it (a failed run can leave the tag on that commit). The first Windows and macOS builds
   of EndZone happen here, so this is the cheap place to find build problems. The version must be one that has
   no published release: a manual run doesn't check that, and a published release can't be changed.
6. Set `"version"` in `package.json` (e.g. `0.1.0`), run `npm run sync:version`, commit, merge to `main`.
7. Tag the same version: `git tag v0.1.0 && git push origin v0.1.0`.
8. The workflow (about 10 minutes) makes a **draft** release "EndZone v0.1.0" with:
   - `EndZone_0.1.0_x64_en-US.msi` and its `.sig`
   - `EndZone_0.1.0_aarch64.dmg`, `EndZone_0.1.0_x64.dmg`
   - `EndZone_aarch64.app.tar.gz`, `EndZone_x64.app.tar.gz` and their `.sig` files (the macOS updater bundles)
   - `latest.json`
   - `EndZone-0.1.0-android-aarch64.apk` and `android-latest.json`
9. Before publishing, open the draft's `latest.json` and check that it lists `windows-x86_64`, `darwin-aarch64`
   (or `darwin-aarch64-app`) and `darwin-x86_64` (or `darwin-x86_64-app`), each with a non-empty `signature`.
   `check-updater-manifest` already fails the run when one of those is missing. The three desktop jobs update the
   same file; if one platform is missing, re-run that job. Check that both macOS jobs passed "Verify macOS code
   signature". The Mac updater files are `EndZone_aarch64.app.tar.gz` and `EndZone_x64.app.tar.gz` (and their `.sig`
   files), not the DMGs. Check that `publish-android` passed too. Only people with write access to the repo see a draft,
   so to try its APK on a phone, sign in to GitHub in the phone's browser, or download it on a computer and copy it over.
10. **Publish** the draft when every job is green. Only a published, non-prerelease release is "latest" for the updater.

## Verifying the updater

- **Without keys (UI only):** `npm run dev`, then open `http://localhost:1420/?simulateUpdate=1` (or set
  `localStorage['endzone.simulateUpdate'] = '1'`). About 1.5 s after settings load the "Update available" banner
  appears; "Install and restart" runs a fake download and applies nothing. Settings → Updates shows the simulate note.
- **Desktop:** install 0.1.0 from the release (on macOS the first open needs right-click → Open, or the `xattr -cr`
  line). Release and publish 0.1.1 the same way. Start 0.1.0: about 1.5 s after launch the banner says
  "Update available v0.1.0 → v0.1.1". **Install and restart** downloads, verifies the signature, installs (Windows:
  passive MSI) and relaunches as 0.1.1. Settings → Updates → **Check for updates** then says "You are on the latest
  version (v0.1.1)."
- **Android:** install the 0.1.0 APK, publish 0.1.1, open the app. **Download and install** asks once to allow
  "Install unknown apps" for EndZone (Android opens the setting; come back and tap again), downloads the APK, checks its
  SHA-256 and opens the system installer. A debug-signed sideload install must be uninstalled once before the first
  release-signed APK.
- **Offline:** the launch check fails silently; a manual check says "Could not check for updates. …".

The app checks once per launch, 1.5 s after settings load, with no interval. The check is a plain GET of
`latest.json` (desktop) or `android-latest.json` (Android) from github.com; GitHub sees the IP address and user
agent, nothing else is sent. It is not telemetry (`docs/SECURITY.md`).

## User-facing installers

Ship `.msi` / `.dmg` / `.apk`. Don't tell users to install `.sig`, `.app.tar.gz`, `latest.json` or
`android-latest.json`; those are for the updater.
