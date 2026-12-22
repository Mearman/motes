//! The worlds the tests, the conformance check and the golden files share: the same models as the reference engine's unit tests, written as Rust behaviours.

/// The rich world: a synchronous conserved diffusion on anchored cells, a sequential system of free walkers that move, breed and die, and a slower system on another period.
pub mod rich {
    use motes::cubic::{Axis, CubicLattice, Neighbourhood};
    use motes::topology::{CellId, coordinates};
    use motes::{FieldSpec, KindSpec, Pass, Result, SystemSpec, WorldSpec};
    use motes::{SpawnInit, World, js};
    use std::sync::Arc;

    /// The side of the square torus.
    pub const SIDE: u64 = 8;
    /// The quantum of the water field, 2^-4.
    pub const QUANTUM: f64 = 0.0625;
    const DIFFUSION_SHARE: f64 = 8.0;
    const STEP_CHOICES: u32 = 3;
    const BREED_ENERGY: f64 = 6.0;
    const NEWBORN_ENERGY: f64 = 3.0;
    const GROWTH_CHOICES: u32 = 4;
    const GROW_PERIOD: u64 = 3;
    /// The water the first cell starts with.
    pub const INITIAL_WATER: f64 = 100.0;
    const SECOND_WATER_CELL: CellId = 27;
    const SECOND_WATER_AMOUNT: f64 = 50.5;
    const WALKER_COUNT: u32 = 5;
    const WALKER_ENERGY: f64 = 4.0;

    fn diffuse(mote: &mut Pass<'_>) -> Result<()> {
        let amount = mote.get("water")? / DIFFUSION_SHARE;
        let slot = mote.slot();
        let neighbours = mote.space().neighbours(slot)?;
        for neighbour in neighbours {
            mote.transfer("water", slot, neighbour, amount)?;
        }
        Ok(())
    }

    fn wander(mote: &mut Pass<'_>) -> Result<()> {
        let position = mote.position()?;
        let [x, y] = coordinates::<2>(&position)?;
        let step_x = f64::from(mote.rng().next_int(STEP_CHOICES)?);
        let step_y = f64::from(mote.rng().next_int(STEP_CHOICES)?);
        mote.move_to(&[x + step_x - 1.0, y + step_y - 1.0])?;
        let energy = mote.get("energy")? - 1.0;
        let gain = f64::from(mote.rng().next_int(STEP_CHOICES)?);
        mote.set("energy", energy + gain)?;
        if mote.get("energy")? > BREED_ENERGY {
            mote.spawn("walker", SpawnInit::at([x, y]).with("energy", NEWBORN_ENERGY))?;
            mote.set("energy", NEWBORN_ENERGY)?;
        } else if mote.get("energy")? <= 0.0 {
            mote.kill()?;
        }
        Ok(())
    }

    fn grow(mote: &mut Pass<'_>) -> Result<()> {
        let soil = mote.get("soil")?;
        let growth = f64::from(mote.rng().next_int(GROWTH_CHOICES)?);
        mote.set("soil", soil + growth)
    }

    /// The space: a torus.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world, or a behaviour, returns; none for these models.
    pub fn space() -> Result<Arc<CubicLattice>> {
        Ok(Arc::new(CubicLattice::new(
            &[Axis::wrapped(SIDE), Axis::wrapped(SIDE)],
            Neighbourhood::Moore,
        )?))
    }

    /// The specification for a seed.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world, or a behaviour, returns; none for these models.
    pub fn spec(seed: u32) -> Result<WorldSpec> {
        Ok(WorldSpec {
            space: space()?,
            seed,
            kinds: vec![
                KindSpec::anchored("cell")
                    .field("soil", FieldSpec::i32(0.0))
                    .field("water", FieldSpec::f64(0.0).conserved(QUANTUM)),
                KindSpec::free("walker").field("energy", FieldSpec::f64(WALKER_ENERGY)),
            ],
            systems: vec![
                SystemSpec::synchronous("diffuse", "cell", diffuse),
                SystemSpec::sequential("wander", "walker", wander),
                SystemSpec::sequential("grow", "cell", grow).every(GROW_PERIOD),
            ],
        })
    }

    /// The world at tick 0 with its water and walkers placed.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world, or a behaviour, returns; none for these models.
    pub fn seeded(seed: u32) -> Result<World> {
        let mut world = World::new(spec(seed)?)?;
        world.write("cell", 0, "water", INITIAL_WATER)?;
        world.write("cell", SECOND_WATER_CELL, "water", SECOND_WATER_AMOUNT)?;
        for index in 0..WALKER_COUNT {
            let at = f64::from(index);
            world.spawn("walker", &SpawnInit::at([at, at]))?;
        }
        Ok(world)
    }

    /// The per-tick reads that locate a divergence: water and soil totals, the walker count and their energy.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world, or a behaviour, returns; none for these models.
    pub fn probe(world: &mut World) -> Result<Vec<f64>> {
        Ok(vec![
            world.total("cell", "water")?,
            world.total("cell", "soil")?,
            js::u64_to_f64(world.count("walker")?),
            world.total("walker", "energy")?,
        ])
    }
}

/// A generated terrain: heights from fractal noise, read purely on demand and conserved, dug by a synchronous system every fifth tick.
pub mod generated {
    use motes::cubic::{Axis, CubicLattice, Neighbourhood};
    use motes::noise::{FractalOptions, fractal_noise};
    use motes::topology::{CellId, coordinates};
    use motes::{FieldSpec, KindSpec, Pass, Result, SystemSpec, WorldSpec};
    use motes::{GeneratorSpec, Space};
    use std::sync::Arc;

    /// The side of the square torus.
    pub const SIDE: u64 = 40;
    /// The number of cells per sparse chunk.
    pub const CHUNK: u64 = 64;
    /// The seed of the terrain generator.
    pub const TERRAIN_SEED: u32 = 99;
    const NOISE_SCALE: f64 = 9.0;
    const HEIGHT_RANGE: f64 = 100.0;
    const OCTAVES: u32 = 3;
    /// The height quantum, 2^-3.
    pub const QUANTUM: f64 = 0.125;
    const MARK_CHOICES: u32 = 3;
    const DROP_THRESHOLD: f64 = 20.0;
    const DIG_AMOUNT: f64 = 0.5;
    const DIG_PERIOD: u64 = 5;

    /// The generated height of a cell: fractal noise over its centre.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world, or a behaviour, returns; none for these models.
    pub fn height(cell: CellId, space: &dyn Space, seed: u32) -> Result<f64> {
        let centre = space.centre_of(cell)?;
        let [x, y] = coordinates::<2>(&centre)?;
        Ok(fractal_noise(seed, &[x / NOISE_SCALE, y / NOISE_SCALE], FractalOptions::new(OCTAVES))?
            * HEIGHT_RANGE)
    }

    /// The ground kind with a given height generator.
    pub fn kind_with(
        generate: impl Fn(CellId, &dyn Space, u32) -> Result<f64> + Send + Sync + 'static,
    ) -> KindSpec {
        KindSpec::anchored_sparse("ground", CHUNK)
            .field(
                "height",
                FieldSpec::f64(0.0).conserved(QUANTUM).generated(GeneratorSpec::new(
                    TERRAIN_SEED,
                    CHUNK,
                    generate,
                )),
            )
            .field("mark", FieldSpec::i32(0.0))
    }

    fn dig(mote: &mut Pass<'_>) -> Result<()> {
        let mark = mote.get("mark")?;
        let added = f64::from(mote.rng().next_int(MARK_CHOICES)?);
        mote.set("mark", mark + added)?;
        let slot = mote.slot();
        let neighbours = mote.space().neighbours(slot)?;
        // A cell with no neighbours has none lower than itself.
        let lowest_found = neighbours.first().copied();
        let mut lowest = lowest_found.unwrap_or(slot);
        for cell in neighbours {
            if mote.read("ground", cell, "height")? < mote.read("ground", lowest, "height")? {
                lowest = cell;
            }
        }
        if mote.read("ground", lowest, "height")? < mote.get("height")? - DROP_THRESHOLD {
            mote.transfer("height", slot, lowest, DIG_AMOUNT)?;
        }
        Ok(())
    }

    /// The space: a torus.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world, or a behaviour, returns; none for these models.
    pub fn space() -> Result<Arc<CubicLattice>> {
        Ok(Arc::new(CubicLattice::new(
            &[Axis::wrapped(SIDE), Axis::wrapped(SIDE)],
            Neighbourhood::VonNeumann,
        )?))
    }

    /// The specification with the given systems.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world, or a behaviour, returns; none for these models.
    pub fn spec_with(systems: Vec<SystemSpec>) -> Result<WorldSpec> {
        Ok(WorldSpec { space: space()?, seed: 1, kinds: vec![kind_with(height)], systems })
    }

    /// The specification with the digging system.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world, or a behaviour, returns; none for these models.
    pub fn spec() -> Result<WorldSpec> {
        spec_with(vec![SystemSpec::synchronous("mark", "ground", dig).every(DIG_PERIOD)])
    }
}

/// Free walkers on a small torus that count the crowd in their cell, exercising the occupant index.
pub mod occupants {
    use motes::cubic::{Axis, CubicLattice, Neighbourhood};
    use motes::topology::coordinates;
    use motes::{Error, SpawnInit, World, js};
    use motes::{FieldSpec, KindSpec, Pass, Result, SystemSpec, WorldSpec};
    use std::sync::Arc;

    /// The side of the square torus.
    pub const SIDE: u64 = 5;
    const SIDE_FLOAT: f64 = 5.0;
    const WALKERS: u64 = 12;
    const STEP_CHOICES: u32 = 3;

    fn wander(mote: &mut Pass<'_>) -> Result<()> {
        let position = mote.position()?;
        let [x, y] = coordinates::<2>(&position)?;
        let step_x = f64::from(mote.rng().next_int(STEP_CHOICES)?);
        let step_y = f64::from(mote.rng().next_int(STEP_CHOICES)?);
        mote.move_to(&[
            (x + step_x - 1.0 + SIDE_FLOAT) % SIDE_FLOAT,
            (y + step_y - 1.0 + SIDE_FLOAT) % SIDE_FLOAT,
        ])?;
        let cell =
            mote.cell()?.ok_or_else(|| Error::OutOfRange("a walker left the world".to_owned()))?;
        let crowd = js::usize_to_f64(mote.occupants("walker", cell)?.len());
        mote.set("tag", mote.get("tag")? + crowd)
    }

    /// The specification with the wandering system.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world, or a behaviour, returns; none for these models.
    pub fn spec() -> Result<WorldSpec> {
        Ok(WorldSpec {
            space: Arc::new(CubicLattice::new(
                &[Axis::wrapped(SIDE), Axis::wrapped(SIDE)],
                Neighbourhood::VonNeumann,
            )?),
            seed: 4,
            kinds: vec![KindSpec::free("walker").field("tag", FieldSpec::i32(0.0))],
            systems: vec![SystemSpec::sequential("wander", "walker", wander)],
        })
    }

    /// The world at tick 0 with its walkers placed.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world, or a behaviour, returns; none for these models.
    pub fn populated() -> Result<World> {
        let mut world = World::new(spec()?)?;
        for index in 0..WALKERS {
            let position = [js::u64_to_f64(index % SIDE), js::u64_to_f64(index / SIDE)];
            world.spawn("walker", &SpawnInit::at(position))?;
        }
        Ok(world)
    }
}

/// Walkers that trample the patches they stand on, writing another kind's field from a sequential pass.
pub mod cross_writes {
    use motes::cubic::{Axis, CubicLattice, Neighbourhood};
    use motes::topology::coordinates;
    use motes::{Error, SpawnInit, World, js};
    use motes::{FieldSpec, KindSpec, Pass, Result, SystemSpec, WorldSpec};
    use std::sync::Arc;

    /// The side of the square torus.
    pub const SIDE: u64 = 4;
    const SIDE_FLOAT: f64 = 4.0;
    /// The number of walkers.
    pub const WALKERS: u64 = 6;
    const STEP_CHOICES: u32 = 3;
    const WATER_QUANTUM: f64 = 0.5;

    fn trample(mote: &mut Pass<'_>) -> Result<()> {
        let position = mote.position()?;
        let [x, y] = coordinates::<2>(&position)?;
        let step_x = f64::from(mote.rng().next_int(STEP_CHOICES)?);
        let step_y = f64::from(mote.rng().next_int(STEP_CHOICES)?);
        mote.move_to(&[
            (x + step_x - 1.0 + SIDE_FLOAT) % SIDE_FLOAT,
            (y + step_y - 1.0 + SIDE_FLOAT) % SIDE_FLOAT,
        ])?;
        let cell =
            mote.cell()?.ok_or_else(|| Error::OutOfRange("a walker left the world".to_owned()))?;
        let mud = mote.read("patch", cell, "mud")?;
        mote.write("patch", cell, "mud", mud + 1.0)
    }

    /// The specification with the given systems.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world, or a behaviour, returns; none for these models.
    pub fn spec_with(systems: Vec<SystemSpec>) -> Result<WorldSpec> {
        Ok(WorldSpec {
            space: Arc::new(CubicLattice::new(
                &[Axis::wrapped(SIDE), Axis::wrapped(SIDE)],
                Neighbourhood::VonNeumann,
            )?),
            seed: 6,
            kinds: vec![
                KindSpec::anchored("patch")
                    .field("mud", FieldSpec::i32(0.0))
                    .field("water", FieldSpec::f64(0.0).conserved(WATER_QUANTUM)),
                KindSpec::free("walker").field("life", FieldSpec::i32(1.0)),
            ],
            systems,
        })
    }

    /// The specification with the trampling system.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world, or a behaviour, returns; none for these models.
    pub fn spec() -> Result<WorldSpec> {
        spec_with(vec![SystemSpec::sequential("trample", "walker", trample)])
    }

    /// The world at tick 0 with the given systems and its walkers placed.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world, or a behaviour, returns; none for these models.
    pub fn populated_with(systems: Vec<SystemSpec>) -> Result<World> {
        let mut world = World::new(spec_with(systems)?)?;
        for index in 0..WALKERS {
            let position = [js::u64_to_f64(index % SIDE), js::u64_to_f64(index / SIDE)];
            world.spawn("walker", &SpawnInit::at(position))?;
        }
        Ok(world)
    }

    /// The world at tick 0 with the trampling system and its walkers placed.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world, or a behaviour, returns; none for these models.
    pub fn populated() -> Result<World> {
        populated_with(vec![SystemSpec::sequential("trample", "walker", trample)])
    }
}

/// Particles in a three-dimensional continuous space, wrapped on two axes and bounded on the third, that jostle one at a time and then share a conserved charge with every other particle within a radius, exercising radius queries, positions read from other motes and transfers between the motes a query returns.
pub mod radius {
    use motes::continuous::{ContinuousAxis, ContinuousSpace};
    use motes::{FieldSpec, KindSpec, Pass, Result, SpawnInit, SystemSpec, World, WorldSpec, js};
    use std::sync::Arc;

    /// The kind of every particle.
    pub const KIND: &str = "particle";
    /// The conserved field the particles share.
    pub const CHARGE: &str = "charge";
    /// The number of particles placed.
    pub const PARTICLES: u64 = 10;
    /// The radius within which particles share charge.
    pub const RADIUS: f64 = 1.75;
    /// The centre of the radius query the probe makes.
    pub const PROBE_CENTRE: [f64; 3] = [0.25, 1.5, 4.5];
    /// The extents of the axes, the second one bounded.
    const EXTENTS: [f64; 3] = [6.0, 4.0, 5.0];
    const BIN: f64 = 1.25;
    const QUANTUM: f64 = 0.0625;
    const STEP: f64 = 0.375;
    const STEP_CHOICES: u32 = 3;
    const SHARE: f64 = 0.125;
    const SEED: u32 = 11;
    const PLACEMENT_X: f64 = 0.625;
    const PLACEMENT_Y: f64 = 0.375;
    const PLACEMENT_Z: f64 = 0.5;
    const CHARGE_STEP: f64 = 2.5;

    /// The space: wrapped, bounded and wrapped axes binned into cubes of side 1.25.
    ///
    /// # Errors
    ///
    /// Never in practice: the axes and bin are valid.
    pub fn space() -> Result<Arc<ContinuousSpace>> {
        let [x, y, z] = EXTENTS;
        Ok(Arc::new(ContinuousSpace::new(
            &[ContinuousAxis::wrapped(x), ContinuousAxis::bounded(y), ContinuousAxis::wrapped(z)],
            BIN,
        )?))
    }

    /// One coordinate moved a step back, nowhere or a step on, by a draw of the world's stream; on the bounded axis a step that would leave the axis is taken the other way.
    fn step(mote: &mut Pass<'_>, value: f64, extent: Option<f64>) -> Result<f64> {
        let offset = (f64::from(mote.rng().next_int(STEP_CHOICES)?) - 1.0) * STEP;
        let moved = value + offset;
        Ok(match extent {
            Some(limit) if moved < 0.0 || moved >= limit => value - offset,
            _ => moved,
        })
    }

    fn jostle(mote: &mut Pass<'_>) -> Result<()> {
        let position = mote.position()?;
        let mut next = Vec::with_capacity(position.len());
        for (axis, &value) in position.iter().enumerate() {
            let bound = if axis == 1 { EXTENTS.get(axis).copied() } else { None };
            next.push(step(mote, value, bound)?);
        }
        mote.move_to(&next)
    }

    fn share(mote: &mut Pass<'_>) -> Result<()> {
        let slot = mote.slot();
        let position = mote.position()?;
        let near = mote.within_radius(KIND, &position, RADIUS)?;
        let own = mote.get(CHARGE)?;
        for other in near {
            if other == slot {
                continue;
            }
            let there = mote.position_of(KIND, other)?;
            // A neighbour on a higher x receives an eighth of the charge, one on a lower or equal x a sixteenth, so the flow depends on where the neighbour is.
            let share = if there.first() > position.first() { SHARE } else { SHARE / 2.0 };
            mote.transfer(CHARGE, slot, other, own * share)?;
        }
        Ok(())
    }

    /// The specification with the jostling and sharing systems.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world returns; none for these models.
    pub fn spec() -> Result<WorldSpec> {
        Ok(WorldSpec {
            space: space()?,
            seed: SEED,
            kinds: vec![KindSpec::free(KIND).field(CHARGE, FieldSpec::f64(0.0).conserved(QUANTUM))],
            systems: vec![
                SystemSpec::sequential("jostle", KIND, jostle),
                SystemSpec::synchronous("share", KIND, share),
            ],
        })
    }

    /// The world at tick 0 with its particles placed, each with its own charge.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world returns; none for these models.
    pub fn populated() -> Result<World> {
        let mut world = World::new(spec()?)?;
        for index in 0..PARTICLES {
            let at = js::u64_to_f64(index);
            let position = [at * PLACEMENT_X, (at * PLACEMENT_Y) % 4.0, at * PLACEMENT_Z];
            world.spawn(KIND, &SpawnInit::at(position).with(CHARGE, at * CHARGE_STEP))?;
        }
        Ok(world)
    }

    /// The total charge, the slots within the radius of the probe's centre, and every particle's position.
    ///
    /// # Errors
    ///
    /// Whatever reading the world returns; none for this world.
    pub fn probe(world: &mut World) -> Result<Vec<f64>> {
        let mut values = vec![world.total(KIND, CHARGE)?];
        let near = world.within_radius(KIND, &PROBE_CENTRE, RADIUS)?;
        values.push(js::usize_to_f64(near.len()));
        values.extend(near.into_iter().map(js::u64_to_f64));
        for slot in 0..PARTICLES {
            values.extend(world.position_of(KIND, slot)?);
        }
        Ok(values)
    }
}

/// The drawing world: walkers in a continuous plane, wrapped across and bounded up and down, that lower and raise their pens, change their colour and width, wander a sequential pass and drift a synchronous one across the seam, and now and then clear what they drew.
pub mod drawing {
    use motes::continuous::{ContinuousAxis, ContinuousSpace};
    use motes::topology::coordinates;
    use motes::{FieldSpec, KindSpec, Pass, Result, SpawnInit, SystemSpec, World, WorldSpec, js};
    use std::sync::Arc;

    /// The kind of every walker.
    pub const KIND: &str = "walker";
    /// A field every walker carries, so the kind has one.
    pub const TAG: &str = "tag";
    /// The number of walkers placed.
    pub const WALKERS: u64 = 5;
    /// The extent of the wrapped axis.
    const ACROSS: f64 = 5.0;
    /// The extent of the bounded axis.
    const DOWN: f64 = 4.0;
    const BIN: f64 = 1.0;
    const SEED: u32 = 13;
    const STEP: f64 = 0.75;
    const STEP_CHOICES: u32 = 3;
    /// How far the synchronous pass carries each walker across, far enough to cross the seam often.
    const DRIFT: f64 = 1.5;
    /// The pen of a walker is turned over every this many ticks, offset by its slot.
    const TOGGLE_PERIOD: u64 = 4;
    /// A walker takes a new colour every this many ticks.
    const COLOUR_PERIOD: u64 = 3;
    /// The number of palette classes the walkers draw in.
    const COLOURS: u64 = 5;
    /// A walker takes a new width every this many ticks, on the tick after a multiple.
    const WIDTH_PERIOD: u64 = 5;
    const BASE_WIDTH: f64 = 0.5;
    const WIDTH_STEP: f64 = 0.25;
    const WIDTHS: u64 = 3;
    /// The walker that clears its strokes, every this many ticks.
    const CLEARER: u64 = 1;
    const CLEAR_PERIOD: u64 = 13;
    const PLACEMENT_X: f64 = 0.875;
    const PLACEMENT_Y: f64 = 0.625;
    /// The walker whose pen is lowered and the one whose colour is set before the run, outside any pass.
    const LOWERED: u64 = 0;
    const COLOURED: u64 = 2;
    const START_COLOUR: u32 = 4;

    /// The space: wrapped across, bounded down.
    ///
    /// # Errors
    ///
    /// Never in practice: the axes and bin are valid.
    pub fn space() -> Result<Arc<ContinuousSpace>> {
        Ok(Arc::new(ContinuousSpace::new(
            &[ContinuousAxis::wrapped(ACROSS), ContinuousAxis::bounded(DOWN)],
            BIN,
        )?))
    }

    /// A whole number as a palette class.
    fn class(value: u64) -> Result<u32> {
        u32::try_from(value)
            .map_err(|_| motes::Error::InvalidArgument(format!("{value} is not a colour")))
    }

    fn wander(mote: &mut Pass<'_>) -> Result<()> {
        let (tick, slot) = (mote.tick(), mote.slot());
        if (tick + slot) % TOGGLE_PERIOD == 0 {
            if mote.pen()?.down {
                mote.pen_up()?;
            } else {
                mote.pen_down()?;
            }
        }
        if tick % COLOUR_PERIOD == 0 {
            mote.set_pen_colour(class((slot + tick) % COLOURS)?)?;
        }
        if tick % WIDTH_PERIOD == 1 {
            // Multiplied and added in two roundings, never fused, as TypeScript and Python compute it.
            let wider = WIDTH_STEP * js::u64_to_f64(slot % WIDTHS);
            mote.set_pen_width(BASE_WIDTH + wider)?;
        }
        let [x, y] = coordinates::<2>(&mote.position()?)?;
        let step_x = (f64::from(mote.rng().next_int(STEP_CHOICES)?) - 1.0) * STEP;
        let step_y = (f64::from(mote.rng().next_int(STEP_CHOICES)?) - 1.0) * STEP;
        let moved_y = y + step_y;
        // A step that would leave the bounded axis is taken the other way.
        let next_y = if (0.0..DOWN).contains(&moved_y) { moved_y } else { y - step_y };
        mote.move_to(&[x + step_x, next_y])?;
        if slot == CLEARER && tick % CLEAR_PERIOD == CLEAR_PERIOD - 1 {
            mote.clear_drawing()?;
        }
        Ok(())
    }

    fn drift(mote: &mut Pass<'_>) -> Result<()> {
        let [x, y] = coordinates::<2>(&mote.position()?)?;
        mote.move_to(&[x + DRIFT, y])
    }

    /// The specification with the wandering and drifting systems.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world returns; none for these models.
    pub fn spec() -> Result<WorldSpec> {
        Ok(WorldSpec {
            space: space()?,
            seed: SEED,
            kinds: vec![KindSpec::free(KIND).field(TAG, FieldSpec::f64(0.0))],
            systems: vec![
                SystemSpec::sequential("wander", KIND, wander),
                SystemSpec::synchronous("drift", KIND, drift),
            ],
        })
    }

    /// The world at tick 0 with its walkers placed, one pen lowered and one coloured from outside any pass.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world returns; none for these models.
    pub fn populated() -> Result<World> {
        let mut world = World::new(spec()?)?;
        for index in 0..WALKERS {
            let at = js::u64_to_f64(index);
            world.spawn(KIND, &SpawnInit::at([at * PLACEMENT_X, (at * PLACEMENT_Y) % DOWN]))?;
        }
        world.pen_down(KIND, LOWERED)?;
        world.set_pen_colour(KIND, COLOURED, START_COLOUR)?;
        Ok(world)
    }

    /// Every walker's pen, the number of strokes and each stroke drawn in the last tick computed.
    ///
    /// A pen is read as down (1 or 0), colour and width, and a stroke as its mote, tick, colour, width, start and end. The snapshots hold the whole drawing.
    ///
    /// # Errors
    ///
    /// Whatever reading the world returns; none for this world.
    pub fn probe(world: &mut World) -> Result<Vec<f64>> {
        let mut values = Vec::new();
        for slot in 0..WALKERS {
            let pen = world.pen(KIND, slot)?;
            values.extend([f64::from(u8::from(pen.down)), f64::from(pen.colour), pen.width]);
        }
        let strokes = world.strokes();
        values.push(js::usize_to_f64(strokes.len()));
        let last = world.tick().saturating_sub(1);
        for stroke in strokes.iter().filter(|stroke| stroke.tick == last) {
            values.extend([
                js::u64_to_f64(stroke.mote),
                js::u64_to_f64(stroke.tick),
                f64::from(stroke.colour),
                stroke.width,
            ]);
            values.extend(&stroke.start);
            values.extend(&stroke.end);
        }
        Ok(values)
    }
}

/// The hexagonal drawing world: walkers on a hexagonal lattice that wraps on both axes, that lower and raise their pens, change their colour, step to an adjacent hexagon in a sequential pass and drift a synchronous one along a row across the seam, so the engine splits their strokes where they cross it. It shares the drawing world's kind and walker count, so the drawing world's probe reads it.
pub mod hex_drawing {
    use super::drawing::{KIND, TAG, WALKERS};
    use motes::hex::{HexLattice, HexLatticeOptions};
    use motes::topology::coordinates;
    use motes::{
        FieldSpec, KindSpec, Pass, Result, Space, SpawnInit, SystemSpec, World, WorldSpec,
    };
    use std::sync::Arc;

    const COLUMNS: u64 = 5;
    const ROWS: u64 = 4;
    const SEED: u32 = 17;
    const HALF: f64 = 0.5;
    const ROW_SPACING: f64 = 1.5;
    /// The six steps to the centres of the adjacent hexagons, in the order a draw picks them.
    const STEP_CHOICES: u32 = 6;
    /// How many columns the synchronous pass carries each walker along its row, so it crosses the seam of q often.
    const DRIFT_COLUMNS: f64 = 2.0;
    /// The pen of a walker is turned over every this many ticks, offset by its slot.
    const TOGGLE_PERIOD: u64 = 3;
    const COLOUR_PERIOD: u64 = 4;
    const COLOURS: u64 = 5;
    /// The walker whose pen is lowered before the run, outside any pass.
    const LOWERED: u64 = 1;

    /// The space: five columns and four rows, both wrapped.
    ///
    /// # Errors
    ///
    /// Never in practice: the shape is valid.
    pub fn space() -> Result<Arc<HexLattice>> {
        Ok(Arc::new(HexLattice::new(HexLatticeOptions {
            columns: COLUMNS,
            rows: ROWS,
            wrap_q: true,
            wrap_r: true,
        })?))
    }

    /// The step in the plane to the centre of the adjacent hexagon a draw picks: along the row either way, or to a row above or below.
    fn step(choice: u32) -> [f64; 2] {
        let across = 3.0_f64.sqrt();
        let half_across = across * HALF;
        match choice {
            0 => [across, 0.0],
            1 => [-across, 0.0],
            2 => [half_across, ROW_SPACING],
            3 => [-half_across, -ROW_SPACING],
            4 => [half_across, -ROW_SPACING],
            _ => [-half_across, ROW_SPACING],
        }
    }

    /// A whole number as a palette class.
    fn class(value: u64) -> Result<u32> {
        u32::try_from(value)
            .map_err(|_| motes::Error::InvalidArgument(format!("{value} is not a colour")))
    }

    fn wander(mote: &mut Pass<'_>) -> Result<()> {
        let (tick, slot) = (mote.tick(), mote.slot());
        if (tick + slot) % TOGGLE_PERIOD == 0 {
            if mote.pen()?.down {
                mote.pen_up()?;
            } else {
                mote.pen_down()?;
            }
        }
        if tick % COLOUR_PERIOD == 0 {
            mote.set_pen_colour(class((slot + tick) % COLOURS)?)?;
        }
        let [x, y] = coordinates::<2>(&mote.position()?)?;
        let [step_x, step_y] = step(mote.rng().next_int(STEP_CHOICES)?);
        mote.move_to(&[x + step_x, y + step_y])
    }

    fn drift(mote: &mut Pass<'_>) -> Result<()> {
        let [x, y] = coordinates::<2>(&mote.position()?)?;
        // Multiplied and added in two roundings, never fused, as TypeScript and Python compute it.
        let drift = DRIFT_COLUMNS * 3.0_f64.sqrt();
        mote.move_to(&[x + drift, y])
    }

    /// The specification with the wandering and drifting systems.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world returns; none for these models.
    pub fn spec() -> Result<WorldSpec> {
        Ok(WorldSpec {
            space: space()?,
            seed: SEED,
            kinds: vec![KindSpec::free(KIND).field(TAG, FieldSpec::f64(0.0))],
            systems: vec![
                SystemSpec::sequential("wander", KIND, wander),
                SystemSpec::synchronous("drift", KIND, drift),
            ],
        })
    }

    /// The world at tick 0 with a walker at the centre of each of the first cells along the diagonal and one pen lowered.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world returns; none for these models.
    pub fn populated() -> Result<World> {
        let space = space()?;
        let mut world = World::new(spec()?)?;
        for index in 0..WALKERS {
            let cell = (index * (COLUMNS + 1)) % (COLUMNS * ROWS);
            world.spawn(KIND, &SpawnInit::at(space.centre_of(cell)?))?;
        }
        world.pen_down(KIND, LOWERED)?;
        Ok(world)
    }
}

/// One space of each kind that has no plain set of axes to try every shape of: a small-world network, a topopolis and an orbital system. The `spaces` section of the golden manifest records them and the drawing worlds place walkers in them.
pub mod sample_spaces {
    use motes::network::NetworkSpace;
    use motes::orbital::{OrbitalBodyKind, OrbitalBodySpec, OrbitalSystemSpace};
    use motes::topopolis::{DEFAULT_SECONDS_PER_TICK, TopopolisSpace, TopopolisSpec};
    use motes::{Result, Rng};

    /// A small-world network on a ring in the plane.
    ///
    /// # Errors
    ///
    /// Never in practice: the shape is valid.
    pub fn network() -> Result<NetworkSpace> {
        NetworkSpace::small_world(16, 2, 0.25, &mut Rng::new(77))
    }

    /// A topopolis of one axial cell and one shell a segment.
    ///
    /// # Errors
    ///
    /// Never in practice: the shape is valid.
    pub fn topopolis() -> Result<TopopolisSpace> {
        TopopolisSpace::new(TopopolisSpec {
            strands: 3,
            twists: 2,
            segments: 12,
            segment_length_miles: 560.0,
            tube_radius_miles: 56.0,
            orbit_radius_au: 1.9,
            braid_radius_au: 0.04,
            axial_cells: 1,
            circumferential_cells: 4,
            radial_shells: 1,
        })
    }

    /// A star with a planet, two topopolis sectors and a space dock.
    ///
    /// # Errors
    ///
    /// Never in practice: the bodies are valid.
    pub fn orbital_system() -> Result<OrbitalSystemSpace> {
        OrbitalSystemSpace::new(
            "Eta Leporis",
            vec![
                OrbitalBodySpec {
                    name: "Eta Leporis".to_owned(),
                    body_kind: OrbitalBodyKind::Star,
                    semi_major_au: 0.0,
                    initial_angle_rad: 0.0,
                    angular_velocity_rad_per_tick: 0.0,
                    z_au: 0.0,
                },
                OrbitalBodySpec {
                    name: "Quin".to_owned(),
                    body_kind: OrbitalBodyKind::RockyDead,
                    semi_major_au: 1.4,
                    initial_angle_rad: 0.25,
                    angular_velocity_rad_per_tick: 0.005,
                    z_au: 0.0,
                },
                OrbitalBodySpec {
                    name: "Sector 0".to_owned(),
                    body_kind: OrbitalBodyKind::TopopolisSector,
                    semi_major_au: 1.9,
                    initial_angle_rad: 0.0,
                    angular_velocity_rad_per_tick: 0.002,
                    z_au: 0.02,
                },
                OrbitalBodySpec {
                    name: "Sector 1".to_owned(),
                    body_kind: OrbitalBodyKind::TopopolisSector,
                    semi_major_au: 1.9,
                    initial_angle_rad: 2.0,
                    angular_velocity_rad_per_tick: 0.002,
                    z_au: -0.02,
                },
                OrbitalBodySpec {
                    name: "Dock 0".to_owned(),
                    body_kind: OrbitalBodyKind::SpaceDock,
                    semi_major_au: 1.9,
                    initial_angle_rad: 1.0,
                    angular_velocity_rad_per_tick: 0.002,
                    z_au: 0.0,
                },
            ],
            DEFAULT_SECONDS_PER_TICK,
        )
    }
}

/// The drawing worlds of the spaces a point moves through by cell rather than by coordinates: walkers that lower and raise their pens, change their colour, step to a neighbouring cell's centre in a sequential pass and in a synchronous one, and clear what they drew. They share the drawing world's kind and walker count, so the drawing world's probe reads them.
pub mod cell_drawing {
    use super::drawing::{KIND, TAG, WALKERS};
    use super::sample_spaces;
    use motes::cubic::{Axis, CubicLattice, Neighbourhood};
    use motes::geodesic::GeodesicSphere;
    use motes::topology::CellId;
    use motes::{
        Error, FieldSpec, KindSpec, Pass, Result, Space, SpawnInit, SystemSpec, World, WorldSpec,
        js,
    };
    use std::sync::Arc;

    const SEED: u32 = 19;
    /// How many cells apart the walkers are placed, folded into the space.
    const PLACEMENT_STRIDE: u64 = 7;
    /// The pen of a walker is turned over every this many ticks, offset by its slot.
    const TOGGLE_PERIOD: u64 = 3;
    const COLOUR_PERIOD: u64 = 4;
    const COLOURS: u64 = 5;
    /// Each walker clears its strokes every this many ticks, offset by its slot.
    const CLEAR_PERIOD: u64 = 11;
    /// The walker whose pen is lowered before the run, outside any pass.
    const LOWERED: u64 = 1;

    /// A whole number as a palette class.
    fn class(value: u64) -> Result<u32> {
        u32::try_from(value).map_err(|_| Error::InvalidArgument(format!("{value} is not a colour")))
    }

    /// The neighbours of the cell a walker stands in, in ascending order.
    fn neighbours(space: &dyn Space, mote: &Pass<'_>) -> Result<Vec<CellId>> {
        let cell = space.cell_containing(&mote.position()?)?.ok_or_else(|| {
            Error::InvalidArgument("a walker stands outside every cell".to_owned())
        })?;
        let cells = space.neighbours(cell)?;
        if cells.is_empty() {
            return Err(Error::InvalidArgument(format!("cell {cell} has no neighbour")));
        }
        Ok(cells)
    }

    /// Moves a walker to the centre of one of the cells, by its place in the list.
    fn step_to(
        space: &dyn Space,
        mote: &mut Pass<'_>,
        cells: &[CellId],
        choice: usize,
    ) -> Result<()> {
        let cell = cells.get(choice).ok_or_else(|| {
            Error::InvalidArgument(format!("there is no neighbour at place {choice}"))
        })?;
        mote.move_to(&space.centre_of(*cell)?)
    }

    fn wander(space: &dyn Space, mote: &mut Pass<'_>) -> Result<()> {
        let (tick, slot) = (mote.tick(), mote.slot());
        if (tick + slot) % CLEAR_PERIOD == CLEAR_PERIOD - 1 {
            mote.clear_drawing()?;
        }
        if (tick + slot) % TOGGLE_PERIOD == 0 {
            if mote.pen()?.down {
                mote.pen_up()?;
            } else {
                mote.pen_down()?;
            }
        }
        if tick % COLOUR_PERIOD == 0 {
            mote.set_pen_colour(class((slot + tick) % COLOURS)?)?;
        }
        let cells = neighbours(space, mote)?;
        let count = u32::try_from(cells.len())
            .map_err(|_| Error::InvalidArgument("a cell has too many neighbours".to_owned()))?;
        let choice = js::cell_to_usize(u64::from(mote.rng().next_int(count)?))?;
        step_to(space, mote, &cells, choice)
    }

    fn follow(space: &dyn Space, mote: &mut Pass<'_>) -> Result<()> {
        let cells = neighbours(space, mote)?;
        let choice = js::cell_to_usize(mote.slot())? % cells.len();
        step_to(space, mote, &cells, choice)
    }

    /// The world of a space at tick 0, with its walkers at the centres of cells a stride apart and one pen lowered.
    fn populated(space: impl Space + 'static) -> Result<World> {
        let space: Arc<dyn Space> = Arc::new(space);
        let (wandered, followed) = (Arc::clone(&space), Arc::clone(&space));
        let mut world = World::new(WorldSpec {
            space: Arc::clone(&space),
            seed: SEED,
            kinds: vec![KindSpec::free(KIND).field(TAG, FieldSpec::f64(0.0))],
            systems: vec![
                SystemSpec::sequential("wander", KIND, move |mote: &mut Pass<'_>| {
                    wander(&*wandered, mote)
                }),
                SystemSpec::synchronous("follow", KIND, move |mote: &mut Pass<'_>| {
                    follow(&*followed, mote)
                }),
            ],
        })?;
        for index in 0..WALKERS {
            let cell = (index * PLACEMENT_STRIDE) % space.cell_count();
            world.spawn(KIND, &SpawnInit::at(space.centre_of(cell)?))?;
        }
        world.pen_down(KIND, LOWERED)?;
        Ok(world)
    }

    /// The world on a cubic lattice that wraps on one axis, so the engine splits the strokes that cross its seam.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world returns; none for this space.
    pub fn cubic() -> Result<World> {
        populated(CubicLattice::new(&[Axis::wrapped(4), Axis::bounded(3)], Neighbourhood::Moore)?)
    }

    /// The world on a geodesic sphere.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world returns; none for this space.
    pub fn geodesic() -> Result<World> {
        populated(GeodesicSphere::new(2)?)
    }

    /// The world on the sample network.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world returns; none for this space.
    pub fn network() -> Result<World> {
        populated(sample_spaces::network()?)
    }

    /// The world on the sample topopolis.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world returns; none for this space.
    pub fn topopolis() -> Result<World> {
        populated(sample_spaces::topopolis()?)
    }

    /// The world on the sample orbital system.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world returns; none for this space.
    pub fn orbital_system() -> Result<World> {
        populated(sample_spaces::orbital_system()?)
    }
}
