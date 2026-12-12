//! Structure-of-arrays storage of the motes of one kind.

use crate::error::{Error, Result};
use crate::js;
use crate::kind::{Column, FieldSpec, KindSpec};
use crate::topology::Space;
use core::cmp::Reverse;
use std::collections::{BTreeMap, BinaryHeap};

/// The lazily realised state of one generated field: one flag per chunk, whether its cells have been filled from the generator.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GeneratedState {
    /// One flag (0 or 1) per chunk.
    pub realised: Vec<u8>,
}

/// The storage of every mote of one kind, as one typed column per field, so the layout can be shared with a worker or a GPU buffer without conversion.
///
/// A mote lives in a slot. An anchored kind has one slot per cell, slot equal to cell, created with the store. A free kind takes the lowest dead slot, or a new one at the high-water mark, so the layout is a function of which slots are dead and not of the order they died in; that is what lets a snapshot restore the identical layout.
#[derive(Debug, Clone)]
pub struct KindStore {
    pub(crate) spec: KindSpec,
    /// The number of coordinates of a free mote's position; zero for an anchored kind.
    pub(crate) dimensions: usize,
    /// One column per field, in declaration order.
    pub(crate) columns: Vec<Column>,
    /// The id of each slot. A dead slot keeps the id of its last mote.
    pub(crate) ids: Vec<u64>,
    /// Whether each slot holds a living mote (0 or 1).
    pub(crate) alive: Vec<u8>,
    /// `dimensions` coordinates per slot.
    pub(crate) positions: Vec<f64>,
    /// Slots at or beyond this have never been used.
    pub(crate) high_water: usize,
    /// The dead slots below `high_water`, lowest first.
    pub(crate) free: BinaryHeap<Reverse<usize>>,
    /// The slot of each living mote, by id.
    pub(crate) slot_of_id: BTreeMap<u64, usize>,
    /// The number of living motes.
    pub(crate) live_count: usize,
    /// The cell each slot's mote is in, `None` when it is dead, anchored or outside a bounded space.
    pub(crate) cell_of_slot: Vec<Option<usize>>,
    /// The living free motes of each occupied cell, in the order they arrived.
    buckets: BTreeMap<usize, Vec<usize>>,
    /// The generated state of each field, `None` for a stored field.
    pub(crate) generated: Vec<Option<GeneratedState>>,
}

impl KindStore {
    /// Creates the storage of a kind in a space: one living mote per cell for an anchored kind, none for a free kind.
    pub(crate) fn new(spec: KindSpec, space: &dyn Space) -> Self {
        let cell_count = space.cell_count();
        let slots = if spec.anchored { cell_count } else { 0 };
        let dimensions = if spec.anchored { 0 } else { space.dimensions() };
        let columns = spec
            .fields
            .iter()
            .map(|(_, field)| Column::filled(field.field_type, slots, field.initial))
            .collect();
        let generated = spec
            .fields
            .iter()
            .map(|(_, field)| {
                field.generator.as_ref().map(|generator| GeneratedState {
                    realised: vec![0; cell_count.div_ceil(generator.chunk_size)],
                })
            })
            .collect();
        Self {
            dimensions,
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
            generated,
            spec,
        }
    }

    /// The index of a field.
    pub(crate) fn field_index(&self, name: &str) -> Result<usize> {
        self.spec.fields.iter().position(|(field, _)| field == name).ok_or_else(|| {
            Error::UnknownField { kind: self.spec.name.clone(), field: name.to_owned() }
        })
    }

    /// The specification of a field by index.
    pub(crate) fn field_spec(&self, index: usize) -> Result<&FieldSpec> {
        self.spec.fields.get(index).map(|(_, field)| field).ok_or_else(|| self.missing_field(index))
    }

    fn missing_field(&self, index: usize) -> Error {
        Error::UnknownField { kind: self.spec.name.clone(), field: format!("#{index}") }
    }

    pub(crate) fn column(&self, index: usize) -> Result<&Column> {
        self.columns.get(index).ok_or_else(|| self.missing_field(index))
    }

    pub(crate) fn column_mut(&mut self, index: usize) -> Result<&mut Column> {
        let error = self.missing_field(index);
        self.columns.get_mut(index).ok_or(error)
    }

    /// The error for a slot beyond the store.
    pub(crate) fn no_slot(&self, slot: usize) -> Error {
        Error::OutOfRange(format!("{} has no slot {slot}", self.spec.name))
    }

    /// The value a generated field has at a cell before any behaviour changes it, rounded to the field's quantum when it is conserved.
    pub(crate) fn generated_value(
        &self,
        field: usize,
        cell: usize,
        space: &dyn Space,
    ) -> Result<f64> {
        let spec = self.field_spec(field)?;
        let generator = spec.generator.as_ref().ok_or_else(|| {
            Error::InvalidArgument(format!(
                "{}.{} is not generated",
                self.spec.name,
                self.field_name(field)
            ))
        })?;
        let value = (generator.generate)(cell, space, generator.seed)?;
        Ok(spec.quantum.map_or(value, |quantum| js::round(value / quantum) * quantum))
    }

    pub(crate) fn field_name(&self, field: usize) -> &str {
        self.spec.fields.get(field).map_or("", |(name, _)| name.as_str())
    }

    /// The chunk size of a generated field.
    pub(crate) fn chunk_size(&self, field: usize) -> Option<usize> {
        self.spec.fields.get(field)?.1.generator.as_ref().map(|generator| generator.chunk_size)
    }

    /// Fills a chunk of a generated field from its generator, if it has not been filled yet. Does nothing for a stored field or a chunk beyond the field.
    pub(crate) fn realise_chunk(
        &mut self,
        field: usize,
        chunk: usize,
        space: &dyn Space,
    ) -> Result<()> {
        let Some(chunk_size) = self.chunk_size(field) else { return Ok(()) };
        let Some(Some(state)) = self.generated.get(field) else { return Ok(()) };
        if state.realised.get(chunk).is_none_or(|flag| *flag == 1) {
            return Ok(());
        }
        let first = chunk * chunk_size;
        let last = (first + chunk_size).min(self.high_water);
        for cell in first..last {
            let value = self.generated_value(field, cell, space)?;
            self.column_mut(field)?.set(cell, value);
        }
        if let Some(Some(state)) = self.generated.get_mut(field)
            && let Some(flag) = state.realised.get_mut(chunk)
        {
            *flag = 1;
        }
        Ok(())
    }

    /// Fills every chunk of every generated field.
    pub(crate) fn realise_all(&mut self, space: &dyn Space) -> Result<()> {
        for field in 0..self.generated.len() {
            let chunks = self
                .generated
                .get(field)
                .and_then(Option::as_ref)
                .map_or(0, |state| state.realised.len());
            for chunk in 0..chunks {
                self.realise_chunk(field, chunk, space)?;
            }
        }
        Ok(())
    }

    fn realise_slot(&mut self, field: usize, slot: usize, space: &dyn Space) -> Result<()> {
        if let Some(chunk_size) = self.chunk_size(field) {
            self.realise_chunk(field, slot / chunk_size, space)?;
        }
        Ok(())
    }

    /// Reads a field of a mote, realising its chunk first when the field is generated.
    pub(crate) fn read(&mut self, field: usize, slot: usize, space: &dyn Space) -> Result<f64> {
        self.realise_slot(field, slot, space)?;
        self.column(field)?.get(slot).ok_or_else(|| self.no_slot(slot))
    }

    /// Writes a field of a mote, realising its chunk first when the field is generated so the write is kept as an edit of the generated value.
    pub(crate) fn write(
        &mut self,
        field: usize,
        slot: usize,
        value: f64,
        space: &dyn Space,
    ) -> Result<()> {
        self.realise_slot(field, slot, space)?;
        if self.column_mut(field)?.set(slot, value) { Ok(()) } else { Err(self.no_slot(slot)) }
    }

    /// Grows every per-slot array to `length` slots, new slots dead, at the fields' initial values.
    pub(crate) fn grow_to(&mut self, length: usize) {
        if length <= self.ids.len() {
            return;
        }
        for (column, (_, field)) in self.columns.iter_mut().zip(&self.spec.fields) {
            column.resize(length, field.initial);
        }
        self.ids.resize(length, 0);
        self.alive.resize(length, 0);
        self.positions.resize(length * self.dimensions, 0.0);
        self.cell_of_slot.resize(length, None);
    }

    /// Takes the lowest free slot of a free kind, growing the store if there is none, and resets its fields to their initial values.
    pub(crate) fn allocate(&mut self) -> Result<usize> {
        let slot = if let Some(Reverse(reused)) = self.free.pop() {
            reused
        } else {
            let slot = self.high_water;
            self.high_water += 1;
            self.grow_to(self.high_water);
            slot
        };
        for index in 0..self.columns.len() {
            let initial = self.field_spec(index)?.initial;
            self.column_mut(index)?.set(slot, initial);
        }
        if let Some(flag) = self.alive.get_mut(slot) {
            *flag = 1;
        }
        self.live_count += 1;
        Ok(slot)
    }

    /// Whether a slot holds a living mote.
    pub(crate) fn is_alive(&self, slot: usize) -> bool {
        self.alive.get(slot).is_some_and(|flag| *flag == 1)
    }

    /// Frees the slot of a living mote of a free kind.
    pub(crate) fn release(&mut self, slot: usize) -> Result<()> {
        if !self.is_alive(slot) {
            return Err(Error::NotAllowed(format!(
                "slot {slot} of {} is not a living mote",
                self.spec.name
            )));
        }
        self.unindex_slot(slot);
        if let Some(id) = self.ids.get(slot) {
            self.slot_of_id.remove(id);
        }
        if let Some(flag) = self.alive.get_mut(slot) {
            *flag = 0;
        }
        self.live_count -= 1;
        self.free.push(Reverse(slot));
        Ok(())
    }

    /// The position of a free mote's slot.
    pub(crate) fn position(&self, slot: usize) -> Result<&[f64]> {
        let start = slot * self.dimensions;
        self.positions.get(start..start + self.dimensions).ok_or_else(|| self.no_slot(slot))
    }

    /// Sets the position of a free mote's slot.
    pub(crate) fn set_position(&mut self, slot: usize, point: &[f64]) -> Result<()> {
        if point.len() != self.dimensions {
            return Err(Error::InvalidArgument(format!(
                "{} needs {} position coordinates, received {}",
                self.spec.name,
                self.dimensions,
                point.len()
            )));
        }
        let start = slot * self.dimensions;
        let error = self.no_slot(slot);
        self.positions.get_mut(start..start + self.dimensions).ok_or(error)?.copy_from_slice(point);
        Ok(())
    }

    /// Records which cell a living free mote is in, from its position.
    pub(crate) fn index_slot(&mut self, slot: usize, space: &dyn Space) -> Result<()> {
        if self.dimensions == 0 {
            return Ok(());
        }
        let cell = space.cell_containing(self.position(slot)?)?;
        if let Some(entry) = self.cell_of_slot.get_mut(slot) {
            *entry = cell;
        }
        if let Some(cell) = cell {
            self.buckets.entry(cell).or_default().push(slot);
        }
        Ok(())
    }

    /// Forgets the cell of a free mote, before it moves or dies.
    pub(crate) fn unindex_slot(&mut self, slot: usize) {
        let Some(entry) = self.cell_of_slot.get_mut(slot) else { return };
        let Some(cell) = entry.take() else { return };
        if let Some(bucket) = self.buckets.get_mut(&cell) {
            if let Some(at) = bucket.iter().position(|other| *other == slot) {
                bucket.remove(at);
            }
            if bucket.is_empty() {
                self.buckets.remove(&cell);
            }
        }
    }

    /// Rebuilds the cell index of every living free mote from the positions.
    pub(crate) fn rebuild_index(&mut self, space: &dyn Space) -> Result<()> {
        self.buckets.clear();
        self.cell_of_slot.fill(None);
        for slot in 0..self.high_water {
            if self.is_alive(slot) {
                self.index_slot(slot, space)?;
            }
        }
        Ok(())
    }

    /// The living free motes in a cell, in ascending slot order.
    pub(crate) fn occupants_of(&self, cell: usize) -> Vec<usize> {
        let mut slots = self.buckets.get(&cell).map_or_else(Vec::new, Clone::clone);
        slots.sort_unstable();
        slots
    }

    /// The sum of a field over the living motes, added in slot order.
    pub(crate) fn total(&mut self, field: usize, space: &dyn Space) -> Result<f64> {
        self.realise_all(space)?;
        let column = self.column(field)?;
        let mut sum = 0.0;
        for slot in 0..self.high_water {
            if self.is_alive(slot) {
                sum += column.get(slot).ok_or_else(|| self.no_slot(slot))?;
            }
        }
        Ok(sum)
    }
}
