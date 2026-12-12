//! Invariants of every space and of transfer settlement.

use motes::cubic::{Axis, CubicLattice, Neighbourhood};
use motes::geodesic::GeodesicSphere;
use motes::hex::{HexLattice, HexLatticeOptions};
use motes::transfer::{DEFAULT_QUANTUM, Transfer, settle_transfers};
use motes::{Error, Result, Rng, Space, Topology, cells_within, js};

const MAX_SIZE: usize = 4;
const MAX_DIMENSIONS: usize = 3;
const MAX_HEX_SIZE: usize = 5;
const MAX_FREQUENCY: usize = 5;
const ICOSAHEDRON_CORNERS: usize = 12;
const FACES_PER_FREQUENCY_SQUARED: usize = 20;
const EULER_CHARACTERISTIC: usize = 2;

/// The structural invariants every topology holds, plus the centre round trip of its embedding.
fn check_space(space: &dyn Space) -> Result<()> {
    let topology: &Topology = space.topology();
    let cells = topology.cell_count();
    assert_eq!(topology.row_start().len(), cells + 1);
    assert_eq!(topology.row_start().first().copied(), Some(0));
    assert_eq!(topology.row_start().last().copied(), Some(topology.edge_count()));
    for cell in 0..cells {
        let neighbours = topology.neighbours(cell);
        assert!(!neighbours.contains(&cell), "cell {cell} neighbours itself");
        assert!(
            neighbours.windows(2).all(|pair| pair.first() < pair.get(1)),
            "row {cell} is not ascending"
        );
        for &other in neighbours {
            assert!(
                topology.neighbours(other).contains(&cell),
                "{cell} and {other} are not symmetric"
            );
        }
        let centre = space.centre_of(cell)?;
        assert_eq!(centre.len(), space.dimensions());
        assert_eq!(
            space.cell_containing(&centre)?,
            Some(cell),
            "the centre of {cell} maps elsewhere"
        );
    }
    for (edge, (&reverse, (&source, &target))) in topology
        .reverse_edge()
        .iter()
        .zip(topology.sources().iter().zip(topology.targets()))
        .enumerate()
    {
        assert_eq!(topology.reverse_edge().get(reverse).copied(), Some(edge));
        assert_eq!(topology.sources().get(reverse).copied(), Some(target));
        assert_eq!(topology.targets().get(reverse).copied(), Some(source));
    }
    assert!(space.centre_of(cells).is_err());
    Ok(())
}

fn shapes(dimensions: usize) -> Vec<Vec<Axis>> {
    if dimensions == 0 {
        return vec![Vec::new()];
    }
    let mut out = Vec::new();
    for prefix in shapes(dimensions - 1) {
        for size in 1..=MAX_SIZE {
            for wrap in [false, true] {
                let mut shape = prefix.clone();
                shape.push(Axis { size, wrap });
                out.push(shape);
            }
        }
    }
    out
}

#[test]
fn every_small_cubic_lattice_holds_the_invariants() -> Result<()> {
    for dimensions in 1..=MAX_DIMENSIONS {
        for shape in shapes(dimensions) {
            for neighbourhood in [Neighbourhood::Moore, Neighbourhood::VonNeumann] {
                check_space(&CubicLattice::new(&shape, neighbourhood)?)?;
            }
        }
    }
    let four = CubicLattice::new(&[Axis::wrapped(3); 4], Neighbourhood::Moore)?;
    check_space(&four)?;
    assert_eq!(four.neighbours(0).len(), 80);
    Ok(())
}

#[test]
fn cubic_neighbour_counts_and_numbering() -> Result<()> {
    let bounded = CubicLattice::new(&[Axis::bounded(3), Axis::bounded(3)], Neighbourhood::Moore)?;
    assert_eq!(bounded.neighbours(0), &[1, 3, 4]);
    assert_eq!(bounded.neighbours(4).len(), 8);
    let ring = CubicLattice::new(&[Axis::wrapped(5)], Neighbourhood::VonNeumann)?;
    assert_eq!(ring.neighbours(4), &[0, 3]);
    let grid = CubicLattice::new(&[Axis::bounded(3), Axis::bounded(2)], Neighbourhood::VonNeumann)?;
    assert_eq!(grid.coordinates_of(4)?, vec![1, 1]);
    assert_eq!(grid.cell_at(&[2, 1])?, Some(5));
    assert_eq!(grid.cell_at(&[3, 0])?, None);
    assert_eq!(ring.cell_at(&[-1])?, Some(4));
    assert!(grid.cell_at(&[1]).is_err());
    assert_eq!(grid.cell_containing(&[1.5, 0.49])?, Some(2));
    assert_eq!(grid.cell_containing(&[-0.5, 0.0])?, Some(0), "-0.5 rounds up to -0");
    assert_eq!(grid.cell_containing(&[f64::NAN, 0.0])?, None);
    assert!(matches!(CubicLattice::new(&[], Neighbourhood::Moore), Err(Error::InvalidSpec(_))));
    assert!(CubicLattice::new(&[Axis::bounded(0)], Neighbourhood::Moore).is_err());
    Ok(())
}

/// A lattice coordinate as the signed integer the lattice is queried with.
fn to_signed(coordinate: usize) -> Result<i64> {
    i64::try_from(coordinate)
        .map_err(|_| Error::OutOfRange(format!("{coordinate} does not fit a signed coordinate")))
}

#[test]
fn every_small_hex_lattice_holds_the_invariants() -> Result<()> {
    for columns in 1..=MAX_HEX_SIZE {
        for rows in 1..=MAX_HEX_SIZE {
            for wrap_q in [false, true] {
                for wrap_r in [false, true] {
                    let hex = HexLattice::new(HexLatticeOptions { columns, rows, wrap_q, wrap_r })?;
                    check_space(&hex)?;
                    for cell in 0..hex.cell_count() {
                        let (q, r) = hex.coordinates_of(cell)?;
                        let (q, r) = (to_signed(q)?, to_signed(r)?);
                        assert_eq!(hex.cell_at(q, r)?, Some(cell));
                    }
                }
            }
        }
    }
    let bounded =
        HexLattice::new(HexLatticeOptions { columns: 3, rows: 3, wrap_q: false, wrap_r: false })?;
    assert_eq!(bounded.neighbours(4), &[1, 2, 3, 5, 6, 7]);
    assert_eq!(bounded.neighbours(0), &[1, 3]);
    let torus =
        HexLattice::new(HexLatticeOptions { columns: 3, rows: 3, wrap_q: true, wrap_r: true })?;
    assert_eq!(torus.neighbours(0), &[1, 2, 3, 5, 6, 7]);
    assert_eq!(bounded.cell_containing(&[-10.0, 0.0])?, None);
    assert!(bounded.cell_containing(&[0.0]).is_err());
    Ok(())
}

#[test]
fn every_geodesic_sphere_holds_the_invariants_and_euler_characteristic() -> Result<()> {
    for frequency in 1..=MAX_FREQUENCY {
        let sphere = GeodesicSphere::new(frequency)?;
        check_space(&sphere)?;
        let vertices = sphere.cell_count();
        let edges = sphere.topology().edge_count() / 2;
        let faces = FACES_PER_FREQUENCY_SQUARED * frequency * frequency;
        assert_eq!(vertices + faces, edges + EULER_CHARACTERISTIC);
        let five = (0..vertices).filter(|cell| sphere.neighbours(*cell).len() == 5).count();
        assert_eq!(five, ICOSAHEDRON_CORNERS);
        for cell in 0..vertices {
            let centre = sphere.centre_of(cell)?;
            let length: f64 = centre.iter().map(|value| value * value).sum();
            assert!((length - 1.0).abs() < 1e-12);
        }
    }
    let sphere = GeodesicSphere::new(1)?;
    assert!(sphere.cell_containing(&[0.0, 0.0, 0.0]).is_err());
    assert!(sphere.cell_containing(&[1.0, 0.0]).is_err());
    assert_eq!(
        sphere.cell_containing(&[f64::NAN, 0.0, 0.0])?,
        Some(0),
        "no dot product beats -infinity, so the first cell wins"
    );
    assert!(GeodesicSphere::new(0).is_err());
    Ok(())
}

#[test]
fn cells_within_grows_ring_by_ring() -> Result<()> {
    let torus =
        CubicLattice::new(&[Axis::wrapped(5), Axis::wrapped(5)], Neighbourhood::VonNeumann)?;
    assert_eq!(cells_within(torus.topology(), 12, 0)?, vec![12]);
    assert_eq!(cells_within(torus.topology(), 12, 1)?, vec![7, 11, 12, 13, 17]);
    assert_eq!(cells_within(torus.topology(), 12, 2)?.len(), 13);
    assert_eq!(cells_within(torus.topology(), 0, 10)?.len(), 25);
    assert!(cells_within(torus.topology(), 25, 1).is_err());
    Ok(())
}

const BATCHES: usize = 300;
const BALANCE_COUNT: u32 = 12;
const REQUEST_COUNT: u32 = 40;
const BALANCE_UNITS: u32 = 4096;
const AMOUNT_UNITS: u32 = 2048;
const QUANTUM: f64 = 0.0625;

fn random_batch(rng: &mut Rng) -> Result<(Vec<f64>, Vec<Transfer>)> {
    let mut balances = Vec::new();
    for _ in 0..BALANCE_COUNT {
        balances.push(f64::from(rng.next_int(BALANCE_UNITS)?) * QUANTUM);
    }
    let mut transfers = Vec::new();
    for _ in 0..REQUEST_COUNT {
        let from = js::index_of(rng.next_int(BALANCE_COUNT)?)?;
        let to = js::index_of(rng.next_int(BALANCE_COUNT)?)?;
        let amount = f64::from(rng.next_int(AMOUNT_UNITS)?) / 7.0;
        transfers.push(Transfer { from, to, amount });
    }
    Ok((balances, transfers))
}

#[test]
fn transfers_conserve_exactly_never_overdraw_and_ignore_arrival_order() -> Result<()> {
    let mut rng = Rng::new(42);
    for _ in 0..BATCHES {
        let (balances, transfers) = random_batch(&mut rng)?;
        let change = settle_transfers(&balances, &transfers, QUANTUM)?;
        let net: f64 = change.iter().sum();
        assert_eq!(net, 0.0);
        let before: f64 = balances.iter().sum();
        let after: f64 = balances.iter().zip(&change).map(|(balance, delta)| balance + delta).sum();
        assert_eq!(before.to_bits(), after.to_bits());
        for (balance, delta) in balances.iter().zip(&change) {
            assert!(balance + delta >= 0.0);
            assert_eq!(delta % QUANTUM, 0.0);
        }
        let reversed: Vec<Transfer> = transfers.iter().rev().copied().collect();
        assert_eq!(settle_transfers(&balances, &reversed, QUANTUM)?, change);
    }
    Ok(())
}

/// Amounts whose double sum depends on the order they are added in: 1 + 2^-53 rounds back to 1, but 2^-53 + 2^-53 + 1 does not.
const ONE_PLUS_HALF_ULP_PARTS: [f64; 3] = [1.0, f64::EPSILON / 2.0, f64::EPSILON / 2.0];

#[test]
fn transfers_add_up_requests_in_canonical_order() -> Result<()> {
    // Ascending destinations sum the requests to exactly 1, so a balance of 0.5 scales by exactly 0.5 and the first request moves 0.5. Any other order sums to just above 1, scales by just under 0.5 and moves one quantum less.
    let requests: Vec<Transfer> = ONE_PLUS_HALF_ULP_PARTS
        .iter()
        .enumerate()
        .map(|(index, amount)| Transfer { from: 0, to: index + 1, amount: *amount })
        .collect();
    let reversed: Vec<Transfer> = requests.iter().rev().copied().collect();
    for batch in [requests, reversed] {
        let change = settle_transfers(&[0.5, 0.0, 0.0, 0.0], &batch, DEFAULT_QUANTUM)?;
        assert_eq!(change, vec![-0.5, 0.5, 0.0, 0.0]);
    }
    Ok(())
}

#[test]
fn transfers_scale_round_and_reject() -> Result<()> {
    let scaled = settle_transfers(
        &[3.0, 0.0, 0.0],
        &[Transfer { from: 0, to: 1, amount: 2.0 }, Transfer { from: 0, to: 2, amount: 4.0 }],
        QUANTUM,
    )?;
    assert_eq!(scaled, vec![-3.0, 1.0, 2.0]);
    let rounded =
        settle_transfers(&[1.0, 0.0], &[Transfer { from: 0, to: 1, amount: 0.1 }], QUANTUM)?;
    assert_eq!(rounded, vec![-0.0625, 0.0625]);
    let ignored = settle_transfers(
        &[-1.0, 5.0],
        &[Transfer { from: 1, to: 1, amount: 2.0 }, Transfer { from: 0, to: 1, amount: 1.0 }],
        DEFAULT_QUANTUM,
    )?;
    assert_eq!(ignored, vec![0.0, 0.0]);
    assert!(
        settle_transfers(&[1.0], &[Transfer { from: 0, to: 1, amount: 1.0 }], QUANTUM).is_err()
    );
    assert!(
        settle_transfers(&[1.0, 1.0], &[Transfer { from: 0, to: 1, amount: -1.0 }], QUANTUM)
            .is_err()
    );
    assert!(
        settle_transfers(
            &[1.0, 1.0],
            &[Transfer { from: 0, to: 1, amount: f64::INFINITY }],
            QUANTUM
        )
        .is_err()
    );
    assert_eq!(DEFAULT_QUANTUM.to_bits(), motes::math::exact_power_of_two(-20).to_bits());
    assert!(js::equal(DEFAULT_QUANTUM * 1_048_576.0, 1.0));
    Ok(())
}
