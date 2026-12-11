# motes-wasm

The WebAssembly build of the `motes` engine. `scripts/build-wasm.sh` compiles it with `wasm-bindgen` and `wasm-opt` into the npm package `@mearman/motes-wasm`, whose TypeScript layer and documentation live in `packages/motes-wasm/`. The exports here are the engine side of that layer and are not meant to be called directly.
