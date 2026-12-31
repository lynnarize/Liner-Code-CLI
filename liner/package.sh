#!/bin/sh
# Builds Liner Code Cli for this computer's system and packs it into dist/, with the licences of everything inside it.
set -eu
cd "$(dirname "$0")"
case "$(uname -sm)" in
"Darwin arm64") system=macos-arm64 ;;
"Linux x86_64") system=linux-x64 ;;
*) echo "package.sh: Liner Code Cli is packed on Apple Silicon Macs and x86-64 Linux only" >&2; exit 1 ;;
esac

# Without this, Blood builds for processors with AVX2 only.
BLOOD_CPU=generic blood build -o liner-code
version=$(./liner-code --version | cut -d' ' -f4)
name="liner-code-cli-$version-$system"
mkdir -p dist
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/$name/licenses"
cp liner-code README.md ../LICENSE "$stage/$name/"

# Blood's runtime and its HTTPS library are part of the program.
toolchain="$HOME/.blood/toolchains/v$(blood --version | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -n 1)"
cp "$toolchain/LICENSE" "$stage/$name/licenses/LICENSE.blood"
cp "$toolchain/THIRD-PARTY-NOTICES.md" "$stage/$name/licenses/NOTICES.blood.md"
found=no
for folder in "$HOME"/.cache/blood/v1/pkgs/native/*/licenses; do
	[ -d "$folder" ] || continue
	cp "$folder"/* "$stage/$name/licenses/"
	found=yes
done
[ "$found" = yes ] || { echo "package.sh: could not find the licences of the HTTPS library" >&2; exit 1; }

tar -czf "dist/$name.tar.gz" -C "$stage" "$name"
(cd dist && if command -v sha256sum >/dev/null; then sha256sum "$name.tar.gz"; else shasum -a 256 "$name.tar.gz"; fi >"$name.tar.gz.sha256")
echo "dist/$name.tar.gz"
