use super::*;
use crate::topology::Space;

const SEEDS: [u32; 8] = [1, 2, 3, 4, 5, 6, 7, 8];
type TestResult = core::result::Result<(), Box<dyn core::error::Error>>;

#[test]
fn the_network_keeps_its_links_under_any_rewiring() -> TestResult {
    // A ring where each node links to 2 on either side has 4 links a node, 2 directed edges each; rewiring swaps a link for another, so the count never changes.
    for rewiring in [0.0, 0.3, 1.0] {
        for seed in SEEDS {
            let mut rng = Rng::new(seed);
            let network = Network::small_world(100, 2, rewiring, &mut rng)?;
            assert_eq!(
                network.topology().targets().len(),
                100 * 4,
                "rewiring {rewiring} seed {seed}"
            );
        }
    }
    Ok(())
}

#[test]
fn an_unrewired_ring_gives_every_node_the_nodes_either_side() -> TestResult {
    let mut rng = Rng::new(1);
    let network = Network::small_world(20, 2, 0.0, &mut rng)?;
    assert_eq!(network.neighbours(0)?, vec![1, 2, 18, 19]);
    assert_eq!(network.neighbours(10)?, vec![8, 9, 11, 12]);
    Ok(())
}

#[test]
fn rewiring_changes_the_network_and_a_ring_too_small_is_refused() -> TestResult {
    let mut first = Rng::new(1);
    let mut second = Rng::new(1);
    let ring = Network::small_world(40, 2, 0.0, &mut first)?;
    let rewired = Network::small_world(40, 2, 0.5, &mut second)?;
    assert_ne!(ring.topology(), rewired.topology());
    assert!(Network::small_world(5, 2, 0.0, &mut first).is_err());
    Ok(())
}

#[test]
fn a_seeded_network_is_the_one_its_stream_wires() -> TestResult {
    let mut rng = Rng::new(7);
    let by_stream = Network::small_world(60, 3, 0.4, &mut rng)?;
    assert_eq!(Network::seeded(60, 3, 0.4, 7)?.topology(), by_stream.topology());
    assert_ne!(Network::seeded(60, 3, 0.4, 8)?.topology(), by_stream.topology());
    Ok(())
}

#[test]
fn a_rewiring_that_is_not_a_probability_is_refused() {
    for rewiring in [-0.1, 1.5, f64::NAN] {
        assert!(Network::seeded(20, 2, rewiring, 1).is_err(), "rewiring {rewiring}");
    }
}
