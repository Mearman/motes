//! World specifications built from JavaScript, and the running worlds made from them.

use crate::cell::{
    cell_to_js, cells_to_js, opt_cell_to_js, pack_signals, parse_cell_id, parse_safe_u64,
    parse_u32, u64_to_js, unpack_signal,
};
use crate::host::{Column, Host, HostBinding, run_with_host, to_js, with_host};
use crate::pass::{EnginePass, pack_pen, pack_strokes, parse_colour, spawn_init};
use crate::space::EngineSpace;
use js_sys::Function;
use motes::kind::{FieldType, StorageMode};
use motes::{
    CellId, Error, FieldSpec, FocusRegion, GeneratorSpec, KindSpec, SystemScope, SystemSpec,
    UpdateMode, World, WorldSpec, js,
};
use motes_host::WorldToken;
use wasm_bindgen::prelude::*;

/// How a generated field is generated.
#[derive(Debug, Clone, Copy)]
struct Generated {
    seed: u32,
    chunk_size: u64,
    /// The generator's function in [`Host::generators`].
    function: usize,
}

/// One field, in the order of every field of the specification.
#[derive(Debug, Clone)]
struct FieldDescription {
    kind: usize,
    name: String,
    field_type: FieldType,
    initial: f64,
    quantum: Option<f64>,
    generated: Option<Generated>,
}

#[derive(Debug, Clone)]
struct KindDescription {
    name: String,
    anchored: bool,
    storage: StorageMode,
}

#[derive(Debug, Clone)]
struct SystemDescription {
    name: String,
    kind: String,
    mode: UpdateMode,
    period: u64,
    scope: SystemScope,
}

/// A world's specification, kept as a description so any number of worlds (a restored one, a replicate) can be built from it. Fields are numbered in the order they are added across all kinds; that number, the field's column, is how the TypeScript layer names a field.
#[wasm_bindgen]
#[derive(Debug, Clone)]
pub struct EngineSpec {
    space: EngineSpace,
    seed: u32,
    kinds: Vec<KindDescription>,
    fields: Vec<FieldDescription>,
    systems: Vec<SystemDescription>,
    host: Host,
}

/// Converts an engine result for JavaScript.
fn js_result<T>(result: Result<T, Error>) -> Result<T, JsValue> {
    result.map_err(|error| to_js(&error))
}

fn parse_field_type(name: &str) -> Result<FieldType, Error> {
    match name {
        "f64" => Ok(FieldType::F64),
        "i32" => Ok(FieldType::I32),
        "u8" => Ok(FieldType::U8),
        other => Err(Error::InvalidSpec(format!("unknown field type {other}"))),
    }
}

impl EngineSpec {
    fn field_mut(&mut self, column: usize) -> Result<&mut FieldDescription, Error> {
        self.fields.get_mut(column).ok_or_else(|| Error::UnknownField {
            kind: "a kind".to_owned(),
            field: format!("#{column}"),
        })
    }

    /// The engine's specification and host for a world of token `token`, whose behaviours and generators call its functions.
    #[must_use]
    pub(crate) fn build_parts(&self, token: WorldToken) -> (WorldSpec, Host) {
        let kinds = self
            .kinds
            .iter()
            .enumerate()
            .map(|(index, kind)| {
                let base = match (kind.anchored, kind.storage) {
                    (true, StorageMode::Sparse { chunk_size }) => {
                        KindSpec::anchored_sparse(&kind.name, chunk_size)
                    }
                    (true, StorageMode::Dense) => KindSpec::anchored(&kind.name),
                    (false, _) => KindSpec::free(&kind.name),
                };
                self.fields
                    .iter()
                    .filter(|field| field.kind == index)
                    .fold(base, |spec, field| spec.field(&field.name, field_spec(field, token)))
            })
            .collect();
        let systems = self
            .systems
            .iter()
            .enumerate()
            .map(|(index, system)| {
                let spec = SystemSpec::new(&system.name, &system.kind, system.mode, move |pass| {
                    let slot = pass.slot();
                    motes_host::visit(pass, token, || {
                        with_host(token, |host| host.visit(index, slot))
                    })
                })
                .every(system.period);
                spec.with_scope(system.scope)
            })
            .collect();
        (
            WorldSpec { space: self.space.shared(), seed: self.seed, kinds, systems },
            self.host.clone(),
        )
    }
}

fn field_spec(field: &FieldDescription, token: WorldToken) -> FieldSpec {
    let mut spec = FieldSpec::new(field.field_type, field.initial);
    if let Some(quantum) = field.quantum {
        spec = spec.conserved(quantum);
    }
    if let Some(generated) = field.generated {
        let function = generated.function;
        spec = spec.generated(GeneratorSpec::new(
            generated.seed,
            generated.chunk_size,
            move |cell, _space, seed| with_host(token, |host| host.generate(function, cell, seed)),
        ));
    }
    spec
}

#[wasm_bindgen]
impl EngineSpec {
    /// An empty specification in a space, the seed converted to 32 bits as JavaScript's `seed >>> 0` does.
    #[wasm_bindgen(constructor)]
    #[must_use]
    pub fn new(space: &EngineSpace, seed: f64) -> Self {
        Self {
            space: space.clone(),
            seed: js::to_uint32(seed),
            kinds: Vec::new(),
            fields: Vec::new(),
            systems: Vec::new(),
            host: Host {
                systems: Vec::new(),
                generators: Vec::new(),
                kinds: Vec::new(),
                columns: Vec::new(),
            },
        }
    }

    /// Adds a kind (dense or sparse-anchored when `chunkSize` is provided) and returns its index.
    ///
    /// # Errors
    ///
    /// A `RangeError` when a free kind specifies `chunkSize` or `chunkSize` is not a positive safe integer.
    #[wasm_bindgen(js_name = addKind)]
    pub fn add_kind(
        &mut self,
        name: &str,
        anchored: bool,
        chunk_size: Option<f64>,
    ) -> Result<usize, JsValue> {
        let storage = match chunk_size {
            Some(raw) => {
                if !anchored {
                    return Err(to_js(&Error::InvalidSpec(format!(
                        "free kind {name} cannot use sparse chunk storage"
                    ))));
                }
                let size = js_result(parse_safe_u64(raw, "chunkSize"))?;
                StorageMode::Sparse { chunk_size: size }
            }
            None => StorageMode::Dense,
        };
        self.kinds.push(KindDescription { name: name.to_owned(), anchored, storage });
        self.host.kinds.push(name.to_owned());
        Ok(self.kinds.len() - 1)
    }

    /// Adds a field to a kind and returns its column.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind or field type.
    #[wasm_bindgen(js_name = addField)]
    pub fn add_field(
        &mut self,
        kind: usize,
        name: &str,
        field_type: &str,
        initial: f64,
    ) -> Result<usize, JsValue> {
        if kind >= self.kinds.len() {
            return Err(to_js(&Error::UnknownKind(format!("#{kind}"))));
        }
        let field_type = js_result(parse_field_type(field_type))?;
        self.fields.push(FieldDescription {
            kind,
            name: name.to_owned(),
            field_type,
            initial,
            quantum: None,
            generated: None,
        });
        self.host.columns.push(Column { kind, field: name.to_owned() });
        Ok(self.fields.len() - 1)
    }

    /// Makes a field conserved, moved only in multiples of `quantum`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown column.
    pub fn conserve(&mut self, column: usize, quantum: f64) -> Result<(), JsValue> {
        js_result(self.field_mut(column))?.quantum = Some(quantum);
        Ok(())
    }

    /// Makes a field generated: `generate` is called with a cell and `seed` and returns the cell's value, realised `chunkSize` cells at a time.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown column or invalid `chunkSize`.
    pub fn generate(
        &mut self,
        column: usize,
        seed: f64,
        chunk_size: f64,
        generate: Function,
    ) -> Result<(), JsValue> {
        let chunk_size = js_result(parse_safe_u64(chunk_size, "chunkSize"))?;
        let function = self.host.generators.len();
        js_result(self.field_mut(column))?.generated =
            Some(Generated { seed: js::to_uint32(seed), chunk_size, function });
        self.host.generators.push(generate);
        Ok(())
    }

    /// Adds a system visiting the motes of a kind, `"sequential"` or `"synchronous"`: `run` is called with the slot of each mote it visits. Returns its index.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown mode.
    #[wasm_bindgen(js_name = addSystem)]
    pub fn add_system(
        &mut self,
        name: &str,
        kind: &str,
        mode: &str,
        run: Function,
    ) -> Result<usize, JsValue> {
        let mode = match mode {
            "sequential" => UpdateMode::Sequential,
            "synchronous" => UpdateMode::Synchronous,
            other => {
                return Err(to_js(&Error::InvalidSpec(format!(
                    "a system is sequential or synchronous, not {other}"
                ))));
            }
        };
        self.systems.push(SystemDescription {
            name: name.to_owned(),
            kind: kind.to_owned(),
            mode,
            period: 1,
            scope: SystemScope::All,
        });
        self.host.systems.push(run);
        Ok(self.systems.len() - 1)
    }

    /// Makes a system run only on ticks that are a multiple of `period`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown system or a period that is not a whole number.
    pub fn every(&mut self, system: usize, period: f64) -> Result<(), JsValue> {
        let Some(described) = self.systems.get_mut(system) else {
            return Err(to_js(&Error::InvalidSpec(format!("no system #{system}"))));
        };
        described.period = js::exact_u64(period).ok_or_else(|| {
            to_js(&Error::InvalidSpec(format!(
                "the system {} has the invalid period {period}",
                described.name
            )))
        })?;
        Ok(())
    }

    /// Configures a system's execution scope (`"all"` or `"active"` with `halo`).
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown system, unknown scope mode, or invalid `halo`.
    #[wasm_bindgen(js_name = setScope)]
    pub fn set_scope(&mut self, system: usize, mode: &str, halo: f64) -> Result<(), JsValue> {
        let halo = js_result(parse_u32(halo, "halo"))?;
        let Some(described) = self.systems.get_mut(system) else {
            return Err(to_js(&Error::InvalidSpec(format!("no system #{system}"))));
        };
        described.scope = match mode {
            "all" => SystemScope::All,
            "active" => SystemScope::Active { halo },
            other => {
                return Err(to_js(&Error::InvalidSpec(format!(
                    "a system scope is all or active, not {other}"
                ))));
            }
        };
        Ok(())
    }
}

/// A running world and the JavaScript functions its behaviours call.
#[wasm_bindgen]
#[derive(Debug)]
pub struct EngineWorld {
    world: World,
    host: Host,
    pass: EnginePass,
    token: WorldToken,
}

impl EngineWorld {
    /// Runs `operation` with the host set, so behaviours and generators can reach their functions.
    fn enter<R>(
        &mut self,
        operation: impl FnOnce(&mut World) -> Result<R, Error>,
    ) -> Result<R, JsValue> {
        let Self { world, host, token, .. } = self;
        let binding = HostBinding { token: *token, host: host.clone() };
        run_with_host(&binding, || operation(world)).map_err(|error| to_js(&error))
    }

    fn build(spec: &EngineSpec, snapshot: Option<&[u8]>) -> Result<Self, JsValue> {
        let token = WorldToken::fresh();
        let (world_spec, host) = spec.build_parts(token);
        let binding = HostBinding { token, host: host.clone() };
        let world = run_with_host(&binding, || match snapshot {
            None => World::new(world_spec),
            Some(bytes) => World::restore(world_spec, bytes),
        })
        .map_err(|error| to_js(&error))?;
        Ok(Self { world, host, pass: EnginePass::of(token), token })
    }
}

#[wasm_bindgen]
impl EngineWorld {
    /// A world at tick 0.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an inconsistent specification.
    pub fn create(spec: &EngineSpec) -> Result<Self, JsValue> {
        Self::build(spec, None)
    }

    /// A world restored from the bytes of `serialise`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an inconsistent specification or bytes that are not a snapshot of it.
    pub fn restore(spec: &EngineSpec, bytes: &[u8]) -> Result<Self, JsValue> {
        Self::build(spec, Some(bytes))
    }

    /// The pass through which the world's behaviours act on the mote they visit.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn pass(&self) -> EnginePass {
        self.pass.clone()
    }

    /// The number of ticks computed so far.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn tick(&self) -> f64 {
        js::u64_to_f64(self.world.tick())
    }

    /// Total cell count of this world's space.
    ///
    /// # Errors
    ///
    /// A `RangeError` when the cell count exceeds 53 bits.
    #[wasm_bindgen(getter, js_name = cellCount)]
    pub fn cell_count(&self) -> Result<f64, JsValue> {
        js_result(u64_to_js(self.world.space().cell_count(), "cellCount"))
    }

    /// Computes one tick.
    ///
    /// # Errors
    ///
    /// What a behaviour threw, or a `RangeError` for a refused operation.
    pub fn step(&mut self) -> Result<(), JsValue> {
        self.enter(World::step)
    }

    /// Computes several ticks.
    ///
    /// # Errors
    ///
    /// As `step`, and a `RangeError` for a count that is not a whole number.
    pub fn run(&mut self, ticks: f64) -> Result<(), JsValue> {
        let ticks = js::exact_u64(ticks)
            .ok_or_else(|| to_js(&Error::InvalidArgument(format!("cannot run {ticks} ticks"))))?;
        self.enter(|world| world.run(ticks))
    }

    /// Creates a free mote of a kind outside any system, with the fields of `columns` (conserved ones included) set to `values`, and returns its id.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an anchored or unknown kind, an unknown column or a position of the wrong dimension.
    pub fn spawn(
        &mut self,
        kind: usize,
        position: Vec<f64>,
        columns: &[u32],
        values: &[f64],
    ) -> Result<f64, JsValue> {
        let init = js_result(spawn_init(&self.host, position, columns, values))?;
        let name = js_result(self.host.kind(kind))?.to_owned();
        self.enter(|world| world.spawn(&name, &init).map(js::u64_to_f64))
    }

    /// Reads a field of a mote.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind or field, invalid 53-bit `slot`, or out-of-range slot.
    pub fn read(&mut self, kind: &str, slot: f64, field: &str) -> Result<f64, JsValue> {
        let slot = js_result(parse_cell_id(slot, "slot"))?;
        self.enter(|world| world.read(kind, slot, field))
    }

    /// Batch-reads a field at multiple slots/cells.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind or field or any invalid 53-bit cell id.
    #[wasm_bindgen(js_name = readCells)]
    pub fn read_cells(
        &mut self,
        kind: &str,
        cells: &[f64],
        field: &str,
    ) -> Result<Vec<f64>, JsValue> {
        let parsed: Vec<CellId> =
            js_result(cells.iter().map(|&raw| parse_cell_id(raw, "cell")).collect())?;
        self.enter(|world| world.read_cells(kind, field, &parsed))
    }

    /// Writes a field of a mote outside any system.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind or field, invalid 53-bit `slot`, or out-of-range slot.
    pub fn write(&mut self, kind: &str, slot: f64, field: &str, value: f64) -> Result<(), JsValue> {
        let slot = js_result(parse_cell_id(slot, "slot"))?;
        self.enter(|world| world.write(kind, slot, field, value))
    }

    /// The position of a mote.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind or invalid/out-of-range slot.
    #[wasm_bindgen(js_name = positionOf)]
    pub fn position_of(&mut self, kind: &str, slot: f64) -> Result<Vec<f64>, JsValue> {
        let slot = js_result(parse_cell_id(slot, "slot"))?;
        self.enter(|world| world.position_of(kind, slot))
    }

    /// The living motes of a free kind in a cell.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind or invalid cell id.
    pub fn occupants(&mut self, kind: &str, cell: f64) -> Result<Vec<f64>, JsValue> {
        let cell = js_result(parse_cell_id(cell, "cell"))?;
        self.enter(|world| world.occupants(kind, cell).and_then(cells_to_js))
    }

    /// The living motes of a free kind within `radius` of `centre`, boundary included, in ascending slot order, measured the shorter way round each wrapped axis of a continuous space.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown or anchored kind, a space that is not continuous, a radius that is negative or not finite, or a centre the space cannot hold.
    #[wasm_bindgen(js_name = withinRadius)]
    pub fn within_radius(
        &mut self,
        kind: &str,
        centre: &[f64],
        radius: f64,
    ) -> Result<Vec<f64>, JsValue> {
        self.enter(|world| world.within_radius(kind, centre, radius).and_then(cells_to_js))
    }

    /// The pen of a living mote as `[down, colour, width]`, `down` 1 or 0.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind or a slot that holds no living mote of it.
    pub fn pen(&mut self, kind: &str, slot: f64) -> Result<Vec<f64>, JsValue> {
        let slot = js_result(parse_cell_id(slot, "slot"))?;
        self.enter(|world| world.pen(kind, slot).map(pack_pen))
    }

    /// Lowers a mote's pen, so its moves draw strokes.
    ///
    /// # Errors
    ///
    /// As `pen`.
    #[wasm_bindgen(js_name = penDown)]
    pub fn pen_down(&mut self, kind: &str, slot: f64) -> Result<(), JsValue> {
        let slot = js_result(parse_cell_id(slot, "slot"))?;
        self.enter(|world| world.pen_down(kind, slot))
    }

    /// Raises a mote's pen, so its moves draw nothing.
    ///
    /// # Errors
    ///
    /// As `pen`.
    #[wasm_bindgen(js_name = penUp)]
    pub fn pen_up(&mut self, kind: &str, slot: f64) -> Result<(), JsValue> {
        let slot = js_result(parse_cell_id(slot, "slot"))?;
        self.enter(|world| world.pen_up(kind, slot))
    }

    /// Sets the colour of a mote's pen, a class of the renderer's categorical palette.
    ///
    /// # Errors
    ///
    /// As `pen`, and a `RangeError` for a colour that is not a whole number below 2^32.
    #[wasm_bindgen(js_name = setPenColour)]
    pub fn set_pen_colour(&mut self, kind: &str, slot: f64, colour: f64) -> Result<(), JsValue> {
        let slot = js_result(parse_cell_id(slot, "slot"))?;
        let colour = js_result(parse_colour(colour))?;
        self.enter(|world| world.set_pen_colour(kind, slot, colour))
    }

    /// Sets the width of a mote's pen.
    ///
    /// # Errors
    ///
    /// As `pen`, and a `RangeError` for a width that is not finite and positive.
    #[wasm_bindgen(js_name = setPenWidth)]
    pub fn set_pen_width(&mut self, kind: &str, slot: f64, width: f64) -> Result<(), JsValue> {
        let slot = js_result(parse_cell_id(slot, "slot"))?;
        self.enter(|world| world.set_pen_width(kind, slot, width))
    }

    /// Removes every stroke a mote has drawn, leaving every other mote's.
    ///
    /// # Errors
    ///
    /// As `pen`.
    #[wasm_bindgen(js_name = clearDrawing)]
    pub fn clear_drawing(&mut self, kind: &str, slot: f64) -> Result<(), JsValue> {
        let slot = js_result(parse_cell_id(slot, "slot"))?;
        self.enter(|world| world.clear_drawing(kind, slot))
    }

    /// The drawing, every stroke in the order drawn, each as its mote, tick, colour and width followed by its start and end: `4 + 2 * dimensions` numbers a stroke.
    #[must_use]
    pub fn strokes(&self) -> Vec<f64> {
        pack_strokes(self.world.strokes())
    }

    /// The slot of the living mote of a kind with an id.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind or slot beyond 53 bits.
    #[wasm_bindgen(js_name = slotOf)]
    pub fn slot_of(&mut self, kind: &str, id: f64) -> Result<Option<f64>, JsValue> {
        match js::exact_u64(id).filter(|&whole| js::is_safe_integer(whole)) {
            Some(id) => self.enter(|world| world.slot_of(kind, id).and_then(opt_cell_to_js)),
            None => self.enter(|world| world.count(kind).map(|_| None)),
        }
    }

    /// The slots of the living motes of a kind in ascending order: every cell for an anchored kind.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind or slot beyond 53 bits.
    pub fn slots(&mut self, kind: &str) -> Result<Vec<f64>, JsValue> {
        self.enter(|world| world.living_slots(kind).and_then(cells_to_js))
    }

    /// The number of living motes of a kind.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind or count beyond 53 bits.
    pub fn count(&mut self, kind: &str) -> Result<f64, JsValue> {
        self.enter(|world| world.count(kind).and_then(|count| u64_to_js(count, "count")))
    }

    /// The sum of a field over the living motes of a kind, in slot order.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind or field.
    pub fn total(&mut self, kind: &str, field: &str) -> Result<f64, JsValue> {
        self.enter(|world| world.total(kind, field))
    }

    /// Registers or updates a focus region around `center` with hop `radius`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for invalid `id`, `center`, or `radius`.
    #[wasm_bindgen(js_name = addFocus)]
    pub fn add_focus(&mut self, id: f64, center: f64, radius: f64) -> Result<(), JsValue> {
        let id = js_result(parse_u32(id, "focus id"))?;
        let center = js_result(parse_cell_id(center, "center"))?;
        let radius = js_result(parse_u32(radius, "radius"))?;
        self.enter(|world| world.add_focus(id, center, radius))
    }

    /// Removes focus region `id`, returning `true` when it existed.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an invalid `id`.
    #[wasm_bindgen(js_name = removeFocus)]
    pub fn remove_focus(&mut self, id: f64) -> Result<bool, JsValue> {
        let id = js_result(parse_u32(id, "focus id"))?;
        Ok(self.world.remove_focus(id))
    }

    /// Registered focus regions packed as flat `[id, center, radius, ...]`.
    ///
    /// # Errors
    ///
    /// A `RangeError` when any center cell exceeds 53 bits.
    #[wasm_bindgen(js_name = focusRegions)]
    pub fn focus_regions(&self) -> Result<Vec<f64>, JsValue> {
        let regions: Vec<FocusRegion> = self.world.focus_regions();
        let mut out = Vec::with_capacity(regions.len() * 3);
        for region in regions {
            out.push(f64::from(region.id));
            out.push(js_result(cell_to_js(region.center))?);
            out.push(f64::from(region.radius));
        }
        Ok(out)
    }

    /// Marks `cell` as woken for active-scoped systems.
    ///
    /// # Errors
    ///
    /// A `RangeError` when `cell` is invalid or out of range.
    #[wasm_bindgen(js_name = wakeCell)]
    pub fn wake_cell(&mut self, cell: f64) -> Result<(), JsValue> {
        let cell = js_result(parse_cell_id(cell, "cell"))?;
        self.enter(|world| world.wake_cell(cell))
    }

    /// Woken cells queued for the next tick.
    ///
    /// # Errors
    ///
    /// A `RangeError` when any cell exceeds 53 bits.
    #[wasm_bindgen(js_name = wokenCells)]
    pub fn woken_cells(&self) -> Result<Vec<f64>, JsValue> {
        js_result(cells_to_js(self.world.woken_cells()))
    }

    /// Emits a delayed signal with `[deliverTick, source, target]` header into the world queue.
    ///
    /// # Errors
    ///
    /// A `RangeError` when signal arguments are invalid or delivery is in the past.
    pub fn emit(&mut self, header: &[f64], meta: &[u16], payload: &[f64]) -> Result<(), JsValue> {
        let signal = js_result(unpack_signal(header, meta, payload))?;
        self.enter(|world| world.emit(signal))
    }

    /// Number of pending signals queued across future ticks.
    ///
    /// # Errors
    ///
    /// A `RangeError` when the count overflows 53 bits.
    #[wasm_bindgen(js_name = pendingSignalCount)]
    pub fn pending_signal_count(&self) -> Result<f64, JsValue> {
        js_result(
            js::usize_to_cell(self.world.pending_signal_count())
                .and_then(|count| u64_to_js(count, "pendingSignalCount")),
        )
    }

    /// Pending signals packed as flat `[deliverTick, source, target, channel, kind, p0..p3, ...]`.
    ///
    /// # Errors
    ///
    /// A `RangeError` when any signal field exceeds 53 bits.
    #[wasm_bindgen(js_name = pendingSignals)]
    pub fn pending_signals(&self) -> Result<Vec<f64>, JsValue> {
        js_result(pack_signals(&self.world.pending_signals()))
    }

    /// Materialised cell indices for a sparse anchored kind.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown/unsupported kind or cell beyond 53 bits.
    #[wasm_bindgen(js_name = materialisedCells)]
    pub fn materialised_cells(&self, kind: &str) -> Result<Vec<f64>, JsValue> {
        js_result(self.world.materialised_cells(kind).and_then(cells_to_js))
    }

    /// Number of materialised chunks for a sparse anchored kind.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown/unsupported kind.
    #[wasm_bindgen(js_name = materialisedChunkCount)]
    pub fn materialised_chunk_count(&self, kind: &str) -> Result<f64, JsValue> {
        js_result(
            self.world
                .materialised_chunk_count(kind)
                .and_then(js::usize_to_cell)
                .and_then(|count| u64_to_js(count, "materialisedChunkCount")),
        )
    }

    /// Prunes unchanged baseline chunks from a sparse anchored kind, returning chunks dropped.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind.
    #[wasm_bindgen(js_name = compactKind)]
    pub fn compact_kind(&mut self, kind: &str) -> Result<f64, JsValue> {
        self.enter(|world| {
            world
                .compact_kind(kind)
                .and_then(js::usize_to_cell)
                .and_then(|count| u64_to_js(count, "compacted"))
        })
    }

    /// Sum of `field` across currently materialised cells of `kind`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind or field.
    #[wasm_bindgen(js_name = materialisedTotal)]
    pub fn materialised_total(&self, kind: &str, field: &str) -> Result<f64, JsValue> {
        js_result(self.world.materialised_total(kind, field))
    }

    /// Non-default cells and values of `field` packed as flat `[cell, value, ...]`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind/field or cell beyond 53 bits.
    #[wasm_bindgen(js_name = editedCells)]
    pub fn edited_cells(&self, kind: &str, field: &str) -> Result<Vec<f64>, JsValue> {
        let entries = js_result(self.world.edited_cells(kind, field))?;
        let mut out = Vec::with_capacity(entries.len() * 2);
        for (cell, value) in entries {
            out.push(js_result(cell_to_js(cell))?);
            out.push(value);
        }
        Ok(out)
    }

    /// The state as bytes.
    ///
    /// # Errors
    ///
    /// A `RangeError` when the state no longer fits the format.
    pub fn serialise(&mut self) -> Result<Vec<u8>, JsValue> {
        self.enter(|world| world.serialise())
    }

    /// Replaces the evolving state with a snapshot of the same specification.
    ///
    /// # Errors
    ///
    /// A `RangeError` when the bytes are not a snapshot of this specification.
    pub fn load(&mut self, bytes: &[u8]) -> Result<(), JsValue> {
        self.enter(|world| world.load(bytes))
    }
}
