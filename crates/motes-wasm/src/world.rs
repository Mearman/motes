//! World specifications built from JavaScript, and the running worlds made from them.

use crate::host::{Column, HOST, Host, to_js, with_host};
use crate::pass::{EnginePass, slots, spawn_init};
use crate::space::EngineSpace;
use js_sys::Function;
use motes::kind::FieldType;
use motes::{
    Error, FieldSpec, GeneratorSpec, KindSpec, SystemSpec, UpdateMode, World, WorldSpec, js,
};
use motes_host::WorldToken;
use wasm_bindgen::prelude::*;

/// How a generated field is generated.
#[derive(Debug, Clone, Copy)]
struct Generated {
    seed: u32,
    chunk_size: usize,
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
}

#[derive(Debug, Clone)]
struct SystemDescription {
    name: String,
    kind: String,
    mode: UpdateMode,
    period: u64,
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

    /// The engine's specification for a world of token `token`, whose behaviours and generators call the functions of its host.
    fn build(&self, token: WorldToken) -> WorldSpec {
        let kinds = self
            .kinds
            .iter()
            .enumerate()
            .map(|(index, kind)| {
                let base = if kind.anchored {
                    KindSpec::anchored(&kind.name)
                } else {
                    KindSpec::free(&kind.name)
                };
                self.fields
                    .iter()
                    .filter(|field| field.kind == index)
                    .fold(base, |spec, field| spec.field(&field.name, field_spec(field)))
            })
            .collect();
        let systems = self
            .systems
            .iter()
            .enumerate()
            .map(|(index, system)| {
                SystemSpec::new(&system.name, &system.kind, system.mode, move |pass| {
                    let slot = pass.slot();
                    motes_host::visit(pass, token, || with_host(|host| host.visit(index, slot)))
                })
                .every(system.period)
            })
            .collect();
        WorldSpec { space: self.space.shared(), seed: self.seed, kinds, systems }
    }
}

fn field_spec(field: &FieldDescription) -> FieldSpec {
    let mut spec = FieldSpec::new(field.field_type, field.initial);
    if let Some(quantum) = field.quantum {
        spec = spec.conserved(quantum);
    }
    if let Some(generated) = field.generated {
        let function = generated.function;
        spec = spec.generated(GeneratorSpec::new(
            generated.seed,
            generated.chunk_size,
            move |cell, _space, seed| with_host(|host| host.generate(function, cell, seed)),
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

    /// Adds a kind and returns its index.
    #[wasm_bindgen(js_name = addKind)]
    pub fn add_kind(&mut self, name: &str, anchored: bool) -> usize {
        self.kinds.push(KindDescription { name: name.to_owned(), anchored });
        self.host.kinds.push(name.to_owned());
        self.kinds.len() - 1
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
    /// A `RangeError` for an unknown column.
    pub fn generate(
        &mut self,
        column: usize,
        seed: f64,
        chunk_size: usize,
        generate: Function,
    ) -> Result<(), JsValue> {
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
}

/// A running world and the JavaScript functions its behaviours call.
#[wasm_bindgen]
#[derive(Debug)]
pub struct EngineWorld {
    world: World,
    host: Host,
    pass: EnginePass,
}

impl EngineWorld {
    /// Runs `operation` with the host set, so behaviours and generators can reach their functions.
    fn enter<R>(
        &mut self,
        operation: impl FnOnce(&mut World) -> Result<R, Error>,
    ) -> Result<R, JsValue> {
        let Self { world, host, .. } = self;
        HOST.set(host, || operation(world)).map_err(|error| to_js(&error))
    }

    fn build(spec: &EngineSpec, snapshot: Option<&[u8]>) -> Result<Self, JsValue> {
        let token = WorldToken::fresh();
        let host = spec.host.clone();
        let world = HOST
            .set(&host, || {
                snapshot.map_or_else(
                    || World::new(spec.build(token)),
                    |bytes| World::restore(spec.build(token), bytes),
                )
            })
            .map_err(|error| to_js(&error))?;
        Ok(Self { world, host, pass: EnginePass::of(token) })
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
    /// A `RangeError` for an unknown kind or field or a slot beyond the storage.
    pub fn read(&mut self, kind: &str, slot: usize, field: &str) -> Result<f64, JsValue> {
        self.enter(|world| world.read(kind, slot, field))
    }

    /// Writes a field of a mote outside any system.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind or field or a slot beyond the storage.
    pub fn write(
        &mut self,
        kind: &str,
        slot: usize,
        field: &str,
        value: f64,
    ) -> Result<(), JsValue> {
        self.enter(|world| world.write(kind, slot, field, value))
    }

    /// The position of a mote.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind or a slot beyond the storage.
    #[wasm_bindgen(js_name = positionOf)]
    pub fn position_of(&mut self, kind: &str, slot: usize) -> Result<Vec<f64>, JsValue> {
        self.enter(|world| world.position_of(kind, slot))
    }

    /// The living motes of a free kind in a cell.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind.
    pub fn occupants(&mut self, kind: &str, cell: usize) -> Result<Vec<u32>, JsValue> {
        self.enter(|world| world.occupants(kind, cell).and_then(slots))
    }

    /// The slot of the living mote of a kind with an id.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind.
    #[wasm_bindgen(js_name = slotOf)]
    pub fn slot_of(&mut self, kind: &str, id: f64) -> Result<Option<usize>, JsValue> {
        match js::exact_u64(id) {
            Some(id) => self.enter(|world| world.slot_of(kind, id)),
            None => self.enter(|world| world.count(kind).map(|_| None)),
        }
    }

    /// The slots of the living motes of a kind in ascending order: every cell for an anchored kind.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind.
    pub fn slots(&mut self, kind: &str) -> Result<Vec<u32>, JsValue> {
        self.enter(|world| world.living_slots(kind).and_then(slots))
    }

    /// The number of living motes of a kind.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind.
    pub fn count(&mut self, kind: &str) -> Result<usize, JsValue> {
        self.enter(|world| world.count(kind))
    }

    /// The sum of a field over the living motes of a kind, in slot order.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind or field.
    pub fn total(&mut self, kind: &str, field: &str) -> Result<f64, JsValue> {
        self.enter(|world| world.total(kind, field))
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
