//! The plain-data form of a search or analysis that every binding accepts.
//!
//! It says what is searched (a registered model or a space the caller evaluates), the objectives, the searcher and its settings, and the budget.
//!
//! Requests arrive as JSON text and are read straight into these types, never through a [`serde_json::Value`], whose objects sort their keys: the order of a space's parameters is part of the search.

use motes::model::{ModelDefinition, instantiate, model_by_id, observe_model, resolve_values};
use motes::search::objective::{Aggregate, ObjectiveSpec};
use motes::search::observe::{Observation, missing_metric};
use motes::search::parameter::{ParameterSpace, ParameterSpec, ParameterValue, Values};
use motes::search::run::{DEFAULT_BATCH_SIZE, Metrics, SearcherFactory};
use motes::search::searcher::{Searcher, SearcherContext};
use motes::search::searchers::annealing::{AnnealingOptions, AnnealingSearcher};
use motes::search::searchers::bayesian::{BayesianOptions, BayesianSearcher};
use motes::search::searchers::cmaes::{CmaesOptions, CmaesSearcher};
use motes::search::searchers::genetic::{GeneticOptions, GeneticSearcher};
use motes::search::searchers::grid::{GridLevels, GridOptions, GridSearcher};
use motes::search::searchers::latin_hypercube::{LatinHypercubeOptions, LatinHypercubeSearcher};
use motes::search::searchers::nsga2::{Nsga2Options, Nsga2Searcher};
use motes::search::searchers::random::RandomSearcher;
use motes::search::searchers::reproduction::Reproduction;
use motes::search::searchers::sobol::{SobolOptions, SobolSearcher};
use motes::{Error, Result, js};
use serde::Deserialize;
use serde_path_to_error::Segment;
use std::collections::BTreeMap;
use std::sync::Arc;

/// The temperature of annealing's first move unless set, as the command line's.
const INITIAL_TEMPERATURE: f64 = 1.0;
/// The temperature annealing cools to unless set, as the command line's.
const FINAL_TEMPERATURE: f64 = 0.01;
/// The standard deviation of an annealing step in each unit-cube coordinate unless set, as the command line's.
const STEP_SIZE: f64 = 0.1;
/// The fewest grid levels a real parameter is given when the levels are derived from the budget.
const MIN_GRID_LEVELS: usize = 2;

/// Reads JSON text into a request type.
///
/// A binding writes the text itself from the objects its caller gave, so a refusal names the field of those objects at fault, as in `observe: missing field`, in words of JavaScript and Python rather than of Rust. Only text that is no JSON is refused with the place where it breaks.
///
/// # Errors
///
/// [`Error::Range`] saying what is wrong when the text is not that type.
pub fn parse<T: for<'de> Deserialize<'de>>(text: &str) -> Result<T> {
    let mut reader = serde_json::Deserializer::from_str(text);
    let request = serde_path_to_error::deserialize(&mut reader)
        .map_err(|error| Error::Range(refusal(&error)))?;
    reader.end().map_err(|error| Error::Range(error.to_string()))?;
    Ok(request)
}

/// What a refusal says of the field at fault, in the words of the objects a caller writes.
fn refusal(error: &serde_path_to_error::Error<serde_json::Error>) -> String {
    let reason = error.inner();
    let written = reason.to_string();
    if !reason.is_data() {
        return written;
    }
    let place = format!(" at line {} column {}", reason.line(), reason.column());
    let message = written.strip_suffix(&place).map_or_else(|| plain_words(&written), plain_words);
    let mut path = String::new();
    for segment in error.path() {
        match segment {
            Segment::Seq { index } => path = format!("{path}[{index}]"),
            // A field that is not known is named by the message, so the path stops at what holds it.
            Segment::Map { key } if message.starts_with(&format!("unknown field `{key}`")) => {}
            Segment::Map { key } if path.is_empty() => path.push_str(key),
            Segment::Map { key } => path = format!("{path}.{key}"),
            Segment::Enum { .. } | Segment::Unknown => {}
        }
    }
    if path.is_empty() { message } else { format!("{path}: {message}") }
}

/// The reader's words for what it expected, each with the words a caller knows it by.
const EXPECTED: [(&str, &str); 7] = [
    ("u32", WHOLE_NUMBER),
    ("u64", WHOLE_NUMBER),
    ("usize", WHOLE_NUMBER),
    ("f64", "a number"),
    ("a sequence", "a list"),
    ("a map", "an object"),
    ("a boolean", "true or false"),
];
const WHOLE_NUMBER: &str = "a whole number, 0 or more";
/// What the reader calls a type of this crate that callers write as an object.
const OBJECTS: [&str; 3] = ["struct ", "internally tagged enum ", "struct variant "];

/// A reader's message without the names of Rust types: `invalid type: integer `5`, expected a sequence` becomes `invalid type: `5`, expected a list`.
fn plain_words(message: &str) -> String {
    let message = message.replacen("unknown variant ", "unknown value ", 1);
    let Some((found, expected)) = message.rsplit_once(", expected ") else {
        return message;
    };
    let found = ["integer ", "floating point ", "string ", "boolean "]
        .iter()
        .fold(found.to_owned(), |text, kind| text.replacen(&format!(": {kind}"), ": ", 1));
    let known = EXPECTED.iter().find(|(name, _)| *name == expected).map(|(_, words)| *words);
    let object = OBJECTS.iter().any(|kind| expected.starts_with(kind)).then_some("an object");
    let plain = known.or(object);
    let expected = plain.unwrap_or(expected);
    format!("{found}, expected {expected}")
}

/// Writes a value as JSON text, every double to the bits it holds (`-0` as `-0.0`).
///
/// # Errors
///
/// [`Error::Range`] when the value cannot be written, which the binding's types never cause.
pub fn write<T: serde::Serialize>(value: &T) -> Result<String> {
    serde_json::to_string(value).map_err(|error| Error::Range(error.to_string()))
}

/// A narrower range for one parameter of a model: `{"min", "max"}` for a real or integer parameter, keeping its scale and unit, or `{"choices"}` for any parameter.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(
    untagged,
    deny_unknown_fields,
    expecting = "expected an object of min and max, or of choices"
)]
pub enum RangeRequest {
    /// The interval `[min, max]`.
    Interval {
        /// The smallest value.
        min: f64,
        /// The largest value.
        max: f64,
    },
    /// A list of values.
    Choices {
        /// The values, in order.
        choices: Vec<ParameterValue>,
    },
}

/// How parents become children in the evolutionary searchers; each setting the library's default when absent.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReproductionRequest {
    /// The probability that a pair of parents cross.
    pub crossover_probability: Option<f64>,
    /// The distribution index of simulated binary crossover.
    pub crossover_index: Option<f64>,
    /// The probability that a gene mutates; one over the number of parameters when absent.
    pub mutation_probability: Option<f64>,
    /// The distribution index of polynomial mutation.
    pub mutation_index: Option<f64>,
}

impl ReproductionRequest {
    fn build(&self) -> Reproduction {
        let base = Reproduction::default();
        Reproduction {
            crossover_probability: self.crossover_probability.unwrap_or(base.crossover_probability),
            crossover_index: self.crossover_index.unwrap_or(base.crossover_index),
            mutation_probability: self.mutation_probability.or(base.mutation_probability),
            mutation_index: self.mutation_index.unwrap_or(base.mutation_index),
        }
    }
}

/// Grid levels: one count for every real and integer parameter, or a count per parameter name.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(
    untagged,
    expecting = "expected levels as a whole number, or as an object of one for each parameter"
)]
pub enum LevelsRequest {
    /// The same count for every parameter.
    All(usize),
    /// A count per parameter.
    ByName(BTreeMap<String, usize>),
}

/// The searcher, named as [`Searcher::name`] gives it, and its settings; an absent setting takes the searcher's own default.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "name", rename_all = "kebab-case", deny_unknown_fields)]
pub enum SearcherRequest {
    /// Every point of a regular grid; levels derived from the budget when absent (the finest grid that fits).
    Grid {
        /// The levels of each real and integer parameter.
        levels: Option<LevelsRequest>,
    },
    /// Independent uniform points.
    Random,
    /// A Latin hypercube; as many samples as the budget pays for when absent. Also named `lhs`, as on the command line.
    #[serde(alias = "lhs")]
    LatinHypercube {
        /// The number of strata on every axis.
        samples: Option<usize>,
    },
    /// A Sobol sequence.
    Sobol {
        /// Whether the sequence is scrambled with random digital shifts.
        scramble: Option<bool>,
    },
    /// Simulated annealing.
    #[serde(rename_all = "camelCase")]
    Annealing {
        /// The temperature of the first move.
        initial_temperature: Option<f64>,
        /// The temperature the schedule cools to.
        final_temperature: Option<f64>,
        /// The moves over which it cools; as many as the budget pays for when absent.
        cooling_moves: Option<u32>,
        /// The standard deviation of a step in each unit-cube coordinate.
        step_size: Option<f64>,
    },
    /// A generational genetic algorithm.
    #[serde(rename_all = "camelCase")]
    Genetic {
        /// Individuals per generation.
        population_size: Option<usize>,
        /// The best individuals carried over unchanged.
        elite_count: Option<usize>,
        /// The individuals in each selection tournament.
        tournament_size: Option<usize>,
        /// How parents become children.
        reproduction: Option<ReproductionRequest>,
    },
    /// NSGA-II, for one or more objectives.
    #[serde(rename_all = "camelCase")]
    Nsga2 {
        /// Individuals per generation.
        population_size: Option<usize>,
        /// How parents become children.
        reproduction: Option<ReproductionRequest>,
    },
    /// CMA-ES.
    #[serde(rename_all = "camelCase")]
    Cmaes {
        /// Candidates per generation.
        population_size: Option<usize>,
        /// The initial step size in the unit cube.
        initial_sigma: Option<f64>,
        /// The initial mean in the unit cube.
        initial_mean: Option<Vec<f64>>,
    },
    /// Bayesian optimisation with a Gaussian process.
    #[serde(rename_all = "camelCase")]
    Bayesian {
        /// The Sobol points before the model guides the search.
        initial_samples: Option<usize>,
        /// The random points the acquisition is maximised over.
        candidate_count: Option<usize>,
        /// The points near the best the acquisition is also maximised over.
        local_count: Option<usize>,
    },
}

impl SearcherRequest {
    /// Whether the candidates proposed depend on the results told, so a shard has to evaluate every run to reach the same candidates.
    #[must_use]
    pub const fn is_adaptive(&self) -> bool {
        !matches!(
            self,
            Self::Grid { .. } | Self::Random | Self::LatinHypercube { .. } | Self::Sobol { .. }
        )
    }

    /// Builds the searcher in a context, for a search of `candidates` candidates.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] for settings the searcher refuses.
    pub fn build(&self, context: &SearcherContext, candidates: usize) -> Result<Box<dyn Searcher>> {
        let context = context.clone();
        Ok(match self {
            Self::Grid { levels } => {
                let levels = match levels {
                    Some(LevelsRequest::All(count)) => GridLevels::All(*count),
                    Some(LevelsRequest::ByName(counts)) => GridLevels::ByName(counts.clone()),
                    None => GridLevels::All(grid_levels(&context.space, candidates)),
                };
                Box::new(GridSearcher::new(GridOptions { context, levels })?)
            }
            Self::Random => Box::new(RandomSearcher::new(context)?),
            Self::LatinHypercube { samples } => {
                Box::new(LatinHypercubeSearcher::new(LatinHypercubeOptions {
                    context,
                    samples: samples.unwrap_or(candidates),
                })?)
            }
            Self::Sobol { scramble } => {
                let mut options = SobolOptions::new(context);
                if let Some(scramble) = scramble {
                    options.scramble = *scramble;
                }
                Box::new(SobolSearcher::new(options)?)
            }
            Self::Annealing {
                initial_temperature,
                final_temperature,
                cooling_moves,
                step_size,
            } => Box::new(AnnealingSearcher::new(AnnealingOptions {
                context,
                initial_temperature: initial_temperature.unwrap_or(INITIAL_TEMPERATURE),
                final_temperature: final_temperature.unwrap_or(FINAL_TEMPERATURE),
                cooling_moves: match *cooling_moves {
                    Some(moves) => moves,
                    None => u32::try_from(candidates)
                        .map_err(|_| Error::Range("the budget is too large to number".to_owned()))?
                        .max(1),
                },
                step_size: step_size.unwrap_or(STEP_SIZE),
            })?),
            Self::Genetic { population_size, elite_count, tournament_size, reproduction } => {
                let base = GeneticOptions::new(context);
                Box::new(GeneticSearcher::new(GeneticOptions {
                    population_size: population_size.unwrap_or(base.population_size),
                    elite_count: elite_count.unwrap_or(base.elite_count),
                    tournament_size: tournament_size.unwrap_or(base.tournament_size),
                    reproduction: reproduction
                        .as_ref()
                        .map_or(base.reproduction, ReproductionRequest::build),
                    ..base
                })?)
            }
            Self::Nsga2 { population_size, reproduction } => {
                let base = Nsga2Options::new(context);
                Box::new(Nsga2Searcher::new(Nsga2Options {
                    population_size: population_size.unwrap_or(base.population_size),
                    reproduction: reproduction
                        .as_ref()
                        .map_or(base.reproduction, ReproductionRequest::build),
                    ..base
                })?)
            }
            Self::Cmaes { population_size, initial_sigma, initial_mean } => {
                let mut options = CmaesOptions::new(context);
                options.population_size = *population_size;
                options.initial_sigma = *initial_sigma;
                options.initial_mean.clone_from(initial_mean);
                Box::new(CmaesSearcher::new(options)?)
            }
            Self::Bayesian { initial_samples, candidate_count, local_count } => {
                let mut options = BayesianOptions::new(context);
                options.initial_samples = *initial_samples;
                options.candidate_count = *candidate_count;
                options.local_count = *local_count;
                Box::new(BayesianSearcher::new(options)?)
            }
        })
    }
}

/// The number of points a grid of `levels` levels per real or integer parameter holds.
fn grid_size(space: &ParameterSpace, levels: usize) -> usize {
    space.iter().fold(1_usize, |size, (_, spec)| {
        let along = match spec {
            ParameterSpec::Real { .. } => levels,
            ParameterSpec::Integer { min, max, .. } => {
                // The bounds of an integer parameter are whole numbers, so the count of its values is exact.
                let values = js::max(max - min, 0.0) + 1.0;
                // A count too large for an index cannot bind the levels.
                js::exact_usize(values).map_or(levels, |count| levels.min(count))
            }
            ParameterSpec::Choice { choices } => choices.len(),
        };
        size.saturating_mul(along)
    })
}

/// The finest grid, at least two levels per real parameter, that fits in `candidates` points, as the command line derives it.
fn grid_levels(space: &ParameterSpace, candidates: usize) -> usize {
    let mut levels = MIN_GRID_LEVELS;
    while grid_size(space, levels + 1) <= candidates && levels < candidates {
        levels += 1;
    }
    levels
}

/// One shard of a search: `index` of `count`, counted from one. The run with log position `candidate * replicates + replicate` belongs to the shard whose index less one is that position's remainder on division by `count`, as the command line's `--shard i/n`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Shard {
    /// Which shard, from one.
    pub index: u64,
    /// How many shards, at least one.
    pub count: u64,
}

impl Shard {
    /// The whole search.
    pub const WHOLE: Self = Self { index: 1, count: 1 };

    /// Checks `1 <= index <= count`.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] otherwise.
    pub fn validate(self) -> Result<Self> {
        if self.index < 1 || self.index > self.count {
            return Err(Error::Range(format!(
                "shard {}/{} is not i/n with 1 <= i <= n",
                self.index, self.count
            )));
        }
        Ok(self)
    }

    /// Whether the run at a log position belongs to the shard.
    #[must_use]
    pub const fn owns(self, position: u64) -> bool {
        position % self.count == self.index - 1
    }
}

/// The position of a run in the unsharded log.
#[must_use]
pub fn log_position(candidate: u64, replicate: u32, replicates: u32) -> u64 {
    candidate * u64::from(replicates) + u64::from(replicate)
}

/// What is searched or analysed: a registered model, run for some ticks with some parameters fixed and others ranged, or a space whose runs the caller evaluates. The fields sit at the top level of a search or analysis request.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SubjectRequest {
    /// The id of a registered model.
    pub model: Option<String>,
    /// Model parameters held at a value rather than searched.
    pub values: Option<Values>,
    /// Narrower ranges of the model parameters searched; every parameter not fixed by `values` when absent.
    pub ranges: Option<BTreeMap<String, RangeRequest>>,
    /// The ticks a model runs before its metrics are read; its baseline ticks when absent.
    pub ticks: Option<u64>,
    /// When a run is also sampled on the way, which gives each metric its statistics over the samples; never when absent.
    pub observe: Option<Observation>,
    /// The space, when no model is named: the caller evaluates every run.
    pub space: Option<ParameterSpace>,
}

/// A registered model with its fixed values and tick count, ready to evaluate the values of a run.
#[derive(Debug, Clone)]
pub struct ModelSubject {
    /// The model.
    pub model: ModelDefinition,
    /// The values held fixed.
    pub fixed: Values,
    /// The ticks each run lasts.
    pub ticks: u64,
    /// When each run is sampled on the way, if it is.
    pub observe: Option<Observation>,
}

impl ModelSubject {
    /// Runs the model once with a run's values over the fixed ones.
    ///
    /// # Errors
    ///
    /// Whatever building or running the model returns.
    pub fn evaluate(&self, values: &Values, seed: u32) -> Result<Metrics> {
        let mut chosen = self.fixed.clone();
        for (name, value) in values.iter() {
            chosen.insert(name, value.clone());
        }
        observe_model(&self.model, &chosen, seed, self.ticks, self.observe)
    }

    /// Checks before any run that a metric is not a statistic of runs nobody observes, the one missing metric its name gives away. The model is built only for such a name.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] saying how to observe the runs; whatever building the model returns.
    pub fn check_observed(&self, metric: &str) -> Result<()> {
        if self.observe.is_some() || !metric.contains('.') {
            return Ok(());
        }
        let mut instance = instantiate(&self.model, &self.fixed, 0)?;
        self.check_metric(&instance.metrics()?, metric)
    }

    /// Checks that the metrics of a run of the model have one it is judged by.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] with the metrics there are, or with how to observe the runs when the metric is a statistic.
    pub fn check_metric(&self, reported: &Metrics, metric: &str) -> Result<()> {
        if reported.contains_key(metric) {
            return Ok(());
        }
        let window = Observation::suggested(self.ticks);
        Err(Error::Range(missing_metric(
            &self.model.id,
            reported.keys().map(String::as_str),
            metric,
            &format!(
                r#"give observe, as in {{"from": {}, "every": {}}}"#,
                window.from, window.every
            ),
        )))
    }
}

/// A subject resolved against the registry.
#[derive(Debug, Clone)]
pub struct Subject {
    /// The space searched.
    pub space: ParameterSpace,
    /// The model, or `None` when the caller evaluates.
    pub model: Option<ModelSubject>,
}

fn check_value(model: &ModelDefinition, name: &str, value: &ParameterValue) -> Result<()> {
    resolve_values(model, &Values::new().with(name, value.clone())).map(|_| ())
}

fn narrowed(
    model: &ModelDefinition,
    name: &str,
    spec: &ParameterSpec,
    range: &RangeRequest,
) -> Result<ParameterSpec> {
    let narrowed = match (spec, range) {
        (ParameterSpec::Real { scale, unit, .. }, RangeRequest::Interval { min, max }) => {
            ParameterSpec::Real { min: *min, max: *max, scale: *scale, unit: unit.clone() }
        }
        (ParameterSpec::Integer { unit, .. }, RangeRequest::Interval { min, max }) => {
            ParameterSpec::Integer { min: *min, max: *max, unit: unit.clone() }
        }
        (ParameterSpec::Choice { .. }, RangeRequest::Interval { .. }) => {
            return Err(Error::Range(format!(
                "{}.{name} is a choice, so its range is a list of choices",
                model.id
            )));
        }
        (_, RangeRequest::Choices { choices }) => {
            ParameterSpec::Choice { choices: choices.clone() }
        }
    };
    match &narrowed {
        ParameterSpec::Real { min, max, .. } | ParameterSpec::Integer { min, max, .. } => {
            check_value(model, name, &ParameterValue::Number(*min))?;
            check_value(model, name, &ParameterValue::Number(*max))?;
        }
        ParameterSpec::Choice { choices } => {
            for choice in choices {
                check_value(model, name, choice)?;
            }
        }
    }
    Ok(narrowed)
}

impl SubjectRequest {
    /// Resolves the subject: looks the model up, checks the fixed values and builds the space in the model's parameter order.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when both or neither of a model and a space are given, the model is unknown, a value or range is outside what the model accepts, a range names no parameter or a fixed one, or nothing is left to search.
    pub fn resolve(&self) -> Result<Subject> {
        let Some(id) = &self.model else {
            if self.values.is_some()
                || self.ranges.is_some()
                || self.ticks.is_some()
                || self.observe.is_some()
            {
                return Err(Error::Range(
                    "values, ranges, ticks and observe need a model".to_owned(),
                ));
            }
            let space = self
                .space
                .clone()
                .ok_or_else(|| Error::Range("a search needs a model or a space".to_owned()))?;
            return Ok(Subject { space, model: None });
        };
        if self.space.is_some() {
            return Err(Error::Range("give a model or a space, not both".to_owned()));
        }
        let model = model_by_id(id)?;
        let fixed = self.values.as_ref().map_or_else(Values::new, Clone::clone);
        resolve_values(&model, &fixed)?;
        let mut space = ParameterSpace::new();
        if let Some(ranges) = &self.ranges {
            if let Some(unknown) = ranges.keys().find(|name| model.parameters.get(name).is_none()) {
                return Err(Error::Range(format!("{id} has no parameter {unknown}")));
            }
            for (name, spec) in model.parameters.iter() {
                if let Some(range) = ranges.get(name) {
                    if fixed.get(name).is_some() {
                        return Err(Error::Range(format!("{name} is both fixed and ranged")));
                    }
                    space.insert(name, narrowed(&model, name, spec, range)?);
                }
            }
        } else {
            for (name, spec) in model.parameters.iter() {
                if fixed.get(name).is_none() {
                    space.insert(name, spec.clone());
                }
            }
        }
        if space.is_empty() {
            return Err(Error::Range(format!("no parameter of {id} is left to search")));
        }
        let ticks = self.ticks.unwrap_or(model.baseline_ticks);
        let observe = self.observe.map(|observe| observe.validate(ticks)).transpose()?;
        Ok(Subject { space, model: Some(ModelSubject { model, fixed, ticks, observe }) })
    }
}

/// A search as plain data: the subject, objectives, searcher, budget, replicates, seed, batch size and shard.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchRequest {
    /// The id of a registered model.
    pub model: Option<String>,
    /// Model parameters held at a value rather than searched.
    pub values: Option<Values>,
    /// Narrower ranges of the model parameters searched; every parameter not fixed by `values` when absent.
    pub ranges: Option<BTreeMap<String, RangeRequest>>,
    /// The ticks a model runs before its metrics are read; its baseline ticks when absent.
    pub ticks: Option<u64>,
    /// When a run is also sampled on the way, which gives each metric its statistics over the samples; never when absent.
    pub observe: Option<Observation>,
    /// The space, when no model is named: the caller evaluates every run.
    pub space: Option<ParameterSpace>,
    /// The objectives, in order.
    pub objectives: Vec<ObjectiveSpec>,
    /// The searcher and its settings.
    pub searcher: SearcherRequest,
    /// The most model runs to spend; a candidate costs `replicates` of them.
    pub budget: usize,
    /// Model runs per candidate; one when absent.
    pub replicates: Option<u32>,
    /// How a candidate's replicates become the value of each objective: their mean when absent. The worst needs two replicates or more.
    pub aggregate: Option<Aggregate>,
    /// The seed of the search.
    pub seed: u32,
    /// Candidates asked for at once, part of what makes the search reproducible; the library's default when absent.
    pub batch_size: Option<usize>,
    /// The shard of the log this run keeps; the whole log when absent.
    pub shard: Option<Shard>,
}

impl SearchRequest {
    /// What is searched.
    #[must_use]
    pub fn subject(&self) -> SubjectRequest {
        SubjectRequest {
            model: self.model.clone(),
            values: self.values.clone(),
            ranges: self.ranges.clone(),
            ticks: self.ticks,
            observe: self.observe,
            space: self.space.clone(),
        }
    }

    /// The replicates per candidate.
    #[must_use]
    pub fn replicates(&self) -> u32 {
        self.replicates.unwrap_or(1)
    }

    /// How a candidate's replicates become the value of each objective.
    #[must_use]
    pub fn aggregate(&self) -> Aggregate {
        self.aggregate.unwrap_or(Aggregate::Mean)
    }

    /// The batch size.
    #[must_use]
    pub fn batch_size(&self) -> usize {
        self.batch_size.unwrap_or(DEFAULT_BATCH_SIZE)
    }

    /// The searcher factory a search calls, building the requested searcher for a search of the budget's candidates.
    #[must_use]
    pub fn factory(&self) -> Arc<SearcherFactory> {
        let searcher = self.searcher.clone();
        let budget = self.budget;
        let replicates = self.replicates().max(1);
        Arc::new(move |context: &SearcherContext| {
            let candidates = budget / js::index_of(replicates)?;
            searcher.build(context, candidates)
        })
    }
}
