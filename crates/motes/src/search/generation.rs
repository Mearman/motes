//! The machinery of generational searchers, such as a genetic algorithm or NSGA-II.
//!
//! A population is evolved in generations, the first drawn at random, each later one bred from the population and merged back once every offspring is evaluated.
//!
//! An algorithm supplies only its [`GenerationRules`]; [`GenerationalSearcher`] does the bookkeeping (issuing the plan as candidates, collecting results in any order, advancing, saving and restoring).

use crate::error::{Error, Result};
use crate::rng::{Rng, RngState};
use crate::search::parameter::{Candidate, decode_unit, validate_space};
use crate::search::searcher::{Evaluation, Searcher};
use crate::search::seeds::{SEARCHER_STREAM, mix_seed};
use crate::search::state::{draw_unit_point, restore, restore_rng};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::search::parameter::ParameterSpace;

/// A member of a population: its genes in the unit cube and its oriented objective values.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Individual {
    /// The genes, one per parameter.
    pub point: Vec<f64>,
    /// The oriented objective values, smaller better.
    pub objectives: Vec<f64>,
}

/// Everything a generational searcher holds, as plain JSON. The `plan` is the offspring of the current generation as unit-cube points, issued in order from `issued`; `offspring` holds the evaluated ones (`None`, written `null`, until told). Candidate ids run consecutively, so the id of `plan[k]` is `plan_start + k`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GenerationState {
    /// The generator's words.
    pub rng: RngState,
    /// The number of completed generations.
    pub generation: u64,
    /// The current population.
    pub population: Vec<Individual>,
    /// The offspring planned for this generation.
    pub plan: Vec<Vec<f64>>,
    /// The id of the first planned offspring.
    pub plan_start: u64,
    /// How many planned offspring have been asked for.
    pub issued: usize,
    /// The evaluated offspring, by plan position.
    pub offspring: Vec<Option<Individual>>,
}

/// The fixed settings of a generational search.
#[derive(Debug, Clone, PartialEq)]
pub struct GenerationSettings {
    /// The searcher's name, as [`Searcher::name`] reports it.
    pub name: String,
    /// The space.
    pub space: ParameterSpace,
    /// The seed of the search.
    pub seed: u32,
    /// The number of objectives each evaluation carries.
    pub objective_count: usize,
    /// The size of the first generation, drawn uniformly at random; at least two.
    pub population_size: usize,
}

/// What distinguishes one generational algorithm from another.
pub trait GenerationRules: Send {
    /// Chooses the next generation's offspring as unit-cube points from the current population, drawing any randomness from `rng`.
    ///
    /// # Errors
    ///
    /// Whatever the algorithm refuses; the searcher passes it on from [`Searcher::tell`].
    fn breed(&mut self, population: &[Individual], rng: &mut Rng) -> Result<Vec<Vec<f64>>>;

    /// Chooses the next population from the old one and its evaluated offspring.
    ///
    /// # Errors
    ///
    /// Whatever the algorithm refuses; the searcher passes it on from [`Searcher::tell`].
    fn survive(
        &mut self,
        population: &[Individual],
        offspring: &[Individual],
    ) -> Result<Vec<Individual>>;
}

/// A searcher that evolves a population in generations by its [`GenerationRules`]. It offers no candidates while it waits for results.
///
/// It follows the [`Searcher`] constructor convention with the settings and the rules as its options: [`GenerationalSearcher::new`] and [`GenerationalSearcher::from_state`]; its state is a [`GenerationState`].
#[derive(Debug, Clone)]
pub struct GenerationalSearcher<R: GenerationRules> {
    settings: GenerationSettings,
    rules: R,
    rng: Rng,
    generation: u64,
    population: Vec<Individual>,
    plan: Vec<Vec<f64>>,
    plan_start: u64,
    issued: usize,
    offspring: Vec<Option<Individual>>,
}

const fn fits(individual: &Individual, dimensions: usize, objective_count: usize) -> bool {
    individual.point.len() == dimensions && individual.objectives.len() == objective_count
}

impl<R: GenerationRules> GenerationalSearcher<R> {
    /// A fresh searcher, its first generation drawn uniformly from the unit cube.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when the space is invalid or the population has fewer than two individuals.
    pub fn new(settings: GenerationSettings, rules: R) -> Result<Self> {
        validate_space(&settings.space)?;
        if settings.population_size < 2 {
            return Err(Error::Range("the population needs at least two individuals".to_owned()));
        }
        let dimensions = settings.space.len();
        let mut rng = Rng::new(mix_seed(settings.seed, SEARCHER_STREAM));
        let plan: Vec<Vec<f64>> =
            (0..settings.population_size).map(|_| draw_unit_point(&mut rng, dimensions)).collect();
        let offspring = vec![None; plan.len()];
        Ok(Self {
            settings,
            rules,
            rng,
            generation: 0,
            population: Vec::new(),
            plan,
            plan_start: 0,
            issued: 0,
            offspring,
        })
    }

    /// A searcher continuing from a value of [`Searcher::state`].
    ///
    /// # Errors
    ///
    /// As [`GenerationalSearcher::new`], and [`Error::Range`] when `state` is not a [`GenerationState`] that fits the space and objectives.
    pub fn from_state(settings: GenerationSettings, rules: R, state: &Value) -> Result<Self> {
        let mut searcher = Self::new(settings, rules)?;
        let saved: GenerationState = restore(state, "the generational state")?;
        let dimensions = searcher.settings.space.len();
        let objective_count = searcher.settings.objective_count;
        let individuals_fit = saved
            .population
            .iter()
            .chain(saved.offspring.iter().flatten())
            .all(|individual| fits(individual, dimensions, objective_count));
        if !individuals_fit {
            return Err(Error::Range(
                "an individual does not fit the space and objectives".to_owned(),
            ));
        }
        if saved.plan.iter().any(|point| point.len() != dimensions) {
            return Err(Error::Range("a planned point does not fit the space".to_owned()));
        }
        if saved.offspring.len() != saved.plan.len() || saved.issued > saved.plan.len() {
            return Err(Error::Range(
                "the plan, its issue count and its results disagree".to_owned(),
            ));
        }
        searcher.rng = restore_rng(saved.rng, "rng")?;
        searcher.generation = saved.generation;
        searcher.population = saved.population;
        searcher.plan = saved.plan;
        searcher.plan_start = saved.plan_start;
        searcher.issued = saved.issued;
        searcher.offspring = saved.offspring;
        Ok(searcher)
    }

    /// The current population.
    #[must_use]
    pub fn population(&self) -> &[Individual] {
        &self.population
    }

    /// The number of completed generations.
    #[must_use]
    pub const fn generation(&self) -> u64 {
        self.generation
    }

    fn advance(&mut self) -> Result<()> {
        let evaluated: Vec<Individual> = self.offspring.iter().flatten().cloned().collect();
        self.population = if self.generation == 0 && self.population.is_empty() {
            evaluated
        } else {
            self.rules.survive(&self.population, &evaluated)?
        };
        self.generation += 1;
        self.plan_start += u64::try_from(self.plan.len())
            .map_err(|_| Error::Range("the plan is too long to number".to_owned()))?;
        self.plan = self.rules.breed(&self.population, &mut self.rng)?;
        self.issued = 0;
        self.offspring = vec![None; self.plan.len()];
        Ok(())
    }

    fn index_of(&self, id: u64) -> Option<usize> {
        let offset = usize::try_from(id.checked_sub(self.plan_start)?).ok()?;
        (offset < self.issued).then_some(offset)
    }
}

impl<R: GenerationRules> Searcher for GenerationalSearcher<R> {
    fn name(&self) -> &str {
        &self.settings.name
    }

    fn ask(&mut self, count: usize) -> Result<Vec<Candidate>> {
        let take = count.min(self.plan.len() - self.issued);
        let mut candidates = Vec::with_capacity(take);
        for (offset, point) in self.plan.iter().skip(self.issued).take(take).enumerate() {
            let position = u64::try_from(self.issued + offset)
                .map_err(|_| Error::Range("the plan is too long to number".to_owned()))?;
            candidates.push(Candidate {
                id: self.plan_start + position,
                values: decode_unit(&self.settings.space, point)?,
            });
        }
        self.issued += take;
        Ok(candidates)
    }

    fn tell(&mut self, results: &[Evaluation]) -> Result<()> {
        for result in results {
            let id = result.candidate.id;
            let awaiting =
                self.index_of(id).filter(|index| matches!(self.offspring.get(*index), Some(None)));
            let Some(index) = awaiting else {
                return Err(Error::Range(format!("candidate {id} is not awaiting a result")));
            };
            if result.objectives.len() != self.settings.objective_count {
                return Err(Error::Range(format!(
                    "expected {} objectives",
                    self.settings.objective_count
                )));
            }
            let point =
                self.plan.get(index).cloned().ok_or_else(|| {
                    Error::Range(format!("candidate {id} is not awaiting a result"))
                })?;
            if let Some(slot) = self.offspring.get_mut(index) {
                *slot = Some(Individual { point, objectives: result.objectives.clone() });
            }
        }
        if self.offspring.iter().all(Option::is_some) {
            self.advance()?;
        }
        Ok(())
    }

    fn state(&self) -> Value {
        serde_json::json!(GenerationState {
            rng: self.rng.state(),
            generation: self.generation,
            population: self.population.clone(),
            plan: self.plan.clone(),
            plan_start: self.plan_start,
            issued: self.issued,
            offspring: self.offspring.clone(),
        })
    }
}
