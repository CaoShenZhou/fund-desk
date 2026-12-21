#!/bin/sh
architecture=$(uname -m)
case "$architecture" in
    x86_64) goarch=amd64 ;;
    aarch64|arm64) goarch=arm64 ;;
    *) printf 'Unsupported Linux architecture: %s\n' "$architecture" >&2; exit 1 ;;
esac
base=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd -P) || exit 1
mode=$1
shift
exec "$base/bin/fund-desk-$goarch" "$mode" "$base" "$@"
