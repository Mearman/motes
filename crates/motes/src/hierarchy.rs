//! Multi-scale coupled simulation (`Atlas`): couples coarse macro tiers with sparse fine tiers via conserved ledgers, deterministic lazy catch-up, and hibernation commit-up.

use crate::error::{Error, Result};
use crate::snapshot::{read_atlas_snapshot, write_atlas_snapshot};
use crate::topology::CellId;
use crate::world::{World, WorldSpec};
use std::collections::BTreeMap;

/// Binds a conserved quantity between a parent tier and a child tier.
#[derive(Debug, Clone, PartialEq)]
pub struct LedgerBinding {
    /// Kind name in the parent tier.
    pub parent_kind: String,
    /// Field name in the parent tier.
    pub parent_field: String,
    /// Kind name in the child tier.
    pub child_kind: String,
    /// Field name in the child tier.
    pub child_field: String,
    /// Conservation quantum shared across the boundary.
    pub quantum: f64,
}

/// Hook run when synchronising two coupled tiers (`tiers`, `watermarks`, `current_tick`).
pub type CouplingFn =
    dyn FnMut(&mut [World], &mut BTreeMap<(u32, CellId), u64>, u64) -> Result<()> + Send;

/// Deterministic coupling rule between two tiers of an [`Atlas`].
pub struct TierCoupling {
    /// Human-readable coupling name.
    pub name: String,
    /// Index of the coarser parent tier.
    pub parent_tier: usize,
    /// Index of the finer child tier.
    pub child_tier: usize,
    /// How many child ticks correspond to one parent tick (`>= 1`).
    pub period_ratio: u64,
    /// Conserved ledgers tracked across this tier boundary.
    pub ledgers: Vec<LedgerBinding>,
    /// Runs before the child tier steps: performs lazy deterministic catch-up for woken child cells and distributes macro allocations down.
    pub sync_down: Box<CouplingFn>,
    /// Runs after the child tier steps: commits updated child ledger totals and boundary fluxes back up to the parent tier.
    pub sync_up: Box<CouplingFn>,
}

impl core::fmt::Debug for TierCoupling {
    fn fmt(&self, formatter: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        formatter
            .debug_struct("TierCoupling")
            .field("name", &self.name)
            .field("parent_tier", &self.parent_tier)
            .field("child_tier", &self.child_tier)
            .field("period_ratio", &self.period_ratio)
            .field("ledgers", &self.ledgers)
            .finish_non_exhaustive()
    }
}

/// Specification of a multi-scale [`Atlas`].
#[derive(Debug)]
pub struct AtlasSpec {
    /// World specifications ordered from coarsest (`0`) to finest.
    pub tiers: Vec<WorldSpec>,
    /// Deterministic couplings between tiers.
    pub couplings: Vec<TierCoupling>,
}

/// A multi-scale coupled simulation across `tiers` with unified tick progression and observation-invariant v3 snapshots.
#[derive(Debug)]
pub struct Atlas {
    tiers: Vec<World>,
    couplings: Vec<TierCoupling>,
    watermarks: BTreeMap<(u32, CellId), u64>,
    tick: u64,
}

impl Atlas {
    /// Builds an [`Atlas`] at tick 0 from an [`AtlasSpec`].
    ///
    /// # Errors
    ///
    /// [`Error::InvalidSpec`] when there are no tiers, any coupling names an out-of-range tier or zero `period_ratio`, or any tier world fails validation.
    pub fn new(spec: AtlasSpec) -> Result<Self> {
        let mut tiers = Vec::with_capacity(spec.tiers.len());
        for tier_spec in spec.tiers {
            tiers.push(World::new(tier_spec)?);
        }
        Self::from_worlds(tiers, spec.couplings)
    }

    /// Wraps pre-initialised tier [`World`]s and [`TierCoupling`]s into an [`Atlas`].
    ///
    /// # Errors
    ///
    /// [`Error::InvalidSpec`] when `tiers` is empty or any coupling is invalid.
    pub fn from_worlds(tiers: Vec<World>, couplings: Vec<TierCoupling>) -> Result<Self> {
        if tiers.is_empty() {
            return Err(Error::InvalidSpec("an atlas requires at least one tier".to_owned()));
        }
        for coupling in &couplings {
            if coupling.parent_tier >= tiers.len() || coupling.child_tier >= tiers.len() {
                return Err(Error::InvalidSpec(format!(
                    "coupling {} references missing tier",
                    coupling.name
                )));
            }
            if coupling.period_ratio < 1 {
                return Err(Error::InvalidSpec(format!(
                    "coupling {} has invalid period_ratio 0",
                    coupling.name
                )));
            }
        }
        Ok(Self { tiers, couplings, watermarks: BTreeMap::new(), tick: 0 })
    }

    /// Restores an [`Atlas`] from `MOTA` v3 snapshot bytes.
    ///
    /// # Errors
    ///
    /// As [`Self::new`] and [`Self::load`].
    pub fn restore(spec: AtlasSpec, bytes: &[u8]) -> Result<Self> {
        let mut atlas = Self::new(spec)?;
        atlas.load(bytes)?;
        Ok(atlas)
    }

    /// Number of coupled tiers.
    #[must_use]
    pub const fn tier_count(&self) -> usize {
        self.tiers.len()
    }

    /// Current simulation tick of the atlas.
    #[must_use]
    pub const fn tick(&self) -> u64 {
        self.tick
    }

    /// Immutable reference to tier `index`.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when `index >= tier_count()`.
    pub fn tier(&self, index: usize) -> Result<&World> {
        self.tiers.get(index).ok_or_else(|| Error::OutOfRange(format!("no atlas tier {index}")))
    }

    /// Mutable reference to tier `index`.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when `index >= tier_count()`.
    pub fn tier_mut(&mut self, index: usize) -> Result<&mut World> {
        self.tiers.get_mut(index).ok_or_else(|| Error::OutOfRange(format!("no atlas tier {index}")))
    }

    /// Current lazy catch-up watermarks keyed by `(tier, cell)`.
    #[must_use]
    pub const fn watermarks(&self) -> &BTreeMap<(u32, CellId), u64> {
        &self.watermarks
    }

    /// Advances the entire multi-scale system by one tick in deterministic coarse-to-fine then commit-up order.
    ///
    /// # Errors
    ///
    /// Whatever any tier step or coupling hook returns.
    pub fn step(&mut self) -> Result<()> {
        let tick = self.tick;
        // Step coarsest tier (0) if any coupling doesn't already advance it, or advance all tiers whose period divides `tick`.
        for coupling in &mut self.couplings {
            if tick.is_multiple_of(coupling.period_ratio) {
                (coupling.sync_down)(&mut self.tiers, &mut self.watermarks, tick)?;
            }
        }
        for tier in &mut self.tiers {
            tier.step()?;
        }
        for coupling in self.couplings.iter_mut().rev() {
            if (tick + 1).is_multiple_of(coupling.period_ratio) {
                (coupling.sync_up)(&mut self.tiers, &mut self.watermarks, tick)?;
            }
        }
        self.tick += 1;
        Ok(())
    }

    /// Advances `ticks` ticks.
    ///
    /// # Errors
    ///
    /// As [`Self::step`].
    pub fn run(&mut self, ticks: u64) -> Result<()> {
        for _ in 0..ticks {
            self.step()?;
        }
        Ok(())
    }

    /// Serialises the entire multi-tier state (`MOTA` v3).
    ///
    /// # Errors
    ///
    /// As [`World::serialise`].
    pub fn serialise(&self) -> Result<Vec<u8>> {
        write_atlas_snapshot(self.tick, &self.tiers, &self.watermarks)
    }

    /// Replaces the entire multi-tier state from `MOTA` v3 bytes atomically on error.
    ///
    /// # Errors
    ///
    /// [`Error::Snapshot`] when the bytes are malformed or belong to a different atlas specification.
    pub fn load(&mut self, bytes: &[u8]) -> Result<()> {
        read_atlas_snapshot(bytes, &mut self.tick, &mut self.tiers, &mut self.watermarks)
    }
}
