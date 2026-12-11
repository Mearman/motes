//! NSGA-II for several objectives.

use super::reproduction::{DEFAULT_POPULATION_SIZE, Reproduction};
use crate::error::{Error, Result};
use crate::rng::Rng;
use crate::search::generation::{
    GenerationRules, GenerationSettings, GenerationalSearcher, Individual,
};
use crate::search::parameter::Candidate;
use crate::search::pareto::{crowding_distance, non_dominated_sort};
use crate::search::searcher::{Evaluation, Searcher, SearcherContext};
use core::cmp::Ordering;
use serde_json::Value;

/// What an [`Nsga2Searcher`] is built from.
#[derive(Debug, Clone, PartialEq)]
pub struct Nsga2Options {
    /// The space, the seed and the number of objectives.
    pub context: SearcherContext,
    /// Individuals per generation, at least two.
    pub population_size: usize,
    /// How parents become children.
    pub reproduction: Reproduction,
}

impl Nsga2Options {
    /// Options with a population of [`DEFAULT_POPULATION_SIZE`] and the default [`Reproduction`].
    #[must_use]
    pub fn new(context: SearcherContext) -> Self {
        Self {
            context,
            population_size: DEFAULT_POPULATION_SIZE,
            reproduction: Reproduction::default(),
        }
    }
}

#[derive(Debug, Clone)]
struct Nsga2Rules {
    population_size: usize,
    reproduction: Reproduction,
}

/// The front each individual lies on and its crowding distance within that front.
fn rank_and_crowding(population: &[Individual]) -> Result<(Vec<usize>, Vec<f64>)> {
    let objectives: Vec<Vec<f64>> =
        population.iter().map(|individual| individual.objectives.clone()).collect();
    let mut rank = vec![0; population.len()];
    let mut crowding = vec![0.0; population.len()];
    for (level, front) in non_dominated_sort(&objectives)?.iter().enumerate() {
        let distances = crowding_distance(&objectives, front)?;
        for (member, distance) in front.iter().zip(distances) {
            if let (Some(r), Some(c)) = (rank.get_mut(*member), crowding.get_mut(*member)) {
                *r = level;
                *c = distance;
            }
        }
    }
    Ok((rank, crowding))
}

fn entry<T: Copy>(values: &[T], index: usize) -> Result<T> {
    values
        .get(index)
        .copied()
        .ok_or_else(|| Error::Range("a draw fell outside the population".to_owned()))
}

impl GenerationRules for Nsga2Rules {
    fn breed(&mut self, population: &[Individual], rng: &mut Rng) -> Result<Vec<Vec<f64>>> {
        let (rank, crowding) = rank_and_crowding(population)?;
        let bound = u32::try_from(population.len())
            .map_err(|_| Error::Range("the population is too large to draw from".to_owned()))?;
        self.reproduction.breed(rng, self.population_size, |rng| {
            let a = usize::try_from(rng.next_int(bound)?)
                .map_err(|_| Error::Range("the population is too large to draw from".to_owned()))?;
            let b = usize::try_from(rng.next_int(bound)?)
                .map_err(|_| Error::Range("the population is too large to draw from".to_owned()))?;
            let (rank_a, rank_b) = (entry(&rank, a)?, entry(&rank, b)?);
            let better = if rank_a == rank_b {
                entry(&crowding, a)? >= entry(&crowding, b)?
            } else {
                rank_a < rank_b
            };
            population
                .get(if better { a } else { b })
                .map(|winner| winner.point.as_slice())
                .ok_or_else(|| Error::Range("a draw fell outside the population".to_owned()))
        })
    }

    fn survive(
        &mut self,
        population: &[Individual],
        offspring: &[Individual],
    ) -> Result<Vec<Individual>> {
        let combined: Vec<&Individual> = population.iter().chain(offspring).collect();
        let objectives: Vec<Vec<f64>> =
            combined.iter().map(|individual| individual.objectives.clone()).collect();
        let mut chosen: Vec<usize> = Vec::with_capacity(self.population_size);
        for front in non_dominated_sort(&objectives)? {
            let room = self.population_size - chosen.len();
            if room == 0 {
                break;
            }
            if front.len() <= room {
                chosen.extend(front);
            } else {
                let distance = crowding_distance(&objectives, &front)?;
                let mut positions: Vec<usize> = (0..front.len()).collect();
                // The most isolated first, ties in front order; an unordered distance sorts last.
                positions.sort_by(|x, y| match distance.get(*x).partial_cmp(&distance.get(*y)) {
                    Some(Ordering::Equal) => x.cmp(y),
                    Some(Ordering::Greater) => Ordering::Less,
                    _ => Ordering::Greater,
                });
                chosen.extend(
                    positions.iter().take(room).filter_map(|position| front.get(*position)),
                );
            }
        }
        Ok(chosen
            .iter()
            .filter_map(|index| combined.get(*index).map(|member| (*member).clone()))
            .collect())
    }
}

/// NSGA-II (Deb et al.) for several objectives on the unit cube.
///
/// Parents are chosen by binary tournament on front rank and then crowding distance, children by simulated binary crossover and polynomial mutation, and the next generation is the best `population_size` of parents and children by non-dominated front, the last front cut by crowding distance. The population converges to the Pareto front. Its state is a [`GenerationState`](crate::search::generation::GenerationState).
///
/// ```
/// use motes::search::parameter::{ParameterSpace, ParameterSpec};
/// use motes::search::searcher::{Searcher, SearcherContext};
/// use motes::search::searchers::nsga2::{Nsga2Options, Nsga2Searcher};
///
/// let space = ParameterSpace::new().with("x", ParameterSpec::real(0.0, 1.0));
/// let context = SearcherContext { space, objective_count: 2, seed: 1 };
/// let options = Nsga2Options { population_size: 8, ..Nsga2Options::new(context) };
/// let mut searcher = Nsga2Searcher::new(options)?;
/// assert_eq!(searcher.ask(20)?.len(), 8);
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone)]
pub struct Nsga2Searcher {
    inner: GenerationalSearcher<Nsga2Rules>,
}

fn build(options: Nsga2Options) -> (GenerationSettings, Nsga2Rules) {
    let settings = GenerationSettings {
        name: "nsga2".to_owned(),
        space: options.context.space,
        seed: options.context.seed,
        objective_count: options.context.objective_count,
        population_size: options.population_size,
    };
    let rules =
        Nsga2Rules { population_size: options.population_size, reproduction: options.reproduction };
    (settings, rules)
}

impl Nsga2Searcher {
    /// A fresh searcher, its first generation drawn uniformly from the unit cube.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when the space is invalid or the population has fewer than two individuals.
    pub fn new(options: Nsga2Options) -> Result<Self> {
        let (settings, rules) = build(options);
        Ok(Self { inner: GenerationalSearcher::new(settings, rules)? })
    }

    /// A searcher continuing from a value of [`Searcher::state`].
    ///
    /// # Errors
    ///
    /// As [`Nsga2Searcher::new`], and [`Error::Range`] when `state` is not a generational state that fits the space and objectives.
    pub fn from_state(options: Nsga2Options, state: &Value) -> Result<Self> {
        let (settings, rules) = build(options);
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

impl Searcher for Nsga2Searcher {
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
