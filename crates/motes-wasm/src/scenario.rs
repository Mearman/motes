//! The registered models, their worlds, and searches and analyses over them, as plain data.
//!
//! Requests arrive as JSON text the TypeScript layer writes (keeping `-0`), and results leave as values `JSON.parse` builds from the engine's JSON text, so every double crosses with its bits and every result is structured-cloneable. The work itself is [`motes_host`]'s, shared with the Python bindings.

use crate::cell::{opt_cell_to_js, parse_cell_id, parse_safe_u64, u64_to_js};
use crate::host::to_js;
use crate::pass::pack_strokes;
use motes::model::AgentData;
use motes::search::observe::{Observation, observed_metrics, observed_names};
use motes::search::parameter::Values;
use motes::search::run::{EvaluationRecord, Metrics};
use motes::{Error, js};
use motes_host::analysis::{
    AnalysisRequest, merge_analysis_logs, run_model_analysis, run_model_analysis_shard,
};
use motes_host::link::{self, LinkSubject, ModelRun};
use motes_host::request::{SearchRequest, parse, write};
use motes_host::scenario::{
    LayerData, ModelWorld, SpaceDescription, evaluate, list_models as describe_models,
};
use motes_host::stepped::{RunRequest, SteppedSearch, evaluate_run, merge_logs, run_model_search};
use motes_host::summary::summarise_log;
use wasm_bindgen::prelude::*;

/// An engine result as JavaScript data: the value's JSON text parsed by `JSON.parse`, or the error as a `RangeError`.
fn data<T: serde::Serialize>(result: Result<T, Error>) -> Result<JsValue, JsValue> {
    let text = result.and_then(|value| write(&value)).map_err(|error| to_js(&error))?;
    js_sys::JSON::parse(&text)
}

fn engine<T>(result: Result<T, Error>) -> Result<T, JsValue> {
    result.map_err(|error| to_js(&error))
}

fn ticks(count: f64) -> Result<u64, JsValue> {
    js::exact_u64(count)
        .ok_or_else(|| to_js(&Error::InvalidArgument(format!("cannot run {count} ticks"))))
}

/// Every registered model as plain data, in the registry's order.
///
/// # Errors
///
/// A `RangeError` when a model cannot be built at its defaults, which the crate's tests rule out.
#[wasm_bindgen(js_name = listModels)]
pub fn list_models() -> Result<JsValue, JsValue> {
    data(describe_models())
}

/// Builds a model with values (JSON text of an object) over its defaults, runs it `ticks` ticks from `seed` and returns its metrics.
///
/// # Errors
///
/// A `RangeError` for an unknown model, a value it refuses or a count that is not a whole number.
#[wasm_bindgen(js_name = evaluateModel)]
pub fn evaluate_model(id: &str, values: &str, seed: f64, count: f64) -> Result<JsValue, JsValue> {
    let ticks = ticks(count)?;
    let chosen: Values = engine(parse(values))?;
    data(evaluate(id, &chosen, js::to_uint32(seed), Some(ticks)))
}

/// One field of the living motes of a kind.
#[wasm_bindgen]
#[derive(Debug)]
pub struct EngineLayer {
    inner: LayerData,
}

#[wasm_bindgen]
impl EngineLayer {
    /// Whether the kind is anchored.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn anchored(&self) -> JsValue {
        JsValue::from(self.inner.anchored)
    }

    /// The cell of each populated slot.
    ///
    /// # Errors
    ///
    /// A `RangeError` when any slot exceeds the 53-bit safe integer range.
    pub fn slots(&self) -> Result<Vec<f64>, JsValue> {
        engine(crate::cell::cells_to_js(self.inner.slots.clone()))
    }

    /// The field's value for each.
    #[must_use]
    pub fn values(&self) -> Vec<f64> {
        self.inner.values.clone()
    }

    /// The position of each free mote, flattened.
    #[must_use]
    pub fn positions(&self) -> Vec<f64> {
        self.inner.positions.clone()
    }
}

/// The living motes of an agent layer, one array per quantity, aligned by mote.
#[wasm_bindgen]
#[derive(Debug)]
pub struct EngineAgents {
    inner: AgentData,
}

#[wasm_bindgen]
impl EngineAgents {
    /// The slot of each living mote, ascending.
    ///
    /// # Errors
    ///
    /// A `RangeError` when an agent slot exceeds 32 bits.
    pub fn slots(&self) -> Result<Vec<u32>, JsValue> {
        self.inner
            .slots
            .iter()
            .copied()
            .map(|slot| {
                u32::try_from(slot).map_err(|_| {
                    to_js(&Error::OutOfRange(format!("agent slot {slot} exceeds 32 bits")))
                })
            })
            .collect()
    }

    /// The position of each, flattened.
    #[must_use]
    pub fn positions(&self) -> Vec<f64> {
        self.inner.positions.clone()
    }

    /// The colour field of each; empty for a layer drawn in one class.
    #[must_use]
    pub fn colour(&self) -> Vec<f64> {
        self.inner.colour.clone()
    }

    /// The size field of each; empty for a layer without one.
    #[must_use]
    pub fn size(&self) -> Vec<f64> {
        self.inner.size.clone()
    }

    /// The heading of each, flattened; empty for a layer without one.
    #[must_use]
    pub fn heading(&self) -> Vec<f64> {
        self.inner.heading.clone()
    }
}

/// A registered model's world.
#[wasm_bindgen]
#[derive(Debug)]
pub struct EngineModelWorld {
    inner: ModelWorld,
    /// The number of tiers in this model world (`1` for single-tier models, `> 1` for hierarchical atlases).
    #[wasm_bindgen(readonly, js_name = tierCount)]
    pub tier_count: usize,
}

#[wasm_bindgen]
impl EngineModelWorld {
    /// The model's world at tick 0, with values (JSON text of an object) over its defaults.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown model or a value it refuses.
    pub fn create(id: &str, values: &str, seed: f64) -> Result<Self, JsValue> {
        let chosen: Values = engine(parse(values))?;
        let inner = engine(ModelWorld::new(id, &chosen, js::to_uint32(seed)))?;
        Ok(Self { tier_count: inner.tier_count(), inner })
    }

    /// The model's id.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn id(&self) -> String {
        self.inner.id().to_owned()
    }

    /// The seed.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn seed(&self) -> f64 {
        f64::from(self.inner.seed())
    }

    /// Every parameter's value.
    ///
    /// # Errors
    ///
    /// Never in practice.
    pub fn values(&self) -> Result<JsValue, JsValue> {
        data(Ok(self.inner.values()))
    }

    /// The layers a renderer offers.
    ///
    /// # Errors
    ///
    /// Never in practice.
    pub fn layers(&self) -> Result<JsValue, JsValue> {
        data(Ok(self.inner.layers()))
    }

    /// The layers of free motes a renderer draws over the cell layer.
    ///
    /// # Errors
    ///
    /// Never in practice.
    #[wasm_bindgen(js_name = agentLayers)]
    pub fn agent_layers(&self) -> Result<JsValue, JsValue> {
        data(Ok(self.inner.agent_layers()))
    }

    /// The living motes of an agent layer.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an index past the last agent layer.
    pub fn agents(&mut self, index: usize) -> Result<EngineAgents, JsValue> {
        Ok(EngineAgents { inner: engine(self.inner.agents(index))? })
    }

    /// The drawing of the primary world, each stroke as its mote, tick, colour and width followed by its start and end: `4 + 2 * dimensions` numbers a stroke.
    ///
    /// # Errors
    ///
    /// A `RangeError` if an atlas has no tier 0.
    pub fn strokes(&self) -> Result<Vec<f64>, JsValue> {
        engine(self.inner.strokes().map(pack_strokes))
    }

    /// The ticks computed so far.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn tick(&self) -> f64 {
        js::u64_to_f64(self.inner.tick())
    }

    /// Computes ticks.
    ///
    /// # Errors
    ///
    /// A `RangeError` for a count that is not a whole number or a refused operation.
    pub fn run(&mut self, count: f64) -> Result<(), JsValue> {
        let ticks = ticks(count)?;
        engine(self.inner.run(ticks))
    }

    /// The model's metrics now.
    ///
    /// # Errors
    ///
    /// A `RangeError` from the model's measure.
    pub fn metrics(&mut self) -> Result<JsValue, JsValue> {
        data(self.inner.metrics())
    }

    /// The state as bytes.
    ///
    /// # Errors
    ///
    /// A `RangeError` when the state no longer fits the format.
    pub fn serialise(&self) -> Result<Vec<u8>, JsValue> {
        engine(self.inner.serialise())
    }

    /// Replaces the state with a snapshot of this world.
    ///
    /// # Errors
    ///
    /// A `RangeError` when the bytes are not a snapshot of this world.
    pub fn restore(&mut self, bytes: &[u8]) -> Result<(), JsValue> {
        engine(self.inner.restore(bytes))
    }

    /// Coordinates per point.
    ///
    /// # Errors
    ///
    /// Never in practice.
    pub fn dimensions(&self) -> Result<usize, JsValue> {
        Ok(engine(self.inner.space())?.dimensions)
    }

    /// Total number of cells in the primary tier's space.
    ///
    /// # Errors
    ///
    /// A `RangeError` when the cell count exceeds 53 bits.
    #[wasm_bindgen(js_name = cellCount)]
    pub fn cell_count(&self) -> Result<f64, JsValue> {
        let desc = engine(self.inner.space())?;
        engine(u64_to_js(desc.cell_count, "cellCount"))
    }

    /// The space kind of the primary tier as parsed JSON data.
    ///
    /// # Errors
    ///
    /// A `RangeError` when serialising fails.
    #[wasm_bindgen(js_name = spaceKind)]
    pub fn space_kind(&self) -> Result<JsValue, JsValue> {
        let desc = engine(self.inner.space())?;
        data(Ok(desc.space_kind))
    }

    /// The centre of every cell, flattened (empty when `cellCount > 65536`).
    ///
    /// # Errors
    ///
    /// Never in practice.
    pub fn centres(&self) -> Result<Vec<f64>, JsValue> {
        Ok(engine(self.inner.space())?.centres)
    }

    /// The cells along each axis of the primary tier's space.
    ///
    /// # Errors
    ///
    /// A `RangeError` when any axis size exceeds 53 bits.
    #[wasm_bindgen(js_name = axisSizes)]
    pub fn axis_sizes(&self) -> Result<Vec<f64>, JsValue> {
        engine(self.inner.space())?
            .axis_sizes
            .into_iter()
            .map(|size| engine(u64_to_js(size, "axisSize")))
            .collect()
    }

    /// Snapshot description of tier `tier`'s space.
    ///
    /// # Errors
    ///
    /// A `RangeError` when `tier` is out of range or fails.
    #[wasm_bindgen(js_name = tierSpace)]
    pub fn tier_space(&self, tier: usize) -> Result<EngineSpaceDescription, JsValue> {
        let inner = engine(self.inner.tier_space(tier))?;
        Ok(EngineSpaceDescription { dimensions: inner.dimensions, inner })
    }

    /// The current orbital telemetry frame as parsed JSON data, or `null` when unavailable.
    ///
    /// # Errors
    ///
    /// A `RangeError` when inspection fails.
    #[wasm_bindgen(js_name = orbitalFrame)]
    pub fn orbital_frame(&self) -> Result<JsValue, JsValue> {
        data(self.inner.orbital_frame())
    }

    /// A windowed frame of one segment and its field `layer`, of `kind` or of the finest kind that has it, as parsed JSON data, or `null` when unavailable.
    ///
    /// # Errors
    ///
    /// A `RangeError` when `segment` is invalid or inspection fails.
    #[wasm_bindgen(js_name = segmentFrame)]
    pub fn segment_frame(
        &self,
        segment: f64,
        layer: &str,
        kind: &JsValue,
    ) -> Result<JsValue, JsValue> {
        let segment = engine(parse_safe_u64(segment, "segment"))?;
        data(self.inner.segment_frame(segment, layer, optional_text(kind, "a kind")?.as_deref()))
    }

    /// Purely observes one cell inside a topopolis segment layer without altering simulation state.
    ///
    /// # Errors
    ///
    /// A `RangeError` when `segment` or `cell` is invalid or unknown.
    #[wasm_bindgen(js_name = inspectSegmentCell)]
    pub fn inspect_segment_cell(
        &self,
        segment: f64,
        layer: &str,
        cell: f64,
        kind: &JsValue,
    ) -> Result<f64, JsValue> {
        let segment = engine(parse_safe_u64(segment, "segment"))?;
        let cell = engine(parse_cell_id(cell, "cell"))?;
        engine(self.inner.inspect_segment_cell(
            segment,
            layer,
            cell,
            optional_text(kind, "a kind")?.as_deref(),
        ))
    }

    /// The cell of the space containing a point, or `undefined` outside a bounded space.
    ///
    /// # Errors
    ///
    /// A `RangeError` when the point has the wrong dimensionality or the cell exceeds 53 bits.
    #[wasm_bindgen(js_name = cellContaining)]
    pub fn cell_containing(&self, point: &[f64]) -> Result<Option<f64>, JsValue> {
        engine(self.inner.cell_containing(point).and_then(opt_cell_to_js))
    }

    /// The centre of a cell of the space.
    ///
    /// # Errors
    ///
    /// A `RangeError` for a cell the space does not have.
    #[wasm_bindgen(js_name = centreOf)]
    pub fn centre_of(&self, cell: f64) -> Result<Vec<f64>, JsValue> {
        engine(parse_cell_id(cell, "cell").and_then(|cell| self.inner.centre_of(cell)))
    }

    /// One field of the living motes of a kind.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an unknown kind or field.
    pub fn layer(&mut self, kind: &str, field: &str) -> Result<EngineLayer, JsValue> {
        Ok(EngineLayer { inner: engine(self.inner.layer(kind, field))? })
    }
}

/// Snapshot description of one tier's space in a model world.
#[wasm_bindgen]
#[derive(Debug)]
pub struct EngineSpaceDescription {
    inner: SpaceDescription,
    /// Coordinates per point.
    #[wasm_bindgen(readonly)]
    pub dimensions: usize,
}

#[wasm_bindgen]
impl EngineSpaceDescription {
    /// Total cell count.
    ///
    /// # Errors
    ///
    /// A `RangeError` when `cellCount >= 2^53`.
    #[wasm_bindgen(getter, js_name = cellCount)]
    pub fn cell_count(&self) -> Result<f64, JsValue> {
        engine(u64_to_js(self.inner.cell_count, "cellCount"))
    }

    /// Flattened cell centres (empty for large spaces `> 65536` cells).
    #[must_use]
    pub fn centres(&self) -> Vec<f64> {
        self.inner.centres.clone()
    }

    /// Axis sizes along each dimension.
    ///
    /// # Errors
    ///
    /// A `RangeError` when any axis size exceeds 53 bits.
    #[wasm_bindgen(js_name = axisSizes)]
    pub fn axis_sizes(&self) -> Result<Vec<f64>, JsValue> {
        self.inner
            .axis_sizes
            .iter()
            .copied()
            .map(|size| engine(u64_to_js(size, "axisSize")))
            .collect()
    }

    /// Structured space kind descriptor as parsed JSON data.
    ///
    /// # Errors
    ///
    /// A `RangeError` when serialising fails.
    #[wasm_bindgen(js_name = spaceKind)]
    pub fn space_kind(&self) -> Result<JsValue, JsValue> {
        data(Ok(&self.inner.space_kind))
    }
}

/// A search whose runs the caller performs, a step at a time.
#[wasm_bindgen]
#[derive(Debug)]
pub struct EngineSearch {
    inner: SteppedSearch,
}

#[wasm_bindgen]
impl EngineSearch {
    /// A search from its request (JSON text).
    ///
    /// # Errors
    ///
    /// A `RangeError` for an invalid request.
    pub fn create(request: &str) -> Result<Self, JsValue> {
        Ok(Self { inner: engine(parse(request).and_then(SteppedSearch::new))? })
    }

    /// Whether the search is over.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn done(&self) -> JsValue {
        JsValue::from(self.inner.is_done())
    }

    /// Hands out up to `count` runs, a whole number or `Infinity`.
    ///
    /// # Errors
    ///
    /// A `RangeError` from replaying the search.
    pub fn ask(&mut self, count: f64) -> Result<JsValue, JsValue> {
        // Infinity asks for every run of the frontier.
        let wanted = if count.is_finite() {
            js::exact_usize(count)
        } else {
            (count > 0.0).then_some(usize::MAX)
        };
        let wanted = wanted.ok_or_else(|| {
            to_js(&Error::InvalidArgument(format!("cannot ask for {count} runs")))
        })?;
        data(self.inner.ask(wanted))
    }

    /// Takes the records (JSON text of an array) of runs handed out.
    ///
    /// # Errors
    ///
    /// A `RangeError` for a record that was not asked for or does not match its run.
    pub fn tell(&mut self, records: &str) -> Result<(), JsValue> {
        let records: Vec<EvaluationRecord> = engine(parse(records))?;
        engine(self.inner.tell(records))
    }

    /// Performs and tells every run of the frontier of a search over a registered model.
    ///
    /// # Errors
    ///
    /// A `RangeError` when the search has no model, or from the model.
    #[wasm_bindgen(js_name = runBatch)]
    pub fn run_batch(&mut self) -> Result<JsValue, JsValue> {
        data(self.inner.run_batch())
    }

    /// The log and evaluations once done.
    ///
    /// # Errors
    ///
    /// A `RangeError` while runs remain.
    pub fn outcome(&self) -> Result<JsValue, JsValue> {
        data(self.inner.outcome())
    }

    /// The log as the engine's JSON text, the bytes a digest of the log is taken over.
    ///
    /// # Errors
    ///
    /// A `RangeError` while runs remain.
    #[wasm_bindgen(js_name = logJson)]
    pub fn log_json(&self) -> Result<String, JsValue> {
        engine(self.inner.outcome().and_then(|outcome| write(&outcome.log)))
    }
}

/// Runs a search over a registered model to the end.
///
/// # Errors
///
/// A `RangeError` for an invalid request or from the model.
#[wasm_bindgen(js_name = runModelSearch)]
pub fn run_search(request: &str) -> Result<JsValue, JsValue> {
    data(parse(request).and_then(run_model_search))
}

/// Performs one run of a search over a registered model, as a worker does.
///
/// # Errors
///
/// A `RangeError` for an invalid request or run, or from the model.
#[wasm_bindgen(js_name = evaluateRun)]
pub fn evaluate_search_run(request: &str, run: &str) -> Result<JsValue, JsValue> {
    let request: SearchRequest = engine(parse(request))?;
    let run: RunRequest = engine(parse(run))?;
    data(evaluate_run(&request, &run))
}

/// Text that may be left out: none for `undefined`, else the text given.
///
/// # Errors
///
/// A `RangeError` for anything else, which the TypeScript layer's types rule out.
fn optional_text(value: &JsValue, what: &str) -> Result<Option<String>, JsValue> {
    if value.is_undefined() {
        return Ok(None);
    }
    value
        .as_string()
        .map(Some)
        .ok_or_else(|| to_js(&Error::InvalidArgument(format!("{what} must be text"))))
}

/// The share link of a run of a registered model (JSON text of its model, values over the defaults, seed and tick), prefixed with `base_url` when one is given: what `motes link` prints.
///
/// # Errors
///
/// A `RangeError` for an unknown model, a value it refuses, or a seed or tick that is not a whole number in range.
#[wasm_bindgen(js_name = shareLink)]
pub fn share_link(run: &str, base_url: &JsValue) -> Result<String, JsValue> {
    let base_url = optional_text(base_url, "a share link's base address")?;
    let run: ModelRun = engine(parse(run))?;
    engine(run.link(base_url.as_deref()))
}

/// The share link of one record (JSON text) of a search or analysis over a registered model (JSON text of its options), as `motes search` writes it in the record's row.
///
/// # Errors
///
/// A `RangeError` for options naming no model or an unknown one, or a record the model refuses.
#[wasm_bindgen(js_name = recordLink)]
pub fn record_link(request: &str, record: &str, base_url: &JsValue) -> Result<String, JsValue> {
    let base_url = optional_text(base_url, "a share link's base address")?;
    let subject: LinkSubject = engine(parse(request))?;
    let record: EvaluationRecord = engine(parse(record))?;
    engine(link::record_link(&subject, &record, base_url.as_deref()))
}

/// The share link of every record (JSON text of an array) of a search or analysis over a registered model, in order.
///
/// # Errors
///
/// As `recordLink`.
#[wasm_bindgen(js_name = recordLinks)]
pub fn record_links(
    request: &str,
    records: &str,
    base_url: &JsValue,
) -> Result<Vec<String>, JsValue> {
    let base_url = optional_text(base_url, "a share link's base address")?;
    let subject: LinkSubject = engine(parse(request))?;
    let records: Vec<EvaluationRecord> = engine(parse(records))?;
    engine(link::record_links(&subject, &records, base_url.as_deref()))
}

/// Merges shard logs (JSON text of an array of logs) into the unsharded log.
///
/// # Errors
///
/// A `RangeError` for a gap or a duplicate.
#[wasm_bindgen(js_name = mergeLogs)]
pub fn merge(logs: &str) -> Result<JsValue, JsValue> {
    data(parse(logs).and_then(merge_logs))
}

/// The statistics of the complete candidates of a search's log (JSON text of the records), which may still be growing.
///
/// # Errors
///
/// A `RangeError` for an invalid request, a duplicated record or a missing metric.
#[wasm_bindgen(js_name = summariseLog)]
pub fn summarise(request: &str, records: &str) -> Result<JsValue, JsValue> {
    let request: SearchRequest = engine(parse(request))?;
    let records: Vec<EvaluationRecord> = engine(parse(records))?;
    data(summarise_log(&request, &records))
}

/// The metrics of an observed run a host performed itself: those read at its end (JSON text) with each one's statistics over the samples (JSON text of an array).
///
/// # Errors
///
/// A `RangeError` when there are no samples or one lacks a metric.
#[wasm_bindgen(js_name = observedMetrics)]
pub fn observed(samples: &str, last: &str) -> Result<JsValue, JsValue> {
    let samples: Vec<Metrics> = engine(parse(samples))?;
    let last: Metrics = engine(parse(last))?;
    data(observed_metrics(&samples, &last))
}

/// The names an observed run reports for the metrics named (JSON text of an array).
///
/// # Errors
///
/// A `RangeError` when the text is not an array of names.
#[wasm_bindgen(js_name = observedNames)]
pub fn observed_run_names(metrics: &str) -> Result<Vec<String>, JsValue> {
    let metrics: Vec<String> = engine(parse(metrics))?;
    Ok(observed_names(metrics.iter().map(String::as_str)))
}

/// The observation that suits a run of so many ticks (JSON text of a whole number) when nothing more is known of it.
///
/// # Errors
///
/// A `RangeError` when the text is not a whole number of ticks.
#[wasm_bindgen(js_name = suggestedObservation)]
pub fn suggested_observation(ticks: &str) -> Result<JsValue, JsValue> {
    data(parse(ticks).map(Observation::suggested))
}

/// The runs of an analysis's design.
///
/// # Errors
///
/// A `RangeError` for an invalid request.
#[wasm_bindgen(js_name = analysisRuns)]
pub fn analysis_runs(request: &str) -> Result<JsValue, JsValue> {
    data(parse::<AnalysisRequest>(request).and_then(|request| request.runs()))
}

/// The indices of an analysis from the records (JSON text) of its runs.
///
/// # Errors
///
/// A `RangeError` when the records are not the design's runs or lack the metric.
#[wasm_bindgen(js_name = analysisFinish)]
pub fn analysis_finish(request: &str, records: &str) -> Result<JsValue, JsValue> {
    let request: AnalysisRequest = engine(parse(request))?;
    data(parse(records).and_then(|records| request.finish(records)))
}

/// Runs an analysis of a registered model to the end.
///
/// # Errors
///
/// A `RangeError` for an invalid request or from the model.
#[wasm_bindgen(js_name = runModelAnalysis)]
pub fn analyse(request: &str) -> Result<JsValue, JsValue> {
    data(parse::<AnalysisRequest>(request).and_then(|request| run_model_analysis(&request)))
}

/// Runs the runs of the request's shard of an analysis of a registered model and returns their records.
///
/// # Errors
///
/// A `RangeError` for an invalid request or from the model.
#[wasm_bindgen(js_name = runModelAnalysisShard)]
pub fn analyse_shard(request: &str) -> Result<JsValue, JsValue> {
    data(parse::<AnalysisRequest>(request).and_then(|request| run_model_analysis_shard(&request)))
}

/// Merges the logs (JSON text of an array of the records of each shard) of the shards of one analysis into its indices.
///
/// # Errors
///
/// A `RangeError` for a gap or a duplicate, or records that are not the design's runs.
#[wasm_bindgen(js_name = mergeAnalysisLogs)]
pub fn merge_analysis(request: &str, logs: &str) -> Result<JsValue, JsValue> {
    let request: AnalysisRequest = engine(parse(request))?;
    data(parse(logs).and_then(|logs| merge_analysis_logs(&request, logs)))
}
