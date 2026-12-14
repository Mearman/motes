//! Regenerates the unified v3 golden & baseline manifest in `tests/golden/v3_manifest.json`.
//!
//! Run `cargo run -p motes --example baselines` (or `golden`) after a deliberate change to a model and review the diff.

use std::path::Path;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = motes_fixtures::baselines::PATH
        .iter()
        .fold(Path::new(env!("CARGO_MANIFEST_DIR")).to_path_buf(), |path, part| path.join(part));
    if let Some(directory) = path.parent() {
        std::fs::create_dir_all(directory)?;
    }
    std::fs::write(&path, motes_fixtures::golden::render(&motes_fixtures::golden::v3_manifest()?))?;
    Ok(())
}
