#!/bin/sh
# Builds Liner Code Cli for this computer's system and packs it into dist/, with the licences of everything inside it.
set -eu
cd "$(dirname "$0")"
case "$(uname -sm)" in
"Darwin arm64") system=macos-arm64 ;;
"Linux x86_64") system=linux-x64 ;;
# Git's shell on Windows.
MINGW64_NT-*x86_64 | MSYS_NT-*x86_64) system=windows-x64 ;;
*) echo "package.sh: Liner Code Cli is packed on Apple Silicon Macs, x86-64 Linux and x86-64 Windows only" >&2; exit 1 ;;
esac

# Without BLOOD_CPU, Blood builds for processors with AVX2 only. Built for size, the program is a seventh smaller and takes
# half a megabyte less memory, and it is as quick: nearly all of its time is waiting.
program=liner-code
if [ "$system" = windows-x64 ]; then
	program=liner-code.exe
	# Blood unpacks its HTTPS library, a zip, with the first tar it finds. Git's shell puts its own first, which can't read one.
	(PATH="$(cygpath -u "$SYSTEMROOT")/System32:$PATH" BLOOD_CPU=generic blood build --opt s -o "$program")
else
	BLOOD_CPU=generic blood build --opt s -o "$program"
fi
version=$("./$program" --version | cut -d' ' -f4)
name="liner-code-cli-$version-$system"
mkdir -p dist
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/$name/licenses"
cp "$program" README.md ../LICENSE "$stage/$name/"

# Blood's runtime and its HTTPS library are part of the program.
if [ "$system" = windows-x64 ]; then
	toolchain=$(cygpath -u "$LOCALAPPDATA")/Programs/Blood
	cache=$(cygpath -u "$LOCALAPPDATA")/blood/cache
else
	toolchain="$HOME/.blood/toolchains/v$(blood --version | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -n 1)"
	cache="$HOME/.cache/blood"
fi
cp "$toolchain/LICENSE" "$stage/$name/licenses/LICENSE.blood"
cp "$toolchain/THIRD-PARTY-NOTICES.md" "$stage/$name/licenses/NOTICES.blood.md"
found=no
for folder in "$cache"/v1/pkgs/native/*/licenses; do
	[ -d "$folder" ] || continue
	cp "$folder"/* "$stage/$name/licenses/"
	found=yes
done
[ "$found" = yes ] || { echo "package.sh: could not find the licences of the HTTPS library" >&2; exit 1; }

if [ "$system" = windows-x64 ]; then
	# Windows opens a zip without other programs. Its own tar, unlike Git's, can make one.
	archive="$name.zip"
	"$(cygpath -u "$SYSTEMROOT")/System32/tar.exe" -a -c -f "$(cygpath -w "$PWD/dist/$archive")" -C "$(cygpath -w "$stage")" "$name"
else
	archive="$name.tar.gz"
	tar -czf "dist/$archive" -C "$stage" "$name"
fi
# On Windows, sha256sum puts a star before the name. Two spaces, as elsewhere, let one check read the files of all systems.
(cd dist && if command -v sha256sum >/dev/null; then sha256sum "$archive"; else shasum -a 256 "$archive"; fi | sed 's/ \*/  /' >"$archive.sha256")
echo "dist/$archive"
