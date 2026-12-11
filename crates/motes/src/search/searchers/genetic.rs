//! A real-coded genetic algorithm for one objective.

use super::reproduction::{DEFAULT_POPULATION_SIZE, Reproduction};
use crate::error::{Error, Result};
use crate::rng::Rng;
use crate::search::generation::{
    GenerationRules, GenerationSettings, GenerationalSearcher, Individual,
};
use crate::search::parameter::Candidate;
use crate::search::searcher::{Evaluation, Searcher, SearcherContext};
use serde_json::Value;

const DEFAULT_ELITE_COUNT: usize = 1;
const DEFAULT_TOURNAMENT_SIZE: usize = 2;

/// What a [`GeneticSearcher`] is built from.
#[derive(Debug, Clone, PartialEq)]
pub struct GeneticOptions {
    /// The space, the seed and the objective count, which must be one.
    pub context: SearcherContext,
    /// Individuals per generation, at least two.
    pub population_size: usize,
    /// The best individuals carried unchanged into the next generation, fewer than the population.
    pub elite_count: usize,
    /// Individuals compared in each tournament, at least one.
    pub tournament_size: usize,
    /// How parents become children.
    pub reproduction: Reproduction,
}

impl GeneticOptions {
    /// Options with a population of [`DEFAULT_POPULATION_SIZE`], one elite, tournaments of two and the default [`Reproduction`].
    #[must_use]
    pub fn new(context: SearcherContext) -> Self {
        Self {
            context,
            population_size: DEFAULT_POPULATION_SIZE,
            elite_count: DEFAULT_ELITE_COUNT,
            tournament_size: DEFAULT_TOURNAMENT_SIZE,
            reproduction: Reproduction::default(),
        }
    }
}

#[derive(Debug, Clone)]
struct GeneticRules {
    offspring_count: usize,
    elite_count: usize,
    tournament_size: usize,
    reproduction: Reproduction,
}

fn objective_of(individual: &Individual) -> Result<f64> {
    individual
        .objectives
        .first()
        .copied()
        .ok_or_else(|| Error::Range("an individual has no objective".to_owned()))
}

fn bound_of(population: &[Individual]) -> Result<u32> {
    u32::try_from(population.len())
        .map_err(|_| Error::Range("the population is too large to draw from".to_owned()))
}

fn draw<'a>(population: &'a [Individual], rng: &mut Rng) -> Result<&'a Individual> {
    let index = usize::try_from(rng.next_int(bound_of(population)?)?)
        .map_err(|_| Error::Range("the population is too large to draw from".to_owned()))?;
    population
        .get(index)
        .ok_or_else(|| Error::Range("a draw fell outside the population".to_owned()))
}

impl GenerationRules for GeneticRules {
    fn breed(&mut self, population: &[Individual], rng: &mut Rng) -> Result<Vec<Vec<f64>>> {
        let tournament_size = self.tournament_size;
        self.reproduction.breed(rng, self.offspring_count, |rng| {
            let mut winner = draw(population, rng)?;
            for _ in 1..tournament_size {
                let rival = draw(population, rng)?;
                if objective_of(rival)? < objective_of(winner)? {
                    winner = rival;
                }
            }
            Ok(winner.point.as_slice())
        })
    }

    fn survive(
        &mut self,
        population: &[Individual],
        offspring: &[Individual],
    ) -> Result<Vec<Individual>> {
        let objectives: Vec<f64> = population.iter().map(objective_of).collect::<Result<_>>()?;
        let mut order: Vec<usize> = (0..population.len()).collect();
        // A comparison of equal or unordered objectives falls back to population order.
        order.sort_by(|x, y| {
            objectives
                .get(*x)
                .partial_cmp(&objectives.get(*y))
                .filter(|ordering| ordering.is_ne())
                .unwrap_or_else(|| x.cmp(y))
        });
        let mut next: Vec<Individual> = order
            .iter()
            .take(self.elite_count)
            .filter_map(|index| population.get(*index).cloned())
            .collect();
        next.extend_from_slice(offspring);
        Ok(next)
    }
}

/// A real-coded genetic algorithm for one objective on the unit cube.
///
/// It uses tournament selection, simulated binary crossover, polynomial mutation and elitism, so the best objective in the population never worsens from one generation to the next. Its state is a [`GenerationState`](crate::search::generation::GenerationState).
///
/// ```
/// use motes::search::parameter::{ParameterSpace, ParameterSpec};
/// use motes::search::searcher::{Searcher, SearcherContext};
/// use motes::search::searchers::genetic::{GeneticOptions, GeneticSearcher};
///
/// let space = ParameterSpace::new().with("x", ParameterSpec::real(-1.0, 1.0));
/// let context = SearcherContext { space, objective_count: 1, seed: 1 };
/// let options = GeneticOptions { population_size: 6, ..GeneticOptions::new(context) };
/// let mut searcher = GeneticSearcher::new(options)?;
/// assert_eq!(searcher.ask(10)?.len(), 6);
/// assert!(searcher.ask(1)?.is_empty());
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone)]
pub struct GeneticSearcher {
    inner: GenerationalSearcher<GeneticRules>,
}

fn build(options: GeneticOptions) -> Result<(GenerationSettings, GeneticRules)> {
    if options.context.objective_count != 1 {
        return Err(Error::Range(
            "the genetic algorithm optimises one objective; use NSGA-II for several".to_owned(),
        ));
    }
    if options.elite_count >= options.population_size {
        return Err(Error::Range("eliteCount must be below the population size".to_owned()));
    }
    if options.tournament_size < 1 {
        return Err(Error::Range("tournamentSize must be a positive integer".to_owned()));
    }
    let settings = GenerationSettings {
        name: "genetic".to_owned(),
        space: options.context.space,
        seed: options.context.seed,
        objective_count: 1,
        population_size: options.population_size,
    };
    let rules = GeneticRules {
        offspring_count: options.population_size - options.elite_count,
        elite_count: options.elite_count,
        tournament_size: options.tournament_size,
        reproduction: options.reproduction,
    };
    Ok((settings, rules))
}

impl GeneticSearcher {
    /// A fresh searcher, its first generation drawn uniformly from the unit cube.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when the space is invalid, there is not exactly one objective, the population has fewer than two individuals, the elite count is not below the population size or the tournament size is zero.
    pub fn new(options: GeneticOptions) -> Result<Self> {
        let (settings, rules) = build(options)?;
        Ok(Self { inner: GenerationalSearcher::new(settings, rules)? })
    }

    /// A searcher continuing from a value of [`Searcher::state`].
    ///
    /// # Errors
    ///
    /// As [`GeneticSearcher::new`], and [`Error::Range`] when `state` is not a generational state that fits the space.
    pub fn from_state(options: GeneticOptions, state: &Value) -> Result<Self> {
        let (settings, rules) = build(options)?;
        Ok(Self { inner: GenerationalSearcher::from_state(settings, rules, state)? })
    }

    /// The current population.
    #[must_use]
    pub fn population(&self) -> &[Individual] {
        self.inner.population()
    }

    /// The number of completed generations.
    #[must_use]
    pub const fn generation(&self) -> u64 {
        self.inner.generation()
    }
}

impl Searcher for GeneticSearcher {
    fn name(&self) -> &str {
        self.inner.name()
    }

    fn ask(&mut self, count: usize) -> Result<Vec<Candidate>> {
        self.inner.ask(count)
    }

    fn tell(&mut self, results: &[Evaluation]) -> Result<()> {
        self.inner.tell(results)
    }

    fn state(&self) -> Value {
        self.inner.state()
    }
}
