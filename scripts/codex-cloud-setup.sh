#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# FlowGuard Codex Cloud Setup Script
# ─────────────────────────────────────────────────────────────────────────────
#
# Installs FlowGuard governance runtime in a Codex cloud sandbox container.
# Designed to run as part of the Codex environment setup before task execution.
#
# Distribution model: FlowGuard is NOT published to the npm registry. The only
# supported install source is a versioned GitHub Release tarball named
# `flowguard-core-<version>.tgz`. See docs/distribution-model.md.
#
# Usage:
#   bash scripts/codex-cloud-setup.sh
#
# Environment variables:
#   FLOWGUARD_VERSION    Release tag to install (e.g. "1.2.0-rc.3"). Required
#                        unless FLOWGUARD_TARBALL is set. No "latest" channel
#                        is supported, since releases are versioned tarballs.
#   FLOWGUARD_TARBALL    Optional local path or HTTPS URL to a pre-staged
#                        tarball named `flowguard-core-<version>.tgz`. Requires
#                        matching checksum evidence and package version before
#                        any package code runs.
#   FLOWGUARD_CHECKSUMS  Optional local path or HTTPS URL to checksums.sha256.
#                        Required for an explicit tarball URL when no adjacent
#                        manifest is supplied; local tarballs default to a
#                        sibling checksums.sha256.
#   FLOWGUARD_REPO       GitHub repo (default: koeppben23/governed-runtime)
#   FLOWGUARD_DIR        Installation directory for the package
#                        (default: /usr/local/lib/flowguard)
#   FLOWGUARD_BIN        Binary symlink location (default: /usr/local/bin)
#   FLOWGUARD_SKIP_INSTALL_HOST=1
#                        Skip the post-extract `flowguard install` host wiring.
#                        Use this when only the MCP server binary is needed
#                        and the host config is mounted from outside.
#
# Requirements:
#   - Node.js ^22.19.0 or ^24.0.0 (pre-installed in Codex cloud containers)
#   - curl when downloading release or pre-staged URL artifacts
#   - Write access to FLOWGUARD_DIR and FLOWGUARD_BIN
#
# Every install path verifies the exact tarball against a strict SHA-256
# manifest before npm or FlowGuard executes package code. The same verified
# tarball is passed unchanged to `flowguard install --core-tarball`.
#
# Verification status: the local allow/deny contract and full setup flow are
# covered by repository tests. A live Codex Cloud sandbox run remains
# NOT_VERIFIED until executed and recorded there. Report issues against:
#   https://github.com/koeppben23/governed-runtime/issues
# ─────────────────────────────────────────────────────────────────────────────

set -euo pipefail

# ─── Configuration ────────────────────────────────────────────────────────────

FLOWGUARD_VERSION="${FLOWGUARD_VERSION:-}"
FLOWGUARD_TARBALL="${FLOWGUARD_TARBALL:-}"
FLOWGUARD_CHECKSUMS="${FLOWGUARD_CHECKSUMS:-}"
FLOWGUARD_REPO="${FLOWGUARD_REPO:-koeppben23/governed-runtime}"
FLOWGUARD_DIR="${FLOWGUARD_DIR:-/usr/local/lib/flowguard}"
FLOWGUARD_BIN="${FLOWGUARD_BIN:-/usr/local/bin}"
FLOWGUARD_SKIP_INSTALL_HOST="${FLOWGUARD_SKIP_INSTALL_HOST:-0}"

RESOLVED_TARBALL=""
RESOLVED_CHECKSUMS=""
TEMP_ARTIFACT_DIR=""

# Binaries shipped by @flowguard/core (see package.json "bin" field).
FLOWGUARD_BIN_NAMES=(
  "flowguard"
  "flowguard-mcp"
  "flowguard-hook-pre"
  "flowguard-hook-post"
  "flowguard-hook-session"
  "flowguard-hook-stop"
  "flowguard-hook-server"
)

# ─── Helpers ──────────────────────────────────────────────────────────────────

info() { echo "[FlowGuard Setup] $*"; }
warn() { echo "[FlowGuard Setup] WARN: $*" >&2; }
error() { echo "[FlowGuard Setup] ERROR: $*" >&2; exit 1; }

check_prereqs() {
  command -v node >/dev/null 2>&1 || error "Node.js not found. Codex cloud requires Node.js ^22.19.0 or ^24.0.0."
  command -v npm >/dev/null 2>&1 || error "npm not found. Required to install the verified FlowGuard tarball."

  local node_version node_major node_minor
  node_version=$(node --version | sed 's/^v//')
  if ! [[ "$node_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    error "Node.js ^22.19.0 or ^24.0.0 required (stable SemVer only, no prerelease or build suffix; found: v${node_version})"
  fi
  node_major=$(echo "$node_version" | cut -d. -f1)
  node_minor=$(echo "$node_version" | cut -d. -f2)
  case "$node_major" in
    22)
      [ "$node_minor" -ge 19 ] \
        || error "Node.js ^22.19.0 or ^24.0.0 required (found: v${node_version})"
      ;;
    24) ;;
    *) error "Node.js ^22.19.0 or ^24.0.0 required (found: v${node_version})" ;;
  esac
  info "Node.js $(node --version) detected"

  if [ -z "$FLOWGUARD_VERSION" ] && [ -z "$FLOWGUARD_TARBALL" ]; then
    error "FLOWGUARD_VERSION (e.g. 1.2.0-rc.3) or FLOWGUARD_TARBALL must be set."
  fi
  validate_source_reference "FLOWGUARD_TARBALL" "$FLOWGUARD_TARBALL"
  validate_source_reference "FLOWGUARD_CHECKSUMS" "$FLOWGUARD_CHECKSUMS"
  if [ -n "$FLOWGUARD_TARBALL" ]; then
    case "$FLOWGUARD_TARBALL" in
      https://*)
        command -v curl >/dev/null 2>&1 || error "curl not found. Required to download the artifact."
        ;;
    esac
    case "$FLOWGUARD_CHECKSUMS" in
      https://*)
        command -v curl >/dev/null 2>&1 || error "curl not found. Required to download the checksum manifest."
        ;;
    esac
  else
    command -v curl >/dev/null 2>&1 || error "curl not found. Required to download the release tarball."
  fi
}

validate_source_reference() {
  local label="$1"
  local value="$2"
  case "$value" in
    ''|https://*) return 0 ;;
    http://*) error "${label} must use HTTPS; insecure HTTP URLs are rejected." ;;
    *://*) error "${label} supports only HTTPS URLs or local paths (found: ${value})" ;;
  esac
}

# ─── Tarball Resolution and Integrity ──────────────────────────────────────────

verify_checksum() {
  local tarball="$1"
  local checksums="$2"
  node - "$tarball" "$checksums" "${FLOWGUARD_VERSION:-}" <<'NODE' || error "Artifact integrity verification failed; refusing installation."
const fs = require('node:fs');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const [tarball, checksums, expectedVersion] = process.argv.slice(2);
const targetName = tarball.replace(/\\/g, '/').split('/').pop();
const nameMatch = /^flowguard-core-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.tgz$/.exec(targetName);
if (!nameMatch) {
  console.error(`[FlowGuard Setup] Invalid FlowGuard artifact filename "${targetName}"; expected flowguard-core-<version>.tgz`);
  process.exit(1);
}
const filenameVersion = nameMatch[1];
if (expectedVersion && expectedVersion !== filenameVersion) {
  console.error(`[FlowGuard Setup] FLOWGUARD_VERSION "${expectedVersion}" does not match artifact filename version "${filenameVersion}"`);
  process.exit(1);
}
let lines;
try {
  lines = fs.readFileSync(checksums, 'utf8').split(/\r?\n/);
} catch (error) {
  console.error(`[FlowGuard Setup] No readable checksum manifest at ${checksums}`);
  process.exit(1);
}
let expected;
for (const raw of lines) {
  const line = raw.trim();
  if (line.length === 0) continue;
  const match = /^([0-9a-fA-F]{64})\s+\*?\s*(.+)$/.exec(line);
  if (!match) {
    console.error('[FlowGuard Setup] Malformed checksum manifest line; refusing installation.');
    process.exit(1);
  }
  const hash = match[1].toLowerCase();
  const file = match[2].replace(/\\/g, '/').split('/').pop();
  if (file !== targetName) continue;
  if (expected !== undefined) {
    console.error(`[FlowGuard Setup] Duplicate checksum entries for ${targetName}; refusing installation.`);
    process.exit(1);
  }
  expected = hash;
}
if (expected === undefined) {
  console.error(`[FlowGuard Setup] No checksum entry for ${targetName}; refusing installation.`);
  process.exit(1);
}
const bytes = fs.readFileSync(tarball);
const actual = crypto.createHash('sha256').update(bytes).digest('hex');
if (actual !== expected) {
  console.error(`[FlowGuard Setup] SHA-256 mismatch for ${targetName}: expected ${expected}, got ${actual}`);
  process.exit(1);
}
let archive;
try {
  archive = zlib.gunzipSync(bytes);
} catch {
  console.error(`[FlowGuard Setup] Artifact ${targetName} is not a readable gzip tar package; refusing installation.`);
  process.exit(1);
}
let packageVersion;
for (let offset = 0; offset + 512 <= archive.length; ) {
  const name = archive.subarray(offset, offset + 100).toString('utf8').replace(/\0.*$/, '');
  if (!name) {
    offset += 512;
    continue;
  }
  const sizeText = archive.subarray(offset + 124, offset + 136).toString('ascii').replace(/\0.*$/, '').trim();
  const size = Number.parseInt(sizeText || '0', 8);
  if (!Number.isFinite(size) || size < 0) {
    console.error(`[FlowGuard Setup] Malformed tar header in ${targetName}; refusing installation.`);
    process.exit(1);
  }
  if (name === 'package/package.json' || name === './package/package.json') {
    try {
      packageVersion = JSON.parse(archive.subarray(offset + 512, offset + 512 + size).toString('utf8')).version;
    } catch {
      console.error(`[FlowGuard Setup] Unreadable package metadata in ${targetName}; refusing installation.`);
      process.exit(1);
    }
    break;
  }
  offset += 512 + Math.ceil(size / 512) * 512;
}
if (typeof packageVersion !== 'string' || packageVersion.length === 0) {
  console.error(`[FlowGuard Setup] Artifact ${targetName} does not contain a readable package version; refusing installation.`);
  process.exit(1);
}
if (packageVersion !== filenameVersion) {
  console.error(`[FlowGuard Setup] Artifact package version "${packageVersion}" does not match filename version "${filenameVersion}"; refusing installation.`);
  process.exit(1);
}
if (expectedVersion && packageVersion !== expectedVersion) {
  console.error(`[FlowGuard Setup] Artifact package version "${packageVersion}" does not match FLOWGUARD_VERSION "${expectedVersion}"; refusing installation.`);
  process.exit(1);
}
console.log(`[FlowGuard Setup] Checksum verified (${actual.slice(0, 12)}...)`);
NODE
}

resolve_artifacts() {
  local asset checksums_source

  if [ -n "$FLOWGUARD_TARBALL" ]; then
    case "$FLOWGUARD_TARBALL" in
      https://*)
        TEMP_ARTIFACT_DIR=$(mktemp -d "${TMPDIR:-/tmp}/flowguard-setup.XXXXXX")
        asset="${FLOWGUARD_TARBALL##*/}"
        asset="${asset%%\?*}"
        [ -n "$asset" ] || error "Cannot determine artifact filename from FLOWGUARD_TARBALL"
        info "Downloading pre-staged tarball from ${FLOWGUARD_TARBALL}..."
        curl -sSfL "$FLOWGUARD_TARBALL" -o "${TEMP_ARTIFACT_DIR}/${asset}" \
          || error "Failed to download ${FLOWGUARD_TARBALL}"
        RESOLVED_TARBALL="${TEMP_ARTIFACT_DIR}/${asset}"
        if [ -n "$FLOWGUARD_CHECKSUMS" ]; then
          case "$FLOWGUARD_CHECKSUMS" in
            https://*)
              RESOLVED_CHECKSUMS="${TEMP_ARTIFACT_DIR}/checksums.sha256"
              curl -sSfL "$FLOWGUARD_CHECKSUMS" -o "$RESOLVED_CHECKSUMS" \
                || error "Failed to download checksum manifest ${FLOWGUARD_CHECKSUMS}"
              ;;
            *)
              [ -f "$FLOWGUARD_CHECKSUMS" ] || error "FLOWGUARD_CHECKSUMS='${FLOWGUARD_CHECKSUMS}' does not exist"
              RESOLVED_CHECKSUMS=$(node -p 'require("node:path").resolve(process.argv[1])' "$FLOWGUARD_CHECKSUMS")
              ;;
          esac
        else
          RESOLVED_CHECKSUMS="${TEMP_ARTIFACT_DIR}/checksums.sha256"
          checksums_source="${FLOWGUARD_TARBALL%/*}/checksums.sha256"
          curl -sSfL "$checksums_source" -o "$RESOLVED_CHECKSUMS" \
            || error "checksums.sha256 is required for ${FLOWGUARD_TARBALL} (or set FLOWGUARD_CHECKSUMS)"
        fi
        ;;
      *)
        [ -f "$FLOWGUARD_TARBALL" ] \
          || error "FLOWGUARD_TARBALL='${FLOWGUARD_TARBALL}' does not exist"
        RESOLVED_TARBALL=$(node -p 'require("node:path").resolve(process.argv[1])' "$FLOWGUARD_TARBALL")
        if [ -n "$FLOWGUARD_CHECKSUMS" ]; then
          case "$FLOWGUARD_CHECKSUMS" in
            https://*)
              TEMP_ARTIFACT_DIR=$(mktemp -d "${TMPDIR:-/tmp}/flowguard-setup.XXXXXX")
              RESOLVED_CHECKSUMS="${TEMP_ARTIFACT_DIR}/checksums.sha256"
              command -v curl >/dev/null 2>&1 || error "curl not found. Required to download FLOWGUARD_CHECKSUMS."
              curl -sSfL "$FLOWGUARD_CHECKSUMS" -o "$RESOLVED_CHECKSUMS" \
                || error "Failed to download checksum manifest ${FLOWGUARD_CHECKSUMS}"
              ;;
            *)
              [ -f "$FLOWGUARD_CHECKSUMS" ] || error "FLOWGUARD_CHECKSUMS='${FLOWGUARD_CHECKSUMS}' does not exist"
              RESOLVED_CHECKSUMS=$(node -p 'require("node:path").resolve(process.argv[1])' "$FLOWGUARD_CHECKSUMS")
              ;;
          esac
        else
          RESOLVED_CHECKSUMS="$(dirname "$RESOLVED_TARBALL")/checksums.sha256"
          [ -f "$RESOLVED_CHECKSUMS" ] \
            || error "Missing checksum manifest next to ${RESOLVED_TARBALL}; provide FLOWGUARD_CHECKSUMS"
        fi
        ;;
    esac
  else
    TEMP_ARTIFACT_DIR=$(mktemp -d "${TMPDIR:-/tmp}/flowguard-setup.XXXXXX")
    asset="flowguard-core-${FLOWGUARD_VERSION}.tgz"
    local base_url="https://github.com/${FLOWGUARD_REPO}/releases/download/v${FLOWGUARD_VERSION}"
    info "Downloading ${asset} from ${base_url}/${asset}..."
    curl -sSfL "${base_url}/${asset}" -o "${TEMP_ARTIFACT_DIR}/${asset}" \
      || error "Failed to download release asset ${asset}. Check FLOWGUARD_VERSION and FLOWGUARD_REPO."
    RESOLVED_TARBALL="${TEMP_ARTIFACT_DIR}/${asset}"
    RESOLVED_CHECKSUMS="${TEMP_ARTIFACT_DIR}/checksums.sha256"
    curl -sSfL "${base_url}/checksums.sha256" -o "$RESOLVED_CHECKSUMS" \
      || error "Failed to download checksums.sha256; no artifact was executed."
  fi

  verify_checksum "$RESOLVED_TARBALL" "$RESOLVED_CHECKSUMS"
}

cleanup() {
  if [ -n "$TEMP_ARTIFACT_DIR" ] && [ -d "$TEMP_ARTIFACT_DIR" ]; then
    rm -rf "$TEMP_ARTIFACT_DIR"
  fi
}

# ─── Installation ─────────────────────────────────────────────────────────────

install_flowguard() {
  info "Installing FlowGuard core into ${FLOWGUARD_DIR}..."
  mkdir -p "${FLOWGUARD_DIR}"

  # Install the verified tarball as a local node_modules dependency. This
  # populates ${FLOWGUARD_DIR}/node_modules/@flowguard/core and the bin shims.
  ( cd "${FLOWGUARD_DIR}" && npm install --silent --no-save --omit=dev "$RESOLVED_TARBALL" )

  info "FlowGuard core installed into ${FLOWGUARD_DIR}/node_modules/@flowguard/core"
}

# ─── Symlinks ─────────────────────────────────────────────────────────────────

create_symlinks() {
  info "Linking FlowGuard binaries into ${FLOWGUARD_BIN}..."
  mkdir -p "${FLOWGUARD_BIN}"

  local pkg_bin="${FLOWGUARD_DIR}/node_modules/.bin"
  [ -d "$pkg_bin" ] || error "Expected bin directory ${pkg_bin} not found after install."

  local linked=0
  for name in "${FLOWGUARD_BIN_NAMES[@]}"; do
    local src="${pkg_bin}/${name}"
    if [ ! -e "$src" ]; then
      warn "Binary ${name} not present in ${pkg_bin} — skipping"
      continue
    fi
    ln -sf "$src" "${FLOWGUARD_BIN}/${name}"
    info "  ${FLOWGUARD_BIN}/${name} -> ${src}"
    linked=$((linked + 1))
  done

  [ "$linked" -gt 0 ] || error "No FlowGuard binaries linked. Installation looks broken."
}

# ─── Host Wiring (flowguard install) ──────────────────────────────────────────

run_flowguard_install() {
  if [ "${FLOWGUARD_SKIP_INSTALL_HOST}" = "1" ]; then
    info "FLOWGUARD_SKIP_INSTALL_HOST=1 — skipping host wiring."
    return
  fi

  info "Running 'flowguard install' for host integration..."

  local flowguard_bin="${FLOWGUARD_BIN}/flowguard"
  [ -x "$flowguard_bin" ] || error "flowguard CLI not executable at ${flowguard_bin}"

  # Pass the exact verified versioned tarball and manifest to the real
  # installer. No repackaging is allowed: verification must bind to the bytes
  # that the installer copies and records.
  "$flowguard_bin" install \
    --host codex \
    --install-scope global \
    --core-tarball "$RESOLVED_TARBALL" \
    --checksums-file "$RESOLVED_CHECKSUMS" \
    --force \
    || error "'flowguard install' failed. See output above for the fail-closed reason."
}

# ─── MCP Configuration ────────────────────────────────────────────────────────

# `flowguard install --host codex` writes the host MCP config. We only fall
# back to a minimal .codex/mcp.json here when the installer was skipped, so
# operators can still wire MCP manually for the workspace they invoked the
# script from.
configure_mcp_fallback() {
  if [ "${FLOWGUARD_SKIP_INSTALL_HOST}" != "1" ]; then
    return
  fi

  info "Writing minimal .codex/mcp.json fallback in ${PWD}/.codex/..."
  local mcp_dir="${PWD}/.codex"
  local mcp_config="${mcp_dir}/mcp.json"

  mkdir -p "$mcp_dir"

  if [ -f "$mcp_config" ] && grep -q "flowguard" "$mcp_config" 2>/dev/null; then
    info "MCP config already contains FlowGuard — skipping"
    return
  fi

  cat > "$mcp_config" <<'MCPEOF'
{
  "mcpServers": {
    "flowguard": {
      "command": "flowguard-mcp",
      "args": [],
      "env": {}
    }
  }
}
MCPEOF

  info "MCP fallback written to ${mcp_config}"
}

# ─── Verification ─────────────────────────────────────────────────────────────

verify_installation() {
  info "Verifying installation..."

  local missing=0
  for name in "${FLOWGUARD_BIN_NAMES[@]}"; do
    if command -v "$name" >/dev/null 2>&1; then
      info "  ${name}: OK ($(command -v "$name"))"
    elif [ -x "${FLOWGUARD_BIN}/${name}" ]; then
      info "  ${name}: OK (${FLOWGUARD_BIN}/${name})"
    else
      warn "  ${name}: NOT FOUND"
      missing=$((missing + 1))
    fi
  done

  [ "$missing" -eq 0 ] || error "Installation incomplete: ${missing} expected binaries missing."

  if [ "${FLOWGUARD_SKIP_INSTALL_HOST}" != "1" ]; then
    info "Running 'flowguard doctor --host codex --install-scope global'..."
    "${FLOWGUARD_BIN}/flowguard" doctor --host codex --install-scope global \
      || error "'flowguard doctor' reported installation/configuration failures."
  fi

  info "Installation verified."
}

# ─── Main ─────────────────────────────────────────────────────────────────────

main() {
  trap cleanup EXIT

  info "=== FlowGuard Codex Cloud Setup ==="
  info "Version: ${FLOWGUARD_VERSION:-<from FLOWGUARD_TARBALL>}"
  info "Repo:    ${FLOWGUARD_REPO}"
  info "Dir:     ${FLOWGUARD_DIR}"
  info "Bin:     ${FLOWGUARD_BIN}"
  info ""

  check_prereqs
  resolve_artifacts
  install_flowguard
  create_symlinks
  run_flowguard_install
  configure_mcp_fallback
  verify_installation

  info ""
  info "=== Setup complete ==="
  info "FlowGuard governance is ready for Codex cloud tasks."
}

main "$@"
