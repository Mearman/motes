//! Hierarchical multi-tier atlas simulation specifications and runners.

use crate::cell::{
    cell_to_js, cells_to_js, pack_signals, parse_cell_id, parse_safe_u64, parse_safe_usize,
    parse_u32, u64_to_js, unpack_signal,
};
use crate::host::{Host, host_threw, run_with_atlas_hosts, to_js};
use crate::pass::{pack_pen, pack_strokes, parse_colour};
use crate::world::EngineSpec;
use js_sys::Function;
use motes::hierarchy::{Atlas, AtlasSpec, LedgerBinding, TierCoupling};
use motes::{CellId, Error, SpawnInit, World, js};
use motes_host::WorldToken;
use motes_host::request::parse;
use scoped_tls_hkt::scoped_thread_local;
use serde::Deserialize;
use std::cell::Cell;
use std::collections::BTreeMap;
use wasm_bindgen::prelude::*;

#[derive(Debug, Clone)]
struct CouplingDescription {
    name: String,
    parent_tier: usize,
    child_tier: usize,
    period_ratio: u64,
    ledgers: Vec<LedgerBinding>,
    sync_down: Option<Function>,
    sync_up: Option<Function>,
}

#[derive(Debug, Clone)]
struct CouplingHooks {
    sync_down: Option<Function>,
    sync_up: Option<Function>,
}

/// Bridges the lifetime-parameterized atlas slices through `scoped_tls_hkt`.
type FrameCallback<'b> =
    &'b mut dyn FnMut(u64, &mut [World], &mut BTreeMap<(u32, CellId), u64>, u64);

trait AtlasScope {
    fn visit(&mut self, operation: FrameCallback<'_>);
}

struct ActiveAtlas<'a> {
    token: u64,
    worlds: &'a mut [World],
    watermarks: &'a mut BTreeMap<(u32, CellId), u64>,
    tick: u64,
}

impl AtlasScope for ActiveAtlas<'_> {
    fn visit(&mut self, operation: FrameCallback<'_>) {
        operation(self.token, self.worlds, self.watermarks, self.tick);
    }
}

scoped_thread_local!(
    static ATLAS_HOOKS: Vec<CouplingHooks>
);

scoped_thread_local!(
    static mut ATLAS_FRAME: for<'a> &'a mut (dyn AtlasScope + 'a)
);

thread_local! {
    static IN_ATLAS_ACCESS: Cell<bool> = const { Cell::new(false) };
}

struct ReentrancyGuard;

impl ReentrancyGuard {
    fn acquire() -> Result<Self, Error> {
        if IN_ATLAS_ACCESS.with(Cell::get) {
            return Err(Error::NotAllowed("cannot access atlas re-entrantly".to_owned()));
        }
        IN_ATLAS_ACCESS.with(|flag| flag.set(true));
        Ok(Self)
    }
}

impl Drop for ReentrancyGuard {
    fn drop(&mut self) {
        IN_ATLAS_ACCESS.with(|flag| flag.set(false));
    }
}

fn js_result<T>(result: Result<T, Error>) -> Result<T, JsValue> {
    result.map_err(|error| to_js(&error))
}

fn with_frame<R>(
    token: u64,
    operation: impl FnOnce(&mut [World], &mut BTreeMap<(u32, CellId), u64>, u64) -> Result<R, Error>,
) -> Result<R, Error> {
    let _guard = ReentrancyGuard::acquire()?;
    if !ATLAS_FRAME.is_set() {
        return Err(Error::NotAllowed(
            "atlas access is valid only inside a tier coupling hook".to_owned(),
        ));
    }
    let mut op = Some(operation);
    let mut outcome: Option<Result<R, Error>> = None;
    let mut matched = false;
    ATLAS_FRAME.with(|scope| {
        scope.visit(&mut |active_token, worlds, watermarks, tick| {
            if active_token != token {
                return;
            }
            matched = true;
            if let Some(call) = op.take() {
                outcome = Some(call(worlds, watermarks, tick));
            }
        });
    });
    if !matched {
        return Err(Error::NotAllowed(
            "atlas access does not belong to the active coupling".to_owned(),
        ));
    }
    outcome.ok_or_else(|| Error::NotAllowed("cannot access atlas re-entrantly".to_owned()))?
}

fn world_mut(worlds: &mut [World], tier: usize) -> Result<&mut World, Error> {
    worlds
        .get_mut(tier)
        .ok_or_else(|| Error::InvalidArgument(format!("tier {tier} is out of range")))
}

fn world_ref(worlds: &[World], tier: usize) -> Result<&World, Error> {
    worlds.get(tier).ok_or_else(|| Error::InvalidArgument(format!("tier {tier} is out of range")))
}

fn invoke_hook(
    token: u64,
    coupling_index: usize,
    is_down: bool,
    worlds: &mut [World],
    watermarks: &mut BTreeMap<(u32, CellId), u64>,
    tick: u64,
) -> Result<(), Error> {
    let function = if ATLAS_HOOKS.is_set() {
        ATLAS_HOOKS.with(|hooks| {
            hooks.get(coupling_index).and_then(|pair| {
                if is_down { pair.sync_down.clone() } else { pair.sync_up.clone() }
            })
        })
    } else {
        None
    };
    let Some(function) = function else {
        return Ok(());
    };
    let tick_js = u64_to_js(tick, "tick")?;
    let mut active = ActiveAtlas { token, worlds, watermarks, tick };
    let access = JsValue::from(EngineAtlasAccess { token });
    ATLAS_FRAME.set(&mut active, || {
        function
            .call2(&JsValue::UNDEFINED, &access, &JsValue::from_f64(tick_js))
            .map(|_| ())
            .map_err(host_threw)
    })
}

/// Specification of a multi-tier hierarchical simulation atlas.
#[wasm_bindgen]
#[derive(Debug, Clone, Default)]
pub struct EngineAtlasSpec {
    tiers: Vec<EngineSpec>,
    couplings: Vec<CouplingDescription>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LedgerRequest {
    parent_kind: String,
    parent_field: String,
    child_kind: String,
    child_field: String,
}

fn parse_slot_ref(slot_ref: &[f64]) -> Result<(usize, CellId), Error> {
    let [raw_tier, raw_slot] = *slot_ref else {
        return Err(Error::InvalidArgument(
            "a tier slot reference requires [tier, slot]".to_owned(),
        ));
    };
    Ok((parse_safe_usize(raw_tier, "tier")?, parse_cell_id(raw_slot, "slot")?))
}

#[wasm_bindgen]
impl EngineAtlasSpec {
    /// An empty atlas specification.
    #[wasm_bindgen(constructor)]
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Appends a tier world specification and returns its tier index.
    #[wasm_bindgen(js_name = addTier)]
    pub fn add_tier(&mut self, spec: &EngineSpec) -> usize {
        self.tiers.push(spec.clone());
        self.tiers.len() - 1
    }

    /// Adds a coupling between `[parentTier, childTier, periodRatio]`, returning its coupling index.
    ///
    /// # Errors
    ///
    /// A `RangeError` when `timing` is malformed or `periodRatio` is not a valid non-negative safe integer.
    #[wasm_bindgen(js_name = addCoupling)]
    pub fn add_coupling(
        &mut self,
        name: &str,
        timing: &[f64],
        sync_down: Option<Function>,
        sync_up: Option<Function>,
    ) -> Result<usize, JsValue> {
        let [raw_parent, raw_child, raw_period] = *timing else {
            return Err(to_js(&Error::InvalidArgument(
                "coupling timing requires [parentTier, childTier, periodRatio]".to_owned(),
            )));
        };
        let parent_tier = js_result(parse_safe_usize(raw_parent, "parentTier"))?;
        let child_tier = js_result(parse_safe_usize(raw_child, "childTier"))?;
        let period_ratio = js_result(parse_safe_u64(raw_period, "periodRatio"))?;
        self.couplings.push(CouplingDescription {
            name: name.to_owned(),
            parent_tier,
            child_tier,
            period_ratio,
            ledgers: Vec::new(),
            sync_down,
            sync_up,
        });
        Ok(self.couplings.len() - 1)
    }

    /// Attaches a conserved ledger binding (JSON `{ parentKind, parentField, childKind, childField }`) to `coupling`.
    ///
    /// # Errors
    ///
    /// A `RangeError` when `coupling` does not exist or `ledgerJson` is malformed.
    #[wasm_bindgen(js_name = addLedger)]
    pub fn add_ledger(
        &mut self,
        coupling: usize,
        ledger_json: &str,
        quantum: f64,
    ) -> Result<(), JsValue> {
        let req: LedgerRequest = js_result(parse(ledger_json))?;
        let Some(target) = self.couplings.get_mut(coupling) else {
            return Err(to_js(&Error::InvalidSpec(format!("no coupling #{coupling}"))));
        };
        target.ledgers.push(LedgerBinding {
            parent_kind: req.parent_kind,
            parent_field: req.parent_field,
            child_kind: req.child_kind,
            child_field: req.child_field,
            quantum,
        });
        Ok(())
    }
}

/// Scoped atlas access handle passed into `syncDown` / `syncUp` coupling hooks.
#[wasm_bindgen]
#[derive(Debug, Clone)]
pub struct EngineAtlasAccess {
    token: u64,
}

#[wasm_bindgen]
impl EngineAtlasAccess {
    /// Current atlas tick during the coupling callback.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside an active coupling hook.
    #[wasm_bindgen(getter)]
    pub fn tick(&self) -> Result<f64, JsValue> {
        js_result(with_frame(self.token, |_, _, tick| u64_to_js(tick, "tick")))
    }

    /// Number of tiers in the atlas.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside an active coupling hook.
    #[wasm_bindgen(getter, js_name = tierCount)]
    pub fn tier_count(&self) -> Result<usize, JsValue> {
        js_result(with_frame(self.token, |worlds, _, _| Ok(worlds.len())))
    }

    /// Reads a field at `slot` in `tier`.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a coupling hook or on invalid tier/kind/slot/field.
    pub fn read(&self, tier: usize, kind: &str, slot: f64, field: &str) -> Result<f64, JsValue> {
        let slot = js_result(parse_cell_id(slot, "slot"))?;
        js_result(with_frame(self.token, |worlds, _, _| {
            world_mut(worlds, tier)?.read(kind, slot, field)
        }))
    }

    /// Writes `value` to a field at `[tier, slot]`.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a coupling hook or on invalid tier/kind/slot/field.
    pub fn write(
        &self,
        slot_ref: &[f64],
        kind: &str,
        field: &str,
        value: f64,
    ) -> Result<(), JsValue> {
        let (tier, slot) = js_result(parse_slot_ref(slot_ref))?;
        js_result(with_frame(self.token, |worlds, _, _| {
            world_mut(worlds, tier)?.write(kind, slot, field, value)
        }))
    }

    /// Wakes `cell` in `tier`.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a coupling hook or on invalid tier/cell.
    #[wasm_bindgen(js_name = wakeCell)]
    pub fn wake_cell(&self, tier: usize, cell: f64) -> Result<(), JsValue> {
        let cell = js_result(parse_cell_id(cell, "cell"))?;
        js_result(with_frame(self.token, |worlds, _, _| world_mut(worlds, tier)?.wake_cell(cell)))
    }

    /// Emits a delayed signal with `[deliverTick, source, target]` header into `tier`.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a coupling hook or on invalid signal fields.
    pub fn emit(
        &self,
        tier: usize,
        header: &[f64],
        meta: &[u16],
        payload: &[f64],
    ) -> Result<(), JsValue> {
        let signal = js_result(unpack_signal(header, meta, payload))?;
        js_result(with_frame(self.token, |worlds, _, _| world_mut(worlds, tier)?.emit(signal)))
    }

    /// Sum of `field` over living motes of `kind` in `tier`.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a coupling hook or on invalid tier/kind/field.
    pub fn total(&self, tier: usize, kind: &str, field: &str) -> Result<f64, JsValue> {
        js_result(with_frame(self.token, |worlds, _, _| {
            world_ref(worlds, tier)?.total(kind, field)
        }))
    }

    /// Sum of `field` across materialised chunks of sparse `kind` in `tier`.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a coupling hook or on invalid tier/kind/field.
    #[wasm_bindgen(js_name = materialisedTotal)]
    pub fn materialised_total(&self, tier: usize, kind: &str, field: &str) -> Result<f64, JsValue> {
        js_result(with_frame(self.token, |worlds, _, _| {
            world_ref(worlds, tier)?.materialised_total(kind, field)
        }))
    }

    /// Gets the watermark for `(scopeId, cell)`, or `undefined` if unset.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a coupling hook or on invalid arguments.
    #[wasm_bindgen(js_name = getWatermark)]
    pub fn get_watermark(&self, scope: f64, cell: f64) -> Result<Option<f64>, JsValue> {
        let scope = js_result(parse_u32(scope, "scope"))?;
        let cell = js_result(parse_cell_id(cell, "cell"))?;
        js_result(with_frame(self.token, |_, watermarks, _| {
            watermarks
                .get(&(scope, cell))
                .copied()
                .map(|tick| u64_to_js(tick, "watermark"))
                .transpose()
        }))
    }

    /// Sets the watermark for `(scopeId, cell)` to `tick`.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a coupling hook or on invalid arguments.
    #[wasm_bindgen(js_name = setWatermark)]
    pub fn set_watermark(&self, scope: f64, cell: f64, tick: f64) -> Result<(), JsValue> {
        let scope = js_result(parse_u32(scope, "scope"))?;
        let cell = js_result(parse_cell_id(cell, "cell"))?;
        let tick = js_result(parse_safe_u64(tick, "tick"))?;
        js_result(with_frame(self.token, |_, watermarks, _| {
            watermarks.insert((scope, cell), tick);
            Ok(())
        }))
    }
}

/// A running multi-tier simulation atlas.
#[wasm_bindgen]
#[derive(Debug)]
pub struct EngineAtlas {
    atlas: Atlas,
    hosts: BTreeMap<u64, Host>,
    hooks: Vec<CouplingHooks>,
    tier_tokens: Vec<WorldToken>,
    /// Number of tiers in this atlas.
    #[wasm_bindgen(readonly, js_name = tierCount)]
    pub tier_count: usize,
}

impl EngineAtlas {
    fn enter<R>(
        &mut self,
        operation: impl FnOnce(&mut Atlas) -> Result<R, Error>,
    ) -> Result<R, JsValue> {
        let Self { atlas, hosts, hooks, .. } = self;
        run_with_atlas_hosts(hosts, || ATLAS_HOOKS.set(hooks, || operation(atlas)))
            .map_err(|error| to_js(&error))
    }

    fn build(spec: &EngineAtlasSpec, snapshot: Option<&[u8]>) -> Result<Self, JsValue> {
        let atlas_token = WorldToken::fresh().get();
        let mut hosts = BTreeMap::new();
        let mut world_specs = Vec::with_capacity(spec.tiers.len());
        let mut tier_tokens = Vec::with_capacity(spec.tiers.len());
        for tier in &spec.tiers {
            let token = WorldToken::fresh();
            let (world_spec, host) = tier.build_parts(token);
            hosts.insert(token.get(), host);
            world_specs.push(world_spec);
            tier_tokens.push(token);
        }

        let mut hooks = Vec::with_capacity(spec.couplings.len());
        let mut couplings = Vec::with_capacity(spec.couplings.len());
        for (index, coupling) in spec.couplings.iter().enumerate() {
            hooks.push(CouplingHooks {
                sync_down: coupling.sync_down.clone(),
                sync_up: coupling.sync_up.clone(),
            });
            couplings.push(TierCoupling {
                name: coupling.name.clone(),
                parent_tier: coupling.parent_tier,
                child_tier: coupling.child_tier,
                period_ratio: coupling.period_ratio,
                ledgers: coupling.ledgers.clone(),
                sync_down: Box::new(move |worlds, watermarks, tick| {
                    invoke_hook(atlas_token, index, true, worlds, watermarks, tick)
                }),
                sync_up: Box::new(move |worlds, watermarks, tick| {
                    invoke_hook(atlas_token, index, false, worlds, watermarks, tick)
                }),
            });
        }

        let atlas_spec = AtlasSpec { tiers: world_specs, couplings };
        let atlas = run_with_atlas_hosts(&hosts, || {
            ATLAS_HOOKS.set(&hooks, || match snapshot {
                None => Atlas::new(atlas_spec),
                Some(bytes) => Atlas::restore(atlas_spec, bytes),
            })
        })
        .map_err(|error| to_js(&error))?;

        Ok(Self { tier_count: atlas.tier_count(), atlas, hosts, hooks, tier_tokens })
    }
}

#[wasm_bindgen]
impl EngineAtlas {
    /// Creates an atlas at tick `0`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an inconsistent atlas or tier specification.
    pub fn create(spec: &EngineAtlasSpec) -> Result<Self, JsValue> {
        Self::build(spec, None)
    }

    /// Restores an atlas from serialised bytes.
    ///
    /// # Errors
    ///
    /// A `RangeError` when specification or snapshot bytes are invalid.
    pub fn restore(spec: &EngineAtlasSpec, bytes: &[u8]) -> Result<Self, JsValue> {
        Self::build(spec, Some(bytes))
    }

    /// The scoped pass handle for `tier`.
    ///
    /// # Errors
    ///
    /// A `RangeError` when `tier` is out of range.
    #[wasm_bindgen(js_name = tierPass)]
    pub fn tier_pass(&self, tier: usize) -> Result<crate::pass::EnginePass, JsValue> {
        self.tier_tokens
            .get(tier)
            .copied()
            .map(crate::pass::EnginePass::of)
            .ok_or_else(|| to_js(&Error::InvalidArgument(format!("tier {tier} is out of range"))))
    }

    /// Current top-level tick.
    ///
    /// # Errors
    ///
    /// A `RangeError` when tick exceeds 53 bits.
    #[wasm_bindgen(getter)]
    pub fn tick(&self) -> Result<f64, JsValue> {
        js_result(u64_to_js(self.atlas.tick(), "tick"))
    }

    /// Steps the atlas by one root tick.
    ///
    /// # Errors
    ///
    /// Whatever a JS hook/behaviour throws, or a `RangeError` on engine refusal.
    pub fn step(&mut self) -> Result<(), JsValue> {
        self.enter(Atlas::step)
    }

    /// Advances the atlas by `ticks` root ticks.
    ///
    /// # Errors
    ///
    /// A `RangeError` when `ticks` is invalid or execution fails.
    pub fn run(&mut self, ticks: f64) -> Result<(), JsValue> {
        let ticks = js_result(parse_safe_u64(ticks, "ticks"))?;
        self.enter(|atlas| atlas.run(ticks))
    }

    /// Current tick of `tier`.
    ///
    /// # Errors
    ///
    /// A `RangeError` when `tier` is out of range.
    #[wasm_bindgen(js_name = tierTick)]
    pub fn tier_tick(&self, tier: usize) -> Result<f64, JsValue> {
        let world = js_result(self.atlas.tier(tier))?;
        js_result(u64_to_js(world.tick(), "tick"))
    }

    /// Reads a field at `slot` in `tier`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for invalid tier, slot, kind, or field.
    #[wasm_bindgen(js_name = tierRead)]
    pub fn tier_read(
        &mut self,
        tier: usize,
        kind: &str,
        slot: f64,
        field: &str,
    ) -> Result<f64, JsValue> {
        let slot = js_result(parse_cell_id(slot, "slot"))?;
        self.enter(|atlas| atlas.tier_mut(tier)?.read(kind, slot, field))
    }

    /// Writes `value` to a field at `[tier, slot]`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for invalid tier, slot, kind, or field.
    #[wasm_bindgen(js_name = tierWrite)]
    pub fn tier_write(
        &mut self,
        slot_ref: &[f64],
        kind: &str,
        field: &str,
        value: f64,
    ) -> Result<(), JsValue> {
        let (tier, slot) = js_result(parse_slot_ref(slot_ref))?;
        self.enter(|atlas| atlas.tier_mut(tier)?.write(kind, slot, field, value))
    }

    /// Sum of `field` across `kind` in `tier`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for invalid tier, kind, or field.
    #[wasm_bindgen(js_name = tierTotal)]
    pub fn tier_total(&mut self, tier: usize, kind: &str, field: &str) -> Result<f64, JsValue> {
        self.enter(|atlas| atlas.tier(tier)?.total(kind, field))
    }

    /// Count of living motes/cells of `kind` in `tier`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for invalid tier, kind, or count exceeding 53 bits.
    #[wasm_bindgen(js_name = tierCountOf)]
    pub fn tier_count_of(&self, tier: usize, kind: &str) -> Result<f64, JsValue> {
        js_result(
            self.atlas
                .tier(tier)
                .and_then(|world| world.count(kind))
                .and_then(|count| u64_to_js(count, "count")),
        )
    }

    /// Materialised chunk count for a sparse kind in `tier`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for invalid tier or kind.
    #[wasm_bindgen(js_name = tierMaterialisedChunkCount)]
    pub fn tier_materialised_chunk_count(&self, tier: usize, kind: &str) -> Result<f64, JsValue> {
        js_result(
            self.atlas
                .tier(tier)
                .and_then(|world| world.materialised_chunk_count(kind))
                .and_then(js::usize_to_cell)
                .and_then(|count| u64_to_js(count, "materialisedChunkCount")),
        )
    }

    /// Wakes `cell` in `tier`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for invalid tier or cell id.
    #[wasm_bindgen(js_name = tierWakeCell)]
    pub fn tier_wake_cell(&mut self, tier: usize, cell: f64) -> Result<(), JsValue> {
        let cell = js_result(parse_cell_id(cell, "cell"))?;
        self.enter(|atlas| atlas.tier_mut(tier)?.wake_cell(cell))
    }

    /// Registers a focus region in `tier`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for invalid arguments.
    #[wasm_bindgen(js_name = tierAddFocus)]
    pub fn tier_add_focus(
        &mut self,
        tier: usize,
        id: f64,
        center: f64,
        radius: f64,
    ) -> Result<(), JsValue> {
        let id = js_result(parse_u32(id, "focus id"))?;
        let center = js_result(parse_cell_id(center, "center"))?;
        let radius = js_result(parse_u32(radius, "radius"))?;
        self.enter(|atlas| atlas.tier_mut(tier)?.add_focus(id, center, radius))
    }

    /// Creates a free mote of a kind in `tier` outside any system, with the fields of the JSON object `fields` set, and returns its id.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown tier, an anchored or unknown kind, an unknown field, a position of the wrong dimension or `fields` that is not a JSON object of numbers.
    #[wasm_bindgen(js_name = tierSpawn)]
    pub fn tier_spawn(
        &mut self,
        tier: usize,
        kind: &str,
        position: Vec<f64>,
        fields: &str,
    ) -> Result<f64, JsValue> {
        let values: BTreeMap<String, f64> = js_result(parse(fields))?;
        let init = values
            .into_iter()
            .fold(SpawnInit::at(position), |init, (name, value)| init.with(name, value));
        self.enter(|atlas| atlas.tier_mut(tier)?.spawn(kind, &init).map(js::u64_to_f64))
    }

    /// The slots of the living motes of a kind in `tier` in ascending order: every cell for an anchored kind.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown tier or kind, or a slot beyond 53 bits.
    #[wasm_bindgen(js_name = tierSlots)]
    pub fn tier_slots(&mut self, tier: usize, kind: &str) -> Result<Vec<f64>, JsValue> {
        self.enter(|atlas| atlas.tier(tier)?.living_slots(kind).and_then(cells_to_js))
    }

    /// The position of a mote of a kind in `tier`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown tier or kind, or an invalid or out-of-range slot.
    #[wasm_bindgen(js_name = tierPositionOf)]
    pub fn tier_position_of(
        &mut self,
        tier: usize,
        kind: &str,
        slot: f64,
    ) -> Result<Vec<f64>, JsValue> {
        let slot = js_result(parse_cell_id(slot, "slot"))?;
        self.enter(|atlas| atlas.tier(tier)?.position_of(kind, slot))
    }

    /// The living motes of a free kind in a cell of `tier`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown tier or kind, or an invalid cell id.
    #[wasm_bindgen(js_name = tierOccupants)]
    pub fn tier_occupants(
        &mut self,
        tier: usize,
        kind: &str,
        cell: f64,
    ) -> Result<Vec<f64>, JsValue> {
        let cell = js_result(parse_cell_id(cell, "cell"))?;
        self.enter(|atlas| atlas.tier(tier)?.occupants(kind, cell).and_then(cells_to_js))
    }

    /// The living motes of a free kind of `tier` within `radius` of `centre` in its continuous space, boundary included, in ascending slot order.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown tier, an unknown or anchored kind, a space that is not continuous, a radius that is negative or not finite, or a centre the space cannot hold.
    #[wasm_bindgen(js_name = tierWithinRadius)]
    pub fn tier_within_radius(
        &mut self,
        tier: usize,
        kind: &str,
        centre: &[f64],
        radius: f64,
    ) -> Result<Vec<f64>, JsValue> {
        self.enter(|atlas| {
            atlas.tier(tier)?.within_radius(kind, centre, radius).and_then(cells_to_js)
        })
    }

    /// The pen of a living mote of `tier` as `[down, colour, width]`, `down` 1 or 0.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown tier or kind or a slot that holds no living mote of it.
    #[wasm_bindgen(js_name = tierPen)]
    pub fn tier_pen(&mut self, tier: usize, kind: &str, slot: f64) -> Result<Vec<f64>, JsValue> {
        let slot = js_result(parse_cell_id(slot, "slot"))?;
        self.enter(|atlas| atlas.tier(tier)?.pen(kind, slot).map(pack_pen))
    }

    /// Lowers the pen of a mote of `tier`.
    ///
    /// # Errors
    ///
    /// As `tierPen`.
    #[wasm_bindgen(js_name = tierPenDown)]
    pub fn tier_pen_down(&mut self, tier: usize, kind: &str, slot: f64) -> Result<(), JsValue> {
        let slot = js_result(parse_cell_id(slot, "slot"))?;
        self.enter(|atlas| atlas.tier_mut(tier)?.pen_down(kind, slot))
    }

    /// Raises the pen of a mote of `tier`.
    ///
    /// # Errors
    ///
    /// As `tierPen`.
    #[wasm_bindgen(js_name = tierPenUp)]
    pub fn tier_pen_up(&mut self, tier: usize, kind: &str, slot: f64) -> Result<(), JsValue> {
        let slot = js_result(parse_cell_id(slot, "slot"))?;
        self.enter(|atlas| atlas.tier_mut(tier)?.pen_up(kind, slot))
    }

    /// Sets the colour of the pen of a mote of `tier`.
    ///
    /// # Errors
    ///
    /// As `tierPen`, and a `RangeError` for a colour that is not a whole number below 2^32.
    #[wasm_bindgen(js_name = tierSetPenColour)]
    pub fn tier_set_pen_colour(
        &mut self,
        tier: usize,
        kind: &str,
        slot: f64,
        colour: f64,
    ) -> Result<(), JsValue> {
        let slot = js_result(parse_cell_id(slot, "slot"))?;
        let colour = js_result(parse_colour(colour))?;
        self.enter(|atlas| atlas.tier_mut(tier)?.set_pen_colour(kind, slot, colour))
    }

    /// Sets the width of the pen of a mote of `tier`.
    ///
    /// # Errors
    ///
    /// As `tierPen`, and a `RangeError` for a width that is not finite and positive.
    #[wasm_bindgen(js_name = tierSetPenWidth)]
    pub fn tier_set_pen_width(
        &mut self,
        tier: usize,
        kind: &str,
        slot: f64,
        width: f64,
    ) -> Result<(), JsValue> {
        let slot = js_result(parse_cell_id(slot, "slot"))?;
        self.enter(|atlas| atlas.tier_mut(tier)?.set_pen_width(kind, slot, width))
    }

    /// Removes every stroke a mote of `tier` has drawn.
    ///
    /// # Errors
    ///
    /// As `tierPen`.
    #[wasm_bindgen(js_name = tierClearDrawing)]
    pub fn tier_clear_drawing(
        &mut self,
        tier: usize,
        kind: &str,
        slot: f64,
    ) -> Result<(), JsValue> {
        let slot = js_result(parse_cell_id(slot, "slot"))?;
        self.enter(|atlas| atlas.tier_mut(tier)?.clear_drawing(kind, slot))
    }

    /// The drawing of `tier`, each stroke as its mote, tick, colour and width followed by its start and end: `4 + 2 * dimensions` numbers a stroke.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown tier.
    #[wasm_bindgen(js_name = tierStrokes)]
    pub fn tier_strokes(&mut self, tier: usize) -> Result<Vec<f64>, JsValue> {
        self.enter(|atlas| atlas.tier(tier).map(|world| pack_strokes(world.strokes())))
    }

    /// The cells woken for the next tick in `tier`, in ascending order.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown tier or a cell above 53 bits.
    #[wasm_bindgen(js_name = tierWokenCells)]
    pub fn tier_woken_cells(&self, tier: usize) -> Result<Vec<f64>, JsValue> {
        let world = js_result(self.atlas.tier(tier))?;
        js_result(cells_to_js(world.woken_cells()))
    }

    /// The signals pending in `tier`, in delivery order, packed as the pending signals of a world.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown tier or a cell or tick above 53 bits.
    #[wasm_bindgen(js_name = tierPendingSignals)]
    pub fn tier_pending_signals(&self, tier: usize) -> Result<Vec<f64>, JsValue> {
        let world = js_result(self.atlas.tier(tier))?;
        js_result(pack_signals(&world.pending_signals()))
    }

    /// Watermarks packed as flat `[scopeId, cell, tick, ...]`.
    ///
    /// # Errors
    ///
    /// A `RangeError` when any cell or tick exceeds 53 bits.
    pub fn watermarks(&self) -> Result<Vec<f64>, JsValue> {
        let map = self.atlas.watermarks();
        let mut out = Vec::with_capacity(map.len() * 3);
        for (&(scope, cell), &tick) in map {
            out.push(f64::from(scope));
            out.push(js_result(cell_to_js(cell))?);
            out.push(js_result(u64_to_js(tick, "watermark"))?);
        }
        Ok(out)
    }

    /// Serialises the entire atlas into bytes.
    ///
    /// # Errors
    ///
    /// A `RangeError` when serialisation fails.
    pub fn serialise(&mut self) -> Result<Vec<u8>, JsValue> {
        self.enter(|atlas| atlas.serialise())
    }

    /// Loads snapshot bytes into this atlas.
    ///
    /// # Errors
    ///
    /// A `RangeError` when snapshot bytes do not match this atlas specification.
    pub fn load(&mut self, bytes: &[u8]) -> Result<(), JsValue> {
        self.enter(|atlas| atlas.load(bytes))
    }
}
