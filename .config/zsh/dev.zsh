dotfiles_language_paths() {
    # Ensure binary packages for languages are in path
    export PATH="$HOMEBREW_PREFIX/opt/rustup/bin:$PATH"
    export PATH="$HOME/.cargo/bin:$PATH"
    export PATH="$HOME/go/bin:$PATH"

    # Added by LM Studio CLI (lms)
    export PATH="$PATH:$HOME/.lmstudio/bin"
    # End of LM Studio CLI section
    export MPLCONFIGDIR="$HOME/.matplotlib"
}

dotfiles_local_neovim() {
    # Local Neovim
    if [[ -x "$HOME/.local/opt/neovim/bin/nvim" ]]; then
        export PATH="$HOME/.local/opt/neovim/bin:$PATH"
    else
        export PATH="$HOME/Programming/ThirdParty/neovim/build/bin:$PATH"
    fi
    export EDITOR=nvim
    export MASON_BIN_PATH="$HOME/.local/share/nvim/mason/bin"
}

dotfiles_dev_paths() {
    path=("$HOME/Library/pnpm" "$HOME/.pixi/bin" "$HOME/tools/odin-macos-arm64" "${path[@]}")
    export PNPM_HOME="$HOME/Library/pnpm"
}

dotfiles_macos_build() {
    export LIBGCCJIT_LIBRARY_PATH="$HOMEBREW_PREFIX/opt/libgccjit/lib"
    case ":${DYLD_LIBRARY_PATH:-}:" in
        *":$HOMEBREW_PREFIX/lib:"*) ;;
        *) export DYLD_LIBRARY_PATH="$HOMEBREW_PREFIX/lib:${DYLD_LIBRARY_PATH:-}" ;;
    esac

    # For openblas
    export LDFLAGS="-L$HOMEBREW_PREFIX/opt/openblas/lib"
    export CPPFLAGS="-I$HOMEBREW_PREFIX/opt/openblas/include"
    export PKG_CONFIG_PATH="$HOMEBREW_PREFIX/opt/openblas/lib/pkgconfig"

    # For curl (from brew instructions)
    export LDFLAGS="$LDFLAGS -L$HOMEBREW_PREFIX/opt/curl/lib"
    export CPPFLAGS="$CPPFLAGS -I$HOMEBREW_PREFIX/opt/curl/include"
    export PKG_CONFIG_PATH="$HOMEBREW_PREFIX/opt/curl/lib/pkgconfig:$PKG_CONFIG_PATH"

    # Android SDK
    export ANDROID_HOME="$HOME/Library/Android/sdk"
    export PATH=$PATH:$ANDROID_HOME/emulator
    export PATH=$PATH:$ANDROID_HOME/platform-tools
    export JAVA_HOME="/Library/Java/JavaVirtualMachines/zulu-17.jdk/Contents/Home"
}

dotfiles_fnm() {
    # fnm creates one multishell per process; don't keep the parent's shim on PATH.
    if [[ -n "$FNM_MULTISHELL_PATH" ]]; then
        path=("${(@)path:#$FNM_MULTISHELL_PATH/bin}")
    fi
    eval "$(fnm env --use-on-cd --shell zsh)"
}
