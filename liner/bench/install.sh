#!/bin/sh
# Tries install.sh on the packed program in dist/, as if that were a release. Run package.sh first.
set -eu
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
version=$(./liner-code --version | cut -d' ' -f4)
releases="$work/releases/download/v$version"
mkdir -p "$releases"
cp "dist/liner-code-cli-$version-"* "$releases/"

try() { env HOME="$work/a home" LINER_CODE_RELEASES="file://$work/releases" LINER_CODE_VERSION="$version" "$@" sh ../install.sh >"$work/out" 2>&1; }
expect() { grep -q "$1" "$work/out" || { echo "FAIL $2"; cat "$work/out"; exit 1; }; echo "ok   $2"; }

try
expect "Run this once" "a new install says how to find the program"
[ "$("$work/a home/.local/bin/liner-code" --version)" = "Liner Code Cli $version" ]
try PATH="$work/a home/.local/bin:$PATH"
expect "Start it in your project" "an update"
try LINER_CODE_INSTALL_DIR="$work/other" LINER_CODE_VERSION="v$version"
[ -x "$work/other/liner-code" ]
echo "ok   another folder"
if try LINER_CODE_VERSION=0.0.0; then echo "FAIL installed a version that is not there"; exit 1; fi
expect "could not download" "a version that is not there"
for file in "$releases"/*.tar.gz; do echo damage >>"$file"; done
if try LINER_CODE_INSTALL_DIR="$work/damaged"; then echo "FAIL installed a damaged download"; exit 1; fi
expect "nothing was installed" "a damaged download"
[ ! -e "$work/damaged" ]
[ "$(ls -A "$work/a home/.local/bin")" = liner-code ]
echo PASS
