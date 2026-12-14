use super::*;
use crate::model::instantiate;
use crate::model::testing::{
    TestResult, deterministic_and_seed_sensitive, first, last, measure, resumes_identically, series,
};

const SEEDS: [u32; 8] = [1, 2, 3, 4, 5, 6, 7, 8];

/// The group on every cell.
fn groups_of(world: &World, cells: CellId) -> Result<Vec<f64>> {
    (0..cells).map(|cell| world.read(CELL, cell, GROUP)).collect()
}

/// How many cells hold each group, as (vacant, first, second).
fn census(world: &World, cells: CellId) -> Result<(usize, usize, usize)> {
    let mut found = (0, 0, 0);
    for group in groups_of(world, cells)? {
        match js::to_uint8(group) {
            0 => found.0 += 1,
            1 => found.1 += 1,
            _ => found.2 += 1,
        }
    }
    Ok(found)
}

#[test]
fn the_segregation_index_rises_from_a_random_start_over_seeds() -> TestResult {
    // Measured over these seeds: the index starts between 0.49 and 0.52 and is 0.74 to 0.78 after 30 ticks; the bound asks for a rise of 0.15, about half the smallest.
    let model = segregation()?;
    for seed in SEEDS {
        let index = series(&model, &Values::new(), seed, 30, "segregation")?;
        let (start, end) = (first(&index, "the index")?, last(&index, "the index")?);
        assert!((start - 0.5).abs() < 0.05, "seed {seed}: random start {start}");
        assert!(end > start + 0.15, "seed {seed}: {start} to {end}");
    }
    Ok(())
}

#[test]
fn a_stricter_tolerance_segregates_further() -> TestResult {
    // Measured after 60 ticks over these seeds: 0.56 to 0.60 at a tolerance of 0.25 and 0.84 to 0.88 at 0.5, so the bound of 0.05 on the means is far inside the gap.
    let model = segregation()?;
    let mut means = Vec::new();
    for tolerance in [0.25, 0.5] {
        let mut total = 0.0;
        for seed in SEEDS {
            let values = Values::new().with("tolerance", tolerance);
            total += last(&series(&model, &values, seed, 60, "segregation")?, "the index")?;
        }
        means.push(total / js::usize_to_f64(SEEDS.len()));
    }
    let [strict, strictest] = means.as_slice() else {
        return Err("two tolerances were measured".into());
    };
    assert!(*strictest > strict + 0.05, "{means:?}");
    Ok(())
}

#[test]
fn the_unhappy_agents_are_all_housed_in_the_end() -> TestResult {
    let model = segregation()?;
    for seed in SEEDS {
        let unhappy = series(&model, &Values::new(), seed, 60, "unhappy")?;
        assert!(first(&unhappy, "the unhappy count")? > 0.0, "seed {seed}");
        assert_eq!(unhappy.last().copied(), Some(0.0), "seed {seed}");
    }
    Ok(())
}

#[test]
fn with_a_tolerance_of_zero_nothing_moves() -> TestResult {
    let values = Values::new().with("tolerance", 0.0);
    for seed in SEEDS {
        let mut instance = instantiate(&segregation()?, &values, seed)?;
        let cells = instance.space.cell_count();
        let before = groups_of(instance.world()?, cells)?;
        instance.run(20)?;
        assert_eq!(groups_of(instance.world()?, cells)?, before, "seed {seed}");
        assert_eq!(measure(&mut instance, "unhappy")?, 0.0);
    }
    Ok(())
}

#[test]
fn agents_of_each_group_are_conserved_and_the_vacancies_with_them() -> TestResult {
    for seed in SEEDS {
        let mut instance =
            instantiate(&segregation()?, &Values::new().with("tolerance", 0.6), seed)?;
        let cells = instance.space.cell_count();
        let before = census(instance.world()?, cells)?;
        instance.run(30)?;
        assert_eq!(census(instance.world()?, cells)?, before, "seed {seed}");
    }
    Ok(())
}

#[test]
fn an_unhappy_agent_moves_to_a_vacant_cell_and_the_content_stay() -> TestResult {
    // A lattice 8 cells a side filled with the second group except two vacant cells, and one agent of the first group in the middle: it has no like neighbour, so it alone is unhappy and must take one of the two vacancies.
    let values =
        Values::new().with("size", 8.0).with("vacancy", VACANCY_MAX).with("tolerance", 0.5);
    let mut instance = instantiate(&segregation()?, &values, 1)?;
    let cells = instance.space.cell_count();
    for cell in 0..cells {
        instance.world_mut()?.write(
            CELL,
            cell,
            GROUP,
            if [1, 2].contains(&cell) { 0.0 } else { 2.0 },
        )?;
    }
    instance.world_mut()?.write(CELL, 27, GROUP, 1.0)?;
    instance.step()?;
    let found = groups_of(instance.world()?, cells)?;
    assert_eq!(found.get(27).copied(), Some(0.0), "the unhappy agent left");
    let moved_to: Vec<usize> =
        [1_usize, 2].into_iter().filter(|&cell| found.get(cell) == Some(&1.0)).collect();
    assert_eq!(moved_to.len(), 1, "it took exactly one vacancy: {moved_to:?}");
    assert_eq!(census(instance.world()?, cells)?, (2, 1, 61));
    let moved = first(&moved_to, "the vacancy taken")?;
    let others_stayed = (0..found.len())
        .filter(|cell| ![1, 2, 27].contains(cell))
        .all(|cell| found.get(cell).is_some_and(|&group| js::equal(group, 2.0)));
    assert!(others_stayed, "the content agents did not move; the newcomer is at {moved}");
    Ok(())
}

#[test]
fn it_is_deterministic_for_a_seed_and_varies_across_seeds() -> TestResult {
    assert_eq!(
        deterministic_and_seed_sensitive(&segregation()?, &Values::new(), 20)?,
        (true, true)
    );
    Ok(())
}

#[test]
fn it_resumes_from_a_snapshot_to_the_uninterrupted_run() -> TestResult {
    let values = Values::new().with("size", 16.0);
    assert!(resumes_identically(&segregation()?, segregation_spec, &values, 3, 12, 2)?);
    Ok(())
}
