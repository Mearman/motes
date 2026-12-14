//! Safe-integer 53-bit `CellId` and `u64` conversions between JavaScript `f64` numbers and the engine, plus flat array packing for links and delayed signals.

use motes::{CellId, Error, Link, Signal, js};

/// Parses a non-negative 53-bit safe integer from a JavaScript `number`.
///
/// # Errors
///
/// [`Error::OutOfRange`] when the value is negative, fractional, non-finite or `>= 2^53`.
pub fn parse_cell_id(value: f64, label: &str) -> Result<CellId, Error> {
    let Some(cell) = js::exact_u64(value) else {
        return Err(Error::OutOfRange(format!(
            "{label} must be a non-negative safe integer (< 2^53), received {value}"
        )));
    };
    if !js::is_safe_integer(cell) {
        return Err(Error::OutOfRange(format!(
            "{label} {cell} exceeds the 53-bit safe integer range"
        )));
    }
    Ok(cell)
}

/// Parses a non-negative 53-bit safe `u64` (ticks, segment indices, chunk sizes, counts).
///
/// # Errors
///
/// [`Error::InvalidArgument`] when the value is negative, fractional, non-finite or `>= 2^53`.
pub fn parse_safe_u64(value: f64, label: &str) -> Result<u64, Error> {
    let Some(whole) = js::exact_u64(value) else {
        return Err(Error::InvalidArgument(format!(
            "{label} must be a non-negative safe integer (< 2^53), received {value}"
        )));
    };
    if !js::is_safe_integer(whole) {
        return Err(Error::InvalidArgument(format!(
            "{label} {whole} exceeds the 53-bit safe integer range"
        )));
    }
    Ok(whole)
}

/// Parses a non-negative 53-bit safe integer that also fits `usize` on this target.
///
/// # Errors
///
/// [`Error::OutOfRange`] or [`Error::InvalidArgument`] when invalid or overflowing `usize`.
pub fn parse_safe_usize(value: f64, label: &str) -> Result<usize, Error> {
    let whole = parse_safe_u64(value, label)?;
    usize::try_from(whole).map_err(|_| Error::OutOfRange(format!("{label} {whole} exceeds usize")))
}

/// Parses a non-negative integer that fits `u32`.
///
/// # Errors
///
/// [`Error::InvalidArgument`] or [`Error::OutOfRange`] when outside `0..=u32::MAX`.
pub fn parse_u32(value: f64, label: &str) -> Result<u32, Error> {
    let whole = parse_safe_u64(value, label)?;
    u32::try_from(whole).map_err(|_| Error::OutOfRange(format!("{label} {whole} exceeds 32 bits")))
}

/// Parses a signed 53-bit safe integer into `i64`.
///
/// # Errors
///
/// [`Error::InvalidArgument`] when non-finite, fractional or outside `[-2^53 + 1, 2^53 - 1]`.
pub fn parse_safe_i64(value: f64, label: &str) -> Result<i64, Error> {
    if !js::is_integer(value) {
        return Err(Error::InvalidArgument(format!(
            "{label} must be an integer, received {value}"
        )));
    }
    let mag = parse_safe_u64(value.abs(), label)?;
    let signed =
        i64::try_from(mag).map_err(|_| Error::InvalidArgument(format!("{label} overflows i64")))?;
    Ok(if value < 0.0 { -signed } else { signed })
}

/// Converts a `CellId` (`< 2^53`) to an exact JavaScript `number`.
///
/// # Errors
///
/// [`Error::OutOfRange`] when `cell >= 2^53`.
pub fn cell_to_js(cell: CellId) -> Result<f64, Error> {
    if js::is_safe_integer(cell) {
        Ok(js::u64_to_f64(cell))
    } else {
        Err(Error::OutOfRange(format!("cell {cell} exceeds the 53-bit safe integer range")))
    }
}

/// Converts a `u64` (`< 2^53`) to an exact JavaScript `number`.
///
/// # Errors
///
/// [`Error::OutOfRange`] when `value >= 2^53`.
pub fn u64_to_js(value: u64, label: &str) -> Result<f64, Error> {
    if js::is_safe_integer(value) {
        Ok(js::u64_to_f64(value))
    } else {
        Err(Error::OutOfRange(format!("{label} {value} exceeds the 53-bit safe integer range")))
    }
}

/// Converts a vector of `CellId`s to exact JavaScript numbers.
///
/// # Errors
///
/// [`Error::OutOfRange`] when any entry exceeds `2^53 - 1`.
pub fn cells_to_js(cells: Vec<CellId>) -> Result<Vec<f64>, Error> {
    cells.into_iter().map(cell_to_js).collect()
}

/// Converts an optional `CellId` to an optional exact JavaScript number.
///
/// # Errors
///
/// [`Error::OutOfRange`] when present and `>= 2^53`.
pub fn opt_cell_to_js(cell: Option<CellId>) -> Result<Option<f64>, Error> {
    cell.map(cell_to_js).transpose()
}

/// Packs links into flat `[target, channel, delay, ...]` triples for JavaScript.
///
/// # Errors
///
/// [`Error::OutOfRange`] when any target exceeds `2^53 - 1`.
pub fn pack_links(links: &[Link]) -> Result<Vec<f64>, Error> {
    let mut out = Vec::with_capacity(links.len() * 3);
    for link in links {
        out.push(cell_to_js(link.target)?);
        out.push(f64::from(link.channel));
        out.push(f64::from(link.delay));
    }
    Ok(out)
}

/// Packs delayed signals into flat `[deliverTick, source, target, channel, kind, p0, p1, p2, p3, ...]`.
///
/// # Errors
///
/// [`Error::OutOfRange`] when `deliver_tick`, `source` or `target` exceeds `2^53 - 1`.
pub fn pack_signals(signals: &[Signal]) -> Result<Vec<f64>, Error> {
    let mut out = Vec::with_capacity(signals.len() * 9);
    for signal in signals {
        out.push(u64_to_js(signal.deliver_tick, "deliverTick")?);
        out.push(cell_to_js(signal.source)?);
        out.push(cell_to_js(signal.target)?);
        out.push(f64::from(signal.channel));
        out.push(f64::from(signal.kind));
        out.extend(signal.payload);
    }
    Ok(out)
}

/// Unpacks and validates a [`Signal`] from JavaScript `[deliverTick, source, target]` header, `[channel, kind]` metadata and 4-element payload.
///
/// # Errors
///
/// [`Error::InvalidArgument`] or [`Error::OutOfRange`] when any field is invalid.
pub fn unpack_signal(header: &[f64], meta: &[u16], payload: &[f64]) -> Result<Signal, Error> {
    let [deliver_tick, source, target] = *header else {
        return Err(Error::InvalidArgument(
            "a signal requires [deliverTick, source, target] header".to_owned(),
        ));
    };
    let [channel, kind] = *meta else {
        return Err(Error::InvalidArgument(
            "a signal requires [channel, kind] metadata".to_owned(),
        ));
    };
    let [p0, p1, p2, p3] = *payload else {
        return Err(Error::InvalidArgument(
            "a signal payload must have four coordinates".to_owned(),
        ));
    };
    Ok(Signal {
        deliver_tick: parse_safe_u64(deliver_tick, "deliverTick")?,
        source: parse_cell_id(source, "source")?,
        target: parse_cell_id(target, "target")?,
        channel,
        kind,
        payload: [p0, p1, p2, p3],
    })
}
