#!/usr/bin/env node
// EndZone on Android, from any OS (Windows, macOS, Linux). Wraps the Tauri CLI and adb.
//
//   node scripts/android.mjs doctor            check JDK, SDK, NDK, adb, Rust targets
//   node scripts/android.mjs init              doctor + add the Rust Android target
//   node scripts/android.mjs dev [--wifi]      run on a connected phone with live reload
//   node scripts/android.mjs build [--debug]   build an APK (release by default)
//   node scripts/android.mjs build --debug-signed   release APK signed with the debug key (sideload)
//   node scripts/android.mjs install [--release]  adb install the last built APK
//   node scripts/android.mjs reverse           adb reverse for Vite (1420) and HMR (1421)
//   node scripts/android.mjs logcat            EndZone, Tauri and WebView logs
//
// The Gradle project (src-tauri/gen/android) is committed: `init` never regenerates it unless
// you pass --regenerate (that overwrites MainActivity, the manifest and the media plugin).
// Release APKs are signed with gen/android/keystore.properties (git-ignored) or, without that file,
// with the key the ENDZONE_ANDROID_* variables name (android-signing.mjs). Without either a release
// build stops with a clear error, unless you ask for a debug-signed release to sideload
// (`build --debug-signed`, which sets ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE=1). No keystore is created.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { releaseSigning, SIGNING_ENV } from './android-signing.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const win = platform() === 'win32';
const args = process.argv.slice(2);
const cmd = args[0] ?? 'help';
const flag = (f) => args.includes(f);
const TARGET = 'aarch64';
const RUST_TARGET = 'aarch64-linux-android';
const APK_DIR = join(root, 'src-tauri', 'gen', 'android', 'app', 'build', 'outputs', 'apk', 'universal');

function sdkHome() {
  const env = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (env) return env;
  if (win) return join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Android', 'Sdk');
  if (platform() === 'darwin') return join(homedir(), 'Library', 'Android', 'sdk');
  return join(homedir(), 'Android', 'Sdk');
}

function ndkHome(sdk) {
  if (process.env.NDK_HOME) return process.env.NDK_HOME;
  const dir = join(sdk, 'ndk');
  if (!existsSync(dir)) return null;
  const versions = readdirSync(dir).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  return versions[0] ? join(dir, versions[0]) : null;
}

function env() {
  const sdk = sdkHome();
  const ndk = ndkHome(sdk);
  const e = { ...process.env, ANDROID_HOME: sdk };
  if (ndk) e.NDK_HOME = ndk;
  const extra = [join(sdk, 'platform-tools'), join(homedir(), '.cargo', 'bin')];
  if (process.env.JAVA_HOME) extra.unshift(join(process.env.JAVA_HOME, 'bin'));
  e.PATH = [...extra, process.env.PATH ?? ''].join(win ? ';' : ':');
  return { e, sdk, ndk };
}

function adbPath(sdk) {
  return join(sdk, 'platform-tools', win ? 'adb.exe' : 'adb');
}

function run(bin, argv, opts = {}) {
  const r = spawnSync(bin, argv, { stdio: 'inherit', cwd: root, env: env().e, shell: win, ...opts });
  if (r.error) throw r.error;
  return r.status ?? 1;
}

function capture(bin, argv) {
  const r = spawnSync(bin, argv, { cwd: root, env: env().e, encoding: 'utf8', shell: win });
  return r.status === 0 ? (r.stdout ?? '') : null;
}

function fail(msg) {
  console.error(`\n✖ ${msg}`);
  process.exit(1);
}

/** Devices adb sees, physical phones first (an S26 over USB before any emulator). */
function devices(adb) {
  const out = capture(adb, ['devices', '-l']);
  if (out == null) return [];
  return out
    .split(/\r?\n/)
    .slice(1)
    .filter((l) => /\sdevice(\s|$)/.test(l))
    .map((l) => {
      const serial = l.split(/\s+/)[0];
      const model = (l.match(/model:(\S+)/) ?? [])[1] ?? '';
      return { serial, model, emulator: serial.startsWith('emulator-') };
    })
    .sort((a, b) => Number(a.emulator) - Number(b.emulator));
}

function pickDevice(adb) {
  const list = devices(adb);
  if (list.length === 0) {
    fail(
      'No Android device online. Plug in the phone with USB debugging on (Settings › Developer options), ' +
        'accept the "Allow USB debugging" prompt, then retry. `adb devices` should list it.',
    );
  }
  const d = list[0];
  console.log(`Using ${d.serial}${d.model ? ` (${d.model})` : ''}${d.emulator ? ' — emulator' : ''}`);
  return d;
}

function doctor() {
  const { sdk, ndk } = env();
  const checks = [
    [
      'JAVA_HOME (JDK 17+)',
      !!process.env.JAVA_HOME && existsSync(process.env.JAVA_HOME),
      process.env.JAVA_HOME ?? 'not set',
    ],
    ['Android SDK', existsSync(sdk), sdk],
    ['Android NDK', !!ndk && existsSync(ndk), ndk ?? 'not found under <sdk>/ndk'],
    ['adb', existsSync(adbPath(sdk)), adbPath(sdk)],
  ];
  const targets = capture('rustup', ['target', 'list', '--installed']) ?? '';
  checks.push([
    'Rust target ' + RUST_TARGET,
    targets.includes(RUST_TARGET),
    'rustup target add ' + RUST_TARGET,
  ]);
  let ok = true;
  for (const [name, pass, detail] of checks) {
    console.log(`${pass ? '✔' : '✖'} ${name.padEnd(36)} ${detail}`);
    ok &&= pass;
  }
  return ok;
}

function apkPath(release) {
  const dir = join(APK_DIR, release ? 'release' : 'debug');
  const names = release
    ? ['app-universal-release.apk', 'app-universal-release-unsigned.apk']
    : ['app-universal-debug.apk'];
  return names.map((n) => join(dir, n)).find((p) => existsSync(p)) ?? null;
}

switch (cmd) {
  case 'doctor':
    process.exit(doctor() ? 0 : 1);
    break;
  case 'init': {
    doctor();
    if (run('rustup', ['target', 'add', RUST_TARGET]) !== 0) fail('Could not add the Rust Android target.');
    if (flag('--regenerate')) {
      console.log('Regenerating src-tauri/gen/android (overwrites committed files; review the diff).');
      process.exit(run('npx', ['tauri', 'android', 'init', '--ci', '--skip-targets-install']));
    }
    console.log(
      '\nThe Gradle project is committed (src-tauri/gen/android). Ready for `npm run android:dev`.',
    );
    break;
  }
  case 'reverse':
  case 'dev': {
    const { sdk } = env();
    const adb = adbPath(sdk);
    if (!existsSync(adb)) fail(`adb not found at ${adb}. Install Android SDK Platform-Tools.`);
    pickDevice(adb);
    if (!flag('--wifi')) {
      // The phone's localhost:1420/1421 → this computer's Vite server and HMR socket.
      run(adb, ['reverse', 'tcp:1420', 'tcp:1420']);
      run(adb, ['reverse', 'tcp:1421', 'tcp:1421']);
      run(adb, ['reverse', '--list']);
    }
    if (cmd === 'reverse') break;
    const argv = ['tauri', 'android', 'dev'];
    // USB: everything goes through adb reverse on 127.0.0.1. Wi-Fi: Tauri picks the LAN address.
    argv.push(...(flag('--wifi') ? ['--host'] : ['--host', '127.0.0.1']));
    process.exit(run('npx', argv));
    break;
  }
  case 'build': {
    const debug = flag('--debug');
    const debugSigned =
      !debug && (flag('--debug-signed') || process.env.ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE === '1');
    const { given: keystore, problem } = releaseSigning({
      hasPropertiesFile: existsSync(join(root, 'src-tauri', 'gen', 'android', 'keystore.properties')),
      env: process.env,
    });
    // Same rule as gen/android/app/build.gradle.kts (checkReleaseSigning), checked before the long build.
    if (!debug && problem) fail(`${problem} See docs/android.md (Release signing).`);
    if (!debug && !keystore && !debugSigned) {
      fail(
        'No release keystore (src-tauri/gen/android/keystore.properties). Add one or set ' +
          `${SIGNING_ENV.join(', ')} (docs/android.md, ` +
          'Release signing), build a debug APK with --debug, or a debug-signed release to sideload ' +
          'with --debug-signed.',
      );
    }
    const argv = ['tauri', 'android', 'build', '--apk', '--target', TARGET];
    if (debug) argv.push('--debug');
    if (flag('--ci')) argv.push('--ci');
    const status = run('npx', argv, {
      env: { ...env().e, ...(debugSigned ? { ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE: '1' } : {}) },
    });
    if (status !== 0) process.exit(status);
    const apk = apkPath(!debug);
    console.log(apk ? `\nAPK: ${apk}` : '\nBuild finished; APK not found in the usual place.');
    if (debugSigned && !keystore) {
      console.log("Signed with this machine's DEBUG key (sideload only; updates must use the same key).");
    }
    break;
  }
  case 'install': {
    const { sdk } = env();
    const adb = adbPath(sdk);
    const apk = apkPath(flag('--release'));
    if (!apk)
      fail(
        `No ${flag('--release') ? 'release' : 'debug'} APK yet. Run npm run android:build${flag('--release') ? '' : ':debug'} first.`,
      );
    const d = pickDevice(adb);
    process.exit(run(adb, ['-s', d.serial, 'install', '-r', apk]));
    break;
  }
  case 'logcat': {
    const { sdk } = env();
    const adb = adbPath(sdk);
    const d = pickDevice(adb);
    process.exit(
      run(adb, [
        '-s',
        d.serial,
        'logcat',
        '-v',
        'time',
        'EndZoneMedia:V',
        'Tauri:V',
        'RustStdoutStderr:V',
        'chromium:I',
        'AndroidRuntime:E',
        '*:S',
      ]),
    );
    break;
  }
  default:
    console.log(
      [
        'Usage: node scripts/android.mjs <command>',
        '  doctor | init [--regenerate] | dev [--wifi] | build [--debug|--debug-signed] | install [--release] | reverse | logcat',
      ].join('\n'),
    );
}
