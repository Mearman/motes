//! The orbital frame of a model a host language runs: the host reads its own world and the engine draws the ring and the bodies, as it does for a registered model.

use motes::model::OrbitalFrame;
use motes::model::projection::{BodyReadings, BodySignal, OrbitalView};
use motes::orbital::OrbitalSystemSpace;
use motes::topopolis::TopopolisSpace;
use motes::{CellId, Result};
use serde::Deserialize;

/// What the host read of its world for the frame. The readings of the bodies are the host's to add to the frame's bodies, which are in cell order, and so are the star system's motes, which the frame's `agents` leave out.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OrbitalRequest {
    /// The tick the bodies are placed at.
    pub tick: u64,
    /// The segment simulated in detail, when there is one.
    pub focus_segment: Option<u64>,
    /// The parameter that chooses it, when one does.
    pub focus_parameter: Option<String>,
    /// The ring's cells woken for the next tick.
    pub woken: Vec<CellId>,
    /// The star system's pending signals, in delivery order.
    pub signals: Vec<BodySignal>,
}

/// Draws the orbital frame of `ring`, with the bodies of `system` when the ring lies in one.
///
/// # Errors
///
/// As [`OrbitalView::frame`].
pub fn project_orbital(
    request: &OrbitalRequest,
    ring: &TopopolisSpace,
    system: Option<&OrbitalSystemSpace>,
) -> Result<OrbitalFrame> {
    OrbitalView {
        tick: request.tick,
        ring,
        system,
        focus_segment: request.focus_segment,
        focus_parameter: request.focus_parameter.as_deref(),
        woken: &request.woken,
        signals: &request.signals,
    }
    .frame(|_| Ok(BodyReadings::default()))
}
