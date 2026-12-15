//! Builds the guest (`guest/`, its own workspace) for `wasm32-wasip1` and
//! puts it in `OUT_DIR/codemode-guest.wasm`, which `src/sandbox.rs` embeds.
//!
//! The guest is built once per profile folder, in
//! `<target>/<profile>/codemode-guest`, so `cargo check`, `clippy`, `build`
//! and `test` of one profile share it. It needs the `wasm32-wasip1` target
//! (`rust-toolchain.toml` lists it; `rustup target add wasm32-wasip1`
//! otherwise). `WELDSUITE_CODEMODE_GUEST=<path to a .wasm>` uses a guest
//! built elsewhere instead.

use std::env;
use std::path::{Path, PathBuf};
use std::process::Command;

const TARGET: &str = "wasm32-wasip1";
/// The guest's own stack, in its linear memory: Boa's parser recurses.
const GUEST_RUSTFLAGS: &str = "-Clink-arg=-zstack-size=8388608";
/// Variables a cargo running this script sets that would change how the
/// guest builds: the host's flags, target and target folder, clippy.
const INHERITED: [&str; 10] = [
    "RUSTFLAGS",
    "CARGO_ENCODED_RUSTFLAGS",
    "CARGO_BUILD_RUSTFLAGS",
    "CARGO_BUILD_TARGET",
    "CARGO_TARGET_DIR",
    "CARGO_BUILD_TARGET_DIR",
    "RUSTC_WORKSPACE_WRAPPER",
    "CLIPPY_ARGS",
    "CARGO_PRIMARY_PACKAGE",
    "CARGO_MANIFEST_PATH",
];

fn main() {
    let out_dir = PathBuf::from(env::var_os("OUT_DIR").expect("cargo sets OUT_DIR"));
    let wasm = out_dir.join("codemode-guest.wasm");
    println!("cargo::rerun-if-env-changed=WELDSUITE_CODEMODE_GUEST");
    if let Some(prebuilt) = env::var_os("WELDSUITE_CODEMODE_GUEST").filter(|path| !path.is_empty())
    {
        let prebuilt = PathBuf::from(prebuilt);
        println!("cargo::rerun-if-changed={}", prebuilt.display());
        copy(&prebuilt, &wasm);
        return;
    }
    let manifest_dir =
        PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("cargo sets CARGO_MANIFEST_DIR"));
    let guest = manifest_dir.join("guest");
    for watched in ["src", "Cargo.toml", "Cargo.lock"] {
        println!("cargo::rerun-if-changed={}", guest.join(watched).display());
    }
    // OUT_DIR is <target>/<profile>/build/<package>-<hash>/out.
    let target_dir = out_dir.ancestors().nth(3).map_or_else(
        || out_dir.join("guest"),
        |profile| profile.join("codemode-guest"),
    );
    let cargo = env::var_os("CARGO").unwrap_or_else(|| "cargo".into());
    let mut command = Command::new(cargo);
    command
        .current_dir(&guest)
        .args(["build", "--locked", "--release", "--target", TARGET])
        .arg("--manifest-path")
        .arg(guest.join("Cargo.toml"))
        .arg("--target-dir")
        .arg(&target_dir)
        .env("CARGO_TARGET_WASM32_WASIP1_RUSTFLAGS", GUEST_RUSTFLAGS);
    for name in INHERITED {
        command.env_remove(name);
    }
    let status = command
        .status()
        .unwrap_or_else(|error| panic!("couldn't run cargo to build the run_code guest: {error}"));
    assert!(
        status.success(),
        "building the run_code guest (crates/codemode/guest) for {TARGET} failed; \
         if the target is missing: rustup target add {TARGET}"
    );
    copy(
        &target_dir
            .join(TARGET)
            .join("release")
            .join("codemode-guest.wasm"),
        &wasm,
    );
}

fn copy(from: &Path, to: &Path) {
    std::fs::copy(from, to).unwrap_or_else(|error| {
        panic!(
            "couldn't copy the run_code guest from {}: {error}",
            from.display()
        )
    });
}
