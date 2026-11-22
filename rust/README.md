# rust/

One standalone rust-anything crate per ported unit, at `rust/<unit>-rs/`, each with its own `Cargo.lock` and no Cargo workspace here or at the repo root, because a workspace root would break upstream's standalone `native/*` builds (ADR-3). A unit lands only after a real-data bench proves the win and `rust-anything gate` passes, and `main` never carries `rust-anything enable` blocks: release builds enable passing units just before building the server (ADR-6). `rust/PORT_MAP.md` is written by `rust-anything map --write`.
