//! The JavaScript side of a running world: its behaviour and generator functions, the names of its kinds and fields, and the conversion of engine errors into JavaScript exceptions.

use js_sys::{Function, RangeError};
use motes::Error;
use scoped_tls_hkt::scoped_thread_local;
use std::cell::RefCell;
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

scoped_thread_local!(
    /// The host of the world whose method is running. Every method of [`crate::EngineWorld`] sets it, since any of them may realise a generated chunk or run a behaviour.
    pub static HOST: Host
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
    pub fn visit(&self, system: usize, slot: usize) -> Result<(), Error> {
        let function = self
            .systems
            .get(system)
            .ok_or_else(|| Error::InvalidSpec(format!("no system #{system}")))?;
        function
            .call1(&JsValue::UNDEFINED, &JsValue::from_f64(motes::js::usize_to_f64(slot)))
            .map(|_| ())
            .map_err(host_threw)
    }

    /// Calls a generator's function for one cell.
    ///
    /// # Errors
    ///
    /// The refusal of [`host_threw`] when the function throws; [`Error::InvalidArgument`] when it returns something other than a number.
    pub fn generate(&self, generator: usize, cell: usize, seed: u32) -> Result<f64, Error> {
        let function = self
            .generators
            .get(generator)
            .ok_or_else(|| Error::InvalidSpec(format!("no generator #{generator}")))?;
        let value = function
            .call2(
                &JsValue::UNDEFINED,
                &JsValue::from_f64(motes::js::usize_to_f64(cell)),
                &JsValue::from(seed),
            )
            .map_err(host_threw)?;
        value.as_f64().ok_or_else(|| {
            Error::InvalidArgument(format!("a generator returned a non-number for cell {cell}"))
        })
    }
}

/// Runs `operation` with the host of the running world.
///
/// # Errors
///
/// [`Error::NotAllowed`] when no world method is running, which the engine's own calls never cause; whatever `operation` returns.
pub fn with_host<R>(operation: impl FnOnce(&Host) -> Result<R, Error>) -> Result<R, Error> {
    if !HOST.is_set() {
        return Err(Error::NotAllowed("no world is running on this thread".to_owned()));
    }
    HOST.with(operation)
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
