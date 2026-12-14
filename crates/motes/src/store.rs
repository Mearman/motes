//! Structure-of-arrays storage of the motes of one kind, supporting dense arrays and zero-RAM sparse chunked pages.

use crate::error::{Error, Result};
use crate::js;
use crate::kind::{Column, KindSpec, StorageMode};
use crate::topology::{CellId, Space};
use core::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet, BinaryHeap};

/// Storage backing one kind of mote.
#[derive(Debug, Clone)]
pub enum StoreBacking {
    /// Contiguous columns for dense anchored kinds (`cell_count` slots) and free kinds (`high_water` slots).
    Dense {
        columns: Vec<Column>,
        /// Free kind per-slot metadata (empty for anchored kinds).
        ids: Vec<u64>,
        alive: Vec<u8>,
        positions: Vec<f64>,
        high_water: usize,
        free: BinaryHeap<Reverse<usize>>,
        slot_of_id: BTreeMap<u64, usize>,
        live_count: usize,
        cell_of_slot: Vec<Option<CellId>>,
        buckets: BTreeMap<CellId, Vec<usize>>,
    },
    /// Zero-RAM untouched chunk pages keyed by `cell / chunk_size`, strictly for anchored kinds.
    Sparse { chunk_size: u64, cell_count: CellId, pages: BTreeMap<u64, Vec<Column>> },
}

/// The storage of every mote of one kind.
#[derive(Debug, Clone)]
pub struct KindStore {
    pub(crate) spec: KindSpec,
    /// The number of coordinates of a free mote's position; zero for an anchored kind.
    pub(crate) dimensions: usize,
    pub(crate) backing: StoreBacking,
}

impl KindStore {
    /// Creates storage for a kind in `space`:
    /// - dense anchored: evaluates generated fields up front so reads are pure `&self` and snapshots stay observation-invariant;
    /// - sparse anchored: allocates zero pages until written;
    /// - free: starts empty.
    pub(crate) fn new(spec: KindSpec, space: &dyn Space) -> Result<Self> {
        let cell_count = space.cell_count();
        let dimensions = if spec.anchored { 0 } else { space.dimensions() };
        let backing = match spec.storage {
            StorageMode::Dense => {
                let slots = if spec.anchored { js::cell_to_usize(cell_count)? } else { 0 };
                let mut columns: Vec<Column> = spec
                    .fields
                    .iter()
                    .map(|(_, field)| Column::filled(field.field_type, slots, field.initial))
                    .collect();
                if spec.anchored {
                    for (field_idx, (_, field)) in spec.fields.iter().enumerate() {
                        if let Some(generator) = &field.generator {
                            for slot in 0..slots {
                                let cell = js::usize_to_cell(slot)?;
                                let raw = (generator.generate)(cell, space, generator.seed)?;
                                let value = field.quantum.map_or(raw, |q| js::round(raw / q) * q);
                                if let Some(col) = columns.get_mut(field_idx) {
                                    col.set(slot, value);
                                }
                            }
                        }
                    }
                }
                StoreBacking::Dense {
                    columns,
                    ids: vec![0; slots],
                    alive: vec![u8::from(spec.anchored); slots],
                    positions: Vec::new(),
                    high_water: slots,
                    free: BinaryHeap::new(),
                    slot_of_id: BTreeMap::new(),
                    live_count: slots,
                    cell_of_slot: vec![None; slots],
                    buckets: BTreeMap::new(),
                }
            }
            StorageMode::Sparse { chunk_size } => {
                StoreBacking::Sparse { chunk_size, cell_count, pages: BTreeMap::new() }
            }
        };
        Ok(Self { spec, dimensions, backing })
    }

    pub(crate) const fn is_sparse(&self) -> bool {
        matches!(self.backing, StoreBacking::Sparse { .. })
    }

    pub(crate) fn high_water_cells(&self) -> u64 {
        match &self.backing {
            StoreBacking::Dense { high_water, .. } => {
                let Ok(n) = u64::try_from(*high_water) else {
                    return 0;
                };
                n
            }
            StoreBacking::Sparse { cell_count, .. } => *cell_count,
        }
    }

    pub(crate) fn field_index(&self, name: &str) -> Result<usize> {
        self.spec.fields.iter().position(|(field, _)| field == name).ok_or_else(|| {
            Error::UnknownField { kind: self.spec.name.clone(), field: name.to_owned() }
        })
    }

    pub(crate) fn field_spec(&self, index: usize) -> Result<&crate::kind::FieldSpec> {
        self.spec.fields.get(index).map(|(_, field)| field).ok_or_else(|| self.missing_field(index))
    }

    fn missing_field(&self, index: usize) -> Error {
        Error::UnknownField { kind: self.spec.name.clone(), field: format!("#{index}") }
    }

    pub(crate) fn field_name(&self, field: usize) -> &str {
        self.spec.fields.get(field).map_or("", |(name, _)| name.as_str())
    }

    pub(crate) fn no_slot(&self, slot: CellId) -> Error {
        Error::OutOfRange(format!("{} has no slot {slot}", self.spec.name))
    }

    /// The pure baseline value of `field` at `cell` before any edits: generated value if a generator exists, otherwise the field's initial value coerced to its storage type.
    pub(crate) fn baseline_value(
        &self,
        field: usize,
        cell: CellId,
        space: &dyn Space,
    ) -> Result<f64> {
        let spec = self.field_spec(field)?;
        let raw = if let Some(generator) = &spec.generator {
            let generated = (generator.generate)(cell, space, generator.seed)?;
            spec.quantum.map_or(generated, |quantum| js::round(generated / quantum) * quantum)
        } else {
            spec.initial
        };
        Ok(Column::coerce(spec.field_type, raw))
    }

    /// Reads a field purely (`&self`), evaluating untouched sparse cells on the fly without allocating or mutating state.
    pub(crate) fn read(&self, field: usize, slot: CellId, space: &dyn Space) -> Result<f64> {
        let _ = self.field_spec(field)?;
        match &self.backing {
            StoreBacking::Dense { columns, high_water, .. } => {
                let idx = js::cell_to_usize(slot).map_err(|_| self.no_slot(slot))?;
                if idx >= *high_water {
                    return Err(self.no_slot(slot));
                }
                columns
                    .get(field)
                    .ok_or_else(|| self.missing_field(field))?
                    .get(idx)
                    .ok_or_else(|| self.no_slot(slot))
            }
            StoreBacking::Sparse { chunk_size, cell_count, pages } => {
                if slot >= *cell_count {
                    return Err(self.no_slot(slot));
                }
                let chunk_id = slot / *chunk_size;
                if let Some(page) = pages.get(&chunk_id) {
                    let offset = js::cell_to_usize(slot % *chunk_size)?;
                    page.get(field)
                        .ok_or_else(|| self.missing_field(field))?
                        .get(offset)
                        .ok_or_else(|| self.no_slot(slot))
                } else {
                    self.baseline_value(field, slot, space)
                }
            }
        }
    }

    /// Writes a field, materialising the owning sparse chunk page if needed.
    pub(crate) fn write(
        &mut self,
        field: usize,
        slot: CellId,
        value: f64,
        space: &dyn Space,
    ) -> Result<()> {
        let _ = self.field_spec(field)?;
        match &self.backing {
            StoreBacking::Dense { high_water, .. } => {
                let idx = js::cell_to_usize(slot).map_err(|_| self.no_slot(slot))?;
                if idx >= *high_water {
                    return Err(self.no_slot(slot));
                }
                let col = self.dense_column_mut(field)?;
                if col.set(idx, value) { Ok(()) } else { Err(self.no_slot(slot)) }
            }
            StoreBacking::Sparse { chunk_size, cell_count, .. } => {
                if slot >= *cell_count {
                    return Err(self.no_slot(slot));
                }
                let chunk_size = *chunk_size;
                let chunk_id = slot / chunk_size;
                let offset = js::cell_to_usize(slot % chunk_size)?;
                self.ensure_sparse_page(chunk_id, space)?;
                let mut set_result: Option<bool> = None;
                let mut missing_page = false;
                if let StoreBacking::Sparse { pages, .. } = &mut self.backing {
                    if let Some(page) = pages.get_mut(&chunk_id) {
                        if let Some(col) = page.get_mut(field) {
                            set_result = Some(col.set(offset, value));
                        }
                    } else {
                        missing_page = true;
                    }
                }
                if missing_page {
                    return Err(self.no_slot(slot));
                }
                match set_result {
                    Some(true) => Ok(()),
                    Some(false) => Err(self.no_slot(slot)),
                    None => Err(self.missing_field(field)),
                }
            }
        }
    }

    fn ensure_sparse_page(&mut self, chunk_id: u64, space: &dyn Space) -> Result<()> {
        let (chunk_size, cell_count, already) = match &self.backing {
            StoreBacking::Sparse { chunk_size, cell_count, pages } => {
                (*chunk_size, *cell_count, pages.contains_key(&chunk_id))
            }
            StoreBacking::Dense { .. } => return Ok(()),
        };
        if already {
            return Ok(());
        }
        let first = chunk_id * chunk_size;
        let len_u64 = (cell_count - first).min(chunk_size);
        let len = js::cell_to_usize(len_u64)?;
        let mut cols = Vec::with_capacity(self.spec.fields.len());
        for (field_idx, (_, field)) in self.spec.fields.iter().enumerate() {
            let mut col = Column::filled(field.field_type, len, field.initial);
            if field.generator.is_some() {
                for offset in 0..len {
                    let cell = first + js::usize_to_cell(offset)?;
                    let val = self.baseline_value(field_idx, cell, space)?;
                    col.set(offset, val);
                }
            }
            cols.push(col);
        }
        if let StoreBacking::Sparse { pages, .. } = &mut self.backing {
            pages.insert(chunk_id, cols);
        }
        Ok(())
    }

    /// Evicts sparse chunk pages whose cells all equal their pure baseline across every field.
    pub(crate) fn compact_unchanged_chunks(&mut self, space: &dyn Space) -> Result<usize> {
        let StoreBacking::Sparse { chunk_size, cell_count, pages } = &self.backing else {
            return Ok(0);
        };
        let chunk_size = *chunk_size;
        let cell_count = *cell_count;
        let mut to_remove = Vec::new();
        for (&chunk_id, page) in pages {
            let first = chunk_id * chunk_size;
            let len = js::cell_to_usize((cell_count - first).min(chunk_size))?;
            let mut unchanged = true;
            'fields: for (field_idx, col) in page.iter().enumerate() {
                for offset in 0..len {
                    let cell = first + js::usize_to_cell(offset)?;
                    let Some(val) = col.get(offset) else {
                        unchanged = false;
                        break 'fields;
                    };
                    let base = self.baseline_value(field_idx, cell, space)?;
                    if !js::same_value(val, base) {
                        unchanged = false;
                        break 'fields;
                    }
                }
            }
            if unchanged {
                to_remove.push(chunk_id);
            }
        }
        let evicted = to_remove.len();
        if let StoreBacking::Sparse { pages, .. } = &mut self.backing {
            for id in to_remove {
                pages.remove(&id);
            }
        }
        Ok(evicted)
    }

    /// Returns all currently materialised cells in ascending order (sparse kinds only; dense returns empty or `0..high_water` via `living_slots`).
    pub(crate) fn materialised_cells(&self) -> Result<Vec<CellId>> {
        let StoreBacking::Sparse { chunk_size, cell_count, pages } = &self.backing else {
            return Ok(Vec::new());
        };
        let mut out = Vec::new();
        for (&chunk_id, page) in pages {
            let first = chunk_id * *chunk_size;
            let len = page.first().map_or(0, Column::len);
            for offset in 0..len {
                let cell = first + js::usize_to_cell(offset)?;
                if cell < *cell_count {
                    out.push(cell);
                }
            }
        }
        Ok(out)
    }

    pub(crate) fn materialised_chunk_count(&self) -> usize {
        match &self.backing {
            StoreBacking::Sparse { pages, .. } => pages.len(),
            StoreBacking::Dense { .. } => 0,
        }
    }

    pub(crate) fn dense_column(&self, index: usize) -> Result<&Column> {
        match &self.backing {
            StoreBacking::Dense { columns, .. } => {
                columns.get(index).ok_or_else(|| self.missing_field(index))
            }
            StoreBacking::Sparse { .. } => Err(Error::NotAllowed(format!(
                "{} uses sparse storage and has no dense column",
                self.spec.name
            ))),
        }
    }

    pub(crate) fn dense_column_mut(&mut self, index: usize) -> Result<&mut Column> {
        let error = self.missing_field(index);
        match &mut self.backing {
            StoreBacking::Dense { columns, .. } => columns.get_mut(index).ok_or(error),
            StoreBacking::Sparse { .. } => Err(Error::NotAllowed(format!(
                "{} uses sparse storage and has no dense column",
                self.spec.name
            ))),
        }
    }

    pub(crate) fn grow_dense_to(&mut self, length: usize) -> Result<()> {
        let spec_fields = &self.spec.fields;
        let dimensions = self.dimensions;
        let StoreBacking::Dense { columns, ids, alive, positions, cell_of_slot, .. } =
            &mut self.backing
        else {
            return Err(Error::NotAllowed("cannot resize sparse backing".to_owned()));
        };
        if length <= ids.len() {
            return Ok(());
        }
        for (column, (_, field)) in columns.iter_mut().zip(spec_fields) {
            column.resize(length, field.initial);
        }
        ids.resize(length, 0);
        alive.resize(length, 0);
        positions.resize(length * dimensions, 0.0);
        cell_of_slot.resize(length, None);
        Ok(())
    }

    pub(crate) fn allocate(&mut self) -> Result<usize> {
        let slot = match &mut self.backing {
            StoreBacking::Dense { free, high_water, .. } => {
                if let Some(Reverse(reused)) = free.pop() {
                    reused
                } else {
                    let s = *high_water;
                    *high_water += 1;
                    s
                }
            }
            StoreBacking::Sparse { .. } => {
                return Err(Error::NotAllowed(format!(
                    "{} is anchored sparse and cannot allocate free slots",
                    self.spec.name
                )));
            }
        };
        let high_water_after = match &self.backing {
            StoreBacking::Dense { high_water, .. } => *high_water,
            StoreBacking::Sparse { .. } => 0,
        };
        self.grow_dense_to(high_water_after)?;
        for index in 0..self.spec.fields.len() {
            let initial = self.field_spec(index)?.initial;
            self.dense_column_mut(index)?.set(slot, initial);
        }
        if let StoreBacking::Dense { alive, live_count, .. } = &mut self.backing {
            if let Some(flag) = alive.get_mut(slot) {
                *flag = 1;
            }
            *live_count += 1;
        }
        Ok(slot)
    }

    pub(crate) fn is_alive(&self, slot: usize) -> bool {
        match &self.backing {
            StoreBacking::Dense { alive, .. } => alive.get(slot).is_some_and(|flag| *flag == 1),
            StoreBacking::Sparse { cell_count, .. } => {
                u64::try_from(slot).is_ok_and(|c| c < *cell_count)
            }
        }
    }

    pub(crate) fn release(&mut self, slot: usize) -> Result<()> {
        if !self.is_alive(slot) {
            return Err(Error::NotAllowed(format!(
                "slot {slot} of {} is not a living mote",
                self.spec.name
            )));
        }
        self.unindex_slot(slot);
        let name = self.spec.name.clone();
        let StoreBacking::Dense { ids, alive, slot_of_id, live_count, free, .. } =
            &mut self.backing
        else {
            return Err(Error::NotAllowed(format!("{name} is anchored and cannot release slots")));
        };
        if let Some(id) = ids.get(slot) {
            slot_of_id.remove(id);
        }
        if let Some(flag) = alive.get_mut(slot) {
            *flag = 0;
        }
        *live_count -= 1;
        free.push(Reverse(slot));
        Ok(())
    }

    pub(crate) fn position(&self, slot: usize) -> Result<&[f64]> {
        let cell = js::usize_to_cell(slot)?;
        let StoreBacking::Dense { positions, .. } = &self.backing else {
            return Err(self.no_slot(cell));
        };
        let start = slot * self.dimensions;
        positions.get(start..start + self.dimensions).ok_or_else(|| self.no_slot(cell))
    }

    pub(crate) fn set_position(&mut self, slot: usize, point: &[f64]) -> Result<()> {
        if point.len() != self.dimensions {
            return Err(Error::InvalidArgument(format!(
                "{} needs {} position coordinates, received {}",
                self.spec.name,
                self.dimensions,
                point.len()
            )));
        }
        let cell = js::usize_to_cell(slot)?;
        let no_slot = self.no_slot(cell);
        let start = slot * self.dimensions;
        let StoreBacking::Dense { positions, .. } = &mut self.backing else {
            return Err(no_slot);
        };
        positions.get_mut(start..start + self.dimensions).ok_or(no_slot)?.copy_from_slice(point);
        Ok(())
    }

    pub(crate) fn index_slot(&mut self, slot: usize, space: &dyn Space) -> Result<()> {
        if self.dimensions == 0 {
            return Ok(());
        }
        let cell = space.cell_containing(self.position(slot)?)?;
        let StoreBacking::Dense { cell_of_slot, buckets, .. } = &mut self.backing else {
            return Ok(());
        };
        if let Some(entry) = cell_of_slot.get_mut(slot) {
            *entry = cell;
        }
        if let Some(cell) = cell {
            buckets.entry(cell).or_default().push(slot);
        }
        Ok(())
    }

    pub(crate) fn unindex_slot(&mut self, slot: usize) {
        let StoreBacking::Dense { cell_of_slot, buckets, .. } = &mut self.backing else {
            return;
        };
        let Some(entry) = cell_of_slot.get_mut(slot) else { return };
        let Some(cell) = entry.take() else { return };
        if let Some(bucket) = buckets.get_mut(&cell) {
            if let Some(at) = bucket.iter().position(|other| *other == slot) {
                bucket.remove(at);
            }
            if bucket.is_empty() {
                buckets.remove(&cell);
            }
        }
    }

    pub(crate) fn rebuild_index(&mut self, space: &dyn Space) -> Result<()> {
        let high_water = match &mut self.backing {
            StoreBacking::Dense { buckets, cell_of_slot, high_water, .. } => {
                buckets.clear();
                cell_of_slot.fill(None);
                *high_water
            }
            StoreBacking::Sparse { .. } => return Ok(()),
        };
        for slot in 0..high_water {
            if self.is_alive(slot) {
                self.index_slot(slot, space)?;
            }
        }
        Ok(())
    }

    pub(crate) fn occupants_of(&self, cell: CellId) -> Result<Vec<CellId>> {
        let StoreBacking::Dense { buckets, .. } = &self.backing else {
            return Ok(Vec::new());
        };
        let mut slots = buckets.get(&cell).map_or_else(Vec::new, Clone::clone);
        slots.sort_unstable();
        slots.into_iter().map(js::usize_to_cell).collect()
    }

    pub(crate) fn occupied_cells(&self, out: &mut BTreeSet<CellId>) {
        if let StoreBacking::Dense { buckets, .. } = &self.backing {
            out.extend(buckets.keys().copied());
        }
    }

    pub(crate) fn live_count(&self) -> u64 {
        match &self.backing {
            StoreBacking::Dense { live_count, .. } => {
                let Ok(n) = u64::try_from(*live_count) else {
                    return 0;
                };
                n
            }
            StoreBacking::Sparse { cell_count, .. } => *cell_count,
        }
    }

    /// Sums a field purely (`&self`) over living motes. Refuses sparse kinds larger than `262_144` cells (use [`Self::materialised_total`] instead).
    pub(crate) fn total(&self, field: usize, space: &dyn Space) -> Result<f64> {
        let _ = self.field_spec(field)?;
        match &self.backing {
            StoreBacking::Dense { columns, high_water, alive, .. } => {
                let col = columns.get(field).ok_or_else(|| self.missing_field(field))?;
                let mut sum = 0.0;
                for slot in 0..*high_water {
                    if alive.get(slot).is_some_and(|flag| *flag == 1) {
                        let cell = js::usize_to_cell(slot)?;
                        sum += col.get(slot).ok_or_else(|| self.no_slot(cell))?;
                    }
                }
                Ok(sum)
            }
            StoreBacking::Sparse { cell_count, .. } => {
                const MAX_FULL_SPARSE_TOTAL: u64 = 262_144;
                if *cell_count > MAX_FULL_SPARSE_TOTAL {
                    return Err(Error::NotAllowed(format!(
                        "{}.{} spans {} sparse cells; use materialised_total instead",
                        self.spec.name,
                        self.field_name(field),
                        cell_count
                    )));
                }
                let mut sum = 0.0;
                for cell in 0..*cell_count {
                    sum += self.read(field, cell, space)?;
                }
                Ok(sum)
            }
        }
    }

    /// Sums a field strictly over currently materialised cells of a sparse kind (or all living motes of a dense kind).
    pub(crate) fn materialised_total(&self, field: usize, space: &dyn Space) -> Result<f64> {
        let _ = self.field_spec(field)?;
        match &self.backing {
            StoreBacking::Dense { .. } => self.total(field, space),
            StoreBacking::Sparse { chunk_size, cell_count, pages } => {
                let mut sum = 0.0;
                for (&chunk_id, page) in pages {
                    let first = chunk_id * *chunk_size;
                    let col = page.get(field).ok_or_else(|| self.missing_field(field))?;
                    for offset in 0..col.len() {
                        let cell = first + js::usize_to_cell(offset)?;
                        if cell < *cell_count {
                            sum += col.get(offset).ok_or_else(|| self.no_slot(cell))?;
                        }
                    }
                }
                Ok(sum)
            }
        }
    }

    /// Canonical ascending `(cell, value)` edits differing from `baseline_value`.
    pub(crate) fn snapshot_edits(
        &self,
        field: usize,
        space: &dyn Space,
    ) -> Result<Vec<(CellId, f64)>> {
        let mut edits = Vec::new();
        match &self.backing {
            StoreBacking::Dense { columns, high_water, .. } => {
                let col = columns.get(field).ok_or_else(|| self.missing_field(field))?;
                for slot in 0..*high_water {
                    let cell = js::usize_to_cell(slot)?;
                    let value = col.get(slot).ok_or_else(|| self.no_slot(cell))?;
                    if !js::same_value(value, self.baseline_value(field, cell, space)?) {
                        edits.push((cell, value));
                    }
                }
            }
            StoreBacking::Sparse { chunk_size, cell_count, pages } => {
                for (&chunk_id, page) in pages {
                    let first = chunk_id * *chunk_size;
                    let col = page.get(field).ok_or_else(|| self.missing_field(field))?;
                    for offset in 0..col.len() {
                        let cell = first + js::usize_to_cell(offset)?;
                        if cell >= *cell_count {
                            break;
                        }
                        let value = col.get(offset).ok_or_else(|| self.no_slot(cell))?;
                        if !js::same_value(value, self.baseline_value(field, cell, space)?) {
                            edits.push((cell, value));
                        }
                    }
                }
            }
        }
        Ok(edits)
    }
}
