#requires -Version 5.1
<#
.SYNOPSIS
  Pair a development Windows setup with the runtime built from one exact
  clio-agent commit.

.DESCRIPTION
  A release setup is paired by construction: clio-agent's clio-bundles.yml
  builds the runtime from the released tree and versions the app from the same
  tag. A gact-tui development build has no such link, so a copied pack manifest
  let a 0.9.8 shell install whatever released runtime it pointed at.

  This script makes the development pair explicit and repeatable:
    1. resolve the clio-agent ref (default develop) to its full commit;
    2. build that tree's documents helper, which its wheel carries, and its
       runtime with its own install/build-gact-runtime.ps1, and
       pack it with its own install/pack-gact-runtime.ps1 (reused per commit);
    3. write src-tauri/gact-runtime.pack.json naming that commit and version;
    4. write src-tauri/target/paired-runtime/tauri.paired.conf.json, the overlay
       that versions the app from that runtime as a release does and, unless
       -AssetUrl is given, makes the setup carry the archive.

  `pnpm --filter @clio/desktop tauri:build:bundled:windows-pack` runs it before
  every build.

.PARAMETER Ref
  clio-agent branch, tag or commit. Defaults to $env:CLIO_AGENT_REF or develop.

.PARAMETER Source
  A local clio-agent checkout to build from instead of fetching -Ref. Its HEAD
  commit is used; uncommitted changes are refused because they would not be
  part of the recorded commit. Defaults to $env:CLIO_AGENT_SOURCE.

.PARAMETER AssetUrl
  Leave the archive out of the setup and have it download the archive from this
  URL, as a release setup does. Defaults to $env:CLIO_RUNTIME_ASSET_URL.

.PARAMETER WorkRoot
  Where the fetched repository and each commit's archive and manifest are kept.
  The runtime itself is built in a short folder under TEMP and then deleted.
#>
[CmdletBinding()]
param(
  [string] $Ref = $(if ($env:CLIO_AGENT_REF) { $env:CLIO_AGENT_REF } else { 'develop' }),
  [string] $Repository = 'https://github.com/iowarp/clio-agent.git',
  [string] $Source = $env:CLIO_AGENT_SOURCE,
  [string] $AssetUrl = $env:CLIO_RUNTIME_ASSET_URL,
  [string] $WorkRoot = '',
  [switch] $Rebuild
)

$ErrorActionPreference = 'Stop'
$tauriDir = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\src-tauri'))
if (-not $WorkRoot) { $WorkRoot = Join-Path $tauriDir 'target\paired-runtime' }
$WorkRoot = [System.IO.Path]::GetFullPath($WorkRoot)
New-Item -ItemType Directory -Path $WorkRoot -Force | Out-Null

function Invoke-Git {
  param([string[]] $Arguments)
  $output = & git @Arguments
  if ($LASTEXITCODE -ne 0) { throw "pair-dev-runtime: git $($Arguments -join ' ') exited $LASTEXITCODE" }
  return $output
}

function Invoke-Script {
  param([string] $Path, [string[]] $Arguments)
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $Path @Arguments
  if ($LASTEXITCODE -ne 0) { throw "pair-dev-runtime: $Path exited $LASTEXITCODE" }
}

# 1. The commit.
if ($Source) {
  $Source = (Resolve-Path -LiteralPath $Source).Path
  if (Invoke-Git @('-C', $Source, 'status', '--porcelain', '--untracked-files=no')) {
    throw "pair-dev-runtime: $Source has uncommitted changes; commit them so the runtime matches a recorded commit"
  }
  $repoArgs = @('-C', $Source)
  $commit = (Invoke-Git @('-C', $Source, 'rev-parse', 'HEAD')).Trim()
} else {
  $repo = Join-Path $WorkRoot 'repo.git'
  if (-not (Test-Path -LiteralPath $repo)) { Invoke-Git @('init', '--bare', '--quiet', $repo) | Out-Null }
  # A bare repository is named with --git-dir: git refuses an implicit one under safe.bareRepository=explicit.
  $repoArgs = @('--git-dir', $repo)
  Invoke-Git ($repoArgs + @('fetch', '--quiet', '--depth', '1', $Repository, $Ref)) | Out-Null
  $commit = (Invoke-Git ($repoArgs + @('rev-parse', 'FETCH_HEAD'))).Trim()
}
Write-Host "[pair-dev-runtime] clio-agent $Ref is $commit"

# 2. The runtime and archive, built once per commit. The build runs in a short
# temporary folder, as CI's RUNNER_TEMP does: the runtime's deepest files would
# pass Windows' 260-character limit under a checkout's target directory when
# long paths are off. Only the archive, its manifest and the version are kept.
$pairDir = Join-Path $WorkRoot $commit
$archive = Join-Path $pairDir 'gact-runtime.tar.zst'
$packed = Join-Path $pairDir 'gact-runtime.pack.json'
$versionFile = Join-Path $pairDir 'version.txt'
if ($Rebuild -or -not (Test-Path -LiteralPath $packed) -or -not (Test-Path -LiteralPath $archive) -or
    -not (Test-Path -LiteralPath $versionFile)) {
  if (Test-Path -LiteralPath $pairDir) { Remove-Item -LiteralPath $pairDir -Recurse -Force }
  New-Item -ItemType Directory -Path $pairDir -Force | Out-Null
  $staging = Join-Path ([System.IO.Path]::GetTempPath()) "clio-pair-$($commit.Substring(0, 12))"
  if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
  $tree = Join-Path $staging 'src'
  $runtime = Join-Path $staging 'gact-runtime'
  New-Item -ItemType Directory -Path $tree -Force | Out-Null
  try {
    $treeTar = Join-Path $staging 'src.tar'
    # The committed bytes, whatever line endings Git gives checkouts: the helper's patches need them.
    Invoke-Git ($repoArgs + @('-c', 'core.autocrlf=false', 'archive', '--format=tar', '-o', $treeTar, $commit)) | Out-Null
    & tar.exe -xf $treeTar -C $tree
    if ($LASTEXITCODE -ne 0) { throw "pair-dev-runtime: tar.exe exited $LASTEXITCODE" }
    Remove-Item -LiteralPath $treeTar -Force

    $versionLine = Select-String -LiteralPath (Join-Path $tree 'pyproject.toml') -Pattern '^version\s*=\s*"([^"]+)"' |
      Select-Object -First 1
    if (-not $versionLine) { throw 'pair-dev-runtime: pyproject.toml has no version' }

    # The wheel carries the documents helper, a build that Git does not have.
    $helper = Join-Path $tree 'tools\document-helper'
    if (Test-Path -LiteralPath $helper) {
      Push-Location $helper
      try {
        & npm.cmd ci --ignore-scripts
        if ($LASTEXITCODE -ne 0) { throw "pair-dev-runtime: npm ci for the documents helper exited $LASTEXITCODE" }
        & node.exe build.mjs
        if ($LASTEXITCODE -ne 0) { throw "pair-dev-runtime: building the documents helper exited $LASTEXITCODE" }
      } finally {
        Pop-Location
      }
    }

    Invoke-Script (Join-Path $tree 'install\build-gact-runtime.ps1') @('-Out', $runtime, '-Source', $tree)
    Invoke-Script (Join-Path $tree 'install\pack-gact-runtime.ps1') @(
      '-Runtime', $runtime, '-Archive', $archive, '-Manifest', $packed
    )
    Set-Content -LiteralPath $versionFile -Value $versionLine.Matches[0].Groups[1].Value -Encoding ascii
  } finally {
    # The expanded runtime is ~2 GB; the archive is what the setup needs.
    Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
  }
} else {
  Write-Host "[pair-dev-runtime] reusing the runtime already built for $commit"
}
$version = (Get-Content -LiteralPath $versionFile -Raw).Trim()

# 3. The manifest the setup installs from.
$pack = Get-Content -LiteralPath $packed -Raw | ConvertFrom-Json
$manifest = [ordered]@{
  schema = $pack.schema
  archive = $pack.archive
  sha256 = $pack.sha256
  runtime_files = $pack.runtime_files
  runtime_bytes = $pack.runtime_bytes
  archive_bytes = $pack.archive_bytes
  version = $version
  source_commit = $commit
}
$carried = Join-Path $tauriDir 'gact-runtime.tar.zst'
Remove-Item -LiteralPath $carried -Force -ErrorAction SilentlyContinue
if ($AssetUrl) {
  $manifest.asset = [System.IO.Path]::GetFileName(([uri] $AssetUrl).AbsolutePath)
  $manifest.url = $AssetUrl
  $resources = @('gact-runtime.pack.json')
} else {
  # A hard link keeps the 450 MB archive from being copied on every build.
  try {
    New-Item -ItemType HardLink -Path $carried -Target $archive -ErrorAction Stop | Out-Null
  } catch {
    Copy-Item -LiteralPath $archive -Destination $carried
  }
  $resources = @('gact-runtime.pack.json', 'gact-runtime.tar.zst')
}
[System.IO.File]::WriteAllText(
  (Join-Path $tauriDir 'gact-runtime.pack.json'),
  (($manifest | ConvertTo-Json -Compress) + "`n"),
  [System.Text.UTF8Encoding]::new($false)
)

# 4. The app version follows the runtime, as clio-bundles.yml stamps it from the
# release tag: X.Y.Z.N builds as SemVer X.Y.Z+N, vX.Y.Z-beta.N as X.Y.Z-N.
if ($version -match '^(\d+\.\d+\.\d+)\.(\d+)$') {
  $appVersion = "$($Matches[1])+$($Matches[2])"
} elseif ($version -match '^(\d+\.\d+\.\d+)-beta\.(\d+)(?:\.(\d+))?$') {
  $appVersion = "$($Matches[1])-$($Matches[2])"
  if ($Matches[3]) { $appVersion += "+$($Matches[3])" }
} elseif ($version -match '^\d+\.\d+\.\d+$') {
  $appVersion = $version
} else {
  throw "pair-dev-runtime: unsupported clio-agent version $version"
}
$overlay = [ordered]@{ version = $appVersion; bundle = [ordered]@{ resources = $resources } }
[System.IO.File]::WriteAllText(
  (Join-Path $WorkRoot 'tauri.paired.conf.json'),
  (($overlay | ConvertTo-Json -Depth 4) + "`n"),
  [System.Text.UTF8Encoding]::new($false)
)

$delivery = if ($AssetUrl) { "downloaded from $AssetUrl" } else { 'carried in the setup' }
Write-Host "[pair-dev-runtime] app $appVersion with runtime $version ($commit), $delivery"
