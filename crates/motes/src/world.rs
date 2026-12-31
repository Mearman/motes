//! Worlds: kinds of mote in a space, advanced tick by tick by systems with active-set scoping and deterministic delayed signals.

use crate::error::{Error, Result};
use crate::js;
use crate::kind::{Column, KindSpec};
use crate::pen::{Drawing, MAX_STROKES, Pen, STROKES_PER_CELL, Stroke, check_width};
use crate::rng::Rng;
use crate::snapshot::{SnapshotHeader, read_snapshot, write_snapshot};
use crate::store::{KindStore, StoreBacking};
use crate::topology::{CellId, Link, Space, no_cell};
use crate::transfer::{Transfer, settle_transfers, settle_transfers_sparse};
use core::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

/// The cells on a side of the widest square world a registered model offers.
const LARGEST_SIDE: u64 = 256;

/// The cells of the widest square world a registered model offers.
const LARGEST_WORLD_CELLS: u64 = LARGEST_SIDE * LARGEST_SIDE;

// The drawing's bound is sixteen strokes for each cell of the largest world.
const _: () = assert!(MAX_STROKES == 1 << 20 && STROKES_PER_CELL * LARGEST_WORLD_CELLS == 1 << 20);

/// The passes the document format lets a loop make for each cell of the largest world, counting the constant counts and guards of loops nested in one another (`MAX_LOOP_PRODUCT` in `src/document/loop-bounds.ts`).
const PASSES_PER_CELL: u64 = 256;

/// The most steps of work one tick may do, counted as the motes its systems visit.
///
/// It is 256 passes for each cell of the largest world, which is the most one nest of loops may make in a document, so a tick may do as much as one such nest. A system that visits a mote spends one step, so a tick of 256 systems over the largest world's cells spends exactly the budget. The model API of each language counts the passes of its loop helpers and the elements its list helpers touch against the same number, and the table `test/fixtures/model-api-members.json` holds it for all three.
///
/// A tick that would pass the budget is refused with [`Error::WorkBudget`] before the system that passes it runs, so the refusal does not depend on what the systems do.
pub const TICK_WORK_BUDGET: u64 = PASSES_PER_CELL * LARGEST_WORLD_CELLS;

/// Maximum cell count permitted for a `SystemScope::All` dense pass.
pub const MAX_DENSE_VISIT: u64 = 1_000_000;

/// How a system visits the motes of its kind.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UpdateMode {
    /// Motes act one after another in an order shuffled from the world's generator each pass, and each sees the writes of those before it.
    Sequential,
    /// Every mote reads the values as they were when the pass began and its writes take effect together when it ends, so the result does not depend on the order of visit.
    Synchronous,
}

/// Which cells or motes a system pass visits each tick.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SystemScope {
    /// Visit every living mote (dense anchored kinds and free kinds). Refused for sparse anchored kinds above [`MAX_DENSE_VISIT`].
    All,
    /// Visit only cells in the deterministic active set (focus regions, woken/materialised cells, occupied cells, signal recipients) expanded by `halo` local neighbour rings.
    Active {
        /// Number of local neighbour rings around each active seed cell.
        halo: u32,
    },
}

/// A deterministic region of interest pinned in simulation state (not camera state) that keeps its surrounding patch cells active.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct FocusRegion {
    /// Stable caller-assigned region identifier.
    pub id: u32,
    /// Center cell of the focus region.
    pub center: CellId,
    /// Number of neighbour rings around `center` kept active.
    pub radius: u32,
}

/// A deterministic delayed signal queued for delivery at `deliver_tick`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Signal {
    /// Tick at which the signal becomes visible at `target`.
    pub deliver_tick: u64,
    /// Originating cell.
    pub source: CellId,
    /// Destination cell (automatically woken into the active set at `deliver_tick`).
    pub target: CellId,
    /// Channel identifier (for example `CH_MONORAIL` or `CH_COMMS`).
    pub channel: u16,
    /// Domain-specific signal kind discriminant.
    pub kind: u16,
    /// Fixed-size numeric payload.
    pub payload: [f64; 4],
}

impl Signal {
    /// Canonical deterministic ordering independent of emission order.
    #[must_use]
    pub fn compare_canonical(&self, other: &Self) -> Ordering {
        let [a0, a1, a2, a3] = self.payload;
        let [b0, b1, b2, b3] = other.payload;
        self.deliver_tick
            .cmp(&other.deliver_tick)
            .then(self.target.cmp(&other.target))
            .then(self.source.cmp(&other.source))
            .then(self.channel.cmp(&other.channel))
            .then(self.kind.cmp(&other.kind))
            .then_with(|| a0.to_bits().cmp(&b0.to_bits()))
            .then_with(|| a1.to_bits().cmp(&b1.to_bits()))
            .then_with(|| a2.to_bits().cmp(&b2.to_bits()))
            .then_with(|| a3.to_bits().cmp(&b3.to_bits()))
    }
}

/// The rule a system applies to one mote. It must take all its randomness from [`Pass::rng`].
pub type Behaviour = dyn FnMut(&mut Pass<'_>) -> Result<()> + Send;

/// A rule applied to living motes of one kind.
pub struct SystemSpec {
    /// A name, for reports.
    pub name: String,
    /// The kind whose motes the rule visits.
    pub kind: String,
    /// How the motes are visited.
    pub mode: UpdateMode,
    /// Which subset of motes is visited.
    pub scope: SystemScope,
    /// The system runs on ticks that are a multiple of this. At least 1.
    pub period: u64,
    /// The rule.
    pub run: Box<Behaviour>,
}

impl SystemSpec {
    /// A system that visits every living mote of `kind` every tick.
    pub fn new(
        name: impl Into<String>,
        kind: impl Into<String>,
        mode: UpdateMode,
        run: impl FnMut(&mut Pass<'_>) -> Result<()> + Send + 'static,
    ) -> Self {
        Self {
            name: name.into(),
            kind: kind.into(),
            mode,
            scope: SystemScope::All,
            period: 1,
            run: Box::new(run),
        }
    }

    /// A sequential system that visits every living mote every tick.
    pub fn sequential(
        name: impl Into<String>,
        kind: impl Into<String>,
        run: impl FnMut(&mut Pass<'_>) -> Result<()> + Send + 'static,
    ) -> Self {
        Self::new(name, kind, UpdateMode::Sequential, run)
    }

    /// A synchronous system that visits every living mote every tick.
    pub fn synchronous(
        name: impl Into<String>,
        kind: impl Into<String>,
        run: impl FnMut(&mut Pass<'_>) -> Result<()> + Send + 'static,
    ) -> Self {
        Self::new(name, kind, UpdateMode::Synchronous, run)
    }

    /// An active-scoped system that visits only active seed cells expanded by `halo` rings.
    pub fn active(
        name: impl Into<String>,
        kind: impl Into<String>,
        mode: UpdateMode,
        halo: u32,
        run: impl FnMut(&mut Pass<'_>) -> Result<()> + Send + 'static,
    ) -> Self {
        Self {
            name: name.into(),
            kind: kind.into(),
            mode,
            scope: SystemScope::Active { halo },
            period: 1,
            run: Box::new(run),
        }
    }

    /// Sets the system's visit scope.
    #[must_use]
    pub const fn with_scope(mut self, scope: SystemScope) -> Self {
        self.scope = scope;
        self
    }

    /// The system runs only on ticks that are a multiple of `period`.
    #[must_use]
    pub const fn every(mut self, period: u64) -> Self {
        self.period = period;
        self
    }
}

impl core::fmt::Debug for SystemSpec {
    fn fmt(&self, formatter: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        formatter
            .debug_struct("SystemSpec")
            .field("name", &self.name)
            .field("kind", &self.kind)
            .field("mode", &self.mode)
            .field("scope", &self.scope)
            .field("period", &self.period)
            .finish_non_exhaustive()
    }
}

/// The starting state of a spawned mote.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SpawnInit {
    /// One coordinate per dimension.
    pub position: Vec<f64>,
    /// Field values that differ from the kind's initial values.
    pub fields: Vec<(String, f64)>,
}

impl SpawnInit {
    /// A mote at a position with every field at its initial value.
    #[must_use]
    pub fn at(position: impl Into<Vec<f64>>) -> Self {
        Self { position: position.into(), fields: Vec::new() }
    }

    /// The init with one more field value.
    #[must_use]
    pub fn with(mut self, field: impl Into<String>, value: f64) -> Self {
        self.fields.push((field.into(), value));
        self
    }
}

/// Everything that defines a world apart from its evolving state.
pub struct WorldSpec {
    /// The space.
    pub space: Arc<dyn Space>,
    /// The seed of the world's generator.
    pub seed: u32,
    /// The kinds of mote.
    pub kinds: Vec<KindSpec>,
    /// The systems, applied in this order within a tick.
    pub systems: Vec<SystemSpec>,
}

impl core::fmt::Debug for WorldSpec {
    fn fmt(&self, formatter: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        formatter
            .debug_struct("WorldSpec")
            .field("seed", &self.seed)
            .field("kinds", &self.kinds)
            .field("systems", &self.systems)
            .finish_non_exhaustive()
    }
}

/// The evolving state of a world, apart from its systems.
pub(crate) struct State {
    pub(crate) space: Arc<dyn Space>,
    pub(crate) stores: Vec<KindStore>,
    pub(crate) kind_index: BTreeMap<String, usize>,
    pub(crate) tick: u64,
    pub(crate) next_id: u64,
    pub(crate) rng: Rng,
    pub(crate) focus_regions: BTreeMap<u32, FocusRegion>,
    pub(crate) woken_cells: BTreeSet<CellId>,
    pub(crate) current_woken: BTreeSet<CellId>,
    pub(crate) signal_queue: BTreeMap<u64, Vec<Signal>>,
    pub(crate) delivered_signals: BTreeMap<CellId, Vec<Signal>>,
    pub(crate) drawing: Drawing,
}

impl State {
    fn kind(&self, name: &str) -> Result<usize> {
        self.kind_index.get(name).copied().ok_or_else(|| Error::UnknownKind(name.to_owned()))
    }

    fn store(&self, kind: usize) -> Result<&KindStore> {
        self.stores.get(kind).ok_or_else(|| Error::UnknownKind(format!("#{kind}")))
    }

    fn store_mut(&mut self, kind: usize) -> Result<&mut KindStore> {
        self.stores.get_mut(kind).ok_or_else(|| Error::UnknownKind(format!("#{kind}")))
    }

    fn named(&self, kind: &str) -> Result<&KindStore> {
        self.store(self.kind(kind)?)
    }

    /// Splits the state into the space and one store, so a store can be changed while the space is read.
    fn store_and_space(&mut self, kind: usize) -> Result<(&mut KindStore, &dyn Space)> {
        let store =
            self.stores.get_mut(kind).ok_or_else(|| Error::UnknownKind(format!("#{kind}")))?;
        Ok((store, self.space.as_ref()))
    }

    fn read(&self, kind: &str, slot: CellId, field: &str) -> Result<f64> {
        let kind_idx = self.kind(kind)?;
        let store = self.store(kind_idx)?;
        let field_idx = store.field_index(field)?;
        store.read(field_idx, slot, self.space.as_ref())
    }

    fn read_by_index(&self, kind: usize, slot: CellId, field: &str) -> Result<f64> {
        let store = self.store(kind)?;
        let field_idx = store.field_index(field)?;
        store.read(field_idx, slot, self.space.as_ref())
    }

    fn position_of(&self, kind: usize, slot: CellId) -> Result<Vec<f64>> {
        let store = self.store(kind)?;
        if store.spec.anchored {
            self.space.centre_of(slot)
        } else {
            let idx = js::cell_to_usize(slot).map_err(|_| store.no_slot(slot))?;
            Ok(store.position(idx)?.to_vec())
        }
    }

    /// The id of the mote in a slot, unique in the world and never reused: an anchored mote's follows from its cell and the anchored kinds before it, a free mote's is the one it was given when it was made. Does not check that a free mote is alive.
    fn id_of(&self, kind: usize, slot: CellId) -> Result<u64> {
        let store = self.store(kind)?;
        if store.spec.anchored {
            let mut offset: u64 = 0;
            for other in self.stores.iter().take(kind) {
                if other.spec.anchored {
                    offset += self.space.cell_count();
                }
            }
            return Ok(offset + slot);
        }
        let idx = js::cell_to_usize(slot).map_err(|_| store.no_slot(slot))?;
        let StoreBacking::Dense { ids, .. } = &store.backing else {
            return Err(store.no_slot(slot));
        };
        ids.get(idx).copied().ok_or_else(|| store.no_slot(slot))
    }

    /// The id of a living mote.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when the slot holds no living mote of the kind: a cell outside the space for an anchored kind.
    fn living_id(&self, kind: usize, slot: CellId) -> Result<u64> {
        let store = self.store(kind)?;
        let alive = if store.spec.anchored {
            slot < self.space.cell_count()
        } else {
            js::cell_to_usize(slot).is_ok_and(|idx| store.is_alive(idx))
        };
        if !alive {
            return Err(store.no_slot(slot));
        }
        self.id_of(kind, slot)
    }

    /// Removes a living free mote now, and with it its pen. Its strokes stay in the drawing.
    ///
    /// # Errors
    ///
    /// [`Error::NotAllowed`] when the slot holds no living mote.
    fn release(&mut self, kind: usize, slot: CellId) -> Result<()> {
        let store = self.store_mut(kind)?;
        let idx = js::cell_to_usize(slot).map_err(|_| store.no_slot(slot))?;
        store.release(idx)?;
        // A released slot keeps the id it held until it is reused.
        let id = self.id_of(kind, slot)?;
        self.drawing.pens.remove(&id);
        Ok(())
    }

    fn spawn_now(&mut self, kind: &str, init: &SpawnInit, allow_conserved: bool) -> Result<u64> {
        let index = self.kind(kind)?;
        let id = self.next_id;
        if !js::is_safe_integer(id) {
            return Err(Error::OutOfRange(
                "the world has used every id a double holds exactly".to_owned(),
            ));
        }
        let (store, space) = self.store_and_space(index)?;
        if store.spec.anchored {
            return Err(Error::NotAllowed(format!(
                "{kind} is anchored: its motes are created with the world"
            )));
        }
        if init.position.len() != store.dimensions {
            return Err(Error::InvalidArgument(format!(
                "{kind} needs {} position coordinates",
                store.dimensions
            )));
        }
        let position = space.fold_point(&init.position)?;
        let mut fields = Vec::with_capacity(init.fields.len());
        for (name, value) in &init.fields {
            let field = store.field_index(name)?;
            if let Some(quantum) = store.field_spec(field)?.quantum {
                if !allow_conserved {
                    return Err(conserved_spawn(kind, name));
                }
                on_quantum(kind, name, *value, quantum)?;
            }
            fields.push((field, *value));
        }
        let slot = store.allocate()?;
        if let StoreBacking::Dense { ids, slot_of_id, .. } = &mut store.backing {
            if let Some(entry) = ids.get_mut(slot) {
                *entry = id;
            }
            slot_of_id.insert(id, slot);
        }
        store.set_position(slot, &position)?;
        store.index_slot(slot, space)?;
        for (field, value) in fields {
            store.dense_column_mut(field)?.set(slot, value);
        }
        self.next_id += 1;
        Ok(id)
    }

    fn within_radius(&self, kind: &str, centre: &[f64], radius: f64) -> Result<Vec<CellId>> {
        let store = self.named(kind)?;
        if store.spec.anchored {
            return Err(Error::NotAllowed(format!(
                "{kind} is anchored: a radius query finds free motes"
            )));
        }
        let space = self.space.as_continuous().ok_or_else(|| {
            Error::NotAllowed("a radius query needs a continuous space".to_owned())
        })?;
        let centre = space.fold_point(centre)?;
        let bins = space.bins_within(&centre, radius)?;
        let limit = radius * radius;
        let mut found = Vec::new();
        for bin in bins {
            for slot in store.occupants_of(bin)? {
                let index = js::cell_to_usize(slot)?;
                if space.folded_squared_distance(&centre, store.position(index)?) <= limit {
                    found.push(slot);
                }
            }
        }
        found.sort_unstable();
        Ok(found)
    }

    fn active_cells(&self, target_kind: usize, halo: u32) -> Result<Vec<CellId>> {
        let mut seeds = BTreeSet::new();
        let target_store = self.store(target_kind)?;
        if target_store.is_sparse() {
            for cell in target_store.materialised_cells()? {
                seeds.insert(cell);
            }
        }
        seeds.extend(self.current_woken.iter().copied());
        seeds.extend(self.delivered_signals.keys().copied());
        for store in &self.stores {
            store.occupied_cells(&mut seeds);
        }
        for region in self.focus_regions.values() {
            for cell in crate::cells_within(
                self.space.as_ref(),
                region.center,
                usize::try_from(region.radius)
                    .map_err(|_| Error::OutOfRange("focus radius overflow".to_owned()))?,
            )? {
                seeds.insert(cell);
            }
        }
        let mut frontier: Vec<CellId> = seeds.iter().copied().collect();
        let mut scratch = Vec::new();
        for _ in 0..halo {
            let mut next = Vec::new();
            for cell in frontier {
                scratch.clear();
                self.space.neighbours_into(cell, &mut scratch)?;
                for &neighbour in &scratch {
                    if seeds.insert(neighbour) {
                        next.push(neighbour);
                    }
                }
            }
            frontier = next;
        }
        Ok(seeds.into_iter().collect())
    }
}

/// Refuses a value that is not a multiple of a conserved field's quantum, since settling transfers is exact only while every balance is one.
fn on_quantum(kind: &str, field: &str, value: f64, quantum: f64) -> Result<()> {
    if value.is_finite() && value % quantum == 0.0 {
        Ok(())
    } else {
        Err(Error::InvalidArgument(format!(
            "{kind}.{field} is conserved, so a value written to it is a multiple of its quantum {quantum}, received {value}"
        )))
    }
}

fn conserved_spawn(kind: &str, field: &str) -> Error {
    Error::NotAllowed(format!("{kind}.{field} is conserved: a behaviour cannot create it"))
}

fn synchronous_refusal(what: &str) -> Error {
    Error::NotAllowed(format!(
        "a synchronous pass cannot {what} other motes: use a sequential system"
    ))
}

/// A mote as seen from inside a behaviour, with the rest of the world it may use.
pub struct Pass<'a> {
    state: &'a mut State,
    kind: usize,
    synchronous: bool,
    sparse: bool,
    tick: u64,
    current: CellId,
    /// The columns a dense synchronous pass writes; empty in sequential or sparse passes.
    back: Vec<Column>,
    back_positions: Vec<f64>,
    /// Sparse writes recorded during a sparse synchronous pass: `(field_index, cell) -> value`.
    sparse_back: BTreeMap<(usize, CellId), f64>,
    pending_spawns: Vec<(String, SpawnInit)>,
    pending_kills: Vec<CellId>,
    pending_signals: Vec<Signal>,
    /// Transfer requests by field, in the order each field was first asked for.
    requests: Vec<(usize, Vec<Transfer>)>,
    /// What a synchronous pass does to the drawing as it ends.
    pending_drawing: PendingDrawing,
}

/// What a synchronous pass does to the drawing, applied as it ends: the strokes of each mote's last move (drawn from where it was when the pass began, with the pen it held at that move), and the motes whose earlier strokes are cleared, both by mote id. Pens change at once, since in a pass only a mote itself reads its pen.
#[derive(Default)]
struct PendingDrawing {
    moves: BTreeMap<u64, Vec<Stroke>>,
    /// The number of strokes in `moves`.
    drawn: usize,
    clears: BTreeSet<u64>,
    /// The number of strokes drawn before the pass that `clears` removes.
    cleared: usize,
}

impl Pass<'_> {
    fn store(&self) -> Result<&KindStore> {
        self.state.store(self.kind)
    }

    /// The tick being computed.
    #[must_use]
    pub const fn tick(&self) -> u64 {
        self.tick
    }

    /// The world's generator: the only source of randomness a behaviour may use.
    pub const fn rng(&mut self) -> &mut Rng {
        &mut self.state.rng
    }

    /// The space the world lives in.
    #[must_use]
    pub fn space(&self) -> &dyn Space {
        self.state.space.as_ref()
    }

    /// The mote's slot or [`CellId`] (`CellId` for an anchored kind; slot index as `u64` for a free kind).
    #[must_use]
    pub const fn slot(&self) -> CellId {
        self.current
    }

    /// The mote's id, unique in the world and never reused.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] if the storage lacks the slot.
    pub fn id(&self) -> Result<u64> {
        self.state.id_of(self.kind, self.current)
    }

    /// The mote's position: the centre of its cell for an anchored kind. In a synchronous pass, where it was when the pass began.
    ///
    /// # Errors
    ///
    /// As [`Space::centre_of`].
    pub fn position(&self) -> Result<Vec<f64>> {
        self.state.position_of(self.kind, self.current)
    }

    /// The cell the mote is in, `None` when a free mote has left a bounded space.
    ///
    /// # Errors
    ///
    /// As [`Space::cell_containing`].
    pub fn cell(&self) -> Result<Option<CellId>> {
        if self.store()?.spec.anchored {
            return Ok(Some(self.current));
        }
        self.state.space.cell_containing(&self.position()?)
    }

    /// Reads a field of this mote. In a synchronous pass this is the value from the start of the pass.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownField`] when the kind has no such field.
    pub fn get(&self, field: &str) -> Result<f64> {
        self.state.read_by_index(self.kind, self.current, field)
    }

    /// Writes a field of this mote. In a synchronous pass the value takes effect when the pass ends.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownField`] for a missing field; [`Error::NotAllowed`] for a conserved field.
    pub fn set(&mut self, field: &str, value: f64) -> Result<()> {
        let store = self.state.store(self.kind)?;
        let index = store.field_index(field)?;
        if store.field_spec(index)?.quantum.is_some() {
            return Err(Error::NotAllowed(format!(
                "{}.{field} is conserved: use transfer",
                store.spec.name
            )));
        }
        let slot = self.current;
        if self.synchronous {
            if self.sparse {
                self.sparse_back.insert((index, slot), value);
                return Ok(());
            }
            let idx = js::cell_to_usize(slot)?;
            let column = self.back.get_mut(index).ok_or_else(|| Error::UnknownField {
                kind: String::new(),
                field: field.to_owned(),
            })?;
            if column.set(idx, value) {
                Ok(())
            } else {
                Err(Error::OutOfRange(format!("no slot {slot}")))
            }
        } else {
            let (store, space) = self.state.store_and_space(self.kind)?;
            store.write(index, slot, value, space)
        }
    }

    /// Moves this free mote. In a synchronous pass the move takes effect when the pass ends.
    ///
    /// # Errors
    ///
    /// [`Error::NotAllowed`] for an anchored mote; [`Error::InvalidArgument`] when the point has the wrong number of coordinates; as [`Space::fold_point`] and [`Space::cell_containing`].
    pub fn move_to(&mut self, point: &[f64]) -> Result<()> {
        let slot = self.current;
        let (idx, point, strokes) = {
            let store = self.store()?;
            if store.spec.anchored {
                return Err(Error::NotAllowed(format!(
                    "{} is anchored and cannot move",
                    store.spec.name
                )));
            }
            if point.len() != store.dimensions {
                return Err(Error::InvalidArgument(format!(
                    "{} needs {} position coordinates, received {}",
                    store.spec.name,
                    store.dimensions,
                    point.len()
                )));
            }
            let space = self.state.space.as_ref();
            let point = space.fold_point(point)?.into_owned();
            let idx = js::cell_to_usize(slot).map_err(|_| store.no_slot(slot))?;
            let pen = self.pen()?;
            // In a synchronous pass the store still holds where the mote was when the pass began.
            let strokes = Drawing::strokes_of(
                space,
                self.id()?,
                self.tick,
                pen,
                store.position(idx)?,
                &point,
            )?;
            (idx, point, strokes)
        };
        if self.synchronous {
            let id = self.id()?;
            let replaced = self.pending_drawing.moves.get(&id).map_or(0, Vec::len);
            let drawn = self.pending_drawing.drawn - replaced + strokes.len();
            Drawing::check_room(
                self.state.drawing.strokes.len() - self.pending_drawing.cleared + drawn,
            )?;
            let store = self.state.store(self.kind)?;
            let start = idx * store.dimensions;
            let target = self
                .back_positions
                .get_mut(start..start + point.len())
                .ok_or_else(|| store.no_slot(slot))?;
            target.copy_from_slice(&point);
            self.pending_drawing.drawn = drawn;
            if strokes.is_empty() {
                self.pending_drawing.moves.remove(&id);
            } else {
                self.pending_drawing.moves.insert(id, strokes);
            }
        } else {
            Drawing::check_room(self.state.drawing.strokes.len() + strokes.len())?;
            let (store, space) = self.state.store_and_space(self.kind)?;
            store.unindex_slot(idx);
            store.set_position(idx, &point)?;
            store.index_slot(idx, space)?;
            self.state.drawing.strokes.extend(strokes);
        }
        Ok(())
    }

    /// The mote's pen.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] if the storage lacks the slot.
    pub fn pen(&self) -> Result<Pen> {
        Ok(self.state.drawing.pen(self.id()?))
    }

    /// Changes the mote's pen at once, in either kind of pass: only the mote itself reads its pen in a pass, so the order of visit cannot show.
    fn change_pen(&mut self, change: impl FnOnce(&mut Pen)) -> Result<()> {
        let id = self.state.living_id(self.kind, self.current)?;
        let mut pen = self.state.drawing.pen(id);
        change(&mut pen);
        self.state.drawing.set_pen(id, pen);
        Ok(())
    }

    /// Lowers the mote's pen, so its moves draw strokes.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] for a mote removed earlier in this sequential pass.
    pub fn pen_down(&mut self) -> Result<()> {
        self.change_pen(|pen| pen.down = true)
    }

    /// Raises the mote's pen, so its moves draw nothing.
    ///
    /// # Errors
    ///
    /// As [`Pass::pen_down`].
    pub fn pen_up(&mut self) -> Result<()> {
        self.change_pen(|pen| pen.down = false)
    }

    /// Sets the colour of the mote's pen, a class of the renderer's categorical palette.
    ///
    /// # Errors
    ///
    /// As [`Pass::pen_down`].
    pub fn set_pen_colour(&mut self, colour: u32) -> Result<()> {
        self.change_pen(|pen| pen.colour = colour)
    }

    /// Sets the width of the mote's pen.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidArgument`] when the width is not finite and positive; as [`Pass::pen_down`].
    pub fn set_pen_width(&mut self, width: f64) -> Result<()> {
        let width = check_width(width)?;
        self.change_pen(|pen| pen.width = width)
    }

    /// Removes every stroke the mote has drawn. In a synchronous pass this happens as the pass ends, to the strokes drawn before it, so the stroke of the mote's move in the same pass stays.
    ///
    /// # Errors
    ///
    /// As [`Pass::pen_down`].
    pub fn clear_drawing(&mut self) -> Result<()> {
        let id = self.state.living_id(self.kind, self.current)?;
        if self.synchronous {
            if self.pending_drawing.clears.insert(id) {
                self.pending_drawing.cleared += self.state.drawing.count_of(id);
            }
        } else {
            self.state.drawing.clear(id);
        }
        Ok(())
    }

    /// Removes this free mote. In a sequential pass it is gone at once; in a synchronous pass it is removed when the pass ends.
    ///
    /// # Errors
    ///
    /// [`Error::NotAllowed`] for an anchored mote, or one already removed in this sequential pass.
    pub fn kill(&mut self) -> Result<()> {
        let slot = self.current;
        let store = self.state.store(self.kind)?;
        if store.spec.anchored {
            return Err(Error::NotAllowed(format!(
                "{} is anchored and cannot be killed",
                store.spec.name
            )));
        }
        if self.synchronous {
            self.pending_kills.push(slot);
            Ok(())
        } else {
            self.state.release(self.kind, slot)
        }
    }

    /// Reads a field of any mote of any kind purely (`&self`), with the same visibility rule as [`Pass::get`] for the system's own kind.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`], [`Error::UnknownField`], or [`Error::OutOfRange`] for a slot beyond the kind's storage.
    pub fn read(&self, kind: &str, slot: CellId, field: &str) -> Result<f64> {
        self.state.read(kind, slot, field)
    }

    /// The living motes of a free kind that are in a cell, in ascending slot order. In a synchronous pass, where they were when the pass began.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`].
    pub fn occupants(&self, kind: &str, cell: CellId) -> Result<Vec<CellId>> {
        self.state.named(kind)?.occupants_of(cell)
    }

    /// The position of any mote of any kind: the centre of its cell for an anchored kind. In a synchronous pass, where a mote of the system's own kind was when the pass began.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`] or [`Error::OutOfRange`].
    pub fn position_of(&self, kind: &str, slot: CellId) -> Result<Vec<f64>> {
        self.state.position_of(self.state.kind(kind)?, slot)
    }

    /// The living motes of a free kind whose positions lie within `radius` of `centre`, boundary included, in ascending slot order, measured the shorter way round along a wrapped axis; a mote at the centre itself is among them. The comparison is of exact squared distances, as [`crate::ContinuousSpace::squared_distance`]. In a synchronous pass, where the motes were when the pass began, as [`Pass::occupants`].
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`]; [`Error::NotAllowed`] for an anchored kind or a space that is not continuous; [`Error::InvalidArgument`] for a radius that is negative or not finite, or a centre the space cannot hold.
    pub fn within_radius(&self, kind: &str, centre: &[f64], radius: f64) -> Result<Vec<CellId>> {
        self.state.within_radius(kind, centre, radius)
    }

    /// Writes a field of any mote of any kind, taking effect at once. Only a sequential pass may do this.
    ///
    /// # Errors
    ///
    /// [`Error::NotAllowed`] in a synchronous pass or for a conserved field; [`Error::UnknownKind`], [`Error::UnknownField`] or [`Error::OutOfRange`].
    pub fn write(&mut self, kind: &str, slot: CellId, field: &str, value: f64) -> Result<()> {
        if self.synchronous {
            return Err(synchronous_refusal("write"));
        }
        let index = self.state.kind(kind)?;
        let (store, space) = self.state.store_and_space(index)?;
        let field_index = store.field_index(field)?;
        if store.field_spec(field_index)?.quantum.is_some() {
            return Err(Error::NotAllowed(format!("{kind}.{field} is conserved: use transfer")));
        }
        store.write(field_index, slot, value, space)
    }

    /// Removes a living mote of a free kind, whichever kind the system visits; it is skipped for the rest of the pass. Only a sequential pass may do this.
    ///
    /// # Errors
    ///
    /// [`Error::NotAllowed`] in a synchronous pass, for an anchored kind or for a dead slot.
    pub fn kill_mote(&mut self, kind: &str, slot: CellId) -> Result<()> {
        if self.synchronous {
            return Err(synchronous_refusal("remove"));
        }
        let index = self.state.kind(kind)?;
        let store = self.state.store(index)?;
        if store.spec.anchored {
            return Err(Error::NotAllowed(format!("{kind} is anchored and cannot be killed")));
        }
        self.state.release(index, slot)
    }

    /// Asks to move some of a conserved field from one mote to another of the system's kind.
    ///
    /// # Errors
    ///
    /// [`Error::NotAllowed`] when the field is not conserved; [`Error::UnknownField`] when there is no such field.
    pub fn transfer(&mut self, field: &str, from: CellId, to: CellId, amount: f64) -> Result<()> {
        let store = self.store()?;
        let index = store.field_index(field)?;
        if store.field_spec(index)?.quantum.is_none() {
            return Err(Error::NotAllowed(format!("{}.{field} is not conserved", store.spec.name)));
        }
        let request = Transfer { from, to, amount };
        if let Some((_, list)) = self.requests.iter_mut().find(|(other, _)| *other == index) {
            list.push(request);
        } else {
            self.requests.push((index, vec![request]));
        }
        Ok(())
    }

    /// Creates a free mote.
    ///
    /// # Errors
    ///
    /// [`Error::NotAllowed`] when a field value is given for a conserved field or the kind is anchored; [`Error::UnknownKind`], [`Error::UnknownField`] or [`Error::InvalidArgument`] for a bad init, including a position the space refuses (as [`Space::fold_point`]).
    pub fn spawn(&mut self, kind: &str, init: SpawnInit) -> Result<()> {
        let store = self.state.named(kind)?;
        for (name, _) in &init.fields {
            if let Ok(field) = store.field_index(name)
                && store.field_spec(field)?.quantum.is_some()
            {
                return Err(conserved_spawn(kind, name));
            }
        }
        if self.synchronous {
            // Folded now, so a point the space refuses fails here rather than when the pass is committed.
            let position = self.state.space.fold_point(&init.position)?.into_owned();
            self.pending_spawns
                .push((kind.to_owned(), SpawnInit { position, fields: init.fields }));
            Ok(())
        } else {
            self.state.spawn_now(kind, &init, false).map(|_| ())
        }
    }

    /// Multi-channel links leaving the current cell (or the cell containing the current free mote).
    ///
    /// # Errors
    ///
    /// As [`Space::links`].
    pub fn links(&self, channel: Option<u16>) -> Result<Vec<Link>> {
        let Some(cell) = self.cell()? else {
            return Ok(Vec::new());
        };
        self.state.space.links(cell, channel)
    }

    /// Queues a delayed [`Signal`] for delivery at `signal.deliver_tick` (strictly greater than the current tick).
    ///
    /// # Errors
    ///
    /// [`Error::InvalidArgument`] when `deliver_tick <= current_tick` or payload contains non-finite values; [`Error::OutOfRange`] when `target >= cell_count()`.
    pub fn emit(&mut self, signal: Signal) -> Result<()> {
        if signal.deliver_tick <= self.tick {
            return Err(Error::InvalidArgument(format!(
                "signal deliver_tick ({}) must exceed current tick ({})",
                signal.deliver_tick, self.tick
            )));
        }
        if signal.target >= self.state.space.cell_count() {
            return Err(no_cell(signal.target));
        }
        if signal.payload.iter().any(|v| !v.is_finite()) {
            return Err(Error::InvalidArgument("signal payload must be finite".to_owned()));
        }
        self.pending_signals.push(signal);
        Ok(())
    }

    /// Signals delivered to `cell` on the current tick, in canonical order.
    #[must_use]
    pub fn signals_at(&self, cell: CellId) -> &[Signal] {
        match self.state.delivered_signals.get(&cell) {
            Some(list) => list.as_slice(),
            None => &[],
        }
    }

    /// Signals delivered to the visited mote's current cell on this tick.
    ///
    /// # Errors
    ///
    /// As [`Pass::cell`].
    pub fn signals_here(&self) -> Result<&[Signal]> {
        let Some(cell) = self.cell()? else {
            return Ok(&[]);
        };
        Ok(self.signals_at(cell))
    }

    /// Explicitly wakes `cell` into the active set.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when `cell >= cell_count()`.
    pub fn wake(&mut self, cell: CellId) -> Result<()> {
        if cell >= self.state.space.cell_count() {
            return Err(no_cell(cell));
        }
        self.state.woken_cells.insert(cell);
        Ok(())
    }
}

/// A running simulation.
pub struct World {
    systems: Vec<SystemSpec>,
    state: State,
    visits: u64,
}

impl core::fmt::Debug for World {
    fn fmt(&self, formatter: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        formatter
            .debug_struct("World")
            .field("tick", &self.state.tick)
            .field("systems", &self.systems)
            .finish_non_exhaustive()
    }
}

impl World {
    /// Builds a world at tick 0.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidSpec`] when the specification is inconsistent.
    pub fn new(spec: WorldSpec) -> Result<Self> {
        Self::build(spec, None)
    }

    /// Rebuilds a world from the bytes of [`World::serialise`].
    ///
    /// # Errors
    ///
    /// As [`World::new`], and [`Error::Snapshot`] when the bytes are not a snapshot of this specification.
    pub fn restore(spec: WorldSpec, bytes: &[u8]) -> Result<Self> {
        Self::build(spec, Some(bytes))
    }

    fn build(spec: WorldSpec, snapshot: Option<&[u8]>) -> Result<Self> {
        let WorldSpec { space, seed, kinds, systems } = spec;
        let mut stores = Vec::with_capacity(kinds.len());
        let mut kind_index = BTreeMap::new();
        for kind in kinds {
            crate::kind::validate_kind(&kind)?;
            if kind_index.insert(kind.name.clone(), stores.len()).is_some() {
                return Err(Error::InvalidSpec(format!(
                    "the kind {} is declared twice",
                    kind.name
                )));
            }
            stores.push(KindStore::new(kind, space.as_ref())?);
        }
        for system in &systems {
            let Some(&kind_idx) = kind_index.get(&system.kind) else {
                return Err(Error::InvalidSpec(format!(
                    "the system {} visits the unknown kind {}",
                    system.name, system.kind
                )));
            };
            if system.period < 1 {
                return Err(Error::InvalidSpec(format!(
                    "the system {} has the invalid period 0",
                    system.name
                )));
            }
            if system.scope == SystemScope::All
                && stores.get(kind_idx).is_some_and(KindStore::is_sparse)
                && space.cell_count() > MAX_DENSE_VISIT
            {
                return Err(Error::InvalidSpec(format!(
                    "system {} uses SystemScope::All on sparse kind {} over {} cells",
                    system.name,
                    system.kind,
                    space.cell_count()
                )));
            }
        }
        let mut next_id: u64 = 0;
        for store in &mut stores {
            if store.spec.anchored {
                let cells = space.cell_count();
                if let StoreBacking::Dense { ids, slot_of_id, high_water, .. } = &mut store.backing
                {
                    for slot in 0..*high_water {
                        if let Some(entry) = ids.get_mut(slot) {
                            *entry = next_id;
                        }
                        slot_of_id.insert(next_id, slot);
                        next_id += 1;
                    }
                } else {
                    next_id += cells;
                }
            }
        }
        let state = State {
            space,
            stores,
            kind_index,
            tick: 0,
            next_id,
            rng: Rng::new(seed),
            focus_regions: BTreeMap::new(),
            woken_cells: BTreeSet::new(),
            current_woken: BTreeSet::new(),
            signal_queue: BTreeMap::new(),
            delivered_signals: BTreeMap::new(),
            drawing: Drawing::default(),
        };
        let mut world = Self { systems, state, visits: 0 };
        if let Some(bytes) = snapshot {
            world.load(bytes)?;
        }
        Ok(world)
    }

    /// Replaces the whole evolving state with a snapshot of the same specification. On error, the world is left unchanged.
    ///
    /// # Errors
    ///
    /// [`Error::Snapshot`] when the bytes are invalid for this specification.
    pub fn load(&mut self, bytes: &[u8]) -> Result<()> {
        let space = self.state.space.as_ref();
        let mut stores = Vec::with_capacity(self.state.stores.len());
        for existing in &self.state.stores {
            let mut fresh = KindStore::new(existing.spec.clone(), space)?;
            if fresh.spec.anchored
                && let StoreBacking::Dense { ids, slot_of_id, .. } = &mut fresh.backing
                && let StoreBacking::Dense { ids: old_ids, slot_of_id: old_map, .. } =
                    &existing.backing
            {
                ids.clone_from(old_ids);
                slot_of_id.clone_from(old_map);
            }
            stores.push(fresh);
        }
        let mut focus_regions = BTreeMap::new();
        let mut woken_cells = BTreeSet::new();
        let mut signal_queue = BTreeMap::new();
        let mut drawing = Drawing::default();
        let header = read_snapshot(
            bytes,
            &mut stores,
            space,
            &mut focus_regions,
            &mut woken_cells,
            &mut signal_queue,
            &mut drawing,
        )?;
        let rng = Rng::from_state(header.rng)?;
        for store in &mut stores {
            store.rebuild_index(space)?;
        }
        self.state.stores = stores;
        self.state.tick = header.tick;
        self.state.next_id = header.next_id;
        self.state.rng = rng;
        self.state.focus_regions = focus_regions;
        self.state.woken_cells = woken_cells;
        self.state.current_woken.clear();
        self.state.signal_queue = signal_queue;
        self.state.delivered_signals.clear();
        self.state.drawing = drawing;
        Ok(())
    }

    /// The number of ticks computed so far.
    #[must_use]
    pub const fn tick(&self) -> u64 {
        self.state.tick
    }

    /// The space the world lives in.
    #[must_use]
    pub fn space(&self) -> &dyn Space {
        self.state.space.as_ref()
    }

    /// Registers or updates a deterministic [`FocusRegion`].
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when `center >= space.cell_count()`.
    pub fn add_focus(&mut self, id: u32, center: CellId, radius: u32) -> Result<()> {
        if center >= self.state.space.cell_count() {
            return Err(no_cell(center));
        }
        self.state.focus_regions.insert(id, FocusRegion { id, center, radius });
        Ok(())
    }

    /// Removes a [`FocusRegion`], returning whether it existed.
    pub fn remove_focus(&mut self, id: u32) -> bool {
        self.state.focus_regions.remove(&id).is_some()
    }

    /// Current registered focus regions in deterministic `id` order.
    #[must_use]
    pub fn focus_regions(&self) -> Vec<FocusRegion> {
        self.state.focus_regions.values().copied().collect()
    }

    /// Explicitly marks `cell` active for the next tick.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when `cell >= space.cell_count()`.
    pub fn wake_cell(&mut self, cell: CellId) -> Result<()> {
        if cell >= self.state.space.cell_count() {
            return Err(no_cell(cell));
        }
        self.state.woken_cells.insert(cell);
        Ok(())
    }

    /// Queues a delayed [`Signal`] outside a system pass.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidArgument`] when `deliver_tick < current_tick` or payload is non-finite; [`Error::OutOfRange`] when `target >= cell_count()`.
    pub fn emit(&mut self, signal: Signal) -> Result<()> {
        if signal.deliver_tick < self.state.tick {
            return Err(Error::InvalidArgument(format!(
                "signal deliver_tick ({}) precedes current tick ({})",
                signal.deliver_tick, self.state.tick
            )));
        }
        if signal.target >= self.state.space.cell_count() {
            return Err(no_cell(signal.target));
        }
        if signal.payload.iter().any(|v| !v.is_finite()) {
            return Err(Error::InvalidArgument("signal payload must be finite".to_owned()));
        }
        self.state.signal_queue.entry(signal.deliver_tick).or_default().push(signal);
        Ok(())
    }

    /// Number of pending signals across all future ticks.
    #[must_use]
    pub fn pending_signal_count(&self) -> usize {
        self.state.signal_queue.values().map(Vec::len).sum()
    }

    /// Pending signals ordered deterministically by `(deliver_tick, Signal::compare_canonical)`.
    #[must_use]
    pub fn pending_signals(&self) -> Vec<Signal> {
        let mut out = Vec::new();
        for list in self.state.signal_queue.values() {
            let start = out.len();
            out.extend(list.iter().copied());
            if let Some(tail) = out.get_mut(start..) {
                tail.sort_by(Signal::compare_canonical);
            }
        }
        out
    }

    /// Explicitly woken cells scheduled for the next tick, in ascending cell order.
    #[must_use]
    pub fn woken_cells(&self) -> Vec<CellId> {
        self.state.woken_cells.iter().copied().collect()
    }

    /// Computes one tick: delivers queued signals for `tick`, runs each system whose period divides `tick` in order, then increments `tick`.
    ///
    /// # Errors
    ///
    /// Whatever a behaviour returns, or [`Error::WorkBudget`] when the systems of the tick would visit more than [`TICK_WORK_BUDGET`] motes.
    pub fn step(&mut self) -> Result<()> {
        let tick = self.state.tick;
        let mut visits: u64 = 0;
        self.state.delivered_signals.clear();
        self.state.current_woken = core::mem::take(&mut self.state.woken_cells);
        if let Some(mut due) = self.state.signal_queue.remove(&tick) {
            due.sort_by(Signal::compare_canonical);
            for signal in due {
                self.state.current_woken.insert(signal.target);
                self.state.delivered_signals.entry(signal.target).or_default().push(signal);
            }
        }
        for system in &mut self.systems {
            if tick.is_multiple_of(system.period) {
                run_system(&mut self.state, system, &mut visits)?;
            }
        }
        self.state.delivered_signals.clear();
        self.state.current_woken.clear();
        self.state.tick += 1;
        self.visits += visits;
        Ok(())
    }

    /// The motes the systems have visited in the steps this world has computed since it was built: the engine's deterministic measure of work. It is not part of a snapshot.
    #[must_use]
    pub const fn visits(&self) -> u64 {
        self.visits
    }

    /// Computes several ticks.
    ///
    /// # Errors
    ///
    /// As [`World::step`].
    pub fn run(&mut self, ticks: u64) -> Result<()> {
        for _ in 0..ticks {
            self.step()?;
        }
        Ok(())
    }

    /// Creates a free mote outside any system, with any field values, conserved ones included.
    ///
    /// # Errors
    ///
    /// As [`World`] spawn rules.
    pub fn spawn(&mut self, kind: &str, init: &SpawnInit) -> Result<u64> {
        self.state.spawn_now(kind, init, true)
    }

    /// Reads a field of a mote purely (`&self`), evaluating untouched sparse/generated cells without mutating state or snapshots.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`], [`Error::UnknownField`], or [`Error::OutOfRange`].
    pub fn read(&self, kind: &str, slot: CellId, field: &str) -> Result<f64> {
        self.state.read(kind, slot, field)
    }

    /// Reads a slice of cells of one field purely (`&self`) for windowed projection.
    ///
    /// # Errors
    ///
    /// As [`World::read`].
    pub fn read_cells(&self, kind: &str, field: &str, cells: &[CellId]) -> Result<Vec<f64>> {
        let kind_idx = self.state.kind(kind)?;
        let store = self.state.store(kind_idx)?;
        let field_idx = store.field_index(field)?;
        let space = self.state.space.as_ref();
        let mut out = Vec::with_capacity(cells.len());
        for &cell in cells {
            out.push(store.read(field_idx, cell, space)?);
        }
        Ok(out)
    }

    /// Writes a field of a mote outside any system, for initialising a world. Conserved fields may be written here, which fixes the total the systems then conserve.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`], [`Error::UnknownField`], or [`Error::OutOfRange`]; [`Error::InvalidArgument`] for a conserved field when the value is not a multiple of its quantum.
    pub fn write(&mut self, kind: &str, slot: CellId, field: &str, value: f64) -> Result<()> {
        let index = self.state.kind(kind)?;
        let (store, space) = self.state.store_and_space(index)?;
        let field_idx = store.field_index(field)?;
        if let Some(quantum) = store.field_spec(field_idx)?.quantum {
            on_quantum(kind, field, value, quantum)?;
        }
        store.write(field_idx, slot, value, space)
    }

    /// The position of a mote: the centre of its cell for an anchored kind.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`] or [`Error::OutOfRange`].
    pub fn position_of(&self, kind: &str, slot: CellId) -> Result<Vec<f64>> {
        self.state.position_of(self.state.kind(kind)?, slot)
    }

    /// The living motes of a free kind that are in a cell, in ascending slot order.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`].
    pub fn occupants(&self, kind: &str, cell: CellId) -> Result<Vec<CellId>> {
        self.state.named(kind)?.occupants_of(cell)
    }

    /// The living motes of a free kind whose positions lie within `radius` of `centre`, boundary included, in ascending slot order, as [`Pass::within_radius`].
    ///
    /// # Errors
    ///
    /// As [`Pass::within_radius`].
    pub fn within_radius(&self, kind: &str, centre: &[f64], radius: f64) -> Result<Vec<CellId>> {
        self.state.within_radius(kind, centre, radius)
    }

    /// The slot of the living mote of a kind with an id, `None` when no living mote of the kind has it.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`].
    pub fn slot_of(&self, kind: &str, id: u64) -> Result<Option<CellId>> {
        let store = self.state.named(kind)?;
        match &store.backing {
            StoreBacking::Dense { slot_of_id, .. } => match slot_of_id.get(&id).copied() {
                Some(slot) => Ok(Some(js::usize_to_cell(slot)?)),
                None => Ok(None),
            },
            StoreBacking::Sparse { .. } => Ok(None),
        }
    }

    /// The number of living motes of a kind.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`].
    pub fn count(&self, kind: &str) -> Result<u64> {
        Ok(self.state.named(kind)?.live_count())
    }

    /// The slots of the living motes of a kind, in ascending order. Refuses sparse kinds above [`MAX_DENSE_VISIT`] (use [`World::materialised_cells`] instead).
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`] or [`Error::NotAllowed`].
    pub fn living_slots(&self, kind: &str) -> Result<Vec<CellId>> {
        let store = self.state.named(kind)?;
        match &store.backing {
            StoreBacking::Dense { high_water, .. } => {
                let mut slots = Vec::new();
                for slot in 0..*high_water {
                    if store.is_alive(slot) {
                        slots.push(js::usize_to_cell(slot)?);
                    }
                }
                Ok(slots)
            }
            StoreBacking::Sparse { cell_count, .. } => {
                if *cell_count > MAX_DENSE_VISIT {
                    return Err(Error::NotAllowed(format!(
                        "{kind} spans {cell_count} sparse cells; use materialised_cells"
                    )));
                }
                Ok((0..*cell_count).collect())
            }
        }
    }

    /// Currently materialised cells of a sparse anchored kind (or all living slots of a dense kind).
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`].
    pub fn materialised_cells(&self, kind: &str) -> Result<Vec<CellId>> {
        let store = self.state.named(kind)?;
        if store.is_sparse() { store.materialised_cells() } else { self.living_slots(kind) }
    }

    /// Number of materialised sparse chunks for `kind` (0 for dense kinds).
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`].
    pub fn materialised_chunk_count(&self, kind: &str) -> Result<usize> {
        Ok(self.state.named(kind)?.materialised_chunk_count())
    }

    /// Evicts sparse chunk pages of `kind` whose cells all match their baseline.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`].
    pub fn compact_kind(&mut self, kind: &str) -> Result<usize> {
        let index = self.state.kind(kind)?;
        let (store, space) = self.state.store_and_space(index)?;
        store.compact_unchanged_chunks(space)
    }

    /// The specification of every kind, in declaration order.
    #[must_use]
    pub fn kinds(&self) -> Vec<&KindSpec> {
        self.state.stores.iter().map(|store| &store.spec).collect()
    }

    /// Whether a kind is anchored.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`].
    pub fn is_anchored(&self, kind: &str) -> Result<bool> {
        Ok(self.state.named(kind)?.spec.anchored)
    }

    /// Sums a field purely (`&self`) over living motes of a dense kind (or small sparse kind).
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`], [`Error::UnknownField`], or [`Error::NotAllowed`].
    pub fn total(&self, kind: &str, field: &str) -> Result<f64> {
        let index = self.state.kind(kind)?;
        let store = self.state.store(index)?;
        let field_idx = store.field_index(field)?;
        store.total(field_idx, self.state.space.as_ref())
    }

    /// Sums a field strictly over currently materialised sparse cells (or all living motes if dense).
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`] or [`Error::UnknownField`].
    pub fn materialised_total(&self, kind: &str, field: &str) -> Result<f64> {
        let index = self.state.kind(kind)?;
        let store = self.state.store(index)?;
        let field_idx = store.field_index(field)?;
        store.materialised_total(field_idx, self.state.space.as_ref())
    }

    /// Canonical `(cell, value)` edits differing from baseline for a field.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`] or [`Error::UnknownField`].
    pub fn edited_cells(&self, kind: &str, field: &str) -> Result<Vec<(CellId, f64)>> {
        let index = self.state.kind(kind)?;
        let store = self.state.store(index)?;
        let field_idx = store.field_index(field)?;
        store.snapshot_edits(field_idx, self.state.space.as_ref())
    }

    /// Serialises the world state to v3 bytes (observation-invariant: reading untouched cells never changes the output).
    ///
    /// # Errors
    ///
    /// [`Error::Snapshot`] when counts exceed format limits.
    pub fn serialise(&self) -> Result<Vec<u8>> {
        let header = SnapshotHeader {
            tick: self.state.tick,
            rng: self.state.rng.state(),
            next_id: self.state.next_id,
        };
        write_snapshot(
            header,
            &self.state.stores,
            self.state.space.as_ref(),
            &self.state.focus_regions,
            &self.state.woken_cells,
            &self.state.signal_queue,
            &self.state.drawing,
        )
    }

    /// The drawing: every stroke drawn and not cleared, in the order drawn. A sequential pass draws as its moves are made; a synchronous pass draws as it ends, in ascending order of mote id.
    #[must_use]
    pub fn strokes(&self) -> &[Stroke] {
        &self.state.drawing.strokes
    }

    /// The pen of a mote.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`]; [`Error::OutOfRange`] when the slot holds no living mote of the kind.
    pub fn pen(&self, kind: &str, slot: CellId) -> Result<Pen> {
        let id = self.state.living_id(self.state.kind(kind)?, slot)?;
        Ok(self.state.drawing.pen(id))
    }

    fn change_pen(
        &mut self,
        kind: &str,
        slot: CellId,
        change: impl FnOnce(&mut Pen),
    ) -> Result<()> {
        let id = self.state.living_id(self.state.kind(kind)?, slot)?;
        let mut pen = self.state.drawing.pen(id);
        change(&mut pen);
        self.state.drawing.set_pen(id, pen);
        Ok(())
    }

    /// Lowers a mote's pen, so its moves draw strokes.
    ///
    /// # Errors
    ///
    /// As [`World::pen`].
    pub fn pen_down(&mut self, kind: &str, slot: CellId) -> Result<()> {
        self.change_pen(kind, slot, |pen| pen.down = true)
    }

    /// Raises a mote's pen, so its moves draw nothing.
    ///
    /// # Errors
    ///
    /// As [`World::pen`].
    pub fn pen_up(&mut self, kind: &str, slot: CellId) -> Result<()> {
        self.change_pen(kind, slot, |pen| pen.down = false)
    }

    /// Sets the colour of a mote's pen, a class of the renderer's categorical palette.
    ///
    /// # Errors
    ///
    /// As [`World::pen`].
    pub fn set_pen_colour(&mut self, kind: &str, slot: CellId, colour: u32) -> Result<()> {
        self.change_pen(kind, slot, |pen| pen.colour = colour)
    }

    /// Sets the width of a mote's pen.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidArgument`] when the width is not finite and positive; as [`World::pen`].
    pub fn set_pen_width(&mut self, kind: &str, slot: CellId, width: f64) -> Result<()> {
        let width = check_width(width)?;
        self.change_pen(kind, slot, |pen| pen.width = width)
    }

    /// Removes every stroke a mote has drawn, leaving every other mote's.
    ///
    /// # Errors
    ///
    /// As [`World::pen`].
    pub fn clear_drawing(&mut self, kind: &str, slot: CellId) -> Result<()> {
        let id = self.state.living_id(self.state.kind(kind)?, slot)?;
        self.state.drawing.clear(id);
        Ok(())
    }
}

fn shuffle_order(order: &mut [CellId], rng: &mut Rng) -> Result<()> {
    for index in (1..order.len()).rev() {
        let bound = u32::try_from(index + 1)
            .map_err(|_| Error::OutOfRange("too many motes to shuffle".to_owned()))?;
        let other = usize::try_from(rng.next_int(bound)?)
            .map_err(|_| Error::OutOfRange("shuffle index overflow".to_owned()))?;
        order.swap(index, other);
    }
    Ok(())
}

fn visit_order(
    state: &mut State,
    kind: usize,
    mode: UpdateMode,
    scope: SystemScope,
) -> Result<Vec<CellId>> {
    let mut order = match scope {
        SystemScope::All => {
            let store = state.store(kind)?;
            match &store.backing {
                StoreBacking::Dense { high_water, .. } => {
                    let mut list = Vec::with_capacity(*high_water);
                    for slot in 0..*high_water {
                        if store.is_alive(slot) {
                            list.push(js::usize_to_cell(slot)?);
                        }
                    }
                    list
                }
                StoreBacking::Sparse { cell_count, .. } => {
                    if *cell_count > MAX_DENSE_VISIT {
                        return Err(Error::NotAllowed(format!(
                            "SystemScope::All refused on sparse kind {} ({cell_count} cells)",
                            store.spec.name
                        )));
                    }
                    (0..*cell_count).collect()
                }
            }
        }
        SystemScope::Active { halo } => {
            let store = state.store(kind)?;
            if store.spec.anchored {
                state.active_cells(kind, halo)?
            } else {
                let StoreBacking::Dense { high_water, .. } = &store.backing else {
                    return Ok(Vec::new());
                };
                let mut list = Vec::new();
                for slot in 0..*high_water {
                    if store.is_alive(slot) {
                        list.push(js::usize_to_cell(slot)?);
                    }
                }
                list
            }
        }
    };
    if mode == UpdateMode::Sequential {
        shuffle_order(&mut order, &mut state.rng)?;
    }
    Ok(order)
}

/// Counts the motes a system is about to visit against the tick's budget.
///
/// # Errors
///
/// [`Error::WorkBudget`] when the tick's visits, this system's included, would pass [`TICK_WORK_BUDGET`].
fn spend_visits(spent: &mut u64, visits: usize) -> Result<()> {
    let total = u64::try_from(visits)
        .ok()
        .and_then(|count| spent.checked_add(count))
        .filter(|total| *total <= TICK_WORK_BUDGET)
        .ok_or(Error::WorkBudget { budget: TICK_WORK_BUDGET })?;
    *spent = total;
    Ok(())
}

fn settle_kind_transfers(
    state: &mut State,
    kind: usize,
    sparse: bool,
    requests: Vec<(usize, Vec<Transfer>)>,
) -> Result<()> {
    for (field, list) in requests {
        let quantum = state.store(kind)?.field_spec(field)?.quantum.ok_or_else(|| {
            let name = state.store(kind).map_or("", |s| s.field_name(field));
            Error::NotAllowed(format!("{name} is not a conserved field"))
        })?;
        if sparse {
            let mut participants = BTreeSet::new();
            for req in &list {
                participants.insert(req.from);
                participants.insert(req.to);
            }
            let mut balances = BTreeMap::new();
            {
                let store = state.store(kind)?;
                let space = state.space.as_ref();
                for cell in participants {
                    balances.insert(cell, store.read(field, cell, space)?);
                }
            }
            let deltas = settle_transfers_sparse(&balances, &list, quantum)?;
            let (store, space) = state.store_and_space(kind)?;
            for (cell, delta) in deltas {
                if delta != 0.0 {
                    let prev = balances.get(&cell).copied().ok_or_else(|| store.no_slot(cell))?;
                    store.write(field, cell, prev + delta, space)?;
                }
            }
        } else {
            let (store, _) = state.store_and_space(kind)?;
            let StoreBacking::Dense { columns, high_water, .. } = &mut store.backing else {
                return Err(Error::NotAllowed(
                    "sparse store cannot use dense transfers".to_owned(),
                ));
            };
            let high = *high_water;
            let Some(Column::F64(values)) = columns.get_mut(field) else {
                return Err(Error::NotAllowed("field is not a conserved f64 field".to_owned()));
            };
            let balances = values
                .get_mut(..high)
                .ok_or_else(|| Error::OutOfRange("the column is short".to_owned()))?;
            let change = settle_transfers(balances, &list, quantum)?;
            for (balance, delta) in balances.iter_mut().zip(change) {
                *balance += delta;
            }
        }
    }
    Ok(())
}

struct PassOutcome {
    synchronous: bool,
    sparse: bool,
    kind: usize,
    back: Vec<Column>,
    back_positions: Vec<f64>,
    sparse_back: BTreeMap<(usize, CellId), f64>,
    pending_spawns: Vec<(String, SpawnInit)>,
    pending_kills: Vec<CellId>,
    pending_signals: Vec<Signal>,
    requests: Vec<(usize, Vec<Transfer>)>,
    pending_drawing: PendingDrawing,
}

fn commit_system_outputs(state: &mut State, outcome: PassOutcome) -> Result<()> {
    let mut back = outcome.back;
    if outcome.synchronous && outcome.sparse {
        for ((field_idx, cell), val) in &outcome.sparse_back {
            let (store, space) = state.store_and_space(outcome.kind)?;
            store.write(*field_idx, *cell, *val, space)?;
        }
    } else if outcome.synchronous && !outcome.sparse {
        let (store, space) = state.store_and_space(outcome.kind)?;
        if let StoreBacking::Dense { columns, positions, .. } = &mut store.backing {
            *columns = back;
            *positions = outcome.back_positions;
        }
        back = Vec::new();
        store.rebuild_index(space)?;
    }
    let _ = back;
    // The pass's room in the drawing was checked at each move, so committing it cannot pass the bound.
    let pending = outcome.pending_drawing;
    if !pending.clears.is_empty() {
        state.drawing.strokes.retain(|stroke| !pending.clears.contains(&stroke.mote));
    }
    for strokes in pending.moves.into_values() {
        state.drawing.strokes.extend(strokes);
    }
    settle_kind_transfers(state, outcome.kind, outcome.sparse, outcome.requests)?;
    if outcome.synchronous {
        for slot in outcome.pending_kills {
            let store = state.store(outcome.kind)?;
            let idx = js::cell_to_usize(slot).map_err(|_| store.no_slot(slot))?;
            if store.is_alive(idx) {
                state.release(outcome.kind, slot)?;
            }
        }
        for (spawn_kind, init) in outcome.pending_spawns {
            state.spawn_now(&spawn_kind, &init, false)?;
        }
    }
    for signal in outcome.pending_signals {
        state.signal_queue.entry(signal.deliver_tick).or_default().push(signal);
    }
    Ok(())
}

fn run_system(state: &mut State, system: &mut SystemSpec, spent: &mut u64) -> Result<()> {
    let kind = state.kind(&system.kind)?;
    let synchronous = system.mode == UpdateMode::Synchronous;
    let sparse = state.store(kind)?.is_sparse();
    let (back, back_positions) = if synchronous && !sparse {
        let store = state.store(kind)?;
        let StoreBacking::Dense { columns, positions, .. } = &store.backing else {
            return Err(Error::NotAllowed("sparse store cannot use dense back-buffer".to_owned()));
        };
        (columns.clone(), positions.clone())
    } else {
        (Vec::new(), Vec::new())
    };
    let order = visit_order(state, kind, system.mode, system.scope)?;
    spend_visits(spent, order.len())?;
    let tick = state.tick;
    let outcome = {
        let mut pass = Pass {
            state,
            kind,
            synchronous,
            sparse,
            tick,
            current: 0,
            back,
            back_positions,
            sparse_back: BTreeMap::new(),
            pending_spawns: Vec::new(),
            pending_kills: Vec::new(),
            pending_signals: Vec::new(),
            requests: Vec::new(),
            pending_drawing: PendingDrawing::default(),
        };
        for slot in order {
            let still_alive = {
                let store = pass.state.store(kind)?;
                if store.spec.anchored {
                    true
                } else {
                    let idx = js::cell_to_usize(slot).map_err(|_| store.no_slot(slot))?;
                    store.is_alive(idx)
                }
            };
            if !still_alive {
                continue;
            }
            pass.current = slot;
            (system.run)(&mut pass)?;
        }
        PassOutcome {
            synchronous,
            sparse,
            kind,
            back: pass.back,
            back_positions: pass.back_positions,
            sparse_back: pass.sparse_back,
            pending_spawns: pass.pending_spawns,
            pending_kills: pass.pending_kills,
            pending_signals: pass.pending_signals,
            requests: pass.requests,
            pending_drawing: pass.pending_drawing,
        }
    };
    commit_system_outputs(state, outcome)
}
