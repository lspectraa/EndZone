#!/usr/bin/env node
/**
 * Sync package.json version (single source of truth) into the root Cargo.toml
 * ([workspace.package]), src-tauri/tauri.conf.json, the workspace members' entries in Cargo.lock
 * and package-lock.json. Mirrors Texture Manager 2's scripts/sync-version.mjs; EndZone is a Cargo
 * workspace, so the lockfile entries are rewritten too and `cargo … --locked` keeps passing after
 * a bump. The frontend reads the version from package.json directly; do not hardcode it elsewhere.
 *
 *   node ./scripts/sync-version.mjs           write the files
 *   node ./scripts/sync-version.mjs --check   write nothing; exit 1 when a file would change
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const checkOnly = process.argv.includes('--check');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const packageJsonPath = join(root, 'package.json');
const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
const version = String(packageJson.version ?? '').trim();

if (!version) {
  throw new Error('package.json is missing a version');
}
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error(
    `package.json version must be numeric SemVer major.minor.patch (got '${version}'). WiX/MSI rejects prerelease tags.`,
  );
}

let drift = 0;

function readTextNoBom(path) {
  return readFileSync(path, 'utf8').replace(/^﻿/, '');
}

function writeTextNoBom(path, text) {
  writeFileSync(path, text, { encoding: 'utf8' });
}

function setFileVersion(path, mutator) {
  const text = readTextNoBom(path);
  const next = mutator(text);
  if (next !== text) {
    if (checkOnly) {
      drift += 1;
      console.log(`Out of sync: ${path} (want ${version})`);
      return;
    }
    writeTextNoBom(path, next);
    console.log(`Updated ${path} -> ${version}`);
    return;
  }

  const raw = readFileSync(path);
  if (raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) {
    if (checkOnly) {
      drift += 1;
      console.log(`Has a UTF-8 BOM: ${path}`);
      return;
    }
    writeTextNoBom(path, text);
    console.log(`Stripped UTF-8 BOM from ${path}`);
  } else {
    console.log(`Unchanged ${path}`);
  }
}

// [workspace.package] version: the first line that starts with `version` (the
// [workspace.dependencies] entries never do).
setFileVersion(join(root, 'Cargo.toml'), (text) =>
  text.replace(/^version\s*=\s*"[^"]+"/m, `version = "${version}"`),
);

setFileVersion(join(root, 'src-tauri', 'tauri.conf.json'), (text) =>
  text.replace(/^(\s*"version"\s*:\s*)"[^"]+"/m, `$1"${version}"`),
);

// Both workspace members inherit the workspace version, so Cargo.lock records it for each.
setFileVersion(join(root, 'Cargo.lock'), (text) =>
  text.replace(/(\[\[package\]\]\r?\nname = "endzone(?:-core)?"\r?\nversion = )"[^"]+"/g, `$1"${version}"`),
);

// The root package's own version, recorded twice in package-lock.json (top level and "").
setFileVersion(join(root, 'package-lock.json'), (text) =>
  text
    .replace(/^(\{\s*"name":\s*"[^"]+",\s*"version":\s*)"[^"]+"/, `$1"${version}"`)
    .replace(/("packages":\s*\{\s*"":\s*\{\s*"name":\s*"[^"]+",\s*"version":\s*)"[^"]+"/, `$1"${version}"`),
);

if (checkOnly) {
  if (drift > 0) {
    console.error(`Version sync check failed: ${drift} file(s) differ from package.json ${version}.`);
    console.error('Run: npm run sync:version');
    process.exit(1);
  }
  console.log(`Version sync check ok: ${version} (source: package.json)`);
} else {
  console.log(`Version sync complete: ${version} (source: package.json)`);
}
