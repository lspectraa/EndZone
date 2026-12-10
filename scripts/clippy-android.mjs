#!/usr/bin/env node
// Lint the shell for Android: `cargo clippy -p endzone --target aarch64-linux-android -- -D warnings`.
//
//   npm run clippy:android [-- <extra cargo clippy args>]
//
// `cargo clippy --workspace` only builds the host, so code under `#[cfg(target_os = "android")]`
// / `#[cfg(mobile)]` (the TLS root set, the JNI CA-store read, the mobile command stubs) is never
// type-checked there. This builds it for the phone's target, with the NDK's clang and llvm-ar for
// the crates that compile C (ring/aws-lc), and fails on any warning. Nothing is linked or packaged.
//
// Needs: rustup target aarch64-linux-android, and the NDK (NDK_HOME, ANDROID_NDK_HOME,
// ANDROID_NDK_ROOT, or the newest $ANDROID_HOME/ndk/<version>). See docs/android.md.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TARGET = 'aarch64-linux-android';
// minSdk in src-tauri/gen/android/app/build.gradle.kts.
const API = 24;
const win = platform() === 'win32';

function fail(msg) {
  console.error(`\n✖ ${msg}`);
  process.exit(1);
}

function sdkHome() {
  const env = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (env) return env;
  if (win) return join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Android', 'Sdk');
  if (platform() === 'darwin') return join(homedir(), 'Library', 'Android', 'sdk');
  return join(homedir(), 'Android', 'Sdk');
}

function ndkHome() {
  const env = process.env.NDK_HOME || process.env.ANDROID_NDK_HOME || process.env.ANDROID_NDK_ROOT;
  if (env) return env;
  const dir = join(sdkHome(), 'ndk');
  if (!existsSync(dir)) return null;
  const versions = readdirSync(dir).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  return versions[0] ? join(dir, versions[0]) : null;
}

const HOST_TAG = { linux: 'linux-x86_64', darwin: 'darwin-x86_64', win32: 'windows-x86_64' }[platform()];
if (!HOST_TAG) fail(`No NDK prebuilt toolchain for ${platform()}.`);
const ndk = ndkHome();
if (!ndk || !existsSync(ndk)) {
  fail(
    'Android NDK not found. Set NDK_HOME (or ANDROID_NDK_HOME) to the NDK, e.g. .../Android/Sdk/ndk/27.2.12479018.',
  );
}
const bin = join(ndk, 'toolchains', 'llvm', 'prebuilt', HOST_TAG, 'bin');
const cc = join(bin, `${TARGET}${API}-clang${win ? '.cmd' : ''}`);
const cxx = join(bin, `${TARGET}${API}-clang++${win ? '.cmd' : ''}`);
const ar = join(bin, `llvm-ar${win ? '.exe' : ''}`);
for (const tool of [cc, ar]) {
  if (!existsSync(tool)) fail(`${tool} is missing. Is ${ndk} a complete NDK (r27c recommended)?`);
}

const cargoBin = join(homedir(), '.cargo', 'bin');
const env = {
  ...process.env,
  NDK_HOME: ndk,
  ANDROID_NDK_HOME: ndk,
  PATH: [cargoBin, process.env.PATH ?? ''].join(win ? ';' : ':'),
  CC_aarch64_linux_android: cc,
  CXX_aarch64_linux_android: cxx,
  AR_aarch64_linux_android: ar,
  CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER: cc,
};

const targets = spawnSync('rustup', ['target', 'list', '--installed'], { env, encoding: 'utf8', shell: win });
if (targets.status === 0 && !targets.stdout.split(/\r?\n/).includes(TARGET)) {
  fail(`Rust target ${TARGET} isn't installed. Run: rustup target add ${TARGET}`);
}

const extra = process.argv.slice(2);
const argv = ['clippy', '-p', 'endzone', '--target', TARGET, ...extra, '--', '-D', 'warnings'];
console.log(`cargo ${argv.join(' ')}\n(NDK ${ndk})`);
const r = spawnSync('cargo', argv, { cwd: root, env, stdio: 'inherit', shell: win });
if (r.error) fail(`cargo: ${r.error.message}`);
process.exit(r.status ?? 1);
