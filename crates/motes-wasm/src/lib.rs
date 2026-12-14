//! The WebAssembly build of the `motes` engine.
//!
//! These exports are the engine side of the npm package `@mearman/motes-wasm`, whose hand-written TypeScript layer gives them a TypeScript API. Behaviours are JavaScript functions the engine calls once per mote; while one runs, the `pass*` functions act on the mote it is visiting (see [`motes_host`]), and fields and kinds are named by their index in the specification so no string crosses the boundary on the hot path. The registered models, search and analysis cross as JSON text and come back through `JSON.parse` (see `scenario`). Every export is reached through `wasm-bindgen`, so the modules are private.
#![forbid(unsafe_code)]

mod atlas;
mod cell;
mod functions;
mod host;
mod pass;
mod scenario;
mod space;
mod world;
