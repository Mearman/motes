//! The glue the language bindings of the `motes` crate share.
//!
//! Beside the pass glue below, the modules hold what every binding exposes as plain data, so the bindings stay thin and identical: the registered models and their worlds ([`scenario`]), the share links of their runs ([`link`]), the orbital frame of a model the host runs ([`projection`]), search and analysis requests ([`request`], [`analysis`]), a search driven a step at a time ([`stepped`]) and the statistics of a search's log ([`summary`]).
//!
//! A behaviour written in a host language is a function the engine calls once per mote. While it runs, the host's mote and context objects call back into the engine for the mote being visited. [`visit`] makes a [`Pass`] reachable for exactly the length of one such call and [`with_pass`] reaches it, so no host object ever holds a reference into the engine across ticks. Each world's host objects carry the world's [`WorldToken`], so an object kept after its call, or used inside a behaviour of another world, finds no pass of its own and is refused with [`Outside`].
#![forbid(unsafe_code)]

pub mod analysis;
pub mod link;
pub mod projection;
pub mod request;
pub mod scenario;
pub mod stepped;
pub mod summary;

use core::fmt;
use core::sync::atomic::{AtomicU64, Ordering};
use motes::Pass;
use scoped_tls_hkt::scoped_thread_local;

/// Hands a pass to a closure, hiding the pass's lifetime parameter so a reference to it can be stored for the length of a call.
trait Visit {
    /// The world the pass belongs to.
    fn world(&self) -> WorldToken;

    /// Calls `visitor` with the pass.
    fn visit(&mut self, visitor: &mut dyn FnMut(&mut Pass<'_>));
}

/// A pass and the world it belongs to.
struct Visiting<'p, 'q> {
    pass: &'p mut Pass<'q>,
    world: WorldToken,
}

impl Visit for Visiting<'_, '_> {
    fn world(&self) -> WorldToken {
        self.world
    }

    fn visit(&mut self, visitor: &mut dyn FnMut(&mut Pass<'_>)) {
        visitor(self.pass);
    }
}

scoped_thread_local!(static mut CURRENT: for<'a> &'a mut (dyn Visit + 'a));

/// Identifies one world among those a process creates, so a host object can tell its own world's pass from another's. Tokens affect no simulated result.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WorldToken(u64);

impl WorldToken {
    /// A token no other world of this process has.
    #[must_use]
    pub fn fresh() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        Self(NEXT.fetch_add(1, Ordering::Relaxed))
    }

    /// The token as a number, for a host object to carry.
    #[must_use]
    pub const fn get(self) -> u64 {
        self.0
    }
}

impl From<u64> for WorldToken {
    fn from(value: u64) -> Self {
        Self(value)
    }
}

/// The refusal of a call made from outside any behaviour of the caller's world, as from a mote or context object kept after its call returned.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Outside;

impl fmt::Display for Outside {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(
            "a mote and its context are valid only during the behaviour call of their own world they were passed to",
        )
    }
}

impl std::error::Error for Outside {}

/// Runs `call` with `pass`, a pass of the world `world`, reachable through [`with_pass`], and only for its duration. Calls nest: a behaviour of one world that steps another world sees each pass in turn.
pub fn visit<R>(pass: &mut Pass<'_>, world: WorldToken, call: impl FnOnce() -> R) -> R {
    let mut visiting = Visiting { pass, world };
    CURRENT.set(&mut visiting, call)
}

/// Applies `operation` to the pass of the innermost [`visit`] on this thread, when it is a pass of the world `world`.
///
/// # Errors
///
/// [`Outside`] when no behaviour is running on this thread, or the running one belongs to another world.
pub fn with_pass<R>(
    world: WorldToken,
    operation: impl FnOnce(&mut Pass<'_>) -> R,
) -> Result<R, Outside> {
    if !CURRENT.is_set() {
        return Err(Outside);
    }
    let mut operation = Some(operation);
    let mut result = None;
    CURRENT.with(|current| {
        if current.world() != world {
            return;
        }
        current.visit(&mut |pass| {
            if let Some(operation) = operation.take() {
                result = Some(operation(pass));
            }
        });
    });
    result.ok_or(Outside)
}

#[cfg(test)]
mod tests {
    use super::{Outside, WorldToken, visit, with_pass};
    use motes::cubic::{Axis, CubicLattice, Neighbourhood};
    use motes::{FieldSpec, KindSpec, SystemSpec, World, WorldSpec};
    use std::sync::Arc;

    #[test]
    fn a_pass_is_reachable_only_during_its_visit() -> motes::Result<()> {
        let world_token = WorldToken::fresh();
        let other = WorldToken::fresh();
        assert_ne!(world_token, other);
        assert_eq!(with_pass(world_token, |pass| pass.slot()), Err(Outside));
        let space = Arc::new(CubicLattice::new(&[Axis::wrapped(3)], Neighbourhood::Moore)?);
        let kind = KindSpec::anchored("cell").field("seen", FieldSpec::i32(0.0));
        let system = SystemSpec::sequential("count", "cell", move |pass| {
            let slot = pass.slot();
            let reached = visit(pass, world_token, || with_pass(world_token, |inner| inner.slot()));
            assert_eq!(reached, Ok(slot));
            let foreign = visit(pass, world_token, || with_pass(other, |inner| inner.slot()));
            assert_eq!(foreign, Err(Outside));
            pass.set("seen", 1.0)
        });
        let mut world =
            World::new(WorldSpec { space, seed: 1, kinds: vec![kind], systems: vec![system] })?;
        world.step()?;
        assert_eq!(world.total("cell", "seen")?.to_bits(), 3.0_f64.to_bits());
        assert_eq!(with_pass(world_token, |pass| pass.slot()), Err(Outside));
        Ok(())
    }
}
