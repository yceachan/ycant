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

[linux]
rpm:
    npm run tauri -- build --ci --bundles rpm

# Install or replace the local build with Fedora's package manager.
[linux]
install: rpm
    #!/usr/bin/env bash
    set -euo pipefail
    version=$(node -p 'require("./src-tauri/tauri.conf.json").version')
    package="src-tauri/target/release/bundle/rpm/ycant-$version-1.x86_64.rpm"
    action=install
    if rpm -q --quiet "ycant-$version-1.x86_64"; then action=reinstall; fi
    sudo dnf "$action" "./$package"

[linux]
uninstall:
    sudo dnf remove ycant

[windows]
nsis:
    npm run tauri -- build --ci --bundles nsis
