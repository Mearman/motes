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
            kinds: vec![
                KindSpec::free(KIND).field(CHARGE, FieldSpec::f64(0.0).conserved(QUANTUM)),
            ],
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
