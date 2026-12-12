//! Pareto ranking of objective vectors, every objective minimised: dominance, fast non-dominated sorting, crowding distance and the two-objective hypervolume.

use crate::error::{Error, Result};
use crate::search::objective::Evaluation;
use core::cmp::Ordering;

/// The ordering of the reference's comparator `a - b`: the sign of the difference, with a zero or NaN difference a tie (so the caller's tie-break decides, as `a - b || x - y` does).
fn by_difference(a: f64, b: f64) -> Ordering {
    let difference = a - b;
    if difference > 0.0 {
        Ordering::Greater
    } else if difference < 0.0 {
        Ordering::Less
    } else {
        Ordering::Equal
    }
}

fn component(vector: &[f64], index: usize) -> Result<f64> {
    vector.get(index).copied().ok_or_else(|| {
        Error::Range(format!(
            "index {index} is outside an objective vector of length {}",
            vector.len()
        ))
    })
}

fn vector(objectives: &[Vec<f64>], index: usize) -> Result<&[f64]> {
    objectives.get(index).map(Vec::as_slice).ok_or_else(|| {
        Error::Range(format!("index {index} is outside {} objective vectors", objectives.len()))
    })
}

/// Whether `a` Pareto-dominates `b` when every objective is minimised: no worse in every objective and strictly better in at least one.
///
/// # Errors
///
/// [`Error::Range`] when `b` is shorter than `a`.
///
/// ```
/// use motes::search::pareto::dominates;
/// assert!(dominates(&[1.0, 2.0], &[2.0, 3.0])?);
/// assert!(!dominates(&[2.0, 3.0], &[2.0, 3.0])?);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn dominates(a: &[f64], b: &[f64]) -> Result<bool> {
    let mut strictly_better = false;
    for (index, value) in a.iter().enumerate() {
        let other = component(b, index)?;
        if *value > other {
            return Ok(false);
        }
        if *value < other {
            strictly_better = true;
        }
    }
    Ok(strictly_better)
}

/// Fast non-dominated sorting (Deb et al., NSGA-II): the fronts as lists of indices into `objectives`, best front first, indices ascending within a front.
///
/// # Errors
///
/// [`Error::Range`] when the vectors do not all have the same length.
///
/// ```
/// use motes::search::pareto::non_dominated_sort;
/// let fronts = non_dominated_sort(&[vec![1.0, 1.0], vec![2.0, 2.0], vec![0.0, 3.0]])?;
/// assert_eq!(fronts, [vec![0, 2], vec![1]]);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn non_dominated_sort(objectives: &[Vec<f64>]) -> Result<Vec<Vec<usize>>> {
    let count = objectives.len();
    let mut dominated: Vec<Vec<usize>> = vec![Vec::new(); count];
    let mut dominator_count: Vec<usize> = vec![0; count];
    for (i, a) in objectives.iter().enumerate() {
        for (j, b) in objectives.iter().enumerate() {
            if i != j && dominates(a, b)? {
                if let Some(list) = dominated.get_mut(i) {
                    list.push(j);
                }
                if let Some(counter) = dominator_count.get_mut(j) {
                    *counter += 1;
                }
            }
        }
    }
    let mut fronts = Vec::new();
    let mut current: Vec<usize> =
        (0..count).filter(|i| dominator_count.get(*i) == Some(&0)).collect();
    while !current.is_empty() {
        let mut next = Vec::new();
        for i in &current {
            let Some(list) = dominated.get(*i) else { continue };
            for j in list {
                if let Some(counter) = dominator_count.get_mut(*j) {
                    *counter -= 1;
                    if *counter == 0 {
                        next.push(*j);
                    }
                }
            }
        }
        next.sort_unstable();
        fronts.push(core::mem::replace(&mut current, next));
    }
    Ok(fronts)
}

/// The crowding distance of each member of one front.
///
/// For every objective, it sums the gap between a member's neighbours when the front is ordered by that objective (ties in member order), normalised by the front's range. The extremes of an objective get infinity.
///
/// Returns one distance per entry of `front`, in the same order.
///
/// # Errors
///
/// [`Error::Range`] when the front is empty or names an index outside `objectives`, or the vectors have different lengths.
///
/// ```
/// use motes::search::pareto::crowding_distance;
/// let front = [vec![0.0, 4.0], vec![1.0, 2.0], vec![3.0, 1.0], vec![4.0, 0.0]];
/// assert_eq!(crowding_distance(&front, &[0, 1, 2, 3])?, [f64::INFINITY, 1.5, 1.25, f64::INFINITY]);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn crowding_distance(objectives: &[Vec<f64>], front: &[usize]) -> Result<Vec<f64>> {
    let first = front
        .first()
        .ok_or_else(|| Error::Range("the crowding distance of an empty front".to_owned()))?;
    let count = vector(objectives, *first)?.len();
    let members: Vec<&[f64]> =
        front.iter().map(|member| vector(objectives, *member)).collect::<Result<_>>()?;
    let mut distance = vec![0.0; front.len()];
    for m in 0..count {
        // Each entry is (position in the front, value of objective m), ordered by value with ties in front order.
        let mut order: Vec<(usize, f64)> = members
            .iter()
            .map(|member| component(member, m))
            .collect::<Result<Vec<f64>>>()?
            .into_iter()
            .enumerate()
            .collect();
        order.sort_by(|(x, a), (y, b)| by_difference(*a, *b).then(x.cmp(y)));
        let (Some(&(lowest, low)), Some(&(highest, high))) = (order.first(), order.last()) else {
            continue;
        };
        for extreme in [lowest, highest] {
            if let Some(slot) = distance.get_mut(extreme) {
                *slot = f64::INFINITY;
            }
        }
        if high > low {
            for window in order.windows(3) {
                if let [(_, before), (member, _), (_, after)] = window
                    && let Some(slot) = distance.get_mut(*member)
                {
                    *slot += (after - before) / (high - low);
                }
            }
        }
    }
    Ok(distance)
}

/// The non-dominated evaluations, in input order.
///
/// # Errors
///
/// As [`non_dominated_sort`].
pub fn pareto_front(evaluations: &[Evaluation]) -> Result<Vec<Evaluation>> {
    let objectives: Vec<Vec<f64>> =
        evaluations.iter().map(|evaluation| evaluation.objectives.clone()).collect();
    let fronts = non_dominated_sort(&objectives)?;
    // No evaluations give no fronts, and so an empty front.
    Ok(fronts.first().map_or_else(Vec::new, |front| {
        front.iter().filter_map(|index| evaluations.get(*index).cloned()).collect()
    }))
}

/// The area dominated by a set of two-objective points and bounded by a reference point, both objectives minimised. Points that do not dominate the reference add nothing.
///
/// ```
/// use motes::search::pareto::hypervolume_2d;
/// assert_eq!(hypervolume_2d(&[[1.0, 1.0]], [3.0, 3.0]), 4.0);
/// ```
#[must_use]
pub fn hypervolume_2d(points: &[[f64; 2]], reference: [f64; 2]) -> f64 {
    let [reference_x, reference_y] = reference;
    let mut inside: Vec<[f64; 2]> =
        points.iter().copied().filter(|[x, y]| *x < reference_x && *y < reference_y).collect();
    inside.sort_by(|[px, py], [qx, qy]| by_difference(*px, *qx).then(by_difference(*py, *qy)));
    let mut area = 0.0;
    let mut floor = reference_y;
    for [x, y] in inside {
        if y < floor {
            let slab = (reference_x - x) * (floor - y);
            area += slab;
            floor = y;
        }
    }
    area
}
