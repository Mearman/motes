//! The worlds the tests, the conformance check and the golden files share: the same models as the reference engine's unit tests, written as Rust behaviours.

/// The rich world: a synchronous conserved diffusion on anchored cells, a sequential system of free walkers that move, breed and die, and a slower system on another period.
pub mod rich {
    use motes::cubic::{Axis, CubicLattice, Neighbourhood};
    use motes::topology::coordinates;
    use motes::{FieldSpec, KindSpec, Pass, Result, SystemSpec, WorldSpec};
    use motes::{SpawnInit, World, js};
    use std::sync::Arc;

    /// The side of the square torus.
    pub const SIDE: usize = 8;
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
    const SECOND_WATER_CELL: usize = 27;
    const SECOND_WATER_AMOUNT: f64 = 50.5;
    const WALKER_COUNT: u32 = 5;
    const WALKER_ENERGY: f64 = 4.0;

    fn diffuse(mote: &mut Pass<'_>) -> Result<()> {
        let amount = mote.get("water")? / DIFFUSION_SHARE;
        let slot = mote.slot();
        let neighbours = mote.space().neighbours(slot).to_vec();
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
            js::usize_to_f64(world.count("walker")?),
            world.total("walker", "energy")?,
        ])
    }
}

/// A generated terrain: heights from fractal noise, realised lazily by chunk and conserved, dug by a synchronous system every fifth tick.
pub mod generated {
    use motes::cubic::{Axis, CubicLattice, Neighbourhood};
    use motes::noise::{FractalOptions, fractal_noise};
    use motes::topology::coordinates;
    use motes::{FieldSpec, KindSpec, Pass, Result, SystemSpec, WorldSpec};
    use motes::{GeneratorSpec, Space};
    use std::sync::Arc;

    /// The side of the square torus.
    pub const SIDE: usize = 40;
    /// The number of cells realised together.
    pub const CHUNK: usize = 64;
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
    pub fn height(cell: usize, space: &dyn Space, seed: u32) -> Result<f64> {
        let centre = space.centre_of(cell)?;
        let [x, y] = coordinates::<2>(&centre)?;
        Ok(fractal_noise(seed, &[x / NOISE_SCALE, y / NOISE_SCALE], FractalOptions::new(OCTAVES))?
            * HEIGHT_RANGE)
    }

    /// The ground kind with a given height generator.
    ///
    /// # Errors
    ///
    /// Whatever building the space or the world, or a behaviour, returns; none for these models.
    pub fn kind_with(
        generate: impl Fn(usize, &dyn Space, u32) -> Result<f64> + Send + Sync + 'static,
    ) -> KindSpec {
        KindSpec::anchored("ground")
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
        let neighbours = mote.space().neighbours(slot).to_vec();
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
    pub const SIDE: usize = 5;
    const SIDE_FLOAT: f64 = 5.0;
    const WALKERS: usize = 12;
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
            let position = [js::usize_to_f64(index % SIDE), js::usize_to_f64(index / SIDE)];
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
    pub const SIDE: usize = 4;
    const SIDE_FLOAT: f64 = 4.0;
    /// The number of walkers.
    pub const WALKERS: usize = 6;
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
            let position = [js::usize_to_f64(index % SIDE), js::usize_to_f64(index / SIDE)];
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
