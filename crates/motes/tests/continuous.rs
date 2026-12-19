//! The continuous N-dimensional space: exact positions, per-axis wrapping or rejection, and the radius query checked against a brute-force all-pairs search, across snapshots, conservation and synchronous visit order, in one to four dimensions.

use motes::continuous::{ContinuousAxis, ContinuousSpace};
use motes::cubic::{Axis, CubicLattice, Neighbourhood};
use motes::{
    CellId, ContinuousAxisSummary, Error, FieldSpec, KindSpec, Result, Rng, Space, SpaceKind,
    SpawnInit, SystemSpec, World, WorldSpec, js,
};
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

const KIND: &str = "particle";
const CHARGE: &str = "charge";
const QUANTUM: f64 = 1.0 / 1024.0;
const MAX_DIMENSIONS: usize = 4;
/// Axis extents, taken in order for each dimension: a mix of whole, fractional and long axes.
const EXTENTS: [f64; MAX_DIMENSIONS] = [10.0, 7.5, 3.25, 12.0];
/// Bin sizes that divide some extents and not others, one finer than any radius checked and one wider than every axis.
const BINS: [f64; 4] = [0.5, 1.0, 2.5, 20.0];
const POINTS: usize = 48;
/// The largest space whose every cell the invariant walk visits.
const EXHAUSTIVE_CELLS: u64 = 4096;

/// A list shared between a test and the behaviour that records into it.
type Log<T> = Arc<Mutex<Vec<T>>>;

fn log<T>() -> Log<T> {
    Arc::new(Mutex::new(Vec::new()))
}

fn record<T>(log: &Log<T>, value: T) {
    if let Ok(mut entries) = log.lock() {
        entries.push(value);
    }
}

fn entries<T: Clone>(log: &Log<T>) -> Vec<T> {
    match log.lock() {
        Ok(entries) => entries.clone(),
        // A poisoned log still holds every entry recorded before the panic.
        Err(poisoned) => poisoned.into_inner().clone(),
    }
}

/// The axes of an N-dimensional space; `wraps` says, per axis, whether it wraps.
fn axes(dimensions: usize, wraps: &[bool]) -> Vec<ContinuousAxis> {
    EXTENTS
        .iter()
        .zip(wraps)
        .take(dimensions)
        .map(
            |(&extent, &wrap)| {
                if wrap { ContinuousAxis::wrapped(extent) } else { ContinuousAxis::bounded(extent) }
            },
        )
        .collect()
}

/// Every wrap pattern of an N-dimensional space: all wrapped, all bounded, and alternating both ways.
fn wrap_patterns(dimensions: usize) -> Vec<Vec<bool>> {
    let alternating: Vec<bool> = (0..dimensions).map(|axis| axis % 2 == 0).collect();
    let inverted: Vec<bool> = alternating.iter().map(|wrap| !wrap).collect();
    vec![vec![true; dimensions], vec![false; dimensions], alternating, inverted]
}

/// The space as a world holds it.
fn shared(space: &Arc<ContinuousSpace>) -> Arc<dyn Space> {
    Arc::<ContinuousSpace>::clone(space)
}

fn particle() -> KindSpec {
    KindSpec::free(KIND).field(CHARGE, FieldSpec::f64(0.0).conserved(QUANTUM))
}

fn world_with(space: Arc<ContinuousSpace>, systems: Vec<SystemSpec>) -> Result<World> {
    World::new(WorldSpec { space, seed: 11, kinds: vec![particle()], systems })
}

/// A point drawn uniformly inside every axis.
fn random_point(rng: &mut Rng, space: &[ContinuousAxis]) -> Vec<f64> {
    space.iter().map(|axis| rng.next_float() * axis.extent).collect()
}

/// Seeded points with deliberate coincidences: duplicates, points on bin boundaries and points at the ends of each axis.
fn points(seed: u32, space: &[ContinuousAxis], bin: f64) -> Vec<Vec<f64>> {
    let mut rng = Rng::new(seed);
    let mut out: Vec<Vec<f64>> = (0..POINTS).map(|_| random_point(&mut rng, space)).collect();
    if let Some(first) = out.first().cloned() {
        out.push(first);
    }
    out.push(space.iter().map(|_| 0.0).collect());
    out.push(space.iter().map(|axis| below(axis.extent)).collect());
    out.push(space.iter().map(|axis| if bin < axis.extent { bin } else { 0.0 }).collect());
    out
}

/// A small count as a seed or bound.
fn small(value: usize) -> Result<u32> {
    u32::try_from(value).map_err(|_| Error::InvalidArgument(format!("{value} exceeds a u32")))
}

/// The largest double below `value`.
const fn below(value: f64) -> f64 {
    f64::from_bits(value.to_bits() - 1)
}

/// The squared distance between two points, written out independently of the engine: per axis the plain difference, or on a wrapped axis the shorter way round, summed in axis order.
fn brute_squared_distance(space: &[ContinuousAxis], a: &[f64], b: &[f64]) -> f64 {
    let mut total = 0.0;
    for ((axis, &x), &y) in space.iter().zip(a).zip(b) {
        let direct = (x - y).abs();
        let delta = if axis.wrap {
            let around = axis.extent - direct;
            if around < direct { around } else { direct }
        } else {
            direct
        };
        let square = delta * delta;
        total += square;
    }
    total
}

/// Every living mote whose position is within `radius` of `centre`, by checking every mote.
fn brute_within(
    world: &World,
    space: &[ContinuousAxis],
    centre: &[f64],
    radius: f64,
) -> Result<Vec<CellId>> {
    let mut found = Vec::new();
    for slot in world.living_slots(KIND)? {
        let position = world.position_of(KIND, slot)?;
        if brute_squared_distance(space, centre, &position) <= radius * radius {
            found.push(slot);
        }
    }
    Ok(found)
}

fn bits(point: &[f64]) -> Vec<u64> {
    point.iter().map(|value| value.to_bits()).collect()
}

fn populated(space: &Arc<ContinuousSpace>, points: &[Vec<f64>]) -> Result<World> {
    let mut world = world_with(Arc::clone(space), Vec::new())?;
    for point in points {
        world.spawn(KIND, &SpawnInit::at(point.clone()))?;
    }
    Ok(world)
}

#[test]
fn a_continuous_space_describes_itself_and_holds_the_space_invariants() -> Result<()> {
    for dimensions in 1..=MAX_DIMENSIONS {
        for wraps in wrap_patterns(dimensions) {
            for bin in BINS {
                let axes = axes(dimensions, &wraps);
                let space = ContinuousSpace::new(&axes, bin)?;
                assert_eq!(space.dimensions(), dimensions);
                let expected: Vec<ContinuousAxisSummary> = axes
                    .iter()
                    .map(|axis| ContinuousAxisSummary { extent: axis.extent, wrap: axis.wrap })
                    .collect();
                assert_eq!(space.kind(), SpaceKind::Continuous { axes: expected, bin });
                let mut cells: u64 = 1;
                for axis in &axes {
                    let count = js::exact_u64((axis.extent / bin).ceil())
                        .ok_or_else(|| Error::InvalidArgument("bin count".to_owned()))?;
                    cells *= count;
                }
                assert_eq!(space.cell_count(), cells, "{dimensions}D bin {bin}");
                // The exhaustive walk is quadratic in the neighbourhood, so it covers the smaller shapes; the radius tests cover the rest.
                if space.cell_count() > EXHAUSTIVE_CELLS {
                    continue;
                }
                for cell in 0..space.cell_count() {
                    let centre = space.centre_of(cell)?;
                    assert_eq!(space.cell_containing(&centre)?, Some(cell));
                    let neighbours = space.neighbours(cell)?;
                    assert!(neighbours.windows(2).all(|pair| pair.first() < pair.get(1)));
                    assert!(!neighbours.contains(&cell));
                    for neighbour in neighbours {
                        assert!(space.neighbours(neighbour)?.contains(&cell));
                    }
                }
                assert!(space.centre_of(space.cell_count()).is_err());
            }
        }
    }
    Ok(())
}

#[test]
fn a_continuous_space_refuses_a_bad_shape() {
    assert!(ContinuousSpace::new(&[], 1.0).is_err());
    for extent in [0.0, -1.0, f64::NAN, f64::INFINITY] {
        assert!(ContinuousSpace::new(&[ContinuousAxis::wrapped(extent)], 1.0).is_err());
    }
    for bin in [0.0, -1.0, f64::NAN, f64::INFINITY] {
        assert!(ContinuousSpace::new(&[ContinuousAxis::wrapped(1.0)], bin).is_err());
    }
}

#[test]
fn positions_round_trip_without_snapping() -> Result<()> {
    for dimensions in 1..=MAX_DIMENSIONS {
        for wraps in wrap_patterns(dimensions) {
            let axes = axes(dimensions, &wraps);
            let space = Arc::new(ContinuousSpace::new(&axes, 1.0)?);
            let mut placed = points(small(dimensions)?, &axes, 1.0);
            placed.push(axes.iter().map(|_| 0.1).collect());
            placed.push(axes.iter().map(|_| 1e-300).collect());
            placed.push(axes.iter().map(|_| -0.0).collect());
            let world = populated(&space, &placed)?;
            let restored = World::restore(
                WorldSpec {
                    space: shared(&space),
                    seed: 11,
                    kinds: vec![particle()],
                    systems: Vec::new(),
                },
                &world.serialise()?,
            )?;
            for (slot, point) in (0..).zip(&placed) {
                assert_eq!(bits(&world.position_of(KIND, slot)?), bits(point), "{point:?}");
                assert_eq!(bits(&restored.position_of(KIND, slot)?), bits(point), "{point:?}");
                assert_eq!(bits(&space.fold_point(point)?), bits(point), "{point:?}");
            }
        }
    }
    Ok(())
}

#[test]
fn each_axis_wraps_or_rejects_as_set() -> Result<()> {
    for dimensions in 1..=MAX_DIMENSIONS {
        for wraps in wrap_patterns(dimensions) {
            let axes = axes(dimensions, &wraps);
            let space = Arc::new(ContinuousSpace::new(&axes, 1.0)?);
            for (axis_index, axis) in axes.iter().enumerate() {
                let inside: Vec<f64> = axes.iter().map(|other| other.extent / 2.0).collect();
                for (outside, folded) in [
                    (axis.extent + 0.25, 0.25),
                    (-0.25, axis.extent - 0.25),
                    (axis.extent, 0.0),
                    (axis.extent + axis.extent + axis.extent + 0.5, 0.5),
                ] {
                    let mut point = inside.clone();
                    let mut expected = inside.clone();
                    if let (Some(coordinate), Some(target)) =
                        (point.get_mut(axis_index), expected.get_mut(axis_index))
                    {
                        *coordinate = outside;
                        *target = folded;
                    }
                    let mut world = world_with(Arc::clone(&space), Vec::new())?;
                    let spawned = world.spawn(KIND, &SpawnInit::at(point.clone()));
                    if axis.wrap {
                        spawned?;
                        assert_eq!(bits(&world.position_of(KIND, 0)?), bits(&expected));
                        assert_eq!(bits(&space.fold_point(&point)?), bits(&expected));
                    } else {
                        assert!(
                            matches!(spawned, Err(Error::InvalidArgument(_))),
                            "{dimensions}D axis {axis_index} {outside}: {spawned:?}"
                        );
                        assert!(space.fold_point(&point).is_err());
                        assert_eq!(world.count(KIND)?, 0, "a refused spawn leaves no mote");
                    }
                    let target = point.clone();
                    let mover =
                        SystemSpec::sequential("move", KIND, move |mote| mote.move_to(&target));
                    let mut moving = world_with(Arc::clone(&space), vec![mover])?;
                    moving.spawn(KIND, &SpawnInit::at(inside.clone()))?;
                    let outcome = moving.step();
                    if axis.wrap {
                        outcome?;
                        assert_eq!(bits(&moving.position_of(KIND, 0)?), bits(&expected));
                    } else {
                        assert!(matches!(outcome, Err(Error::InvalidArgument(_))), "{outcome:?}");
                    }
                }
                for not_finite in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
                    let mut point = inside.clone();
                    if let Some(coordinate) = point.get_mut(axis_index) {
                        *coordinate = not_finite;
                    }
                    assert!(space.fold_point(&point).is_err());
                    let mut world = world_with(Arc::clone(&space), Vec::new())?;
                    assert!(world.spawn(KIND, &SpawnInit::at(point)).is_err());
                }
            }
            assert!(space.fold_point(&vec![0.0; dimensions + 1]).is_err());
        }
    }
    Ok(())
}

#[test]
fn a_synchronous_spawn_outside_a_bounded_axis_fails_at_the_call() -> Result<()> {
    let space = Arc::new(ContinuousSpace::new(&[ContinuousAxis::bounded(4.0)], 1.0)?);
    let outcomes: Log<bool> = log();
    let recorder = Arc::clone(&outcomes);
    let spawner = SystemSpec::synchronous("spawn", KIND, move |mote| {
        record(&recorder, mote.spawn(KIND, SpawnInit::at([5.0])).is_err());
        mote.spawn(KIND, SpawnInit::at([1.5]))
    });
    let mut world = world_with(space, vec![spawner])?;
    world.spawn(KIND, &SpawnInit::at([1.0]))?;
    world.step()?;
    assert_eq!(entries(&outcomes), [true]);
    assert_eq!(world.count(KIND)?, 2);
    Ok(())
}

/// Radii at zero, on bin boundaries, between them, at half an axis and beyond the whole space.
fn radii(bin: f64) -> [f64; 7] {
    [0.0, bin, 1.5 * bin, 0.75, 3.75, 6.0, 40.0]
}

#[test]
fn the_radius_query_equals_a_brute_force_search_and_is_symmetric() -> Result<()> {
    for dimensions in 1..=MAX_DIMENSIONS {
        for wraps in wrap_patterns(dimensions) {
            for bin in BINS {
                let axes = axes(dimensions, &wraps);
                let space = Arc::new(ContinuousSpace::new(&axes, bin)?);
                let seed = small(dimensions * 100)? + bin.to_bits().count_ones();
                let world = populated(&space, &points(seed, &axes, bin))?;
                let slots = world.living_slots(KIND)?;
                for radius in radii(bin) {
                    let mut found = BTreeMap::new();
                    for &slot in &slots {
                        let centre = world.position_of(KIND, slot)?;
                        let near = world.within_radius(KIND, &centre, radius)?;
                        assert_eq!(
                            near,
                            brute_within(&world, &axes, &centre, radius)?,
                            "{dimensions}D wraps {wraps:?} bin {bin} radius {radius} slot {slot}"
                        );
                        assert!(near.contains(&slot), "a mote is within any radius of itself");
                        found.insert(slot, near);
                    }
                    for (&slot, near) in &found {
                        for other in near {
                            assert!(
                                found.get(other).is_some_and(|back| back.contains(&slot)),
                                "{slot} sees {other} but not the reverse at radius {radius}"
                            );
                        }
                    }
                }
            }
        }
    }
    Ok(())
}

#[test]
fn the_radius_query_reaches_across_the_seam_of_a_wrapped_axis_only() -> Result<()> {
    for wrap in [true, false] {
        let axis = if wrap { ContinuousAxis::wrapped(10.0) } else { ContinuousAxis::bounded(10.0) };
        let space = Arc::new(ContinuousSpace::new(&[axis], 1.0)?);
        let world = populated(&space, &[vec![0.25], vec![9.75], vec![5.0]])?;
        let near = world.within_radius(KIND, &[0.25], 0.5)?;
        assert_eq!(near, if wrap { vec![0, 1] } else { vec![0] });
        assert_eq!(world.within_radius(KIND, &[if wrap { 10.25 } else { 0.25 }], 0.5)?, near);
    }
    Ok(())
}

#[test]
fn the_radius_query_refuses_what_it_cannot_answer() -> Result<()> {
    let space = Arc::new(ContinuousSpace::new(&[ContinuousAxis::bounded(4.0)], 1.0)?);
    let world = populated(&space, &[vec![1.0]])?;
    for radius in [-1.0, f64::NAN, f64::INFINITY] {
        assert!(matches!(
            world.within_radius(KIND, &[1.0], radius),
            Err(Error::InvalidArgument(_))
        ));
    }
    assert!(matches!(world.within_radius(KIND, &[1.0, 1.0], 1.0), Err(Error::InvalidArgument(_))));
    assert!(matches!(world.within_radius(KIND, &[5.0], 1.0), Err(Error::InvalidArgument(_))));
    assert!(matches!(world.within_radius("nothing", &[1.0], 1.0), Err(Error::UnknownKind(_))));

    let anchored = World::new(WorldSpec {
        space: shared(&space),
        seed: 1,
        kinds: vec![KindSpec::anchored("cell")],
        systems: Vec::new(),
    })?;
    assert!(matches!(anchored.within_radius("cell", &[1.0], 1.0), Err(Error::NotAllowed(_))));

    let lattice = Arc::new(CubicLattice::new(&[Axis::wrapped(4)], Neighbourhood::Moore)?);
    let mut on_lattice = World::new(WorldSpec {
        space: lattice,
        seed: 1,
        kinds: vec![particle()],
        systems: Vec::new(),
    })?;
    on_lattice.spawn(KIND, &SpawnInit::at([1.0]))?;
    assert!(matches!(on_lattice.within_radius(KIND, &[1.0], 1.0), Err(Error::NotAllowed(_))));
    Ok(())
}

/// A world of spread charged motes that, every tick, jitter sequentially and then pass charge to the motes within `radius` synchronously.
fn exchanging_spec(space: &Arc<ContinuousSpace>, radius: f64) -> Result<WorldSpec> {
    let axes = continuous_axes(space)?;
    let jitter = SystemSpec::sequential("jitter", KIND, move |mote| {
        let position = mote.position()?;
        let mut step = Vec::with_capacity(position.len());
        for (axis, coordinate) in axes.iter().zip(position) {
            let step_size = (mote.rng().next_float() - 0.5) * 0.75;
            let moved = coordinate + step_size;
            // A bounded axis would refuse a step past its end, so the mote stays put along it instead.
            let outside = !axis.wrap && (moved < 0.0 || moved >= axis.extent);
            step.push(if outside { coordinate } else { moved });
        }
        mote.move_to(&step)
    });
    let exchange = SystemSpec::synchronous("exchange", KIND, move |mote| {
        let slot = mote.slot();
        let near = mote.within_radius(KIND, &mote.position()?, radius)?;
        let share = mote.get(CHARGE)? / js::usize_to_f64(near.len() + 1);
        for other in near {
            if other != slot {
                mote.transfer(CHARGE, slot, other, share)?;
            }
        }
        Ok(())
    });
    Ok(WorldSpec {
        space: shared(space),
        seed: 5,
        kinds: vec![particle()],
        systems: vec![jitter, exchange],
    })
}

fn exchanging(space: &Arc<ContinuousSpace>, radius: f64, seed: u32) -> Result<World> {
    let mut world = World::new(exchanging_spec(space, radius)?)?;
    let axes = continuous_axes(space)?;
    let mut rng = Rng::new(seed);
    for index in 0..POINTS {
        let base = js::usize_to_f64(index % 7) * 3.0;
        let charge = base + 0.125;
        world.spawn(KIND, &SpawnInit::at(random_point(&mut rng, &axes)))?;
        world.write(KIND, js::usize_to_cell(index)?, CHARGE, charge)?;
    }
    Ok(world)
}

/// The axes a continuous space reports through its kind.
fn continuous_axes(space: &ContinuousSpace) -> Result<Vec<ContinuousAxis>> {
    match space.kind() {
        SpaceKind::Continuous { axes, .. } => Ok(axes
            .into_iter()
            .map(|axis| {
                if axis.wrap {
                    ContinuousAxis::wrapped(axis.extent)
                } else {
                    ContinuousAxis::bounded(axis.extent)
                }
            })
            .collect()),
        other => Err(Error::InvalidArgument(format!("not a continuous space: {other:?}"))),
    }
}

#[test]
fn a_quantity_moved_between_returned_motes_is_conserved_exactly() -> Result<()> {
    for dimensions in 1..=MAX_DIMENSIONS {
        for wraps in wrap_patterns(dimensions) {
            let axes = axes(dimensions, &wraps);
            let space = Arc::new(ContinuousSpace::new(&axes, 1.0)?);
            let mut world = exchanging(&space, 1.5, small(dimensions)?)?;
            let total = world.total(KIND, CHARGE)?;
            let before: Vec<f64> = (0..js::usize_to_cell(POINTS)?)
                .map(|slot| world.read(KIND, slot, CHARGE))
                .collect::<Result<_>>()?;
            world.run(25)?;
            assert_eq!(world.total(KIND, CHARGE)?.to_bits(), total.to_bits());
            let after: Vec<f64> = (0..js::usize_to_cell(POINTS)?)
                .map(|slot| world.read(KIND, slot, CHARGE))
                .collect::<Result<_>>()?;
            assert_ne!(bits(&before), bits(&after), "charge moved");
        }
    }
    Ok(())
}

#[test]
fn the_radius_query_is_identical_across_a_snapshot_round_trip() -> Result<()> {
    for dimensions in 1..=MAX_DIMENSIONS {
        let alternating: Vec<bool> = (0..dimensions).map(|axis| axis % 2 == 0).collect();
        let space = Arc::new(ContinuousSpace::new(&axes(dimensions, &alternating), 1.0)?);
        let mut straight = exchanging(&space, 1.5, 9)?;
        straight.run(10)?;
        let mut restored = World::restore(exchanging_spec(&space, 1.5)?, &straight.serialise()?)?;
        for radius in [0.0, 1.0, 1.5, 3.75] {
            for slot in straight.living_slots(KIND)? {
                let centre = straight.position_of(KIND, slot)?;
                assert_eq!(
                    straight.within_radius(KIND, &centre, radius)?,
                    restored.within_radius(KIND, &centre, radius)?
                );
            }
        }
        straight.run(10)?;
        restored.run(10)?;
        assert_eq!(straight.serialise()?, restored.serialise()?);
    }
    Ok(())
}

/// What each mote of a synchronous pass saw: its position's bits and the positions' bits of the motes its query returned.
type Seen = BTreeMap<Vec<u64>, Vec<Vec<u64>>>;

/// Runs one synchronous tick in which every mote queries its neighbours and then moves far away, and records, keyed by start position, what each query returned.
fn seen_in_one_pass(space: &Arc<ContinuousSpace>, placed: &[Vec<f64>]) -> Result<Seen> {
    let seen: Log<(Vec<u64>, Vec<Vec<u64>>)> = log();
    let recorder = Arc::clone(&seen);
    let pass = SystemSpec::synchronous("look", KIND, move |mote| {
        let position = mote.position()?;
        let before = mote.within_radius(KIND, &position, 2.0)?;
        let far: Vec<f64> = position.iter().map(|coordinate| coordinate + 3.0).collect();
        mote.move_to(&far)?;
        let after = mote.within_radius(KIND, &position, 2.0)?;
        assert_eq!(before, after, "a move in a synchronous pass is not seen until it ends");
        let mut positions = Vec::with_capacity(after.len());
        for other in after {
            positions.push(bits(&mote.position_of(KIND, other)?));
        }
        positions.sort_unstable();
        record(&recorder, (bits(&position), positions));
        Ok(())
    });
    let mut world = world_with(Arc::clone(space), vec![pass])?;
    for point in placed {
        world.spawn(KIND, &SpawnInit::at(point.clone()))?;
    }
    world.step()?;
    Ok(entries(&seen).into_iter().collect())
}

#[test]
fn synchronous_radius_results_do_not_depend_on_visit_or_spawn_order() -> Result<()> {
    for dimensions in 1..=MAX_DIMENSIONS {
        let axes: Vec<ContinuousAxis> = EXTENTS
            .iter()
            .take(dimensions)
            .map(|&extent| ContinuousAxis::wrapped(extent))
            .collect();
        let space = Arc::new(ContinuousSpace::new(&axes, 1.0)?);
        let mut rng = Rng::new(31);
        let placed: Vec<Vec<f64>> = (0..POINTS).map(|_| random_point(&mut rng, &axes)).collect();
        let forward = seen_in_one_pass(&space, &placed)?;
        let reversed: Vec<Vec<f64>> = placed.iter().rev().cloned().collect();
        let mut shuffled = placed.clone();
        for index in (1..shuffled.len()).rev() {
            let other = js::cell_to_usize(u64::from(rng.next_int(small(index + 1)?)?))?;
            shuffled.swap(index, other);
        }
        assert_eq!(forward.len(), placed.len());
        assert_eq!(seen_in_one_pass(&space, &reversed)?, forward);
        assert_eq!(seen_in_one_pass(&space, &shuffled)?, forward);
    }
    Ok(())
}

#[test]
fn counts_the_bins_along_each_axis_a_short_last_bin_included() -> Result<()> {
    let space = ContinuousSpace::new(
        &[ContinuousAxis::wrapped(6.0), ContinuousAxis::wrapped(6.3), ContinuousAxis::bounded(1.0)],
        1.5,
    )?;
    assert_eq!(space.bin_counts(), [4, 5, 1]);
    assert_eq!(space.bin_counts().iter().product::<u64>(), space.cell_count());
    Ok(())
}
