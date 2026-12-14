//! Regenerates the committed `v3_manifest.json` in `tests/golden/` from the engine.
//!
//! Run `cargo run -p motes --example golden` after a deliberate change to the engine and review the diff: a golden value moving is a behaviour change, and every platform must then reproduce the new values.

use std::path::Path;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("golden");
    std::fs::create_dir_all(&directory)?;
    for (name, value) in motes_fixtures::golden::files()? {
        std::fs::write(directory.join(name), motes_fixtures::golden::render(&value))?;
    }
    Ok(())
}
