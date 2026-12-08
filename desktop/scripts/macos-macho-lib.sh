# Shared helpers for the macOS signing scripts. Source this file; do not run
# it. Written for the bash 3.2 that ships with macOS (no mapfile, no
# associative arrays).

macho_lib_error() { printf '[macos-macho-lib] error: %s\n' "$*" >&2; }

# Lowercase hex of <count> bytes of "$1" from byte <offset>, without spaces.
macho_hex() {
  LC_ALL=C od -A n -t x1 -j "$2" -N "$3" <"$1" | tr -d ' \n'
}

# Header bytes decide what a file is. `file` descriptions are free text that
# quotes the scanned files themselves (a font's copyright line, for example);
# that text is not valid in the runner's UTF-8 locale and made awk abort the
# whole scan. Print "exec", "lib" or nothing (object files, core dumps and
# dSYM companions, which codesign cannot sign and notarization ignores).
macho_kind() {
  local path="$1" hex nfat offset filetype
  hex="$(macho_hex "$path" 0 24)" || { macho_lib_error "cannot read $path"; return 1; }
  case "${hex:0:8}" in
    cafebabe|cafebabf)
      [ "${#hex}" -eq 48 ] || { macho_lib_error "truncated universal header: $path"; return 1; }
      nfat=$((16#${hex:8:8}))
      # Java class files share 0xcafebabe; their version fills this field.
      if [ "$nfat" -lt 1 ] || [ "$nfat" -ge 20 ]; then
        macho_lib_error "not a universal Mach-O ($nfat architectures): $path"
        return 1
      fi
      if [ "${hex:0:8}" = cafebabe ]; then
        offset=$((16#${hex:32:8}))
      else
        offset=$((16#${hex:32:16}))
      fi
      hex="$(macho_hex "$path" "$offset" 16)" || { macho_lib_error "cannot read $path"; return 1; }
      ;;
  esac
  [ "${#hex}" -ge 32 ] || { macho_lib_error "truncated Mach-O header: $path"; return 1; }
  case "${hex:0:8}" in
    feedface|feedfacf) filetype=$((16#${hex:24:8})) ;;
    cefaedfe|cffaedfe) filetype=$((16#${hex:30:2}${hex:28:2}${hex:26:2}${hex:24:2})) ;;
    *) macho_lib_error "no Mach-O header (${hex:0:8}): $path"; return 1 ;;
  esac
  case "$filetype" in
    2|5) printf 'exec\n' ;;  # MH_EXECUTE, MH_PRELOAD
    1|4|10) ;;               # MH_OBJECT, MH_CORE, MH_DSYM
    *) printf 'lib\n' ;;     # dylibs, bundles (Python extension modules), ...
  esac
}

# True when "$1" (a Mach-O file) is universal.
macho_is_universal() {
  local hex
  hex="$(macho_hex "$1" 0 4)" || { macho_lib_error "cannot read $1"; return 2; }
  case "$hex" in
    cafebabe|cafebabf) return 0 ;;
    *) return 1 ;;
  esac
}

# Print "<kind>\t<path>" for every Mach-O file below "$1" (kinds as
# macho_kind). `file` only nominates candidates by MIME type, in the C locale;
# their header bytes then confirm and classify them. A failed scan stops with
# its own message instead of leaving a partial list.
macho_list() {
  local root="$1" scan status=0 path kind
  scan="$(mktemp "${TMPDIR:-/tmp}/macho-scan.XXXXXX")" || { macho_lib_error "mktemp failed"; return 1; }
  (
    set -o pipefail
    find "$root" -type f -print0 | LC_ALL=C xargs -0 file -N -F $'\t' --mime-type
  ) >"$scan" || status=$?
  if [ "$status" -ne 0 ]; then
    rm -f "$scan"
    macho_lib_error "scanning $root with file failed (exit $status)"
    return 1
  fi
  # Universal binaries may add one "(for architecture ...)" line per slice.
  LC_ALL=C awk -F'\t' '
      {
        path = $1; sub(/ \(for architecture [^)]*\):?$/, "", path)
        type = $2; sub(/^ +/, "", type)
      }
      type == "application/x-mach-binary" { print path }' "$scan" \
    | LC_ALL=C sort -u >"$scan.paths" || status=$?
  rm -f "$scan"
  if [ "$status" -ne 0 ]; then
    rm -f "$scan.paths"
    macho_lib_error "reading the file scan of $root failed (exit $status)"
    return 1
  fi
  while IFS= read -r path; do
    if ! kind="$(macho_kind "$path")"; then
      rm -f "$scan.paths"
      return 1
    fi
    if [ -n "$kind" ]; then
      printf '%s\t%s\n' "$kind" "$path"
    fi
  done <"$scan.paths"
  rm -f "$scan.paths"
}

# Nested code bundles (.app/.framework/.xpc/.bundle directories) below "$1",
# deepest first, so each is sealed only after everything inside it.
nested_bundle_list() {
  local root="$1"
  find "$root" -type d \( -name '*.app' -o -name '*.framework' -o -name '*.xpc' -o -name '*.bundle' \) -print \
    | LC_ALL=C awk -F/ '{ print NF "\t" $0 }' \
    | LC_ALL=C sort -t$'\t' -k1,1nr \
    | cut -f2-
}

# Signature flags line ("flags=0x10000(runtime)") for one file, or empty.
codesign_flags() {
  codesign -dv --verbose=2 "$1" 2>&1 | sed -n 's/^CodeDirectory .*flags=\(0x[0-9a-f]*([^)]*)\).*/\1/p'
}
