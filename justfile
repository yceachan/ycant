set windows-shell := ["cmd.exe", "/d", "/c"]

mod host

# List available commands.
help:
    @just --list

# Check the build tools before installing frontend dependencies.
doctor:
    node --version
    npm --version
    rustc --version
    cargo --version
    @just host::doctor

# Install locked frontend dependencies on a fresh checkout.
setup:
    npm ci

# Launch the desktop editor in development mode.
dev *args:
    npm run tauri -- dev {{args}}

# Browser and file-system tests.
test:
    npm test
    cargo test --manifest-path src-tauri/Cargo.toml --release --locked

alias package := host::package
alias install := host::install
alias uninstall := host::uninstall

# Pull the current branch and reinstall from the updated source.
update:
    git pull --ff-only
    @just host::install

[linux]
alias rpm := host::package

[windows]
alias nsis := host::package

# Publish the committed version through the Desktop workflow.
release:
    node host/release.mjs
