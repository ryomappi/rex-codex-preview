#!/bin/bash
set -eu
cd "$(dirname "$0")"
case "${1:-}" in
  -h|--help)
    echo "Usage: ./install.sh [--uninstall]"
    exit 0 ;;
  ''|--uninstall) ;;
  *) echo "Usage: ./install.sh [--uninstall]" >&2; exit 2 ;;
esac
if [[ "$(uname -s)" != Darwin ]]; then
  echo "Rex Codex Preview requires macOS." >&2
  exit 1
fi
if ! command -v node >/dev/null || ! node -e 'process.exit(+ (parseInt(process.versions.node) < 24))'; then
  echo "Install Node.js 24 or later with npm (brew install node), then retry." >&2
  exit 1
fi
if ! command -v rex >/dev/null; then
  echo "Install Rex and enable the rex CLI on your PATH, then retry." >&2
  exit 1
fi
if [[ "${1:-}" != --uninstall ]]; then
  command -v npm >/dev/null || { echo "Install npm with Node.js." >&2; exit 1; }
  xcrun --find swiftc >/dev/null 2>&1 || {
    echo "Install the Apple Command Line Tools with xcode-select --install, then retry." >&2
    exit 1
  }
fi
exec node scripts/setup.ts "$@"
