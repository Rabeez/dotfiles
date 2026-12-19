dotfiles_homebrew() {
    # Keep interactive shells and non-login setup scripts on the same Homebrew tools.
    source "$HOME/dotfiles/scripts/lib/homebrew_path.sh"
    dotfiles_homebrew_path

    # Disable printing of what is updated on brew servers
    export HOMEBREW_NO_ENV_HINTS=1
    export HOMEBREW_NO_UPDATE_REPORT_NEW=1
    export HOMEBREW_NO_REQUIRE_TAP_TRUST=1
}

dotfiles_homebrew_completions() {
    # https://docs.brew.sh/Shell-Completion#configuring-completions-in-zsh
    local prefix
    prefix=$(brew --prefix) || return
    fpath=("$prefix/share/zsh/site-functions" "${fpath[@]}")
}

dotfiles_macos_commands() {
    mdopen() {
        if [ "$#" -ne 1 ]; then
            printf 'Usage: mdopen <markdown-file>\n' >&2
            return 1
        fi

        local source_file=${1:a}
        local stylesheet=${XDG_CONFIG_HOME:-$HOME/.config}/pandoc/catppuccin-mocha.css
        local preview_dir
        if [ ! -f "$source_file" ]; then
            printf 'mdopen: file not found: %s\n' "$1" >&2
            return 1
        fi
        if ! command -v pandoc >/dev/null 2>&1; then
            printf 'mdopen: Pandoc is required (brew install pandoc).\n' >&2
            return 1
        fi
        if [ ! -r "$stylesheet" ]; then
            printf 'mdopen: cannot read stylesheet: %s\n' "$stylesheet" >&2
            return 1
        fi
        preview_dir=$(mktemp -d "${TMPDIR:-/tmp}/mdopen.XXXXXXXX") || return

        # Embed images from the source directory so the temporary HTML can open anywhere.
        (
            builtin cd -q -- "${source_file:h}" &&
                pandoc "$source_file" -o "$preview_dir/preview.html" \
                    --standalone --embed-resources --css "$stylesheet" \
                    --syntax-highlighting=idiomatic
        ) || {
            local result=$?
            rm -f "$preview_dir/preview.html"
            rmdir "$preview_dir"
            return "$result"
        }
        open "$preview_dir/preview.html"
    }

    export CLIPBOARD_THEME=ansi

    clip() {
        if [ $# -lt 1 ]; then
            echo "Usage: clip <file> [more files...]"
            echo "Copies file(s) to macOS clipboard as file reference(s) (for pasting into apps/Finder)."
            return 1
        fi

        local as_items=""
        local count=0
        local file abs escaped

        for file in "$@"; do
            if [ ! -e "$file" ]; then
                echo "Error: '$file' does not exist."
                return 1
            fi
            abs="$(cd "$(dirname "$file")" && pwd)/$(basename "$file")"

            # Escape for AppleScript string literal
            escaped="${abs//\\/\\\\}"
            escaped="${escaped//\"/\\\"}"

            if [ -n "$as_items" ]; then
                as_items="$as_items, (POSIX file \"$escaped\") as alias"
            else
                as_items="(POSIX file \"$escaped\") as alias"
            fi
            count=$((count + 1))
        done

        if [ $count -eq 1 ]; then
            osascript >/dev/null <<EOF
set the clipboard to $as_items
EOF
        else
            osascript >/dev/null <<EOF
set the clipboard to { $as_items }
EOF
        fi || return

        echo "📦 $count item(s) placed on the clipboard as file reference(s). Try Cmd+V in Finder or apps that accept file paste."
    }
}
