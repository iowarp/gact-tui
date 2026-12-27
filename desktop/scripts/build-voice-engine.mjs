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

const CRT_STATIC_FLAG = '-C target-feature=+crt-static';
const CRT_STATIC_ENCODED = '-C\x1ftarget-feature=+crt-static';

function applyWindowsMsvcCrtStatic(childEnv, triple) {
  if (childEnv.CARGO_ENCODED_RUSTFLAGS !== undefined) {
    childEnv.CARGO_ENCODED_RUSTFLAGS = childEnv.CARGO_ENCODED_RUSTFLAGS
      ? `${childEnv.CARGO_ENCODED_RUSTFLAGS}\x1f${CRT_STATIC_ENCODED}`
      : CRT_STATIC_ENCODED;
    return;
  }
  if (childEnv.RUSTFLAGS !== undefined) {
    childEnv.RUSTFLAGS = `${childEnv.RUSTFLAGS} ${CRT_STATIC_FLAG}`.trim();
    return;
  }
  const targetFlagsKey = `CARGO_TARGET_${triple.toUpperCase().replace(/[-.]/g, '_')}_RUSTFLAGS`;
  if (childEnv[targetFlagsKey] !== undefined) {
    childEnv[targetFlagsKey] = `${childEnv[targetFlagsKey]} ${CRT_STATIC_FLAG}`.trim();
    return;
  }
  if (childEnv.CARGO_BUILD_RUSTFLAGS !== undefined) {
    childEnv.CARGO_BUILD_RUSTFLAGS = `${childEnv.CARGO_BUILD_RUSTFLAGS} ${CRT_STATIC_FLAG}`.trim();
    return;
  }
  childEnv[targetFlagsKey] = CRT_STATIC_FLAG;
}

export function resolveVoiceEngineBuild({
  target = null,
  debug = false,
  noDefaultFeatures = false,
  env = process.env,
  hostTriple = null,
} = {}) {
  const explicitTarget = target || env.CARGO_BUILD_TARGET?.trim() || null;
  const triple = explicitTarget || hostTriple || detectHostTriple();
  const isWindowsMsvc = triple.includes('windows-msvc');
  // Pass `--target` on Windows MSVC even for native builds so Cargo applies
  // `+crt-static` only to target crates, not host proc-macros or build scripts.
  const cargoTarget = explicitTarget || (isWindowsMsvc ? triple : null);

  const cargoArgs = ['build', '--manifest-path', resolve(engineDir, 'Cargo.toml')];
  if (!debug) cargoArgs.push('--release');
  if (cargoTarget) cargoArgs.push('--target', cargoTarget);
  if (noDefaultFeatures) cargoArgs.push('--no-default-features');

  const childEnv = { ...env };
  const rawTargetDir = env.CARGO_TARGET_DIR?.trim();
  const targetRoot = resolve(engineDir, rawTargetDir || 'target');
  if (rawTargetDir) {
    childEnv.CARGO_TARGET_DIR = targetRoot;
  } else {
    delete childEnv.CARGO_TARGET_DIR;
  }
  if (isWindowsMsvc) {
    applyWindowsMsvcCrtStatic(childEnv, triple);
  }

  const profileDir = debug ? 'debug' : 'release';
  const ext = triple.includes('windows') ? '.exe' : '';
  const built = cargoTarget
    ? resolve(targetRoot, cargoTarget, profileDir, `clio-voice${ext}`)
    : resolve(targetRoot, profileDir, `clio-voice${ext}`);
  const dest = stagedVoiceEnginePath(triple);

  return { triple, cargoTarget, cargoArgs, childEnv, targetRoot, built, dest };
}

export function buildVoiceEngine({
  target = null,
  debug = false,
  noDefaultFeatures = false,
  skipIfPresent = false,
  env = process.env,
} = {}) {
  const plan = resolveVoiceEngineBuild({ target, debug, noDefaultFeatures, env });

  if ((skipIfPresent || env.CLIO_VOICE_SKIP_BUILD === '1') && existsSync(plan.dest)) {
    return plan.dest;
  }

  const build = spawnSync('cargo', plan.cargoArgs, {
    cwd: engineDir,
    env: plan.childEnv,
    stdio: 'inherit',
  });
  if (build.error) throw build.error;
  if (build.status !== 0) {
    throw new Error(`cargo build for clio-voice failed with exit code ${build.status}`);
  }

  if (!existsSync(plan.built)) {
    throw new Error(`Expected built clio-voice binary at ${plan.built}`);
  }

  mkdirSync(binariesDir, { recursive: true });
  copyFileSync(plan.built, plan.dest);
  if (!plan.triple.includes('windows')) {
    chmodSync(plan.dest, 0o755);
  }
  return plan.dest;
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
