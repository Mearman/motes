use super::*;
use crate::model::instantiate;
use crate::model::testing::{
    TestResult, deterministic_and_seed_sensitive, first, last, measure, resumes_identically, series,
};
use std::collections::BTreeSet;

const SEEDS: [u32; 6] = [1, 2, 3, 4, 5, 6];

#[test]
fn the_gini_coefficient_rises_from_an_equal_start() -> TestResult {
    // Measured: from 0 the coefficient is between 0.32 and 0.40 after 60 ticks on these seeds.
    let model = sugarscape()?;
    for seed in SEEDS {
        let gini = series(&model, &Values::new(), seed, 60, "gini")?;
        assert_eq!(gini.first().copied(), Some(0.0), "seed {seed}");
        let end = last(&gini, "the coefficient")?;
        assert!(end > 0.25, "seed {seed}: {end}");
    }
    Ok(())
}

#[test]
fn some_agents_starve_and_the_survivors_grow_richer() -> TestResult {
    let model = sugarscape()?;
    for seed in SEEDS {
        let population = series(&model, &Values::new(), seed, 100, "population")?;
        assert!(population.last() < population.first(), "seed {seed}");
        assert!(last(&population, "the population")? > 0.0, "seed {seed}");
        let wealth = series(&model, &Values::new(), seed, 100, "mean_wealth")?;
        assert!(last(&wealth, "the wealth")? > first(&wealth, "the wealth")?, "seed {seed}");
    }
    Ok(())
}

/// The wealth of every living agent.
fn held(instance: &ModelInstance) -> Result<Vec<f64>> {
    let cells = instance.space.cell_count();
    wealths(instance.world()?, cells)
}

#[test]
fn no_agent_ever_holds_negative_or_no_wealth() -> TestResult {
    let model = sugarscape()?;
    for seed in SEEDS {
        let mut instance = instantiate(&model, &Values::new(), seed)?;
        for _ in 0..100 {
            instance.step()?;
            assert!(held(&instance)?.iter().all(|&wealth| wealth > 0.0), "seed {seed}");
        }
    }
    Ok(())
}

/// The sugar burned in a tick by every living agent.
fn burn(instance: &ModelInstance) -> Result<f64> {
    let cells = instance.space.cell_count();
    let world = instance.world()?;
    let mut burned = 0.0;
    for cell in 0..cells {
        for slot in world.occupants(AGENT, cell)? {
            burned += world.read(AGENT, slot, METABOLISM)?;
        }
    }
    Ok(burned)
}

#[test]
fn without_growback_sugar_on_the_patches_plus_wealth_falls_by_exactly_the_metabolism() -> TestResult
{
    // Everything is a whole number, so the accounting is exact: no agent can starve in this run on 1000 sugar.
    let values = Values::new().with("growback", 0.0).with("initial_wealth", WEALTH_MAX);
    for seed in SEEDS {
        let mut instance = instantiate(&sugarscape()?, &values, seed)?;
        let total = |instance: &mut ModelInstance| -> Result<f64> {
            Ok(measure(instance, "sugar")? + held(instance)?.iter().sum::<f64>())
        };
        for tick in 0..20 {
            let before = total(&mut instance)?;
            let burned = burn(&instance)?;
            instance.step()?;
            assert_eq!(total(&mut instance)?, before - burned, "seed {seed} tick {tick}");
        }
    }
    Ok(())
}

#[test]
fn patches_regrow_to_their_capacity_and_no_further() -> TestResult {
    let values = Values::new().with("initial_agents", 0.0).with("growback", 1.0);
    let mut instance = instantiate(&sugarscape()?, &values, 2)?;
    let cells = instance.space.cell_count();
    for cell in 0..cells {
        instance.world_mut()?.write(PATCH, cell, SUGAR, 0.0)?;
    }
    for tick in 1..=6 {
        instance.step()?;
        for cell in 0..cells {
            let capacity = instance.world()?.read(PATCH, cell, CAPACITY)?;
            let sugar = instance.world()?.read(PATCH, cell, SUGAR)?;
            assert_eq!(sugar, js::min(capacity, js::usize_to_f64(tick)), "cell {cell} tick {tick}");
        }
    }
    Ok(())
}

#[test]
fn the_landscape_has_every_level_of_capacity_and_comes_from_the_seed() -> TestResult {
    let values = Values::new().with("initial_agents", 0.0);
    let mut levels = BTreeSet::new();
    let first = instantiate(&sugarscape()?, &values, 1)?;
    let second = instantiate(&sugarscape()?, &values, 2)?;
    let mut differs = false;
    for cell in 0..first.space.cell_count() {
        let capacity = first.world()?.read(PATCH, cell, CAPACITY)?;
        levels.insert(js::to_uint8(capacity));
        differs |= !js::equal(capacity, second.world()?.read(PATCH, cell, CAPACITY)?);
    }
    assert_eq!(levels, BTreeSet::from([0, 1, 2, 3, 4]));
    assert!(differs, "two seeds gave one landscape");
    Ok(())
}

#[test]
fn a_restored_world_regenerates_the_landscape_from_its_seed() -> TestResult {
    let model = sugarscape()?;
    let mut instance = instantiate(&model, &Values::new(), 3)?;
    instance.run(25)?;
    let bytes = instance.serialise()?;
    let values = crate::model::resolve_values(&model, &Values::new())?;
    let restored = World::restore(sugarscape_spec(&values, 3)?, &bytes)?;
    for cell in 0..instance.space.cell_count() {
        assert_eq!(
            restored.read(PATCH, cell, CAPACITY)?,
            instance.world()?.read(PATCH, cell, CAPACITY)?,
            "cell {cell}"
        );
    }
    Ok(())
}

#[test]
fn an_agent_moves_to_the_richest_visible_free_patch_and_the_nearest_of_equals() -> TestResult {
    let values = Values::new().with("size", 16.0).with("initial_agents", 0.0).with("growback", 0.0);
    let mut instance = instantiate(&sugarscape()?, &values, 1)?;
    let cells = instance.space.cell_count();
    for cell in 0..cells {
        instance.world_mut()?.write(PATCH, cell, SUGAR, 0.0)?;
        instance.world_mut()?.write(PATCH, cell, CAPACITY, 4.0)?;
    }
    let cell_at = |x: u64, y: u64| x + y * 16;
    // The agent stands at (5, 5) with vision 3: a poor patch next door, the richest ones three away and six away (out of sight), and an equally rich one two away that wins as the nearest.
    for (x, y, sugar) in [(6, 5, 3.0), (5, 8, 4.0), (5, 11, 4.0), (7, 5, 4.0)] {
        instance.world_mut()?.write(PATCH, cell_at(x, y), SUGAR, sugar)?;
    }
    let position = instance.space.centre_of(cell_at(5, 5))?;
    instance.world_mut()?.spawn(
        AGENT,
        &SpawnInit::at(position).with(WEALTH, 10.0).with(METABOLISM, 1.0).with(VISION, 3.0),
    )?;
    instance.step()?;
    assert_eq!(instance.world()?.occupants(AGENT, cell_at(7, 5))?.len(), 1);
    assert_eq!(instance.world()?.read(PATCH, cell_at(7, 5), SUGAR)?, 0.0);
    assert_eq!(instance.world()?.total(AGENT, WEALTH)?, 10.0 + 4.0 - 1.0);
    Ok(())
}

/// A world with no sugar anywhere and every capacity 4, so only what a test writes is there to find.
fn bare(seed: u32) -> Result<ModelInstance> {
    let values = Values::new().with("size", 16.0).with("initial_agents", 0.0).with("growback", 0.0);
    let mut instance = instantiate(&sugarscape()?, &values, seed)?;
    for cell in 0..instance.space.cell_count() {
        instance.world_mut()?.write(PATCH, cell, SUGAR, 0.0)?;
        instance.world_mut()?.write(PATCH, cell, CAPACITY, 4.0)?;
    }
    Ok(instance)
}

#[test]
fn an_agent_never_moves_onto_a_patch_another_agent_stands_on() -> TestResult {
    // Agent A at (5, 5) sees all the sugar there is on the patch under agent B at (6, 5), and B's best patch is its own. Whichever acts first, they must never end on one patch; with occupancy ignored A takes the patch whenever it acts before B, which over these seeds is about half the time.
    for seed in 1..=12 {
        let mut instance = bare(seed)?;
        instance.world_mut()?.write(PATCH, 6 + 5 * 16, SUGAR, 4.0)?;
        for x in [5_u64, 6] {
            let position = instance.space.centre_of(x + 5 * 16)?;
            instance.world_mut()?.spawn(
                AGENT,
                &SpawnInit::at(position).with(WEALTH, 10.0).with(METABOLISM, 1.0).with(VISION, 1.0),
            )?;
        }
        instance.step()?;
        for cell in 0..instance.space.cell_count() {
            assert!(
                instance.world()?.occupants(AGENT, cell)?.len() <= 1,
                "seed {seed} cell {cell}"
            );
        }
    }
    Ok(())
}

#[test]
fn an_agent_with_no_wealth_left_dies() -> TestResult {
    let mut instance = bare(1)?;
    let position = instance.space.centre_of(0)?;
    instance.world_mut()?.spawn(
        AGENT,
        &SpawnInit::at(position).with(WEALTH, 1.0).with(METABOLISM, 1.0).with(VISION, 1.0),
    )?;
    instance.step()?;
    assert_eq!(instance.world()?.count(AGENT)?, 0);
    Ok(())
}

#[test]
fn it_is_deterministic_for_a_seed_and_varies_across_seeds() -> TestResult {
    assert_eq!(deterministic_and_seed_sensitive(&sugarscape()?, &Values::new(), 40)?, (true, true));
    Ok(())
}

#[test]
fn it_resumes_from_a_snapshot_to_the_uninterrupted_run() -> TestResult {
    let values = Values::new().with("size", 16.0).with("initial_agents", 40.0);
    assert!(resumes_identically(&sugarscape()?, sugarscape_spec, &values, 4, 80, 30)?);
    Ok(())
}

/// Values inside the declared ranges at which agents crowd the landscape, so some agent sees no patch free of others: the least size with the default agents, the most agents on the default size, and both at once.
fn crowded() -> [Values; 3] {
    [
        Values::new().with("size", SIZE_MIN),
        Values::new().with("initial_agents", AGENTS_MAX),
        Values::new().with("size", SIZE_MIN).with("initial_agents", AGENTS_MAX),
    ]
}

/// Ticks a crowded run is stepped: enough for the agents that stayed to act again, and few enough that the most agents in debug builds stay cheap.
const CROWDED_TICKS: u64 = 4;

#[test]
fn an_agent_that_sees_no_unoccupied_patch_stays_where_it_is_and_still_harvests_and_eats()
-> TestResult {
    // Two agents share (5, 5) and one stands on each of its four neighbours, all with vision 1, so the two sharing see no patch without another agent on it. The four neighbours see their own patches free and, with no sugar anywhere else, stay on them. One of the two takes the 3 sugar on their patch and the other finds none.
    let centre = 5 + 5 * 16;
    let sites = [centre, centre, 4 + 5 * 16, 6 + 5 * 16, 5 + 4 * 16, 5 + 6 * 16];
    for seed in 1..=6 {
        let mut instance = bare(seed)?;
        instance.world_mut()?.write(PATCH, centre, SUGAR, 3.0)?;
        for cell in sites {
            let position = instance.space.centre_of(cell)?;
            instance.world_mut()?.spawn(
                AGENT,
                &SpawnInit::at(position).with(WEALTH, 10.0).with(METABOLISM, 1.0).with(VISION, 1.0),
            )?;
        }
        instance.step()?;
        assert_eq!(instance.world()?.occupants(AGENT, centre)?.len(), 2, "seed {seed}");
        for cell in &sites[2..] {
            assert_eq!(instance.world()?.occupants(AGENT, *cell)?.len(), 1, "seed {seed}");
        }
        assert_eq!(instance.world()?.read(PATCH, centre, SUGAR)?, 0.0, "seed {seed}");
        let mut wealth: Vec<f64> = instance
            .world()?
            .occupants(AGENT, centre)?
            .iter()
            .map(|&slot| instance.world()?.read(AGENT, slot, WEALTH))
            .collect::<Result<_>>()?;
        wealth.sort_by(f64::total_cmp);
        assert_eq!(wealth, [9.0, 12.0], "seed {seed}");
        // Six agents of 10 each, the 3 sugar harvested, less a metabolism of 1 each.
        assert_eq!(instance.world()?.total(AGENT, WEALTH)?, 57.0, "seed {seed}");
    }
    Ok(())
}

#[test]
fn a_crowded_landscape_runs_and_keeps_its_accounts_exact() -> TestResult {
    for crowding in crowded() {
        // No growback and the most wealth, so no agent starves and every unit of sugar is either on a patch, held or burned.
        let values = crowding.with("growback", 0.0).with("initial_wealth", WEALTH_MAX);
        for seed in [1, 2] {
            let mut instance = instantiate(&sugarscape()?, &values, seed)?;
            for tick in 0..CROWDED_TICKS {
                let before =
                    measure(&mut instance, "sugar")? + held(&instance)?.iter().sum::<f64>();
                let burned = burn(&instance)?;
                instance.step()?;
                let after = measure(&mut instance, "sugar")? + held(&instance)?.iter().sum::<f64>();
                assert_eq!(after, before - burned, "{values:?} seed {seed} tick {tick}");
            }
        }
    }
    Ok(())
}

#[test]
fn a_crowded_landscape_is_deterministic_and_resumes_from_a_snapshot() -> TestResult {
    for values in crowded() {
        assert_eq!(
            deterministic_and_seed_sensitive(&sugarscape()?, &values, CROWDED_TICKS)?,
            (true, true),
            "{values:?}"
        );
        assert!(
            resumes_identically(&sugarscape()?, sugarscape_spec, &values, 4, CROWDED_TICKS, 2)?,
            "{values:?}"
        );
    }
    Ok(())
}
