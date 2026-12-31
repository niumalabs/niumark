if ! command -v cargo >/dev/null && [[ -x "$PWD/.build/cargo/bin/cargo" ]]; then
 export RUSTUP_HOME="$PWD/.build/rustup"
 export CARGO_HOME="$PWD/.build/cargo"
 export PATH="$CARGO_HOME/bin:$PATH"
 # Reuse the local stable toolchain only when it matches the pinned release.
 pinned="$(awk -F '"' '/^channel = / {print $2}' rust-toolchain.toml)"
 if [[ "$(RUSTUP_TOOLCHAIN=stable rustc --version)" == "rustc $pinned "* ]]; then
  export RUSTUP_TOOLCHAIN=stable
 fi
fi
if [[ -x "$PWD/.build/node24/node_modules/node/bin/node" ]]; then
 export PATH="$PWD/.build/node24/node_modules/node/bin:$PATH"
fi
