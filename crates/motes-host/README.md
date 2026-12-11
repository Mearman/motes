# motes-host

The glue the language bindings of the `motes` crate share. A behaviour written in a host language (TypeScript through WebAssembly, Python through PyO3) is called from inside a pass, and calls back into the engine for the mote it is visiting; this crate holds that mote for the length of the call, so the host's mote and context objects can reach it without holding a reference across ticks. Not published.
