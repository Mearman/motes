//! The settings and the offspring loop the evolutionary searchers share.

use crate::error::Result;
use crate::js;
use crate::rng::Rng;
use crate::search::variation::{CrossoverShape, polynomial_mutation, simulated_binary_crossover};

/// Individuals per generation unless set otherwise.
pub const DEFAULT_POPULATION_SIZE: usize = 40;
const DEFAULT_CROSSOVER_PROBABILITY: f64 = 0.9;
const DEFAULT_CROSSOVER_INDEX: f64 = 15.0;
const DEFAULT_MUTATION_INDEX: f64 = 20.0;

/// How parents become children: simulated binary crossover followed by polynomial mutation.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Reproduction {
    /// The probability that a pair of parents cross.
    pub crossover_probability: f64,
    /// The distribution index of simulated binary crossover.
    pub crossover_index: f64,
    /// The probability that a gene mutates, or `None` for one over the number of parameters.
    pub mutation_probability: Option<f64>,
    /// The distribution index of polynomial mutation.
    pub mutation_index: f64,
}

impl Default for Reproduction {
    /// Crossover probability 0.9 and index 15, mutation index 20 and a mutation probability of one over the number of parameters.
    fn default() -> Self {
        Self {
            crossover_probability: DEFAULT_CROSSOVER_PROBABILITY,
            crossover_index: DEFAULT_CROSSOVER_INDEX,
            mutation_probability: None,
            mutation_index: DEFAULT_MUTATION_INDEX,
        }
    }
}

impl Reproduction {
    /// Breeds `count` children as unit-cube points. Parents come from `select`, called twice per pair (first parent, then second); each pair yields two children, the surplus child of an odd count being dropped.
    ///
    /// # Errors
    ///
    /// Whatever `select` refuses, and [`crate::Error::Range`] from the crossover when parents differ in length.
    pub fn breed<'a>(
        &self,
        rng: &mut Rng,
        count: usize,
        mut select: impl FnMut(&mut Rng) -> Result<&'a [f64]>,
    ) -> Result<Vec<Vec<f64>>> {
        let shape =
            CrossoverShape { index: self.crossover_index, probability: self.crossover_probability };
        let mut children: Vec<Vec<f64>> = Vec::with_capacity(count + 1);
        while children.len() < count {
            let first = select(rng)?;
            let second = select(rng)?;
            let (a, b) = simulated_binary_crossover(rng, first, second, shape)?;
            let per_gene = 1.0 / js::usize_to_f64(first.len());
            let probability = self.mutation_probability.unwrap_or(per_gene);
            children.push(polynomial_mutation(rng, &a, self.mutation_index, probability));
            children.push(polynomial_mutation(rng, &b, self.mutation_index, probability));
        }
        children.truncate(count);
        Ok(children)
    }
}
