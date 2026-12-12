//! Exact settlement of conserved quantities.

use crate::error::{Error, Result};
use crate::js;

/// A request to move some of a conserved quantity from one balance to another.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Transfer {
    /// The index of the balance the amount leaves.
    pub from: usize,
    /// The index of the balance the amount arrives at.
    pub to: usize,
    /// How much is requested. Finite and at least 0.
    pub amount: f64,
}

/// The default quantum of a conserved quantity, 2^-20: every balance is a multiple of it and every transfer is rounded down to one. A power of two, so that adding and subtracting multiples of it is exact while magnitudes stay below 2^33.
pub const DEFAULT_QUANTUM: f64 = f64::from_bits(0x3eb0_0000_0000_0000);

/// Settles a batch of transfers against balances and returns the change to apply to each, conserving the total exactly.
///
/// Every request is judged against the balances as they were before the batch, so the outcome does not depend on the order the requests were made in. Requests out of one balance are served in the canonical order of their destination (then amount); when they ask for more than the balance holds, each is scaled by the same factor so the source ends at zero rather than below. Each amount moved is rounded down to a multiple of `quantum`, so with balances that are multiples of `quantum` every addition and subtraction is exact and the changes sum to exactly zero. Requests from a balance to itself, and of zero, change nothing.
///
/// ```
/// use motes::transfer::{settle_transfers, Transfer, DEFAULT_QUANTUM};
/// let change = settle_transfers(
///     &[1.0, 0.0, 0.0],
///     &[Transfer { from: 0, to: 1, amount: 1.0 }, Transfer { from: 0, to: 2, amount: 3.0 }],
///     DEFAULT_QUANTUM,
/// )?;
/// assert_eq!(change, vec![-1.0, 0.25, 0.75]);
/// # Ok::<(), motes::Error>(())
/// ```
///
/// # Errors
///
/// [`Error::OutOfRange`] when a request names an index outside `balances`; [`Error::InvalidArgument`] when it asks for a negative or non-finite amount.
pub fn settle_transfers(
    balances: &[f64],
    transfers: &[Transfer],
    quantum: f64,
) -> Result<Vec<f64>> {
    for transfer in transfers {
        if transfer.from >= balances.len() || transfer.to >= balances.len() {
            return Err(Error::OutOfRange(
                "a transfer names a balance that does not exist".to_owned(),
            ));
        }
        if !transfer.amount.is_finite() || transfer.amount < 0.0 {
            return Err(Error::InvalidArgument(format!(
                "a transfer amount must be finite and not negative, received {}",
                transfer.amount
            )));
        }
    }
    // Canonical order: by source, then destination, then amount. A stable sort makes the result independent of the order requests arrived in.
    let mut ordered: Vec<Transfer> = transfers
        .iter()
        .copied()
        .filter(|transfer| transfer.from != transfer.to && transfer.amount > 0.0)
        .collect();
    ordered.sort_by(|a, b| {
        a.from.cmp(&b.from).then(a.to.cmp(&b.to)).then(a.amount.total_cmp(&b.amount))
    });
    let mut change = vec![0.0; balances.len()];
    for group in ordered.chunk_by(|a, b| a.from == b.from) {
        let Some(first) = group.first() else { continue };
        let source = first.from;
        let mut requested = 0.0;
        for request in group {
            requested += request.amount;
        }
        let balance = balances.get(source).copied().ok_or_else(|| {
            Error::OutOfRange(format!(
                "a transfer leaves account {source}, but there are only {}",
                balances.len()
            ))
        })?;
        let available = js::max(balance, 0.0);
        let scale = if requested > available { available / requested } else { 1.0 };
        let mut remaining = available;
        for request in group {
            let scaled = request.amount * scale;
            let whole = (scaled / quantum).floor() * quantum;
            let moved = js::min(whole, remaining);
            remaining -= moved;
            if let Some(entry) = change.get_mut(request.from) {
                *entry -= moved;
            }
            if let Some(entry) = change.get_mut(request.to) {
                *entry += moved;
            }
        }
    }
    Ok(change)
}
