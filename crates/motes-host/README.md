# motes-host

The glue the language bindings of the `motes` crate share. A behaviour written in a host language (TypeScript through WebAssembly, Python through PyO3) is called from inside a pass, and calls back into the engine for the mote it is visiting; this crate holds that mote for the length of the call, so the host's mote and context objects can reach it without holding a reference across ticks. Not published.

It also holds the surface both packages expose over the library's registered scenario models and its search and sensitivity analysis, as plain data: the models and their worlds (`scenario`), search and analysis requests read from JSON text (`request`, `analysis`, whose shards merge into the unsharded indices), and a search driven a step at a time with shards and their merge (`stepped`). Both bindings are thin layers over these modules, so they expose the same thing; [`docs/bindings.md`](../../docs/bindings.md) describes it.
