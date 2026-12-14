//! The JavaScript side of a running world: its behaviour and generator functions, the names of its kinds and fields, and the conversion of engine errors into JavaScript exceptions.

use crate::cell::cell_to_js;
use js_sys::{Function, RangeError};
use motes::{CellId, Error};
use motes_host::WorldToken;
use scoped_tls_hkt::scoped_thread_local;
use std::cell::RefCell;
use std::collections::BTreeMap;
use wasm_bindgen::JsValue;

/// A field of a kind, which the TypeScript layer names by its index among every field of the specification (its column), so one number names both the kind and the field.
#[derive(Debug, Clone)]
pub struct Column {
    /// The index of the field's kind.
    pub kind: usize,
    /// The field's name.
    pub field: String,
}

/// What a world's behaviours and generators need from JavaScript.
#[derive(Debug, Clone)]
pub struct Host {
    /// One function per system, called with the slot of the mote to visit.
    pub systems: Vec<Function>,
    /// One function per generated field, called with a cell and the generator's seed.
    pub generators: Vec<Function>,
    /// The kinds' names, in the order of the specification.
    pub kinds: Vec<String>,
    /// Every field of every kind, in the order the specification declared them.
    pub columns: Vec<Column>,
}

/// A single running world's token and host.
#[derive(Debug, Clone)]
pub struct HostBinding {
    /// The world token owning this host.
    pub token: WorldToken,
    /// The host callbacks and names.
    pub host: Host,
}

scoped_thread_local!(
    /// The host of the single running world on this thread.
    static HOST: HostBinding
);

scoped_thread_local!(
    /// The hosts of every tier in the running atlas on this thread, keyed by `WorldToken::get`.
    static ATLAS_HOSTS: BTreeMap<u64, Host>
);

thread_local! {
    /// The value a JavaScript function threw, kept while the engine unwinds the tick so the caller receives the original exception rather than a description of it.
    static THROWN: RefCell<Option<JsValue>> = const { RefCell::new(None) };
}

impl Host {
    /// The name of a kind.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`] for an index beyond the specification.
    pub fn kind(&self, kind: usize) -> Result<&str, Error> {
        self.kinds
            .get(kind)
            .map(String::as_str)
            .ok_or_else(|| Error::UnknownKind(format!("#{kind}")))
    }

    /// The kind's name and the field's name of a column.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownField`] for an index beyond the specification.
    pub fn column(&self, column: usize) -> Result<(&str, &str), Error> {
        let found = self.columns.get(column).ok_or_else(|| Error::UnknownField {
            kind: "a kind".to_owned(),
            field: format!("#{column}"),
        })?;
        Ok((self.kind(found.kind)?, found.field.as_str()))
    }

    /// Calls a system's function for one mote.
    ///
    /// # Errors
    ///
    /// The refusal of [`host_threw`] when the function throws.
    pub fn visit(&self, system: usize, slot: CellId) -> Result<(), Error> {
        let function = self
            .systems
            .get(system)
            .ok_or_else(|| Error::InvalidSpec(format!("no system #{system}")))?;
        let js_slot = cell_to_js(slot)?;
        function
            .call1(&JsValue::UNDEFINED, &JsValue::from_f64(js_slot))
            .map(|_| ())
            .map_err(host_threw)
    }

    /// Calls a generator's function for one cell.
    ///
    /// # Errors
    ///
    /// The refusal of [`host_threw`] when the function throws; [`Error::InvalidArgument`] when it returns something other than a number.
    pub fn generate(&self, generator: usize, cell: CellId, seed: u32) -> Result<f64, Error> {
        let function = self
            .generators
            .get(generator)
            .ok_or_else(|| Error::InvalidSpec(format!("no generator #{generator}")))?;
        let js_cell = cell_to_js(cell)?;
        let value = function
            .call2(&JsValue::UNDEFINED, &JsValue::from_f64(js_cell), &JsValue::from(seed))
            .map_err(host_threw)?;
        value.as_f64().ok_or_else(|| {
            Error::InvalidArgument(format!("a generator returned a non-number for cell {cell}"))
        })
    }
}

/// Runs `operation` with a single world's host bound on this thread.
pub fn run_with_host<R>(binding: &HostBinding, operation: impl FnOnce() -> R) -> R {
    HOST.set(binding, operation)
}

/// Runs `operation` with an atlas's tier hosts bound on this thread.
pub fn run_with_atlas_hosts<R>(hosts: &BTreeMap<u64, Host>, operation: impl FnOnce() -> R) -> R {
    ATLAS_HOSTS.set(hosts, operation)
}

/// Runs `operation` with the host belonging to `token`.
///
/// # Errors
///
/// [`Error::NotAllowed`] when no matching world host is running on this thread; whatever `operation` returns.
pub fn with_host<R>(
    token: WorldToken,
    operation: impl FnOnce(&Host) -> Result<R, Error>,
) -> Result<R, Error> {
    let mut op = Some(operation);
    if HOST.is_set() {
        let found = HOST.with(|binding| {
            if binding.token == token { op.take().map(|call| call(&binding.host)) } else { None }
        });
        if let Some(outcome) = found {
            return outcome;
        }
    }
    op.map_or_else(
        || Err(Error::NotAllowed("no world is running on this thread".to_owned())),
        |call| try_atlas_hosts(token, call),
    )
}

fn try_atlas_hosts<R>(
    token: WorldToken,
    operation: impl FnOnce(&Host) -> Result<R, Error>,
) -> Result<R, Error> {
    if ATLAS_HOSTS.is_set() {
        let mut op = Some(operation);
        let found = ATLAS_HOSTS.with(|hosts| {
            hosts.get(&token.get()).and_then(|host| op.take().map(|call| call(host)))
        });
        if let Some(outcome) = found {
            return outcome;
        }
    }
    Err(Error::NotAllowed("no world is running on this thread".to_owned()))
}

/// The message of the refusal that stands for a JavaScript exception while the engine unwinds.
const HOST_THREW: &str = "a JavaScript function threw";

/// Keeps the value a JavaScript function threw and returns the refusal that carries the engine out of the tick.
#[must_use]
pub fn host_threw(thrown: JsValue) -> Error {
    THROWN.with(|kept| kept.replace(Some(thrown)));
    Error::NotAllowed(HOST_THREW.to_owned())
}

/// The exception to throw for an engine error: the original value when a JavaScript function threw it, otherwise a `RangeError` with the engine's message, the error JavaScript throws for an argument out of range.
#[must_use]
pub fn to_js(error: &Error) -> JsValue {
    let thrown = THROWN.with(RefCell::take);
    match thrown {
        Some(value) if *error == Error::NotAllowed(HOST_THREW.to_owned()) => value,
        _ => RangeError::new(&error.to_string()).into(),
    }
}
