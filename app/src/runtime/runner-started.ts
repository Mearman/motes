/** What the runner of Python models posts once Pyodide and the engine have loaded, before its first answer. The page waits for a tick only from then on, since the start may download the interpreter. */
export const RUNNER_STARTED = "runner-started";
