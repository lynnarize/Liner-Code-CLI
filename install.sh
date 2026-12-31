#!/bin/sh
# Installs Liner Code Cli, or updates it:
#
#   curl -fsSL https://raw.githubusercontent.com/lynnarize/Liner-Code-CLI/main/install.sh | sh
#
# It puts one program, liner-code, into ~/.local/bin. It needs no root and changes no other file.
#
#   LINER_CODE_INSTALL_DIR   another folder for the program
#   LINER_CODE_VERSION       a certain version, such as 0.5.1, instead of the newest
#   LINER_CODE_RELEASES      where the releases are, for tests
set -eu

fail() {
	echo "install.sh: $*" >&2
	exit 1
}

system() {
	case "$(uname -s) $(uname -m)" in
	"Darwin arm64") echo macos-arm64 ;;
	"Darwin x86_64")
		# A terminal that runs under Rosetta says so on Apple Silicon too.
		[ "$(sysctl -n sysctl.proc_translated 2>/dev/null)" = 1 ] || fail "Liner Code Cli needs a Mac with Apple Silicon"
		echo macos-arm64
		;;
	"Linux x86_64") echo linux-x64 ;;
	*) fail "there is no build for $(uname -s) on $(uname -m), only for Apple Silicon Macs and x86-64 Linux" ;;
	esac
}

checksum() {
	if command -v sha256sum >/dev/null 2>&1; then
		sha256sum "$1"
	elif command -v shasum >/dev/null 2>&1; then
		shasum -a 256 "$1"
	else
		fail "needs sha256sum or shasum to check the download"
	fi | cut -d' ' -f1
}

# The whole script is read before anything runs, so a download that breaks off does nothing.
main() {
	releases=${LINER_CODE_RELEASES:-https://github.com/lynnarize/Liner-Code-CLI/releases}
	folder=${LINER_CODE_INSTALL_DIR:-${HOME:?}/.local/bin}
	system=$(system)
	for tool in curl tar; do
		command -v "$tool" >/dev/null 2>&1 || fail "needs $tool"
	done

	version=${LINER_CODE_VERSION:-}
	version=${version#v}
	if [ -z "$version" ]; then
		# GitHub leads from here to the newest release.
		newest=$(curl -fsSL -o /dev/null -w '%{url_effective}' "$releases/latest") || fail "could not reach $releases"
		case "$newest" in
		*/tag/v*) version=${newest##*/tag/v} ;;
		*) fail "there is no release to install yet" ;;
		esac
	fi
	case "$version" in
	*[!0-9A-Za-z.-]*) fail "$version is not a version" ;;
	esac

	name="liner-code-cli-$version-$system"
	work=$(mktemp -d)
	trap 'rm -rf "$work"' EXIT
	trap 'exit 1' HUP INT TERM
	echo "Downloading Liner Code Cli $version for $system"
	for file in "$name.tar.gz" "$name.tar.gz.sha256"; do
		curl -fsSL --retry 3 -o "$work/$file" "$releases/download/v$version/$file" || fail "could not download $file of version $version"
	done
	wanted=$(cut -d' ' -f1 "$work/$name.tar.gz.sha256")
	[ -n "$wanted" ] && [ "$(checksum "$work/$name.tar.gz")" = "$wanted" ] || fail "the download is damaged; nothing was installed"
	tar -xzf "$work/$name.tar.gz" -C "$work"

	# It must run here before it replaces one that does.
	"$work/$name/liner-code" --version >/dev/null || fail "the program does not run on this system; nothing was installed. It needs macOS 15, or Linux with glibc 2.34 or newer"
	mkdir -p "$folder"
	# In one step, so that a Liner at work keeps its own copy.
	cp "$work/$name/liner-code" "$folder/.liner-code.new"
	mv -f "$folder/.liner-code.new" "$folder/liner-code"
	echo "Installed $folder/liner-code"

	found=$(command -v liner-code || true)
	if [ "$found" = "$folder/liner-code" ]; then
		echo "Start it in your project with: liner-code"
	elif [ -n "$found" ]; then
		echo "Another liner-code comes first in your PATH: $found"
	else
		# These names are only shown, so the ~ stays.
		# shellcheck disable=SC2088
		case "${SHELL:-}" in
		*/zsh) profile="~/.zshrc" ;;
		*/bash) if [ "$(uname -s)" = Darwin ]; then profile="~/.bash_profile"; else profile="~/.bashrc"; fi ;;
		*) profile="~/.profile" ;;
		esac
		echo
		echo "Your shell does not look in $folder yet. Run this once, then open a new terminal:"
		echo
		echo "  echo 'export PATH=\"$folder:\$PATH\"' >> $profile"
		echo
		echo "After that, start it in your project with: liner-code"
	fi
}

main "$@"
