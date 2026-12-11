//! Regenerates the stored model baselines in `tests/baselines/models.json` from the shipped models.
//!
//! Run `cargo run -p motes --example baselines` after a deliberate change to a model and review the diff: a baseline moving is a behaviour change.

use std::path::Path;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = motes_fixtures::baselines::PATH
        .iter()
        .fold(Path::new(env!("CARGO_MANIFEST_DIR")).to_path_buf(), |path, part| path.join(part));
    if let Some(directory) = path.parent() {
        std::fs::create_dir_all(directory)?;
    }
    std::fs::write(&path, motes_fixtures::golden::render(&motes_fixtures::baselines::all()?))?;
    Ok(())
}
