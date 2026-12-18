//! Pens: any mote holds one, and a free mote that moves with its pen down draws a stroke. The strokes are checked against a brute-force replay of the moves on cubic, hexagonal, geodesic and continuous spaces in one to four dimensions, across snapshots, synchronous visit order, clearing, removal and the bound on the drawing.

use motes::continuous::{ContinuousAxis, ContinuousSpace};
use motes::cubic::{Axis, CubicLattice, Neighbourhood};
use motes::geodesic::GeodesicSphere;
use motes::hex::{HexLattice, HexLatticeOptions};
use motes::{
    CellId, Error, FieldSpec, KindSpec, MAX_STROKES, Pen, Result, Rng, Space, SpawnInit, Stroke,
    SystemSpec, UpdateMode, World, WorldSpec, js,
};
use std::sync::{Arc, Mutex};

const WALKER: &str = "walker";
const PATCH: &str = "patch";
const TAG: &str = "tag";
const MAX_DIMENSIONS: usize = 4;
/// Continuous axis extents, taken in order for each dimension.
const EXTENTS: [f64; MAX_DIMENSIONS] = [10.0, 7.5, 3.25, 12.0];
/// Cubic axis sizes, taken in order for each dimension: odd and even, so a half-way move exists on some axes only.
const SIZES: [u64; MAX_DIMENSIONS] = [5, 4, 3, 6];
const WALKERS: u32 = 6;
const TICKS: u64 = 12;
const COLOURS: u32 = 8;
/// The chance a visit toggles the pen, changes its colour or changes its width.
const CHANGE_CHANCE: f64 = 0.3;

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

fn bits(point: &[f64]) -> Vec<u64> {
    point.iter().map(|value| value.to_bits()).collect()
}

/// A stroke as bit patterns: mote, tick, start, end, colour and width.
type StrokeBits = (u64, u64, Vec<u64>, Vec<u64>, u32, u64);

/// Where a walker may be sent, drawn from the world's generator within some bounds.
type Target = fn(&mut Rng, &[(f64, f64)]) -> Vec<f64>;

/// A stroke as bit patterns, so two drawings compare exactly, zeros' signs included.
fn stroke_bits(stroke: &Stroke) -> StrokeBits {
    (
        stroke.mote,
        stroke.tick,
        bits(&stroke.start),
        bits(&stroke.end),
        stroke.colour,
        stroke.width.to_bits(),
    )
}

fn drawing_bits(strokes: &[Stroke]) -> Vec<StrokeBits> {
    strokes.iter().map(stroke_bits).collect()
}

/// One axis of a path that has a seam: the coordinate the seam lies at and the period after which the axis repeats.
#[derive(Debug, Clone, Copy)]
struct Seam {
    lower: f64,
    period: f64,
}

/// How a space draws a stroke, written out independently of the engine.
#[derive(Debug, Clone)]
enum Geometry {
    /// Joins the centres of the cells holding each end, split where a wrapped axis's seam is crossed.
    Cubic(Vec<Option<Seam>>),
    /// Joins the centres of the cells holding each end in axial coordinates, split at a wrapped axis's seam, then maps each end to the plane.
    Hex { columns: u64, seams: [Option<Seam>; 2] },
    /// Joins the stored positions, split where a wrapped axis's seam is crossed.
    Continuous(Vec<Option<Seam>>),
    /// Joins the centres of the cells holding each end, in one piece.
    Centres,
}

/// A space to draw in, how it draws, and where a walker may be sent.
struct Scene {
    name: String,
    space: Arc<dyn Space>,
    geometry: Geometry,
    target: Target,
    /// The range each coordinate of a target is drawn from.
    bounds: Vec<(f64, f64)>,
}

/// A path from `from` to `to` split at every seam it crosses, by the rule each space documents: per axis with a seam the delta is the shorter way round (exactly half a period goes straight), an axis whose unfolded end lies past a seam is cut where it meets it at `t = (seam - from) / delta`, the other axes at `from + t * delta`, cuts at one `t` are made together, every later piece is shifted back by the periods crossed (an axis not crossed keeps its bits), the last piece ends at `to` itself, and a piece whose ends are equal is dropped.
fn brute_split(from: &[f64], to: &[f64], seams: &[Option<Seam>]) -> Vec<(Vec<f64>, Vec<f64>)> {
    let mut deltas = Vec::new();
    let mut cuts: Vec<(f64, usize, f64, f64)> = Vec::new();
    for (axis, ((&start, &end), seam)) in from.iter().zip(to).zip(seams).enumerate() {
        let mut delta = end - start;
        if let Some(seam) = seam {
            let half = seam.period / 2.0;
            if delta > half {
                delta -= seam.period;
            } else if delta < -half {
                delta += seam.period;
            }
            let unfolded = start + delta;
            let upper = seam.lower + seam.period;
            if unfolded < seam.lower {
                cuts.push(((seam.lower - start) / delta, axis, seam.lower, seam.period));
            } else if unfolded >= upper {
                cuts.push(((upper - start) / delta, axis, upper, -seam.period));
            }
        }
        deltas.push(delta);
    }
    cuts.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut pieces = Vec::new();
    let mut shift = vec![0.0; from.len()];
    let mut start = from.to_vec();
    let shifted = |point: &[f64], shift: &[f64]| -> Vec<f64> {
        point
            .iter()
            .zip(shift)
            .map(|(&value, &by)| if by == 0.0 { value } else { value + by })
            .collect()
    };
    let mut index = 0;
    while let Some(&(t, ..)) = cuts.get(index) {
        let mut cut: Vec<f64> = from
            .iter()
            .zip(&deltas)
            .map(|(&value, &delta)| {
                let along = t * delta;
                value + along
            })
            .collect();
        let group: Vec<(f64, usize, f64, f64)> = cuts
            .iter()
            .skip(index)
            .take_while(|other| other.0.to_bits() == t.to_bits())
            .copied()
            .collect();
        for &(_, axis, seam, _) in &group {
            if let Some(slot) = cut.get_mut(axis) {
                *slot = seam;
            }
        }
        pieces.push((shifted(&start, &shift), shifted(&cut, &shift)));
        for &(_, axis, _, by) in &group {
            if let Some(slot) = shift.get_mut(axis) {
                *slot += by;
            }
        }
        start = cut;
        index += group.len();
    }
    pieces.push((shifted(&start, &shift), to.to_vec()));
    pieces.retain(|(a, b)| bits(a) != bits(b));
    pieces
}

/// The pieces a pen-down move from `from` to `to` should draw in a scene.
fn expected_pieces(scene: &Scene, from: &[f64], to: &[f64]) -> Result<Vec<(Vec<f64>, Vec<f64>)>> {
    let space = scene.space.as_ref();
    let cells = (space.cell_containing(from)?, space.cell_containing(to)?);
    match &scene.geometry {
        Geometry::Continuous(seams) => Ok(brute_split(from, to, seams)),
        Geometry::Cubic(seams) => {
            let (Some(a), Some(b)) = cells else { return Ok(Vec::new()) };
            Ok(brute_split(&space.centre_of(a)?, &space.centre_of(b)?, seams))
        }
        Geometry::Centres => {
            let (Some(a), Some(b)) = cells else { return Ok(Vec::new()) };
            let (start, end) = (space.centre_of(a)?, space.centre_of(b)?);
            Ok(if bits(&start) == bits(&end) { Vec::new() } else { vec![(start, end)] })
        }
        Geometry::Hex { columns, seams } => {
            let (Some(a), Some(b)) = cells else { return Ok(Vec::new()) };
            let axial =
                |cell: CellId| vec![js::u64_to_f64(cell % columns), js::u64_to_f64(cell / columns)];
            let sqrt_three = 3.0_f64.sqrt();
            let plane = |point: &[f64]| -> Vec<f64> {
                match *point {
                    [q, r] => {
                        let shifted = r * 0.5;
                        vec![sqrt_three * (q + shifted), 1.5 * r]
                    }
                    _ => Vec::new(),
                }
            };
            Ok(brute_split(&axial(a), &axial(b), seams)
                .into_iter()
                .map(|(start, end)| (plane(&start), plane(&end)))
                .collect())
        }
    }
}

fn uniform_target(rng: &mut Rng, bounds: &[(f64, f64)]) -> Vec<f64> {
    bounds
        .iter()
        .map(|&(low, high)| {
            let along = rng.next_float() * (high - low);
            low + along
        })
        .collect()
}

/// A point in the cube around a sphere, never the zero vector.
fn sphere_target(rng: &mut Rng, _: &[(f64, f64)]) -> Vec<f64> {
    let mut point: Vec<f64> = (0..3)
        .map(|_| {
            let doubled = rng.next_float() * 2.0;
            doubled - 1.0
        })
        .collect();
    if let Some(first) = point.first_mut() {
        *first += 0.125;
    }
    point
}

fn wrap_patterns(dimensions: usize) -> Vec<Vec<bool>> {
    let alternating: Vec<bool> = (0..dimensions).map(|axis| axis % 2 == 0).collect();
    let inverted: Vec<bool> = alternating.iter().map(|wrap| !wrap).collect();
    vec![vec![true; dimensions], vec![false; dimensions], alternating, inverted]
}

/// Every scene the tests draw in: cubic and continuous spaces in one to four dimensions with each wrap pattern, hexagonal lattices with each wrap pattern, and a geodesic sphere.
fn scenes() -> Result<Vec<Scene>> {
    let mut out = Vec::new();
    for dimensions in 1..=MAX_DIMENSIONS {
        for wraps in wrap_patterns(dimensions) {
            let cubic_axes: Vec<Axis> =
                SIZES.iter().zip(&wraps).map(|(&size, &wrap)| Axis { size, wrap }).collect();
            let seams = cubic_axes
                .iter()
                .map(|axis| {
                    axis.wrap.then(|| Seam { lower: -0.5, period: js::u64_to_f64(axis.size) })
                })
                .collect();
            // A wrapped axis sends walkers past its ends, which the cell lookup folds back; a bounded one keeps them inside its cells.
            let bounds = cubic_axes
                .iter()
                .map(|axis| {
                    let size = js::u64_to_f64(axis.size);
                    if axis.wrap { (-size, 2.0 * size) } else { (0.0, size - 1.0) }
                })
                .collect();
            out.push(Scene {
                name: format!("cubic {dimensions}d {wraps:?}"),
                space: Arc::new(CubicLattice::new(&cubic_axes, Neighbourhood::Moore)?),
                geometry: Geometry::Cubic(seams),
                target: uniform_target,
                bounds,
            });
            let continuous_axes: Vec<ContinuousAxis> = EXTENTS
                .iter()
                .zip(&wraps)
                .map(|(&extent, &wrap)| ContinuousAxis { extent, wrap })
                .collect();
            let seams = continuous_axes
                .iter()
                .map(|axis| axis.wrap.then_some(Seam { lower: 0.0, period: axis.extent }))
                .collect();
            let bounds =
                continuous_axes
                    .iter()
                    .map(|axis| {
                        if axis.wrap {
                            (-axis.extent, 2.0 * axis.extent)
                        } else {
                            (0.0, axis.extent)
                        }
                    })
                    .collect();
            out.push(Scene {
                name: format!("continuous {dimensions}d {wraps:?}"),
                space: Arc::new(ContinuousSpace::new(&continuous_axes, 1.0)?),
                geometry: Geometry::Continuous(seams),
                target: uniform_target,
                bounds,
            });
        }
    }
    for (wrap_q, wrap_r) in [(true, true), (false, false), (true, false), (false, true)] {
        let (columns, rows) = (5, 4);
        let seam = |wrap: bool, size: u64| {
            wrap.then(|| Seam { lower: -0.5, period: js::u64_to_f64(size) })
        };
        out.push(Scene {
            name: format!("hex {wrap_q} {wrap_r}"),
            space: Arc::new(HexLattice::new(HexLatticeOptions { columns, rows, wrap_q, wrap_r })?),
            geometry: Geometry::Hex { columns, seams: [seam(wrap_q, columns), seam(wrap_r, rows)] },
            target: uniform_target,
            // Some targets fall off a bounded lattice, where a move leaves no stroke.
            bounds: vec![(-2.0, 12.0), (-1.5, 7.5)],
        });
    }
    out.push(Scene {
        name: "geodesic".to_owned(),
        space: Arc::new(GeodesicSphere::new(3)?),
        geometry: Geometry::Centres,
        target: sphere_target,
        bounds: Vec::new(),
    });
    Ok(out)
}

/// The colour a walker's tag names.
fn tag_colour(tag: f64) -> Result<u32> {
    js::exact_u64(tag)
        .and_then(|whole| u32::try_from(whole).ok())
        .ok_or_else(|| Error::InvalidArgument(format!("the tag {tag} is not a colour")))
}

fn walker() -> KindSpec {
    KindSpec::free(WALKER).field(TAG, FieldSpec::f64(0.0))
}

fn world_in(scene: &Scene, systems: Vec<SystemSpec>) -> Result<World> {
    World::new(WorldSpec {
        space: Arc::clone(&scene.space),
        seed: 23,
        kinds: vec![walker(), KindSpec::anchored(PATCH)],
        systems,
    })
}

/// One move a walker made, as it saw it.
#[derive(Debug, Clone)]
struct Move {
    mote: u64,
    tick: u64,
    pen: Pen,
    from: Vec<f64>,
    to: Vec<f64>,
}

/// A sequential system whose walkers change their pens at random and then move to random targets, recording every move.
fn wandering(scene: &Scene, moves: &Log<Move>) -> SystemSpec {
    let target = scene.target;
    let bounds = scene.bounds.clone();
    let recorder = Arc::clone(moves);
    SystemSpec::sequential("wander", WALKER, move |mote| {
        if mote.rng().next_float() < CHANGE_CHANCE {
            if mote.pen()?.down { mote.pen_up()? } else { mote.pen_down()? }
        }
        if mote.rng().next_float() < CHANGE_CHANCE {
            let colour = mote.rng().next_int(COLOURS)?;
            mote.set_pen_colour(colour)?;
        }
        if mote.rng().next_float() < CHANGE_CHANCE {
            let width = 0.25 + mote.rng().next_float();
            mote.set_pen_width(width)?;
        }
        let point = target(mote.rng(), &bounds);
        let from = mote.position()?;
        let pen = mote.pen()?;
        mote.move_to(&point)?;
        record(
            &recorder,
            Move { mote: mote.id()?, tick: mote.tick(), pen, from, to: mote.position()? },
        );
        Ok(())
    })
}

/// A world of walkers wandering in a scene, run for [`TICKS`] ticks, with the moves they made.
fn wandered(scene: &Scene) -> Result<(World, Vec<Move>)> {
    let moves = log();
    let mut world = world_in(scene, vec![wandering(scene, &moves)])?;
    let mut rng = Rng::new(5);
    for _ in 0..WALKERS {
        let point = (scene.target)(&mut rng, &scene.bounds);
        world.spawn(WALKER, &SpawnInit::at(point))?;
    }
    world.run(TICKS)?;
    Ok((world, entries(&moves)))
}

/// The drawing a list of moves should leave, built from the moves alone.
fn replayed(scene: &Scene, moves: &[Move]) -> Result<Vec<Stroke>> {
    let mut strokes = Vec::new();
    for step in moves.iter().filter(|step| step.pen.down) {
        for (start, end) in expected_pieces(scene, &step.from, &step.to)? {
            strokes.push(Stroke {
                mote: step.mote,
                tick: step.tick,
                start,
                end,
                colour: step.pen.colour,
                width: step.pen.width,
            });
        }
    }
    Ok(strokes)
}

#[test]
fn the_drawing_equals_a_brute_force_replay_of_the_moves() -> Result<()> {
    for scene in scenes()? {
        let (world, moves) = wandered(&scene)?;
        let expected = replayed(&scene, &moves)?;
        assert!(
            moves.iter().any(|step| step.pen.down),
            "{}: no walker ever moved with its pen down",
            scene.name
        );
        assert!(!expected.is_empty(), "{}: the replay drew nothing", scene.name);
        assert_eq!(
            drawing_bits(world.strokes()),
            drawing_bits(&expected),
            "{}: the drawing differs from the replay",
            scene.name
        );
    }
    Ok(())
}

#[test]
fn a_wrapped_axis_splits_a_stroke_at_its_seam_by_the_shorter_way_round() -> Result<()> {
    let line = ContinuousSpace::new(&[ContinuousAxis::wrapped(10.0)], 1.0)?;
    assert_eq!(
        line.stroke_pieces(&[9.0], &[1.0])?,
        vec![(vec![9.0], vec![10.0]), (vec![0.0], vec![1.0])]
    );
    assert_eq!(
        line.stroke_pieces(&[1.0], &[9.0])?,
        vec![(vec![1.0], vec![0.0]), (vec![10.0], vec![9.0])]
    );
    // Exactly half the axis goes straight, without crossing the seam.
    assert_eq!(line.stroke_pieces(&[2.0], &[7.0])?, vec![(vec![2.0], vec![7.0])]);
    assert_eq!(line.stroke_pieces(&[3.0], &[3.0])?, Vec::new());
    let bounded = ContinuousSpace::new(&[ContinuousAxis::bounded(10.0)], 1.0)?;
    assert_eq!(bounded.stroke_pieces(&[9.0], &[1.0])?, vec![(vec![9.0], vec![1.0])]);
    // Both axes cross their seams at once, so the stroke is cut once.
    let square =
        ContinuousSpace::new(&[ContinuousAxis::wrapped(4.0), ContinuousAxis::wrapped(4.0)], 1.0)?;
    assert_eq!(
        square.stroke_pieces(&[3.0, 3.0], &[0.5, 0.5])?,
        vec![(vec![3.0, 3.0], vec![4.0, 4.0]), (vec![0.0, 0.0], vec![0.5, 0.5])]
    );
    let ring = CubicLattice::new(&[Axis::wrapped(4)], Neighbourhood::Moore)?;
    assert_eq!(
        ring.stroke_pieces(&[3.2], &[0.1])?,
        vec![(vec![3.0], vec![3.5]), (vec![-0.5], vec![0.0])]
    );
    assert_eq!(ring.stroke_pieces(&[0.0], &[2.0])?, vec![(vec![0.0], vec![2.0])]);
    let wall = CubicLattice::new(&[Axis::bounded(4)], Neighbourhood::Moore)?;
    assert_eq!(wall.stroke_pieces(&[0.0], &[7.0])?, Vec::new());
    Ok(())
}

#[test]
fn a_restored_snapshot_reproduces_the_drawing_byte_for_byte() -> Result<()> {
    for scene in scenes()? {
        let moves = log();
        let (mut world, _) = wandered(&scene)?;
        let bytes = world.serialise()?;
        let mut restored = World::restore(
            WorldSpec {
                space: Arc::clone(&scene.space),
                seed: 23,
                kinds: vec![walker(), KindSpec::anchored(PATCH)],
                systems: vec![wandering(&scene, &moves)],
            },
            &bytes,
        )?;
        assert_eq!(restored.serialise()?, bytes, "{}", scene.name);
        assert_eq!(
            drawing_bits(restored.strokes()),
            drawing_bits(world.strokes()),
            "{}",
            scene.name
        );
        for slot in world.living_slots(WALKER)? {
            assert_eq!(restored.pen(WALKER, slot)?, world.pen(WALKER, slot)?, "{}", scene.name);
        }
        world.run(TICKS)?;
        restored.run(TICKS)?;
        assert_eq!(restored.serialise()?, world.serialise()?, "{}", scene.name);
    }
    Ok(())
}

#[test]
fn a_world_that_never_draws_serialises_as_one_without_pens() -> Result<()> {
    for scene in scenes()? {
        let still = |mote: &mut motes::Pass<'_>| -> Result<()> {
            let point = mote.position()?;
            mote.move_to(&point)
        };
        // Lowering and raising the pen, and setting the default colour and width, leave no pen behind.
        let fidget = |mote: &mut motes::Pass<'_>| -> Result<()> {
            mote.pen_down()?;
            mote.set_pen_colour(3)?;
            mote.set_pen_width(2.0)?;
            mote.set_pen_colour(Pen::default().colour)?;
            mote.set_pen_width(Pen::default().width)?;
            mote.pen_up()?;
            mote.clear_drawing()?;
            let point = mote.position()?;
            mote.move_to(&point)
        };
        let mut plain = world_in(&scene, vec![SystemSpec::sequential("still", WALKER, still)])?;
        let mut busy = world_in(&scene, vec![SystemSpec::sequential("fidget", WALKER, fidget)])?;
        let mut rng = Rng::new(9);
        for _ in 0..WALKERS {
            let point = (scene.target)(&mut rng, &scene.bounds);
            plain.spawn(WALKER, &SpawnInit::at(point.clone()))?;
            busy.spawn(WALKER, &SpawnInit::at(point))?;
        }
        busy.pen_down(PATCH, 0)?;
        busy.pen_up(PATCH, 0)?;
        plain.run(TICKS)?;
        busy.run(TICKS)?;
        assert!(busy.strokes().is_empty(), "{}", scene.name);
        assert_eq!(busy.serialise()?, plain.serialise()?, "{}", scene.name);
    }
    Ok(())
}

/// A world of walkers spawned in a given order, each tagged with its place in the canonical order, run for one synchronous pass in which every walker lowers its pen, takes the colour of its tag and moves twice, the second move counting.
fn synchronous_drawing(scene: &Scene, placed: &[(u32, Vec<f64>)]) -> Result<World> {
    let target = scene.target;
    let bounds = scene.bounds.clone();
    let shift = SystemSpec::synchronous("shift", WALKER, move |mote| {
        let tag = mote.get(TAG)?;
        let colour = tag_colour(tag)?;
        mote.pen_down()?;
        mote.set_pen_colour(colour)?;
        // The pen is read as the mote's own pass has set it, and positions as the pass began.
        assert_eq!(mote.pen()?, Pen { down: true, colour, width: Pen::default().width });
        let start = mote.position()?;
        let mut rng = Rng::new(colour + 1);
        let decoy = target(&mut rng, &bounds);
        mote.move_to(&decoy)?;
        let point = target(&mut rng, &bounds);
        mote.move_to(&point)?;
        assert_eq!(bits(&mote.position()?), bits(&start));
        Ok(())
    });
    let mut world = world_in(scene, vec![shift])?;
    for (tag, point) in placed {
        world.spawn(WALKER, &SpawnInit::at(point.clone()).with(TAG, f64::from(*tag)))?;
    }
    world.step()?;
    Ok(world)
}

#[test]
fn a_synchronous_drawing_does_not_depend_on_visit_or_spawn_order() -> Result<()> {
    for scene in scenes()? {
        let mut rng = Rng::new(17);
        let placed: Vec<(u32, Vec<f64>)> =
            (0..WALKERS).map(|tag| (tag, (scene.target)(&mut rng, &scene.bounds))).collect();
        let reversed: Vec<(u32, Vec<f64>)> = placed.iter().rev().cloned().collect();
        let mut shuffled = placed.clone();
        for index in (1..shuffled.len()).rev() {
            let bound = u32::try_from(index + 1)
                .map_err(|_| Error::OutOfRange(format!("{index} exceeds a u32")))?;
            let other = js::cell_to_usize(u64::from(rng.next_int(bound)?))?;
            shuffled.swap(index, other);
        }
        // Strokes are logged by mote id; keyed by tag (the colour) they must be the same whatever order the walkers were made and visited in.
        let by_tag = |world: &World| {
            let mut drawn: Vec<_> = world
                .strokes()
                .iter()
                .map(|stroke| (stroke.colour, bits(&stroke.start), bits(&stroke.end)))
                .collect();
            drawn.sort();
            drawn
        };
        let forward = synchronous_drawing(&scene, &placed)?;
        let ids: Vec<u64> = forward.strokes().iter().map(|stroke| stroke.mote).collect();
        assert!(ids.windows(2).all(|pair| pair.first() <= pair.get(1)), "{}", scene.name);
        for order in [&reversed, &shuffled] {
            assert_eq!(
                by_tag(&synchronous_drawing(&scene, order)?),
                by_tag(&forward),
                "{}",
                scene.name
            );
        }
        // The replay of each walker's final move from its starting point is the drawing.
        let mut expected = Vec::new();
        for (tag, start) in &placed {
            let mut rng = Rng::new(tag + 1);
            let _decoy = (scene.target)(&mut rng, &scene.bounds);
            let point = (scene.target)(&mut rng, &scene.bounds);
            let end = scene.space.fold_point(&point)?.into_owned();
            let start = scene.space.fold_point(start)?.into_owned();
            for (from, to) in expected_pieces(&scene, &start, &end)? {
                expected.push((*tag, bits(&from), bits(&to)));
            }
        }
        expected.sort();
        assert_eq!(by_tag(&forward), expected, "{}", scene.name);
    }
    Ok(())
}

/// The slot a mote's id is held in.
fn slot_of(world: &World, id: u64) -> Result<CellId> {
    world.slot_of(WALKER, id)?.ok_or_else(|| Error::OutOfRange(format!("no walker {id}")))
}

#[test]
fn a_synchronous_move_draws_with_the_pen_held_at_the_move() -> Result<()> {
    let rule = SystemSpec::synchronous("rule", WALKER, |mote| {
        let tag = mote.get(TAG)?;
        let ahead: Vec<f64> = mote.position()?.iter().map(|value| value + 1.0).collect();
        if tag == 0.0 {
            // Down for the move, raised after it: the move draws.
            mote.pen_down()?;
            mote.move_to(&ahead)?;
            mote.pen_up()?;
        } else {
            // Raised for the move, lowered after it: the move draws nothing.
            mote.move_to(&ahead)?;
            mote.pen_down()?;
        }
        Ok(())
    });
    let space: Arc<dyn Space> =
        Arc::new(ContinuousSpace::new(&[ContinuousAxis::wrapped(10.0)], 1.0)?);
    let mut world =
        World::new(WorldSpec { space, seed: 3, kinds: vec![walker()], systems: vec![rule] })?;
    let first = world.spawn(WALKER, &SpawnInit::at([1.0]).with(TAG, 0.0))?;
    let second = world.spawn(WALKER, &SpawnInit::at([5.0]).with(TAG, 1.0))?;
    world.step()?;
    let drawn: Vec<(u64, Vec<f64>, Vec<f64>)> = world
        .strokes()
        .iter()
        .map(|stroke| (stroke.mote, stroke.start.clone(), stroke.end.clone()))
        .collect();
    assert_eq!(drawn, vec![(first, vec![1.0], vec![2.0])]);
    assert!(!world.pen(WALKER, slot_of(&world, first)?)?.down);
    assert!(world.pen(WALKER, slot_of(&world, second)?)?.down);
    Ok(())
}

/// A world of three walkers with their pens down on a wrapped line, each drawing one stroke a tick, with their ids in tag order.
fn three_drawing(systems: Vec<SystemSpec>) -> Result<(World, [u64; 3])> {
    let space: Arc<dyn Space> =
        Arc::new(ContinuousSpace::new(&[ContinuousAxis::wrapped(10.0)], 1.0)?);
    let mut world = World::new(WorldSpec {
        space,
        seed: 3,
        kinds: vec![walker(), KindSpec::anchored(PATCH)],
        systems,
    })?;
    let mut ids = [0; 3];
    for ((tag, start), id) in [0.0, 1.0, 2.0].into_iter().zip([1.0, 4.0, 7.0]).zip(&mut ids) {
        *id = world.spawn(WALKER, &SpawnInit::at([start]).with(TAG, tag))?;
        world.pen_down(WALKER, slot_of(&world, *id)?)?;
    }
    Ok((world, ids))
}

fn step_ahead(mote: &mut motes::Pass<'_>) -> Result<()> {
    let ahead: Vec<f64> = mote.position()?.iter().map(|value| value + 0.5).collect();
    mote.move_to(&ahead)
}

/// The mote and tick of every stroke, in the drawing's order.
fn who_and_when(world: &World) -> Vec<(u64, u64)> {
    world.strokes().iter().map(|stroke| (stroke.mote, stroke.tick)).collect()
}

#[test]
fn clearing_removes_only_the_cleared_motes_strokes() -> Result<()> {
    // From the world.
    let (mut world, [a, b, c]) =
        three_drawing(vec![SystemSpec::sequential("step", WALKER, step_ahead)])?;
    world.run(2)?;
    assert_eq!(world.strokes().len(), 6);
    world.clear_drawing(WALKER, slot_of(&world, b)?)?;
    let mut left: Vec<u64> = world.strokes().iter().map(|stroke| stroke.mote).collect();
    left.sort_unstable();
    assert_eq!(left, vec![a, a, c, c]);
    // From a sequential pass, in the order of the calls: a stroke drawn after the clear stays.
    let sequential = SystemSpec::sequential("step", WALKER, |mote| {
        if mote.get(TAG)? == 0.0 && mote.tick() == 1 {
            mote.clear_drawing()?;
        }
        step_ahead(mote)
    });
    let (mut world, [a, ..]) = three_drawing(vec![sequential])?;
    world.run(2)?;
    let left = who_and_when(&world);
    assert!(left.contains(&(a, 1)) && !left.contains(&(a, 0)));
    assert_eq!(left.iter().filter(|(mote, _)| *mote != a).count(), 4);
    // From a synchronous pass: the strokes drawn before the pass are cleared, and the pass's own stroke, drawn as the pass ends, stays.
    let synchronous = SystemSpec::synchronous("step", WALKER, |mote| {
        step_ahead(mote)?;
        if tag_colour(mote.get(TAG)?)? == 2 && mote.tick() == 1 {
            mote.clear_drawing()?;
        }
        Ok(())
    });
    let (mut world, [a, b, c]) = three_drawing(vec![synchronous])?;
    world.run(2)?;
    assert_eq!(who_and_when(&world), vec![(a, 0), (b, 0), (a, 1), (b, 1), (c, 1)]);
    Ok(())
}

#[test]
fn a_removed_mote_drops_its_pen_and_leaves_its_strokes() -> Result<()> {
    let rule = SystemSpec::sequential("rule", WALKER, |mote| {
        step_ahead(mote)?;
        if mote.get(TAG)? == 0.0 {
            mote.kill()?;
        }
        Ok(())
    });
    let (mut world, [a, ..]) = three_drawing(vec![rule])?;
    world.step()?;
    assert_eq!(world.strokes().iter().filter(|stroke| stroke.mote == a).count(), 1);
    // The new mote takes the freed slot but none of its pen.
    let reborn = world.spawn(WALKER, &SpawnInit::at([2.0]))?;
    assert_eq!(slot_of(&world, reborn)?, 0);
    assert_eq!(world.pen(WALKER, 0)?, Pen::default());
    let synchronous = SystemSpec::synchronous("rule", WALKER, |mote| {
        step_ahead(mote)?;
        if tag_colour(mote.get(TAG)?)? == 1 {
            mote.kill()?;
        }
        Ok(())
    });
    let (mut world, [_, b, _]) = three_drawing(vec![synchronous])?;
    world.step()?;
    // The move is applied as the pass ends, before the removal, so it draws.
    assert_eq!(world.strokes().iter().filter(|stroke| stroke.mote == b).count(), 1);
    let reborn = world.spawn(WALKER, &SpawnInit::at([2.0]))?;
    assert_eq!(slot_of(&world, reborn)?, 1);
    assert_eq!(world.pen(WALKER, 1)?, Pen::default());
    // The dead mote's pen is gone from the snapshot too: loading it into a fresh world gives the same bytes.
    let (mut copy, _) = three_drawing(Vec::new())?;
    copy.load(&world.serialise()?)?;
    assert_eq!(copy.serialise()?, world.serialise()?);
    // A mote removed with its pen down before it drew leaves no pen behind, in either kind of pass, so the world serialises as one whose pens were all raised.
    for synchronous in [false, true] {
        let vanished = |raise_first: bool| -> Result<Vec<u8>> {
            let rule = SystemSpec::new(
                "vanish",
                WALKER,
                if synchronous { UpdateMode::Synchronous } else { UpdateMode::Sequential },
                |mote| if mote.get(TAG)? == 0.0 { mote.kill() } else { Ok(()) },
            );
            let (mut world, _) = three_drawing(vec![rule])?;
            for slot in if raise_first { 0..3 } else { 1..3 } {
                world.pen_up(WALKER, slot)?;
            }
            world.step()?;
            world.serialise()
        };
        assert_eq!(vanished(false)?, vanished(true)?, "synchronous {synchronous}");
    }
    Ok(())
}

#[test]
fn a_pen_refuses_a_width_that_is_not_finite_and_positive() -> Result<()> {
    let (mut world, _) = three_drawing(Vec::new())?;
    for width in [0.0, -1.0, f64::NAN, f64::INFINITY, -0.0] {
        assert!(
            matches!(world.set_pen_width(WALKER, 0, width), Err(Error::InvalidArgument(_))),
            "{width}"
        );
    }
    world.set_pen_width(WALKER, 0, 0.125)?;
    world.set_pen_colour(WALKER, 0, 11)?;
    assert_eq!(world.pen(WALKER, 0)?, Pen { down: true, colour: 11, width: 0.125 });
    // An anchored mote holds a pen too, though it never moves.
    world.pen_down(PATCH, 3)?;
    assert!(world.pen(PATCH, 3)?.down);
    assert!(matches!(world.pen(WALKER, 9), Err(Error::OutOfRange(_))));
    assert!(matches!(world.pen("nothing", 0), Err(Error::UnknownKind(_))));
    Ok(())
}

#[test]
fn the_drawing_refuses_a_stroke_past_its_bound_and_keeps_what_it_holds() -> Result<()> {
    let limit = MAX_STROKES;
    let shuttle = SystemSpec::sequential("shuttle", WALKER, move |mote| {
        if mote.get(TAG)? != 0.0 {
            return Ok(());
        }
        for step in 0..=limit {
            let point = [if step % 2 == 0 { 2.0 } else { 1.0 }];
            mote.move_to(&point)?;
        }
        Ok(())
    });
    let (mut world, [a, ..]) = three_drawing(vec![shuttle])?;
    assert_eq!(world.step(), Err(Error::DrawingFull { limit }));
    assert_eq!(world.strokes().len(), limit);
    // The refused move was not made: the walker is where its last stroke ended.
    let last = world.strokes().last().map(|stroke| stroke.end.clone());
    assert_eq!(Some(world.position_of(WALKER, slot_of(&world, a)?)?), last);
    // A synchronous pass is refused at the move that would pass the bound.
    {
        let (mut full, _) =
            three_drawing(vec![SystemSpec::synchronous("step", WALKER, step_ahead)])?;
        full.load(&world.serialise()?)?;
        assert_eq!(full.step(), Err(Error::DrawingFull { limit }));
        assert_eq!(full.strokes().len(), limit);
    }
    drop(world);
    // With room for two of its three strokes, made by clearing two, it is refused too: the bound counts the strokes the pass has drawn so far.
    let trimmed = SystemSpec::sequential("trim", WALKER, |mote| {
        if mote.get(TAG)? == 0.0 {
            mote.clear_drawing()?;
            for step in 0..MAX_STROKES - 2 {
                mote.move_to(&[if step % 2 == 0 { 2.0 } else { 1.0 }])?;
            }
        }
        Ok(())
    });
    let (mut filler, _) = three_drawing(vec![trimmed])?;
    filler.step()?;
    assert_eq!(filler.strokes().len(), MAX_STROKES - 2);
    let (mut roomy, _) = three_drawing(vec![SystemSpec::synchronous("step", WALKER, step_ahead)])?;
    roomy.load(&filler.serialise()?)?;
    drop(filler);
    assert_eq!(roomy.step(), Err(Error::DrawingFull { limit }));
    assert_eq!(roomy.strokes().len(), MAX_STROKES - 2);
    Ok(())
}

#[test]
fn a_snapshot_with_a_malformed_drawing_is_refused() -> Result<()> {
    let (mut world, _) = three_drawing(vec![SystemSpec::sequential("step", WALKER, step_ahead)])?;
    world.step()?;
    let drawn = world.serialise()?;
    let (mut blank, _) = three_drawing(Vec::new())?;
    for slot in 0..3 {
        blank.pen_up(WALKER, slot)?;
    }
    let undrawn = blank.serialise()?;
    assert!(drawn.len() > undrawn.len());
    let (mut target, _) = three_drawing(Vec::new())?;
    let pristine = target.serialise()?;
    let mut refused = |bytes: &[u8]| matches!(target.load(bytes), Err(Error::Snapshot(_)));
    // Cut short, or with trailing bytes.
    assert!(refused(
        drawn.get(..drawn.len() - 1).ok_or_else(|| Error::OutOfRange("short".to_owned()))?
    ));
    let mut trailing = drawn.clone();
    trailing.push(0);
    assert!(refused(&trailing));
    // A drawing section that holds no pen and no stroke, which the writer never makes.
    let mut empty = undrawn.clone();
    empty.extend(
        drawn
            .get(undrawn.len()..undrawn.len() + 4)
            .ok_or_else(|| Error::OutOfRange("no section marker".to_owned()))?,
    );
    empty.extend([0_u8; 8]);
    assert!(refused(&empty));
    // A wrong section marker.
    let mut marker = drawn.clone();
    if let Some(byte) = marker.get_mut(undrawn.len()) {
        *byte ^= 0xff;
    }
    assert!(refused(&marker));
    // A failed load leaves the world as it was.
    assert_eq!(target.serialise()?, pristine);
    target.load(&drawn)?;
    assert_eq!(target.serialise()?, drawn);
    // A snapshot with no drawing section clears the drawing and the pens.
    target.load(&undrawn)?;
    assert_eq!(target.strokes().len(), 0);
    assert_eq!(target.pen(WALKER, 0)?, Pen::default());
    assert_eq!(target.serialise()?, undrawn);
    Ok(())
}
