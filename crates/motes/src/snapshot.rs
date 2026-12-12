//! The snapshot byte format (version 2).
//!
//! Every number is little-endian. The header is eleven 32-bit words: the magic `MOTE` (0x4d4f5445), the format version, the tick as a double, the four generator words, the next id as a double, and the number of kinds. Then, for each kind in declaration order: its high-water mark as a 32-bit word; for a free kind, the ids (doubles) and liveness flags (bytes) of every slot below it and the positions (doubles, `dimensions` per slot); and, in field declaration order, each stored field's values below the high-water mark in its storage type, or for a generated field the chunk count (32-bit), one flag byte per chunk, the number of edited cells (32-bit) and each edit as a 32-bit cell and a double value.

use crate::error::{Error, Result};
use crate::js;
use crate::rng::RngState;
use crate::store::KindStore;
use crate::topology::Space;

const MAGIC: u32 = 0x4d4f_5445;
const FORMAT_VERSION: u32 = 2;
const WORD_BYTES: usize = 4;
const DOUBLE_BYTES: usize = 8;
/// Header layout in 32-bit words: magic, version, tick (2 words), generator state (4), next id (2), kind count.
const HEADER_WORDS: usize = 11;

/// The evolving state a snapshot holds besides the per-kind storage.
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

fn safe_double(value: u64) -> Result<[u8; DOUBLE_BYTES]> {
    if js::is_safe_integer(value) {
        Ok(js::u64_to_f64(value).to_le_bytes())
    } else {
        Err(Error::Snapshot(format!("{value} is beyond the integers a double holds exactly")))
    }
}

fn generated_bytes(
    store: &KindStore,
    field: usize,
    space: &dyn Space,
    out: &mut Vec<u8>,
) -> Result<()> {
    // A stored field has no generator and so no realised chunks.
    let realised = store
        .generated
        .get(field)
        .and_then(Option::as_ref)
        .map_or_else(Vec::new, |state| state.realised.clone());
    let column = store.column(field)?;
    let mut edits: Vec<(usize, f64)> = Vec::new();
    for (chunk, flag) in realised.iter().enumerate() {
        if *flag != 1 {
            continue;
        }
        let chunk_size = store.chunk_size(field).ok_or_else(|| {
            Error::Snapshot(format!("field {field} has realised chunks but no generator"))
        })?;
        let first = chunk * chunk_size;
        let last = (first + chunk_size).min(store.high_water);
        for cell in first..last {
            let value = column.get(cell).ok_or_else(|| store.no_slot(cell))?;
            if !js::same_value(value, store.generated_value(field, cell, space)?) {
                edits.push((cell, value));
            }
        }
    }
    out.extend(word(realised.len())?);
    out.extend(&realised);
    out.extend(word(edits.len())?);
    for (cell, value) in edits {
        out.extend(word(cell)?);
        out.extend(value.to_le_bytes());
    }
    Ok(())
}

/// Writes a world's evolving state as bytes.
pub(crate) fn write_snapshot(
    header: SnapshotHeader,
    stores: &[KindStore],
    space: &dyn Space,
) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    out.extend(MAGIC.to_le_bytes());
    out.extend(FORMAT_VERSION.to_le_bytes());
    out.extend(safe_double(header.tick)?);
    for value in header.rng {
        out.extend(value.to_le_bytes());
    }
    out.extend(safe_double(header.next_id)?);
    out.extend(word(stores.len())?);
    for store in stores {
        let high_water = store.high_water;
        out.extend(word(high_water)?);
        // An anchored kind's ids and liveness follow from the space (one living mote per cell, numbered when the world is built), so only a free kind stores them.
        if !store.spec.anchored {
            for id in store.ids.iter().take(high_water) {
                out.extend(safe_double(*id)?);
            }
            out.extend(store.alive.iter().take(high_water));
        }
        if store.dimensions > 0 {
            for value in store.positions.iter().take(high_water * store.dimensions) {
                out.extend(value.to_le_bytes());
            }
        }
        for field in 0..store.columns.len() {
            if store.generated.get(field).is_some_and(Option::is_some) {
                generated_bytes(store, field, space, &mut out)?;
            } else {
                out.extend(store.column(field)?.bytes(high_water));
            }
        }
    }
    Ok(out)
}

/// A cursor over the snapshot bytes that refuses to read past the end.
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

    fn word(&mut self) -> Result<u32> {
        let mut bytes = [0; WORD_BYTES];
        bytes.copy_from_slice(self.take(WORD_BYTES)?);
        Ok(u32::from_le_bytes(bytes))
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

    fn integer(&mut self) -> Result<u64> {
        let value = self.double()?;
        js::exact_u64(value)
            .ok_or_else(|| Error::Snapshot(format!("{value} is not a whole number")))
    }
}

fn truncated() -> Error {
    Error::Snapshot("the snapshot is truncated".to_owned())
}

fn read_generated(
    store: &mut KindStore,
    field: usize,
    reader: &mut Reader<'_>,
    space: &dyn Space,
) -> Result<()> {
    let chunks =
        store.generated.get(field).and_then(Option::as_ref).map_or(0, |state| state.realised.len());
    if reader.index()? != chunks {
        return Err(Error::Snapshot(format!(
            "the snapshot has a different chunk count for {}.{}",
            store.spec.name,
            store.field_name(field)
        )));
    }
    let mask = reader.take(chunks)?;
    for (chunk, flag) in mask.iter().enumerate() {
        if *flag == 1 {
            store.realise_chunk(field, chunk, space)?;
        }
    }
    let edit_count = reader.index()?;
    for _ in 0..edit_count {
        let cell = reader.index()?;
        let value = reader.double()?;
        if !store.column_mut(field)?.set(cell, value) {
            return Err(Error::Snapshot(format!("the snapshot edits the missing cell {cell}")));
        }
    }
    Ok(())
}

/// Reads a snapshot into freshly created stores of the same specification, returning the header.
pub(crate) fn read_snapshot(
    bytes: &[u8],
    stores: &mut [KindStore],
    space: &dyn Space,
) -> Result<SnapshotHeader> {
    let mut reader = Reader { bytes, offset: 0 };
    if bytes.len() < HEADER_WORDS * WORD_BYTES || reader.word()? != MAGIC {
        return Err(Error::Snapshot("these bytes are not a motes snapshot".to_owned()));
    }
    if reader.word()? != FORMAT_VERSION {
        return Err(Error::Snapshot("this snapshot has an unsupported format version".to_owned()));
    }
    let tick = reader.integer()?;
    let rng = [reader.word()?, reader.word()?, reader.word()?, reader.word()?];
    let next_id = reader.integer()?;
    if reader.index()? != stores.len() {
        return Err(Error::Snapshot("this snapshot has a different number of kinds".to_owned()));
    }
    for store in stores.iter_mut() {
        let high_water = reader.index()?;
        if store.spec.anchored && high_water != store.high_water {
            return Err(Error::Snapshot(format!(
                "the snapshot has {high_water} motes of {} but the space has {} cells",
                store.spec.name, store.high_water
            )));
        }
        // A free kind's ids, liveness and positions take this many bytes per slot, so a high-water mark the remaining bytes cannot hold is refused before any storage is allocated for it.
        let slot_bytes = DOUBLE_BYTES + 1 + DOUBLE_BYTES * store.dimensions;
        if !store.spec.anchored
            && high_water.checked_mul(slot_bytes).is_none_or(|needed| needed > reader.remaining())
        {
            return Err(truncated());
        }
        store.high_water = high_water;
        store.grow_to(high_water);
        if !store.spec.anchored {
            for slot in 0..high_water {
                let id = reader.integer()?;
                if let Some(entry) = store.ids.get_mut(slot) {
                    *entry = id;
                }
            }
            let alive = reader.take(high_water)?;
            store.alive.get_mut(..high_water).ok_or_else(truncated)?.copy_from_slice(alive);
        }
        if store.dimensions > 0 {
            let count = high_water * store.dimensions;
            for slot in 0..count {
                let value = reader.double()?;
                if let Some(entry) = store.positions.get_mut(slot) {
                    *entry = value;
                }
            }
        }
        for field in 0..store.columns.len() {
            if store.generated.get(field).is_some_and(Option::is_some) {
                read_generated(store, field, &mut reader, space)?;
            } else {
                let column = store.column_mut(field)?;
                let width = column.width();
                let raw = reader.take(high_water * width)?;
                column.load(raw);
            }
        }
        // The derived indexes are rebuilt from the arrays: living slots by id, dead slots into the free heap.
        store.slot_of_id.clear();
        store.free.clear();
        store.live_count = 0;
        for slot in 0..high_water {
            if store.is_alive(slot) {
                let id = store.ids.get(slot).copied().ok_or_else(|| store.no_slot(slot))?;
                store.slot_of_id.insert(id, slot);
                store.live_count += 1;
            } else {
                store.free.push(core::cmp::Reverse(slot));
            }
        }
    }
    if reader.offset != bytes.len() {
        return Err(Error::Snapshot("the snapshot has trailing bytes".to_owned()));
    }
    Ok(SnapshotHeader { tick, rng, next_id })
}
