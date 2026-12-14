//! The Python exceptions engine errors become, and the carrying of a Python exception raised in a behaviour out through the engine.

use motes::{CellId, Error, MAX_CELL_ID};
use pyo3::Borrowed;
use pyo3::exceptions::{PyOverflowError, PyRuntimeError, PyTypeError, PyValueError};
use pyo3::prelude::*;
use pyo3::types::PyBool;
use pyo3::{PyErr, create_exception};
use std::cell::RefCell;
use std::sync::{Mutex, MutexGuard, TryLockError};

create_exception!(motes, MotesError, PyValueError, "The base of every error the engine raises.");
create_exception!(
    motes,
    InvalidArgumentError,
    MotesError,
    "An argument is outside the range the operation accepts."
);
create_exception!(
    motes,
    InvalidSpecError,
    MotesError,
    "A world, kind, field or system specification is inconsistent."
);
create_exception!(motes, UnknownKindError, MotesError, "No kind has the name.");
create_exception!(motes, UnknownFieldError, MotesError, "The kind has no field of the name.");
create_exception!(
    motes,
    OutOfRangeError,
    MotesError,
    "A cell, slot or index lies outside the space or the storage."
);
create_exception!(
    motes,
    NotAllowedError,
    MotesError,
    "The operation is not allowed in the current pass or on this kind of mote."
);
create_exception!(
    motes,
    SnapshotError,
    MotesError,
    "The bytes are not a snapshot of this specification."
);

thread_local! {
    /// The exception a Python function raised, kept while the engine unwinds the tick so the caller receives the original exception with its traceback.
    static RAISED: RefCell<Option<PyErr>> = const { RefCell::new(None) };
}

/// The message of the refusal that stands for a Python exception while the engine unwinds.
const PYTHON_RAISED: &str = "a Python function raised an exception";

/// Keeps the exception a Python function raised and returns the refusal that carries the engine out of the tick.
pub fn python_raised(error: PyErr) -> Error {
    RAISED.with(|kept| kept.replace(Some(error)));
    Error::NotAllowed(PYTHON_RAISED.to_owned())
}

/// The exception to raise for an engine error: the original exception when a Python function raised it, otherwise the subclass of [`MotesError`] for the error's kind.
pub fn to_python(error: &Error) -> PyErr {
    let raised = RAISED.with(RefCell::take);
    if let Some(original) = raised
        && *error == Error::NotAllowed(PYTHON_RAISED.to_owned())
    {
        return original;
    }
    let message = error.to_string();
    match error {
        Error::InvalidArgument(_) => InvalidArgumentError::new_err(message),
        Error::InvalidSpec(_) => InvalidSpecError::new_err(message),
        Error::UnknownKind(_) => UnknownKindError::new_err(message),
        Error::UnknownField { .. } => UnknownFieldError::new_err(message),
        Error::OutOfRange(_) => OutOfRangeError::new_err(message),
        Error::NotAllowed(_) => NotAllowedError::new_err(message),
        Error::Snapshot(_) => SnapshotError::new_err(message),
        _ => MotesError::new_err(message),
    }
}

/// Converts an engine result for Python.
pub fn py_result<T>(result: Result<T, Error>) -> Result<T, PyErr> {
    result.map_err(|error| to_python(&error))
}

/// The exception for a mote or context object used after its behaviour call returned.
pub fn outside(outside: motes_host::Outside) -> PyErr {
    PyRuntimeError::new_err(outside.to_string())
}

/// Validates that a signed integer lies in `0..=MAX_CELL_ID` (`< 2^53`).
pub fn validate_i128_cell(value: i128) -> PyResult<CellId> {
    if value < 0 {
        return Err(OutOfRangeError::new_err(format!(
            "cell id must be non-negative, received {value}"
        )));
    }
    let Ok(cell) = u64::try_from(value) else {
        return Err(OutOfRangeError::new_err(format!(
            "cell id {value} exceeds the 53-bit limit ({MAX_CELL_ID})"
        )));
    };
    check_cell_id(cell)
}

/// Validates that a `u64` lies in `0..=MAX_CELL_ID` (`< 2^53`).
pub fn check_cell_id(cell: u64) -> PyResult<CellId> {
    if cell <= MAX_CELL_ID {
        Ok(cell)
    } else {
        Err(OutOfRangeError::new_err(format!(
            "cell id {cell} exceeds the 53-bit limit ({MAX_CELL_ID})"
        )))
    }
}

/// A validated 64-bit cell identifier (`0 <= id <= MAX_CELL_ID`, i.e. `< 2^53`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct ValidCellId(pub CellId);

impl FromPyObject<'_, '_> for ValidCellId {
    type Error = PyErr;

    fn extract(obj: Borrowed<'_, '_, PyAny>) -> PyResult<Self> {
        if obj.is_instance_of::<PyBool>() {
            return Err(PyTypeError::new_err("cell id must be an integer, not bool"));
        }
        let value = match obj.extract::<i128>() {
            Ok(val) => val,
            Err(err) => {
                if err.is_instance_of::<PyOverflowError>(obj.py()) {
                    return Err(OutOfRangeError::new_err(format!(
                        "cell id exceeds the 53-bit limit ({MAX_CELL_ID})"
                    )));
                }
                return Err(err);
            }
        };
        validate_i128_cell(value).map(Self)
    }
}

/// Acquires a mutex without blocking, raising `RuntimeError` if already locked or poisoned.
pub fn lock_mutex<'a, T>(mutex: &'a Mutex<T>, busy: &str) -> PyResult<MutexGuard<'a, T>> {
    match mutex.try_lock() {
        Ok(guard) => Ok(guard),
        Err(TryLockError::WouldBlock) => Err(PyRuntimeError::new_err(busy.to_owned())),
        Err(TryLockError::Poisoned(_)) => {
            Err(PyRuntimeError::new_err("a panic left it in an unknown state"))
        }
    }
}
