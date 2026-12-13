//! Geometry on a square torus, shared by the models whose agents move through continuous space.

use crate::error::{Error, Result};
use crate::js;
use crate::math::hypot;
use crate::topology::fold_wrapped;

/// A point of a square torus, in cell units.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Point {
    /// The first coordinate.
    pub x: f64,
    /// The second coordinate.
    pub y: f64,
}

/// Reads points from a flat list of coordinates, an `x` then a `y` for each point in turn.
///
/// # Errors
///
/// [`Error::InvalidArgument`] when the list does not hold a whole number of pairs.
pub fn points_from_pairs(flat: &[f64]) -> Result<Vec<Point>> {
    let mut points = Vec::with_capacity(flat.len() / 2);
    for pair in flat.chunks(2) {
        let [x, y] = pair else {
            return Err(Error::InvalidArgument(
                "points are an x then a y each, so their coordinates come in pairs".to_owned(),
            ));
        };
        points.push(Point { x: *x, y: *y });
    }

    Ok(points)
}

/// Folds a coordinate onto a torus axis of length `size`, giving the equivalent coordinate in `[0, size)`.
#[must_use]
pub fn wrap_coordinate(value: f64, size: f64) -> f64 {
    fold_wrapped(value, size)
}

/// The shortest signed difference along a torus axis of length `size` equivalent to a plain `difference`, in `[-size/2, size/2]`.
#[must_use]
pub fn wrap_delta(difference: f64, size: f64) -> f64 {
    let half = size / 2.0;
    if difference > half {
        difference - size
    } else if difference < -half {
        difference + size
    } else {
        difference
    }
}

/// The length of the shortest path between two points of a torus of side `size`.
#[must_use]
pub fn torus_distance(a: Point, b: Point, size: f64) -> f64 {
    hypot(wrap_delta(b.x - a.x, size), wrap_delta(b.y - a.y, size))
}

/// The mean over points of the distance to the nearest other point, or 0 when there are fewer than two points.
#[must_use]
pub fn mean_nearest_neighbour(points: &[Point], size: f64) -> f64 {
    if points.len() < 2 {
        return 0.0;
    }
    let mut total = 0.0;
    for (index, &point) in points.iter().enumerate() {
        let mut nearest = f64::INFINITY;
        for (other, &candidate) in points.iter().enumerate() {
            if other != index {
                nearest = js::min(nearest, torus_distance(point, candidate, size));
            }
        }
        total += nearest;
    }
    total / js::usize_to_f64(points.len())
}

fn root(parent: &[usize], index: usize) -> usize {
    let mut current = index;
    while let Some(&next) = parent.get(current) {
        if next == current {
            break;
        }
        current = next;
    }
    current
}

/// The sizes, in descending order, of the groups of points that are linked, directly or through others, by lying within `link_distance` of each other on a torus of side `size`.
#[must_use]
pub fn group_sizes(points: &[Point], size: f64, link_distance: f64) -> Vec<usize> {
    let mut parent: Vec<usize> = (0..points.len()).collect();
    for (index, &point) in points.iter().enumerate() {
        for (other, &candidate) in points.iter().enumerate().skip(index + 1) {
            if torus_distance(point, candidate, size) <= link_distance {
                let from = root(&parent, other);
                let to = root(&parent, index);
                if let Some(entry) = parent.get_mut(from) {
                    *entry = to;
                }
            }
        }
    }
    let mut sizes = vec![0_usize; points.len()];
    for index in 0..points.len() {
        if let Some(entry) = sizes.get_mut(root(&parent, index)) {
            *entry += 1;
        }
    }
    sizes.retain(|&group| group > 0);
    sizes.sort_unstable_by(|a, b| b.cmp(a));
    sizes
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_the_short_way_round() {
        assert!((wrap_delta(9.0, 10.0) + 1.0).abs() < 1e-12);
        assert!((wrap_delta(-9.0, 10.0) - 1.0).abs() < 1e-12);
        let a = Point { x: 0.5, y: 0.0 };
        let b = Point { x: 9.5, y: 0.0 };
        assert!((torus_distance(a, b, 10.0) - 1.0).abs() < 1e-12);
    }

    #[test]
    fn groups_points_linked_through_others() {
        let points: Vec<Point> =
            [0.0, 1.0, 2.0, 6.0].iter().map(|&x| Point { x, y: 0.0 }).collect();
        assert_eq!(group_sizes(&points, 20.0, 1.0), vec![3, 1]);
    }

    #[test]
    fn reads_points_from_pairs_and_refuses_a_stray_coordinate() {
        let points = points_from_pairs(&[1.0, 2.0, 3.0, 4.0]).ok();
        assert_eq!(points, Some(vec![Point { x: 1.0, y: 2.0 }, Point { x: 3.0, y: 4.0 }]));
        assert!(points_from_pairs(&[1.0, 2.0, 3.0]).is_err());
    }

    #[test]
    fn folds_coordinates_into_range() {
        assert!((wrap_coordinate(-0.5, 10.0) - 9.5).abs() < 1e-12);
        assert!((wrap_coordinate(10.5, 10.0) - 0.5).abs() < 1e-12);
    }
}
