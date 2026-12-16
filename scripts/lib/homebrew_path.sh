# Shared by Zsh and Bash; source after Homebrew bootstrap in non-login scripts.
dotfiles_homebrew_path() {
	local prefix="${HOMEBREW_PREFIX:-}" dir
	if [ -z "$prefix" ]; then
		if [ -x /opt/homebrew/bin/brew ]; then prefix=/opt/homebrew
		elif [ -x /usr/local/bin/brew ]; then prefix=/usr/local
		elif command -v brew >/dev/null 2>&1; then prefix="$(brew --prefix)" || return
		else return 0
		fi
	fi
	HOMEBREW_PREFIX="$prefix"
	export HOMEBREW_PREFIX
	for dir in "$prefix/sbin" "$prefix/bin" \
		"$prefix/opt/grep/libexec/gnubin" "$prefix/opt/gawk/libexec/gnubin" \
		"$prefix/opt/make/libexec/gnubin" "$prefix/opt/gnu-tar/libexec/gnubin" \
		"$prefix/opt/unzip/bin" "$prefix/opt/gzip/bin" "$prefix/opt/bc/bin" \
		"$prefix/opt/curl/bin" "$prefix/opt/coreutils/libexec/gnubin"; do
		[ -d "$dir" ] || continue
		# Move an existing entry to the front without growing PATH on nested invocations.
		PATH=":$PATH:"
		PATH="${PATH//:$dir:/:}"
		PATH="${PATH#:}"
		PATH="${PATH%:}"
		PATH="$dir${PATH:+:$PATH}"
	done
	export PATH
}
