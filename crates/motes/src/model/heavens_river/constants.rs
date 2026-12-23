//! Constants, field names, parameters, and deterministic day/night baffle phase helper for Heaven's River.

use crate::error::Result;
use crate::model::shared::count_u64;
use crate::search::parameter::Values;

/// Model identifier in the registry and share links.
pub const MODEL_ID: &str = "heavens-river";

/// Minimum number of topopolis segments allowed by parameters (one per orbital macro sector).
pub const SEGMENTS_MIN: f64 = 360.0;
/// Canonical number of topopolis segments (1,800,000 × 560 mi = ~1.008B miles).
pub const SEGMENTS_MAX: f64 = 1_800_000.0;
/// Default segment count.
pub const SEGMENTS_DEFAULT: f64 = 1_800_000.0;
/// The parameter that chooses the segment simulated in detail.
pub const FOCUS_PARAMETER: &str = "focusSegment";
/// Default focus segment along the continuous loop.
pub const FOCUS_DEFAULT: f64 = 900_000.0;
/// Default river flow multiplier.
pub const RIVER_FLOW_DEFAULT: f64 = 1.0;
/// Default cyclonic storm intensity.
pub const STORM_INTENSITY_DEFAULT: f64 = 0.7;
/// Default Quinlan technology drift factor.
pub const TECH_DRIFT_DEFAULT: f64 = 0.35;
/// Default ANEC-23 surveillance level.
pub const SURVEILLANCE_DEFAULT: f64 = 0.65;
/// Stored baseline tick horizon.
pub const BASELINE_TICKS: u64 = 40;

/// Ticks per alternating day/night baffle phase (12 ticks = 2 hours at 600 s/tick).
pub const DAY_HALF_PERIOD: u64 = 12;
/// Power-of-two conservation quantum shared by thermal and hydrologic ledgers.
pub const QUANTUM: f64 = 0.0625;

/// Number of macro topopolis sectors tracked in Tier 0.
pub const MACRO_SECTORS: usize = 360;
/// Number of macro topopolis sectors tracked in Tier 0 (`u64`).
pub const MACRO_SECTORS_U64: u64 = 360;
/// Number of orbiting planets around Eta Leporis (including dead Quin and outer gas giants).
pub const PLANET_COUNT: usize = 6;
/// Tier 0 cell index of the star Eta Leporis.
pub const STAR_CELL: u64 = 0;
/// Tier 0 cell index of dead planet Quin.
pub const QUIN_CELL: u64 = 2;
/// Tier 0 starting cell index for the 360 topopolis macro sectors.
pub const SECTOR_START: usize = 7;
/// Tier 0 starting cell index for the 9 Spin Transfer docks.
pub const DOCK_START: usize = SECTOR_START + MACRO_SECTORS;

/// Number of simulated segments in the Tier 2 focused interior window (`[focus-1, focus, focus+1]`).
pub const INTERIOR_SEGMENTS: u64 = 3;
/// Local segment index of the focus segment inside Tier 2.
pub const INTERIOR_FOCUS_SEG: u64 = 1;
/// Axial grid resolution per segment in Tier 2 and projected views.
pub const AXIAL_CELLS: u32 = 8;
/// Circumferential grid resolution around the cylinder (4 river quadrants × 4).
pub const CIRC_CELLS: u32 = 16;
/// Radial shells per cylinder cell: habitat surface, subsurface sink/monorail, light/radiator baffle.
pub const RADIAL_SHELLS: u32 = 3;

/// Tier 0 anchored kind name (star, planets, sectors, docks).
pub const BODY: &str = "body";
/// Tier 0 free kind name (orbital patrol craft).
pub const BOOJUM: &str = "boojum";
/// Tier 1 sparse anchored kind name (up to 1,800,000 segments).
pub const SEGMENT: &str = "segment";
/// Tier 2 fine interior anchored kind name.
pub const PATCH: &str = "patch";
/// Tier 2 free kind: Quinlan riverine population, boats, and Resistance cells.
pub const QUINLAN: &str = "quinlan";
/// Tier 2 free kind: aquatic and riparian river wildlife.
pub const WILDLIFE: &str = "wildlife";
/// Tier 2 free kind: vacuum monorail transit pods.
pub const MONORAIL: &str = "monorail";
/// Tier 2 free kind: ANEC-23 Crew / surveillance drones.
pub const CREW: &str = "crew";

/// Conserved thermal field name.
pub const HEAT: &str = "heat";
/// Conserved river/water field name.
pub const WATER: &str = "water";
/// Sculpted terrain elevation & hollow boundary mountains.
pub const ELEVATION: &str = "elevation";
/// Central cylinder day/night baffle illumination (`0.0` night, `1.0` day).
pub const BAFFLE_LIGHT: &str = "baffle_light";
/// Horizontal axial cyclonic wind velocity/intensity.
pub const WIND: &str = "wind";
/// ANEC-23 surveillance saturation (`[0, 1]`).
pub const SURVEILLANCE: &str = "surveillance";
/// Quinlan technological drift (`[0, 1]`).
pub const TECH: &str = "tech";
/// Iris diaphragm aperture at segment boundary (`0` sealed, `1` open).
pub const DIAPHRAGM: &str = "diaphragm";
/// Cumulative bank erosion vs maintenance.
pub const EROSION: &str = "erosion";
/// ANEC alert index (`[0, 1]`).
pub const ALERT: &str = "alert";
/// Resistance cell strength (`[0, 1]`).
pub const RESISTANCE: &str = "resistance";
/// Estimated Quinlan population metric.
pub const POPULATION: &str = "population";
/// Procedural mod-12 segment template index.
pub const TEMPLATE_ID: &str = "template_id";
/// Radial climate zone index.
pub const CLIMATE_ZONE: &str = "climate_zone";
/// Infrared emission signature seen in Tier 0.
pub const IR_SIGNATURE: &str = "ir_signature";
/// Orbital station-keeping thrust metric.
pub const STATION_KEEPING: &str = "station_keeping";
/// Heading X component field name for free motes.
pub const VX: &str = "vx";
/// Heading Y component field name for free motes.
pub const VY: &str = "vy";
/// Heading Z component field name for free motes.
pub const VZ: &str = "vz";
/// Role index field name for Quinlan motes.
pub const ROLE: &str = "role";
/// Discrete state field name for free motes.
pub const STATE_FIELD: &str = "state";
/// Visual glyph scale field name for free motes.
pub const SCALE_FIELD: &str = "scale";

/// Sparse chunk size for Tier 1 segment storage.
pub const SPARSE_CHUNK_SIZE: u64 = 64;
/// Deterministic RNG salt separating initial scatter from step RNG.
pub const INITIAL_SALT: u32 = 0x4852_0001;

/// Validated parameters extracted from user/search `Values`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct HeavensRiverParameters {
    /// Total segment count in `[360, 1_800_000]`.
    pub segments: u64,
    /// Raw [`FOCUS_PARAMETER`] value.
    pub focus_segment: u64,
    /// `focus_segment % segments`, active inside the built world.
    pub effective_focus: u64,
    /// Impeller speed factor `[0.1, 2.0]`.
    pub river_flow: f64,
    /// Cyclonic axial wind factor `[0.0, 2.0]`.
    pub storm_intensity: f64,
    /// Technological drift rate `[0.0, 1.0]`.
    pub tech_drift: f64,
    /// ANEC-23 surveillance level `[0.0, 1.0]`.
    pub surveillance: f64,
}

/// Parses and resolves Heaven's River model parameters cleanly.
///
/// # Errors
///
/// [`crate::Error::Range`] when any parameter is missing or malformed.
pub fn heavens_river_parameters(values: &Values) -> Result<HeavensRiverParameters> {
    let segments = count_u64(values, MODEL_ID, "segments")?;
    let focus_segment = count_u64(values, MODEL_ID, FOCUS_PARAMETER)?;
    let effective_focus = focus_segment % segments;
    Ok(HeavensRiverParameters {
        segments,
        focus_segment,
        effective_focus,
        river_flow: values.number("riverFlow")?,
        storm_intensity: values.number("stormIntensity")?,
        tech_drift: values.number("techDrift")?,
        surveillance: values.number("surveillance")?,
    })
}

/// Pure alternating day/night baffle phase: strict opposite parity on adjacent segments `s` and `s + 1`.
#[must_use]
pub const fn day_phase(segment: u64, tick: u64) -> f64 {
    if (segment + tick / DAY_HALF_PERIOD).is_multiple_of(2) { 1.0 } else { 0.0 }
}

/// Maps segment `0..segments` deterministically to its macro sector `0..360`.
#[must_use]
pub const fn sector_of_segment(segment: u64, segments: u64) -> u64 {
    let denom = if segments == 0 { 1 } else { segments };
    let idx = (segment * MACRO_SECTORS_U64) / denom;
    if idx >= MACRO_SECTORS_U64 { MACRO_SECTORS_U64 - 1 } else { idx }
}

/// Maps a macro sector index `0..360` back to a representative segment index.
#[must_use]
pub const fn representative_segment_of_sector(sector: u64, segments: u64) -> u64 {
    ((sector % MACRO_SECTORS_U64) * segments) / MACRO_SECTORS_U64
}
