//! Observation-invariant snapshot byte formats (`MOTE` v3 for worlds and `MOTA` v3 for multi-tier atlases).
//!
//! Every number is little-endian. Reading untouched cells never alters snapshot bytes because sparse and generated fields store only canonical ascending `(CellId, f64)` edits that differ from pure baseline values, with zero chunk realised bitmaps.
//!
//! A world whose drawing holds a pen other than the default or a stroke ends with a drawing section after the stores: the word `DRAW`, the pens by ascending mote id, then the strokes in the order drawn. A world with an empty drawing has no section, so it serialises to the same bytes as a world of a version with no pens.

use crate::error::{Error, Result};
use crate::js;
use crate::kind::StorageMode;
use crate::pen::{Drawing, MAX_STROKES, Pen, Stroke, check_width};
use crate::rng::RngState;
use crate::store::{KindStore, StoreBacking};
use crate::topology::{CellId, Space};
use crate::world::{FocusRegion, Signal, World};
use std::collections::{BTreeMap, BTreeSet};

const MAGIC_WORLD: u32 = 0x4d4f_5445;
const MAGIC_ATLAS: u32 = 0x4d4f_5441;
/// The word that opens a drawing section: `DRAW` in ASCII.
const MAGIC_DRAWING: u32 = 0x4452_4157;
/// Snapshot format major version (clean-slate v3).
pub const FORMAT_VERSION: u32 = 3;
const WORD_BYTES: usize = 4;
const U64_BYTES: usize = 8;
const DOUBLE_BYTES: usize = 8;
const TAG_DENSE: u8 = 0;
const TAG_SPARSE: u8 = 1;

/// The evolving header a world snapshot holds besides per-kind storage, focus regions, and queued signals.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct SnapshotHeader {
    pub tick: u64,
    pub rng: RngState,
    pub next_id: u64,
}

fn word(value: usize) -> Result<[u8; WORD_BYTES]> {
    u32::try_from(value)
        .map(u32::to_le_bytes)
        .map_err(|_| Error::Snapshot(format!("{value} does not fit a 32-bit word")))
}

fn write_u16(out: &mut Vec<u8>, value: u16) {
    out.extend(value.to_le_bytes());
}

fn write_u32(out: &mut Vec<u8>, value: u32) {
    out.extend(value.to_le_bytes());
}

fn write_u64(out: &mut Vec<u8>, value: u64) {
    out.extend(value.to_le_bytes());
}

fn truncated() -> Error {
    Error::Snapshot("the snapshot is truncated".to_owned())
}

struct Reader<'a> {
    bytes: &'a [u8],
    offset: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, count: usize) -> Result<&'a [u8]> {
        let end = self.offset.checked_add(count).ok_or_else(truncated)?;
        let slice = self.bytes.get(self.offset..end).ok_or_else(truncated)?;
        self.offset = end;
        Ok(slice)
    }

    fn byte(&mut self) -> Result<u8> {
        self.take(1)?.first().copied().ok_or_else(truncated)
    }

    fn u16_le(&mut self) -> Result<u16> {
        let mut bytes = [0; 2];
        bytes.copy_from_slice(self.take(2)?);
        Ok(u16::from_le_bytes(bytes))
    }

    fn word(&mut self) -> Result<u32> {
        let mut bytes = [0; WORD_BYTES];
        bytes.copy_from_slice(self.take(WORD_BYTES)?);
        Ok(u32::from_le_bytes(bytes))
    }

    fn u64_le(&mut self) -> Result<u64> {
        let mut bytes = [0; U64_BYTES];
        bytes.copy_from_slice(self.take(U64_BYTES)?);
        Ok(u64::from_le_bytes(bytes))
    }

    const fn remaining(&self) -> usize {
        self.bytes.len().saturating_sub(self.offset)
    }

    fn index(&mut self) -> Result<usize> {
        usize::try_from(self.word()?).map_err(|_| truncated())
    }

    fn double(&mut self) -> Result<f64> {
        let mut bytes = [0; DOUBLE_BYTES];
        bytes.copy_from_slice(self.take(DOUBLE_BYTES)?);
        Ok(f64::from_le_bytes(bytes))
    }
}

/// Writes a world's evolving state as `MOTE` v3 bytes.
pub(crate) fn write_snapshot(
    header: SnapshotHeader,
    stores: &[KindStore],
    space: &dyn Space,
    focus_regions: &BTreeMap<u32, FocusRegion>,
    woken_cells: &BTreeSet<CellId>,
    signal_queue: &BTreeMap<u64, Vec<Signal>>,
    drawing: &Drawing,
) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    write_u32(&mut out, MAGIC_WORLD);
    write_u32(&mut out, FORMAT_VERSION);
    write_u64(&mut out, header.tick);
    for value in header.rng {
        write_u32(&mut out, value);
    }
    write_u64(&mut out, header.next_id);

    write_u32(
        &mut out,
        u32::try_from(focus_regions.len())
            .map_err(|_| Error::Snapshot("too many focus regions".to_owned()))?,
    );
    for region in focus_regions.values() {
        write_u32(&mut out, region.id);
        write_u64(&mut out, region.center);
        write_u32(&mut out, region.radius);
    }

    write_u32(
        &mut out,
        u32::try_from(woken_cells.len())
            .map_err(|_| Error::Snapshot("too many woken cells".to_owned()))?,
    );
    for &cell in woken_cells {
        write_u64(&mut out, cell);
    }

    let mut all_signals: Vec<Signal> = signal_queue.values().flatten().copied().collect();
    all_signals.sort_by(Signal::compare_canonical);
    write_u32(
        &mut out,
        u32::try_from(all_signals.len())
            .map_err(|_| Error::Snapshot("too many pending signals".to_owned()))?,
    );
    for signal in all_signals {
        write_u64(&mut out, signal.deliver_tick);
        write_u64(&mut out, signal.source);
        write_u64(&mut out, signal.target);
        write_u16(&mut out, signal.channel);
        write_u16(&mut out, signal.kind);
        for val in signal.payload {
            out.extend(val.to_le_bytes());
        }
    }

    out.extend(word(stores.len())?);
    for store in stores {
        let tag = match store.spec.storage {
            StorageMode::Dense => TAG_DENSE,
            StorageMode::Sparse { .. } => TAG_SPARSE,
        };
        out.push(tag);
        let high_water = store.high_water_cells();
        write_u64(&mut out, high_water);

        if !store.spec.anchored {
            let StoreBacking::Dense { ids, alive, positions, high_water: hw, .. } = &store.backing
            else {
                return Err(Error::Snapshot("free kind cannot be sparse".to_owned()));
            };
            for id in ids.iter().take(*hw) {
                write_u64(&mut out, *id);
            }
            out.extend(alive.iter().take(*hw));
            if store.dimensions > 0 {
                for value in positions.iter().take(*hw * store.dimensions) {
                    out.extend(value.to_le_bytes());
                }
            }
        }

        for field in 0..store.spec.fields.len() {
            let is_diff = store.is_sparse() || store.field_spec(field)?.generator.is_some();
            if is_diff {
                let edits = store.snapshot_edits(field, space)?;
                write_u64(
                    &mut out,
                    u64::try_from(edits.len())
                        .map_err(|_| Error::Snapshot("edit count overflow".to_owned()))?,
                );
                for (cell, value) in edits {
                    write_u64(&mut out, cell);
                    out.extend(value.to_le_bytes());
                }
            } else {
                let hw = js::cell_to_usize(high_water)
                    .map_err(|_| Error::Snapshot("dense high-water exceeds usize".to_owned()))?;
                out.extend(store.dense_column(field)?.bytes(hw));
            }
        }
    }
    if !drawing.is_empty() {
        write_drawing(&mut out, drawing, space.dimensions())?;
    }
    Ok(out)
}

/// Writes a drawing section: the marker, then each pen as `(id, down, colour, width)` by ascending id, then each stroke as `(mote, tick, colour, width, start, end)` in the order drawn.
fn write_drawing(out: &mut Vec<u8>, drawing: &Drawing, dimensions: usize) -> Result<()> {
    write_u32(out, MAGIC_DRAWING);
    out.extend(word(drawing.pens.len())?);
    for (&mote, pen) in &drawing.pens {
        write_u64(out, mote);
        out.push(u8::from(pen.down));
        write_u32(out, pen.colour);
        out.extend(pen.width.to_le_bytes());
    }
    out.extend(word(drawing.strokes.len())?);
    for stroke in &drawing.strokes {
        if stroke.start.len() != dimensions || stroke.end.len() != dimensions {
            return Err(Error::Snapshot(format!(
                "a stroke of mote {} does not have {dimensions} coordinates",
                stroke.mote
            )));
        }
        write_u64(out, stroke.mote);
        write_u64(out, stroke.tick);
        write_u32(out, stroke.colour);
        out.extend(stroke.width.to_le_bytes());
        for value in stroke.start.iter().chain(&stroke.end) {
            out.extend(value.to_le_bytes());
        }
    }
    Ok(())
}

/// Reads a drawing section after its marker, refusing anything the writer never makes: pens out of order, a default pen, a width that is not finite and positive, a mote id the world has not given, a stroke from a tick not yet begun, more strokes than [`MAX_STROKES`], and a section holding nothing.
fn read_drawing(
    reader: &mut Reader<'_>,
    header: SnapshotHeader,
    dimensions: usize,
) -> Result<Drawing> {
    let refused = |what: &str| Error::Snapshot(format!("the snapshot's drawing has {what}"));
    let mut drawing = Drawing::default();
    let pens = reader.index()?;
    let mut previous: Option<u64> = None;
    for _ in 0..pens {
        let mote = reader.u64_le()?;
        if previous.is_some_and(|last| mote <= last) {
            return Err(refused("pens out of order"));
        }
        if mote >= header.next_id {
            return Err(refused("a pen of a mote that does not exist"));
        }
        previous = Some(mote);
        let down = match reader.byte()? {
            0 => false,
            1 => true,
            _ => return Err(refused("a pen neither up nor down")),
        };
        let colour = reader.word()?;
        let width = check_width(reader.double()?).map_err(|_| refused("a pen of invalid width"))?;
        let pen = Pen { down, colour, width };
        if pen.is_default() {
            return Err(refused("a default pen"));
        }
        drawing.pens.insert(mote, pen);
    }
    let strokes = reader.index()?;
    if strokes > MAX_STROKES {
        return Err(refused("more strokes than a drawing holds"));
    }
    if pens == 0 && strokes == 0 {
        return Err(refused("no pen and no stroke"));
    }
    drawing.strokes.reserve_exact(strokes.min(reader.remaining()));
    for _ in 0..strokes {
        let mote = reader.u64_le()?;
        let tick = reader.u64_le()?;
        if mote >= header.next_id {
            return Err(refused("a stroke of a mote that does not exist"));
        }
        // A step refused part-way leaves the strokes it drew at the tick it did not finish.
        if tick > header.tick {
            return Err(refused("a stroke from a tick not yet begun"));
        }
        let colour = reader.word()?;
        let width =
            check_width(reader.double()?).map_err(|_| refused("a stroke of invalid width"))?;
        let mut point = || -> Result<Vec<f64>> {
            let mut coordinates = Vec::with_capacity(dimensions);
            for _ in 0..dimensions {
                let value = reader.double()?;
                if !value.is_finite() {
                    return Err(refused("a stroke that is not finite"));
                }
                coordinates.push(value);
            }
            Ok(coordinates)
        };
        let start = point()?;
        let end = point()?;
        drawing.strokes.push(Stroke { mote, tick, start, end, colour, width });
    }
    Ok(drawing)
}

fn read_focus_and_signals(
    reader: &mut Reader<'_>,
    space: &dyn Space,
    focus_regions: &mut BTreeMap<u32, FocusRegion>,
    woken_cells: &mut BTreeSet<CellId>,
    signal_queue: &mut BTreeMap<u64, Vec<Signal>>,
) -> Result<()> {
    let focus_count = reader.index()?;
    if focus_count.checked_mul(16).is_none_or(|needed| needed > reader.remaining()) {
        return Err(truncated());
    }
    for _ in 0..focus_count {
        let id = reader.word()?;
        let center = reader.u64_le()?;
        let radius = reader.word()?;
        if center >= space.cell_count() {
            return Err(Error::Snapshot(format!(
                "focus region {id} targets missing cell {center}"
            )));
        }
        focus_regions.insert(id, FocusRegion { id, center, radius });
    }

    let woken_count = reader.index()?;
    if woken_count.checked_mul(U64_BYTES).is_none_or(|needed| needed > reader.remaining()) {
        return Err(truncated());
    }
    for _ in 0..woken_count {
        let cell = reader.u64_le()?;
        if cell >= space.cell_count() {
            return Err(Error::Snapshot(format!("woken cell {cell} is outside the space")));
        }
        woken_cells.insert(cell);
    }

    let signal_count = reader.index()?;
    // Each signal is 3*8 + 2*2 + 4*8 = 60 bytes.
    if signal_count.checked_mul(60).is_none_or(|needed| needed > reader.remaining()) {
        return Err(truncated());
    }
    for _ in 0..signal_count {
        let deliver_tick = reader.u64_le()?;
        let source = reader.u64_le()?;
        let target = reader.u64_le()?;
        let channel = reader.u16_le()?;
        let kind = reader.u16_le()?;
        let payload = [reader.double()?, reader.double()?, reader.double()?, reader.double()?];
        if target >= space.cell_count() {
            return Err(Error::Snapshot(format!("signal targets missing cell {target}")));
        }
        signal_queue.entry(deliver_tick).or_default().push(Signal {
            deliver_tick,
            source,
            target,
            channel,
            kind,
            payload,
        });
    }
    Ok(())
}

fn read_free_slots(reader: &mut Reader<'_>, store: &mut KindStore, high_water: u64) -> Result<()> {
    let hw = js::cell_to_usize(high_water)
        .map_err(|_| Error::Snapshot("snapshot free count exceeds platform usize".to_owned()))?;
    let slot_bytes = U64_BYTES + 1 + DOUBLE_BYTES * store.dimensions;
    if hw.checked_mul(slot_bytes).is_none_or(|needed| needed > reader.remaining()) {
        return Err(truncated());
    }
    store.grow_dense_to(hw)?;
    let mut ids_read = Vec::with_capacity(hw);
    for _ in 0..hw {
        ids_read.push(reader.u64_le()?);
    }
    let alive_bytes = reader.take(hw)?;
    let mut pos_read = Vec::with_capacity(hw * store.dimensions);
    for _ in 0..(hw * store.dimensions) {
        pos_read.push(reader.double()?);
    }
    if let StoreBacking::Dense {
        ids,
        alive,
        positions,
        high_water: store_hw,
        slot_of_id,
        free,
        live_count,
        ..
    } = &mut store.backing
    {
        *store_hw = hw;
        if let Some(target) = ids.get_mut(..hw) {
            target.copy_from_slice(&ids_read);
        }
        if let Some(target) = alive.get_mut(..hw) {
            target.copy_from_slice(alive_bytes);
        }
        if store.dimensions > 0
            && let Some(target) = positions.get_mut(..hw * store.dimensions)
        {
            target.copy_from_slice(&pos_read);
        }
        slot_of_id.clear();
        free.clear();
        *live_count = 0;
        for slot in 0..hw {
            if alive.get(slot).is_some_and(|flag| *flag == 1) {
                let id = ids.get(slot).copied().ok_or_else(truncated)?;
                slot_of_id.insert(id, slot);
                *live_count += 1;
            } else {
                free.push(core::cmp::Reverse(slot));
            }
        }
    }
    Ok(())
}

fn read_store_fields(
    reader: &mut Reader<'_>,
    store: &mut KindStore,
    space: &dyn Space,
    high_water: u64,
) -> Result<()> {
    for field in 0..store.spec.fields.len() {
        let is_diff = store.is_sparse() || store.field_spec(field)?.generator.is_some();
        if is_diff {
            let edit_count_u64 = reader.u64_le()?;
            let edit_count = usize::try_from(edit_count_u64).map_err(|_| truncated())?;
            if edit_count
                .checked_mul(U64_BYTES + DOUBLE_BYTES)
                .is_none_or(|n| n > reader.remaining())
            {
                return Err(truncated());
            }
            for _ in 0..edit_count {
                let cell = reader.u64_le()?;
                let value = reader.double()?;
                store.write(field, cell, value, space).map_err(|_| {
                    Error::Snapshot(format!("the snapshot edits missing cell {cell}"))
                })?;
            }
        } else {
            let hw = js::cell_to_usize(high_water).map_err(|_| truncated())?;
            let col = store.dense_column_mut(field)?;
            let width = col.width();
            let needed = hw.checked_mul(width).ok_or_else(truncated)?;
            let raw = reader.take(needed)?;
            col.load(raw);
        }
    }
    Ok(())
}

/// Reads a `MOTE` v3 snapshot into freshly created stores of the same specification, returning the header.
pub(crate) fn read_snapshot(
    bytes: &[u8],
    stores: &mut [KindStore],
    space: &dyn Space,
    focus_regions: &mut BTreeMap<u32, FocusRegion>,
    woken_cells: &mut BTreeSet<CellId>,
    signal_queue: &mut BTreeMap<u64, Vec<Signal>>,
    drawing: &mut Drawing,
) -> Result<SnapshotHeader> {
    let mut reader = Reader { bytes, offset: 0 };
    if bytes.len() < 40 || reader.word()? != MAGIC_WORLD {
        return Err(Error::Snapshot("these bytes are not a motes snapshot".to_owned()));
    }
    if reader.word()? != FORMAT_VERSION {
        return Err(Error::Snapshot("this snapshot has an unsupported format version".to_owned()));
    }
    let tick = reader.u64_le()?;
    let rng = [reader.word()?, reader.word()?, reader.word()?, reader.word()?];
    let next_id = reader.u64_le()?;
    read_focus_and_signals(&mut reader, space, focus_regions, woken_cells, signal_queue)?;

    if reader.index()? != stores.len() {
        return Err(Error::Snapshot("this snapshot has a different number of kinds".to_owned()));
    }
    for store in stores.iter_mut() {
        let tag = reader.byte()?;
        let expected_tag = match store.spec.storage {
            StorageMode::Dense => TAG_DENSE,
            StorageMode::Sparse { .. } => TAG_SPARSE,
        };
        if tag != expected_tag {
            return Err(Error::Snapshot(format!(
                "storage mode mismatch for kind {}",
                store.spec.name
            )));
        }
        let high_water = reader.u64_le()?;
        if store.spec.anchored && high_water != store.high_water_cells() {
            return Err(Error::Snapshot(format!(
                "the snapshot has {high_water} motes of {} but the space has {} cells",
                store.spec.name,
                store.high_water_cells()
            )));
        }
        if !store.spec.anchored {
            read_free_slots(&mut reader, store, high_water)?;
        }
        read_store_fields(&mut reader, store, space, high_water)?;
    }
    let header = SnapshotHeader { tick, rng, next_id };
    if reader.remaining() > 0 {
        if reader.word()? != MAGIC_DRAWING {
            return Err(Error::Snapshot("the snapshot has trailing bytes".to_owned()));
        }
        *drawing = read_drawing(&mut reader, header, space.dimensions())?;
    }
    if reader.offset != bytes.len() {
        return Err(Error::Snapshot("the snapshot has trailing bytes".to_owned()));
    }
    Ok(header)
}

/// Serialises a multi-tier [`crate::hierarchy::Atlas`] to `MOTA` v3 bytes.
pub(crate) fn write_atlas_snapshot(
    tick: u64,
    tiers: &[World],
    watermarks: &BTreeMap<(u32, CellId), u64>,
) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    write_u32(&mut out, MAGIC_ATLAS);
    write_u32(&mut out, FORMAT_VERSION);
    write_u64(&mut out, tick);
    write_u32(
        &mut out,
        u32::try_from(tiers.len())
            .map_err(|_| Error::Snapshot("too many atlas tiers".to_owned()))?,
    );
    for tier in tiers {
        let bytes = tier.serialise()?;
        write_u32(
            &mut out,
            u32::try_from(bytes.len())
                .map_err(|_| Error::Snapshot("tier snapshot exceeds 32-bit length".to_owned()))?,
        );
        out.extend(bytes);
    }
    write_u32(
        &mut out,
        u32::try_from(watermarks.len())
            .map_err(|_| Error::Snapshot("too many atlas watermarks".to_owned()))?,
    );
    for (&(tier_idx, cell), &last_tick) in watermarks {
        write_u32(&mut out, tier_idx);
        write_u64(&mut out, cell);
        write_u64(&mut out, last_tick);
    }
    Ok(out)
}

/// Reads `MOTA` v3 bytes atomically into `tick`, `tiers`, and `watermarks`.
pub(crate) fn read_atlas_snapshot(
    bytes: &[u8],
    tick: &mut u64,
    tiers: &mut [World],
    watermarks: &mut BTreeMap<(u32, CellId), u64>,
) -> Result<()> {
    let mut reader = Reader { bytes, offset: 0 };
    if bytes.len() < 24 || reader.word()? != MAGIC_ATLAS {
        return Err(Error::Snapshot("these bytes are not a motes atlas snapshot".to_owned()));
    }
    if reader.word()? != FORMAT_VERSION {
        return Err(Error::Snapshot(
            "this atlas snapshot has an unsupported format version".to_owned(),
        ));
    }
    let parsed_tick = reader.u64_le()?;
    let tier_count = reader.index()?;
    if tier_count != tiers.len() {
        return Err(Error::Snapshot(format!(
            "atlas snapshot has {tier_count} tiers, expected {}",
            tiers.len()
        )));
    }
    let mut tier_slices = Vec::with_capacity(tier_count);
    for _ in 0..tier_count {
        let len = reader.index()?;
        tier_slices.push(reader.take(len)?);
    }
    let wm_count = reader.index()?;
    if wm_count.checked_mul(20).is_none_or(|n| n > reader.remaining()) {
        return Err(truncated());
    }
    let mut parsed_watermarks = BTreeMap::new();
    for _ in 0..wm_count {
        let tier_idx = reader.word()?;
        let cell = reader.u64_le()?;
        let last_tick = reader.u64_le()?;
        parsed_watermarks.insert((tier_idx, cell), last_tick);
    }
    if reader.offset != bytes.len() {
        return Err(Error::Snapshot("the atlas snapshot has trailing bytes".to_owned()));
    }
    // Validate and commit tier snapshots via backup slices so any tier mismatch leaves the atlas untouched.
    let mut backups = Vec::with_capacity(tiers.len());
    for tier in tiers.iter() {
        backups.push(tier.serialise()?);
    }
    for (index, (tier, slice)) in tiers.iter_mut().zip(tier_slices).enumerate() {
        if let Err(err) = tier.load(slice) {
            for (restore_tier, backup) in tiers.iter_mut().take(index).zip(&backups) {
                let _ = restore_tier.load(backup);
            }
            return Err(err);
        }
    }
    *tick = parsed_tick;
    *watermarks = parsed_watermarks;
    Ok(())
}
