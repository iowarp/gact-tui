#!/usr/bin/env node
// Build the standalone `clio-voice` sidecar binary and stage it into
// `desktop/src-tauri/binaries/clio-voice-<triple>{.exe}` for Tauri's
// `bundle.externalBin` packaging.
//
// Usage:
//   node scripts/build-voice-engine.mjs [--target <triple>] [--debug] [--no-default-features]
import { chmodSync, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const desktopDir = resolve(scriptDir, '..');
const engineDir = resolve(desktopDir, 'voice-engine');
const binariesDir = resolve(desktopDir, 'src-tauri', 'binaries');

export function detectHostTriple() {
  const probe = spawnSync('rustc', ['-vV'], { encoding: 'utf8' });
  if (probe.error) throw probe.error;
  if (probe.status !== 0) {
    throw new Error(`rustc -vV failed with exit code ${probe.status}: ${probe.stderr}`);
  }
  const match = probe.stdout.match(/^host:\s*(\S+)/m);
  if (!match) {
    throw new Error(`Unable to parse host triple from rustc -vV:\n${probe.stdout}`);
  }
  return match[1];
}

export function stagedVoiceEnginePath(triple) {
  const ext = triple.includes('windows') ? '.exe' : '';
  return resolve(binariesDir, `clio-voice-${triple}${ext}`);
}

export function buildVoiceEngine({
  target = null,
  debug = false,
  noDefaultFeatures = false,
  skipIfPresent = false,
  env = process.env,
} = {}) {
  const hostTriple = detectHostTriple();
  const triple = target || hostTriple;
  const dest = stagedVoiceEnginePath(triple);

  if ((skipIfPresent || env.CLIO_VOICE_SKIP_BUILD === '1') && existsSync(dest)) {
    return dest;
  }

  const cargoArgs = ['build', '--manifest-path', resolve(engineDir, 'Cargo.toml')];
  if (!debug) cargoArgs.push('--release');
  if (target) cargoArgs.push('--target', target);
  if (noDefaultFeatures) cargoArgs.push('--no-default-features');

  const childEnv = { ...env };
  if (triple.includes('windows-msvc')) {
    const existing = childEnv.RUSTFLAGS ?? '';
    if (!existing.includes('crt-static')) {
      childEnv.RUSTFLAGS = `${existing} -C target-feature=+crt-static`.trim();
    }
  }

  const build = spawnSync('cargo', cargoArgs, {
    cwd: engineDir,
    env: childEnv,
    stdio: 'inherit',
  });
  if (build.error) throw build.error;
  if (build.status !== 0) {
    throw new Error(`cargo build for clio-voice failed with exit code ${build.status}`);
  }

  const profileDir = debug ? 'debug' : 'release';
  const ext = triple.includes('windows') ? '.exe' : '';
  const targetRoot = childEnv.CARGO_TARGET_DIR
    ? resolve(childEnv.CARGO_TARGET_DIR)
    : resolve(engineDir, 'target');
  const built = target
    ? resolve(targetRoot, target, profileDir, `clio-voice${ext}`)
    : resolve(targetRoot, profileDir, `clio-voice${ext}`);
  if (!existsSync(built)) {
    throw new Error(`Expected built clio-voice binary at ${built}`);
  }

  mkdirSync(binariesDir, { recursive: true });
  copyFileSync(built, dest);
  if (!triple.includes('windows')) {
    chmodSync(dest, 0o755);
  }
  return dest;
}

function parseCli(argv) {
  let target = null;
  let debug = false;
  let noDefaultFeatures = false;
  let skipIfPresent = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--target') {
      target = argv[i + 1] ?? null;
      if (!target) throw new Error('--target requires a target triple');
      i += 1;
    } else if (arg === '--debug') {
      debug = true;
    } else if (arg === '--no-default-features') {
      noDefaultFeatures = true;
    } else if (arg === '--skip-if-present') {
      skipIfPresent = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { target, debug, noDefaultFeatures, skipIfPresent };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dest = buildVoiceEngine(parseCli(process.argv.slice(2)));
  console.log(`[build-voice-engine] staged ${dest}`);
}
