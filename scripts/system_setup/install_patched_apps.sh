#!/usr/bin/env sh
# Build the pinned desktop patches before replacing any installed app.
set -eu
case ${1:---preview} in
    --preview) printf '%s\n' 'Pane v0.7.5 and Vicinae v0.31.0: build pinned source with the tracked patches; retain replaced apps under ~/.local/state/dotfiles/patched-apps.'; exit 0 ;;
    --apply) ;;
    *) printf '%s\n' 'Usage: install_patched_apps.sh [--preview | --apply]' >&2; exit 2 ;;
esac
[ "$#" -eq 1 ] || exit 2
root=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd -P)
for tool in git cmake ninja npm brew gum make ditto shasum; do
    command -v "$tool" >/dev/null || { printf 'Missing build tool: %s\n' "$tool" >&2; exit 1; }
done
. "$root/scripts/lib/log.sh"
log_header 'Install patched desktop apps'
[ -w /Applications ] || { log_error '/Applications is not writable by this user'; exit 1; }
state="$HOME/.local/state/dotfiles/patched-apps"
umask 077
mkdir -p "$state"
work=$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-patches.XXXXXX")
trap 'rm -rf -- "$work"' 0
trap 'exit 130' INT
trap 'exit 143' TERM

build_and_install() (
    name=$1 tag=$2 upstream=$3 rel=$4 binary=$5 bundle=$6 commit=$7
    patches="$root/.config/$rel/patches"
    hash=$( { printf '%s\n' "$name $tag $commit"; for file in "$patches/$tag-"*.patch; do shasum -a 256 < "$file" || exit; done; } | shasum -a 256 | cut -d ' ' -f 1)
    target="/Applications/$name.app"
    if [ -L "$target" ]; then log_error "Refusing redirected $target"; return 1; fi
    if [ -f "$target/Contents/Resources/dotfiles-patch-revision" ] && [ "$(/bin/cat "$target/Contents/Resources/dotfiles-patch-revision")" = "$hash" ]; then
        log_info "$name: matching patched build is already installed"
        return
    fi
    log_info "Build $name $tag"
    git clone --depth 1 --branch "$tag" "$upstream" "$work/$rel" || return 1
    cd "$work/$rel" || return 1
    [ "$(git rev-parse HEAD)" = "$commit" ] || { log_error "$name release tag no longer matches the pinned source"; return 1; }
    if [ "$rel" = vicinae ]; then
        for patch in native-picker-previews root-search-ranking focused-display teal-search-matches text-expansion; do
            git apply --check "$patches/$tag-$patch.patch" && git apply "$patches/$tag-$patch.patch" || return 1
        done
        qt=$(brew --prefix qt) || return 1
        cmake --preset macos-release -DLTO=OFF -DQT_DIR="$qt" && cmake --build --preset macos-release --parallel 8 && PATH="$qt/bin:$PATH" make mac-bundle || return 1
        # macdeploy creates this optional QML link even when Qt has no matching target.
        optional="$bundle/Contents/Resources/qml/QtQuick/Controls/Native/libqtquickcontrols2nativestyleplugin.dylib"
        if [ -L "$optional" ] && [ ! -e "$optional" ]; then rm -- "$optional" || return 1; fi
    else
        git apply --check "$patches/$tag-disable-global-hotkey.patch" && git apply "$patches/$tag-disable-global-hotkey.patch" || return 1
        PANE_VERSION=${tag#v} PANE_BUILD=${tag#v} bash Scripts/build-app.sh || return 1
    fi
    [ -x "$bundle/Contents/MacOS/$binary" ] || { log_error "$name build did not produce an executable app"; return 1; }
    printf '%s\n' "$hash" > "$bundle/Contents/Resources/dotfiles-patch-revision" || return 1
    /usr/bin/codesign --force --sign - "$bundle" || return 1
    /usr/bin/codesign --verify --strict "$bundle" || return 1
    if /usr/bin/pgrep -u "$(id -u)" -x "$binary" >/dev/null; then log_error "Quit $name, then retry setup"; return 1; fi
    stage=$(mktemp -d /Applications/.dotfiles-patches.XXXXXX) || return 1
    saved=$(mktemp -d "$state/$name.XXXXXX") || { rmdir "$stage"; return 1; }
    if ! ditto "$bundle" "$stage/$name.app"; then rm -rf -- "$stage"; return 1; fi
    if [ -e "$target" ] && ! mv "$target" "$saved/$name.app"; then rm -rf -- "$stage"; return 1; fi
    if ! mv "$stage/$name.app" "$target"; then
        if [ -d "$saved/$name.app" ]; then mv "$saved/$name.app" "$target" || log_error "Restore the prior $name from $saved"; fi
        rm -rf -- "$stage"
        return 1
    fi
    rmdir "$stage"
    log_info "$name: installed patched app"
)
failed=0
build_and_install Pane v0.7.5 https://github.com/ColeMei/pane.git pane Pane build/Pane.app 36e8573f4422b470b5c4c0333b0372abc6749aea || { log_error 'Pane patch build or install failed'; failed=1; }
build_and_install Vicinae v0.31.0 https://github.com/vicinaehq/vicinae.git vicinae Vicinae build/bin/Vicinae.app 41e761197ddf9d9b1d415d82094165a4531d117b || { log_error 'Vicinae patch build or install failed'; failed=1; }
exit "$failed"
