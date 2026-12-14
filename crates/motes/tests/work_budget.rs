//! The work budget of a tick: the engine counts the motes its systems visit, a tick that visits exactly the budget runs and one that visits a mote more is refused with the message the other languages use.

use motes::cubic::{Axis, CubicLattice, Neighbourhood};
use motes::{Error, KindSpec, Result, SystemSpec, TICK_WORK_BUDGET, World, WorldSpec};
use std::sync::Arc;

/// The cells on a side of the world whose visits reach the budget: 256 by 256 cells visited by 256 systems is the budget exactly.
const SIDE: usize = 256;
const SYSTEMS: usize = 256;

/// The budget the member table of the model API lists, which TypeScript and Python read too.
fn tabled_budget() -> Result<u64> {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../test/fixtures/model-api-members.json");
    let text = std::fs::read_to_string(path).map_err(|error| Error::Range(error.to_string()))?;
    let table: serde_json::Value =
        serde_json::from_str(&text).map_err(|error| Error::Range(error.to_string()))?;
    table
        .get("constants")
        .and_then(|constants| constants.get("module.TICK_WORK_BUDGET"))
        .and_then(serde_json::Value::as_u64)
        .ok_or_else(|| Error::Range("the table has no TICK_WORK_BUDGET".to_owned()))
}

/// A world of `SIDE` by `SIDE` anchored cells visited by `systems` systems that do nothing.
fn world_of(systems: usize) -> Result<World> {
    let axes = [Axis::wrapped(SIDE), Axis::wrapped(SIDE)];
    let space = Arc::new(CubicLattice::new(&axes, Neighbourhood::Moore)?);
    let systems = (0..systems)
        .map(|index| SystemSpec::synchronous(format!("visit{index}"), "cell", |_mote| Ok(())))
        .collect();
    World::new(WorldSpec { space, seed: 1, kinds: vec![KindSpec::anchored("cell")], systems })
}

#[test]
fn the_budget_is_the_one_the_member_table_lists() -> Result<()> {
    assert_eq!(TICK_WORK_BUDGET, tabled_budget()?);
    Ok(())
}

#[test]
fn a_tick_that_visits_exactly_the_budget_runs_and_each_tick_counts_afresh() -> Result<()> {
    let visits =
        u64::try_from(SIDE * SIDE * SYSTEMS).map_err(|_| Error::Range("size".to_owned()))?;
    assert_eq!(visits, TICK_WORK_BUDGET);
    let mut world = world_of(SYSTEMS)?;
    world.run(2)?;
    assert_eq!(world.tick(), 2);
    Ok(())
}

#[test]
fn a_tick_that_visits_one_system_more_is_refused_with_the_budgets_message() -> Result<()> {
    let mut world = world_of(SYSTEMS + 1)?;
    let refused = world.step();
    assert_eq!(refused, Err(Error::WorkBudget { budget: TICK_WORK_BUDGET }));
    assert_eq!(
        refused.map_err(|error| error.to_string()),
        Err(format!("a tick ran past its work budget of {TICK_WORK_BUDGET} steps"))
    );
    Ok(())
}
