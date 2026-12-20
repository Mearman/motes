/**
 * Search over a model's parameters and sensitivity analysis: the Rust library's searchers and analyses run by the WebAssembly engine (`@mearman/motes-wasm`), so a search writes the same log, byte for byte, as the Rust crate, the Python package and the `motes` command line. `recordLink` and `recordLinks` give each run of a log the share link the command line writes in its row, and `shareLink` the link of any model run.
 */
export {
  analyseSensitivity,
  createAnalysis,
  createSearch,
  evaluateRun,
  mergeLogs,
  recordLink,
  recordLinks,
  runSearch,
  shareLink,
} from "@mearman/motes-wasm";
export type {
  Analysis,
  AnalysisOptions,
  AnalysisOutcome,
  Candidate,
  Estimate,
  Evaluate,
  Evaluation,
  EvaluationRecord,
  MethodSpec,
  ModelRun,
  ObjectiveSpec,
  ParameterSpace,
  ParameterSpec,
  ParameterValue,
  RangeSpec,
  ReproductionSpec,
  RunRequest,
  Search,
  SearcherSpec,
  SearchHooks,
  SearchOptions,
  SearchOutcome,
  Subject,
} from "@mearman/motes-wasm";
