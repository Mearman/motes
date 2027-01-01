//! The work a tick of a shipped model costs stays bounded however long the model has run: the motes its systems visit in a late window of ticks are no more than a margin above those of an earlier window of the same length, so the cost of a run grows with its ticks and no faster.

use motes::Result;
use motes::model::{ModelInstance, instantiate, models};
use motes::search::parameter::Values;

/// The ticks of one window.
const WINDOW: u64 = 40;
fn visits(instance: &ModelInstance) -> Result<u64> {
    (0..instance.tier_count()).map(|tier| Ok(instance.tier(tier)?.visits())).sum()
}

/// The visits of the next `ticks` ticks.
fn window(instance: &mut ModelInstance, ticks: u64) -> Result<u64> {
    let before = visits(instance)?;
    instance.run(ticks)?;
    Ok(visits(instance)? - before)
}

#[test]
fn the_work_of_a_tick_does_not_grow_with_the_ticks_already_run() -> Result<()> {
    let mut grown = Vec::new();
    for model in &models()? {
        let mut instance = instantiate(model, &Values::new(), 1)?;
        // The earlier window starts at the horizon the model declares for its stored results, by which a population that fills its space has done most of its growing.
        let horizon = model.baseline_ticks.max(WINDOW);
        window(&mut instance, horizon)?;
        let early = window(&mut instance, WINDOW)?;
        // The later window starts at three horizons, so work that grows in proportion to the ticks run is more than twice the earlier window's whatever the horizon.
        window(&mut instance, horizon * 2 - WINDOW)?;
        let late = window(&mut instance, WINDOW)?;
        println!("{} early {early} late {late}", model.id);
        // A later window may visit half as many again as an earlier one: what a population still grows by after the model's horizon.
        if late * 2 > early * 3 {
            grown.push(format!("{}: {early} visits, then {late}", model.id));
        }
    }
    assert!(grown.is_empty(), "work per tick grows with the ticks run: {grown:#?}");
    Ok(())
}
