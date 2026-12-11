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
        pandoc "$1" -o /tmp/mdpreview.html \
            --standalone \
            --css ~/.config/pandoc/github-dark.css \
            --syntax-highlighting=idiomatic &&
            open /tmp/mdpreview.html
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
