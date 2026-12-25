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

const CARGO_ENCODED_RUSTFLAGS_SEP = '\x1f';

function findEnvKey(env, name, caseInsensitive = process.platform === 'win32') {
  if (Object.prototype.hasOwnProperty.call(env, name)) return name;
  if (!caseInsensitive) return null;
  const upper = name.toUpperCase();
  return Object.keys(env).find((key) => key.toUpperCase() === upper) ?? null;
}

function getEnvValue(env, name, caseInsensitive = process.platform === 'win32') {
  const key = findEnvKey(env, name, caseInsensitive);
  return key === null ? undefined : env[key];
}

function setEnvValue(env, name, value, caseInsensitive = process.platform === 'win32') {
  const existingKey = findEnvKey(env, name, caseInsensitive);
  if (existingKey !== null && existingKey !== name) {
    delete env[existingKey];
  }
  env[name] = value;
}

function splitWhitespaceFlags(raw) {
  const trimmed = raw.trim();
  return trimmed ? trimmed.split(/\s+/) : [];
}

function parseTargetFeatureOption(option) {
  if (option.startsWith('target-feature=')) {
    return {
      prefix: 'target-feature=',
      value: option.slice('target-feature='.length),
    };
  }
  if (option.startsWith('target_feature=')) {
    return {
      prefix: 'target_feature=',
      value: option.slice('target_feature='.length),
    };
  }
  return null;
}

function stripNegativeCrtStatic(rawFeatureList) {
  const kept = [];
  let hasPositive = false;
  for (const rawFeature of rawFeatureList.split(',')) {
    const feature = rawFeature.trim();
    if (!feature) continue;
    if (feature === '-crt-static') continue;
    if (feature === '+crt-static') hasPositive = true;
    kept.push(feature);
  }
  return { kept, hasPositive };
}

/**
 * Return a copy of `tokens` with any `-crt-static` target-feature entries
 * removed and `+crt-static` enabled, preserving all other rustc flags and
 * target features.
 */
export function ensureCrtStaticFlags(tokens) {
  const result = [];
  let hasPositive = false;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];

    if ((token === '-C' || token === '--codegen') && i + 1 < tokens.length) {
      const next = tokens[i + 1];
      const parsed = parseTargetFeatureOption(next);
      if (parsed) {
        const { kept, hasPositive: foundPositive } = stripNegativeCrtStatic(parsed.value);
        if (foundPositive) hasPositive = true;
        if (kept.length > 0) {
          result.push(token, `${parsed.prefix}${kept.join(',')}`);
        }
      } else {
        result.push(token, next);
      }
      i += 1;
      continue;
    }

    if (token.startsWith('-C') && token.length > 2) {
      const parsed = parseTargetFeatureOption(token.slice(2));
      if (parsed) {
        const { kept, hasPositive: foundPositive } = stripNegativeCrtStatic(parsed.value);
        if (foundPositive) hasPositive = true;
        if (kept.length > 0) {
          result.push(`-C${parsed.prefix}${kept.join(',')}`);
        }
        continue;
      }
    }

    if (token.startsWith('--codegen=')) {
      const parsed = parseTargetFeatureOption(token.slice('--codegen='.length));
      if (parsed) {
        const { kept, hasPositive: foundPositive } = stripNegativeCrtStatic(parsed.value);
        if (foundPositive) hasPositive = true;
        if (kept.length > 0) {
          result.push(`--codegen=${parsed.prefix}${kept.join(',')}`);
        }
        continue;
      }
    }

    result.push(token);
  }

  if (!hasPositive) {
    result.push('-C', 'target-feature=+crt-static');
  }
  return result;
}

/**
 * Resolve Cargo's target directory for `clio-voice`. Relative `CARGO_TARGET_DIR`
 * values resolve against `engineDir` (Cargo's `cwd`), while absolute paths are
 * preserved as-is.
 */
export function resolveVoiceEngineTargetRoot(
  env = process.env,
  { caseInsensitive = process.platform === 'win32' } = {},
) {
  const configured = getEnvValue(env, 'CARGO_TARGET_DIR', caseInsensitive)?.trim();
  return configured ? resolve(engineDir, configured) : resolve(engineDir, 'target');
}

export function resolveVoiceEngineBuiltPath({
  target = null,
  debug = false,
  triple = null,
  env = process.env,
  caseInsensitive = process.platform === 'win32',
} = {}) {
  const cargoTarget =
    target || getEnvValue(env, 'CARGO_BUILD_TARGET', caseInsensitive)?.trim() || null;
  const effectiveTriple = triple || cargoTarget || detectHostTriple();
  const profileDir = debug ? 'debug' : 'release';
  const ext = effectiveTriple.includes('windows') ? '.exe' : '';
  const targetRoot = resolveVoiceEngineTargetRoot(env, { caseInsensitive });
  return cargoTarget
    ? resolve(targetRoot, cargoTarget, profileDir, `clio-voice${ext}`)
    : resolve(targetRoot, profileDir, `clio-voice${ext}`);
}

/**
 * Build the child Cargo environment for `clio-voice` without mutating `env`:
 * - Aligns relative `CARGO_TARGET_DIR` against `engineDir` (matching Cargo's cwd).
 * - On `windows-msvc`, ensures the highest-precedence active Cargo rustflags
 *   variable (`CARGO_ENCODED_RUSTFLAGS` > `RUSTFLAGS` >
 *   `CARGO_TARGET_<TRIPLE>_RUSTFLAGS` > `CARGO_BUILD_RUSTFLAGS`) enables
 *   `+crt-static` and strips any `-crt-static` without dropping other flags.
 */
export function prepareVoiceEngineEnv({
  env = process.env,
  triple,
  caseInsensitive = process.platform === 'win32',
} = {}) {
  const childEnv = { ...env };

  const targetDirKey = findEnvKey(childEnv, 'CARGO_TARGET_DIR', caseInsensitive);
  if (targetDirKey !== null) {
    const configured = childEnv[targetDirKey]?.trim();
    if (configured) {
      setEnvValue(childEnv, 'CARGO_TARGET_DIR', resolve(engineDir, configured), caseInsensitive);
    } else {
      delete childEnv[targetDirKey];
    }
  }

  if (triple && triple.includes('windows-msvc')) {
    const encodedKey = findEnvKey(childEnv, 'CARGO_ENCODED_RUSTFLAGS', caseInsensitive);
    if (encodedKey !== null && childEnv[encodedKey] !== undefined) {
      const raw = childEnv[encodedKey];
      const tokens = raw === '' ? [] : raw.split(CARGO_ENCODED_RUSTFLAGS_SEP);
      const updated = ensureCrtStaticFlags(tokens).join(CARGO_ENCODED_RUSTFLAGS_SEP);
      setEnvValue(childEnv, 'CARGO_ENCODED_RUSTFLAGS', updated, caseInsensitive);
      return childEnv;
    }

    const rustflagsKey = findEnvKey(childEnv, 'RUSTFLAGS', caseInsensitive);
    if (rustflagsKey !== null && childEnv[rustflagsKey] !== undefined) {
      const tokens = splitWhitespaceFlags(childEnv[rustflagsKey]);
      const updated = ensureCrtStaticFlags(tokens).join(' ');
      setEnvValue(childEnv, 'RUSTFLAGS', updated, caseInsensitive);
      return childEnv;
    }

    const targetEnvName = `CARGO_TARGET_${triple.toUpperCase().replace(/[-.]/g, '_')}_RUSTFLAGS`;
    const targetKey = findEnvKey(childEnv, targetEnvName, caseInsensitive);
    if (targetKey !== null && childEnv[targetKey] !== undefined) {
      const tokens = splitWhitespaceFlags(childEnv[targetKey]);
      const updated = ensureCrtStaticFlags(tokens).join(' ');
      setEnvValue(childEnv, targetEnvName, updated, caseInsensitive);
      return childEnv;
    }

    const buildKey = findEnvKey(childEnv, 'CARGO_BUILD_RUSTFLAGS', caseInsensitive);
    if (buildKey !== null && childEnv[buildKey] !== undefined) {
      const tokens = splitWhitespaceFlags(childEnv[buildKey]);
      const updated = ensureCrtStaticFlags(tokens).join(' ');
      setEnvValue(childEnv, 'CARGO_BUILD_RUSTFLAGS', updated, caseInsensitive);
      return childEnv;
    }

    setEnvValue(childEnv, 'RUSTFLAGS', '-C target-feature=+crt-static', caseInsensitive);
  }

  return childEnv;
}

export function buildVoiceEngine({
  target = null,
  debug = false,
  noDefaultFeatures = false,
  skipIfPresent = false,
  env = process.env,
} = {}) {
  const cargoTarget = target || getEnvValue(env, 'CARGO_BUILD_TARGET')?.trim() || null;
  const hostTriple = cargoTarget ? null : detectHostTriple();
  const triple = cargoTarget || hostTriple;
  const dest = stagedVoiceEnginePath(triple);

  if ((skipIfPresent || getEnvValue(env, 'CLIO_VOICE_SKIP_BUILD') === '1') && existsSync(dest)) {
    return dest;
  }

  const cargoArgs = ['build', '--manifest-path', resolve(engineDir, 'Cargo.toml')];
  if (!debug) cargoArgs.push('--release');
  if (target) cargoArgs.push('--target', target);
  if (noDefaultFeatures) cargoArgs.push('--no-default-features');

  const childEnv = prepareVoiceEngineEnv({ env, triple });

  const build = spawnSync('cargo', cargoArgs, {
    cwd: engineDir,
    env: childEnv,
    stdio: 'inherit',
  });
  if (build.error) throw build.error;
  if (build.status !== 0) {
    throw new Error(`cargo build for clio-voice failed with exit code ${build.status}`);
  }

  const built = resolveVoiceEngineBuiltPath({
    target,
    debug,
    triple,
    env: childEnv,
  });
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
