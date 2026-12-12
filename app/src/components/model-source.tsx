import type { SourceDiagnostic } from "@mearman/motes/blocks";
import type { ModelDefinition } from "@mearman/motes-wasm";
import { fnv1a64 } from "@mearman/motes/web";
import { useEffect, useState } from "react";
import type { ReactElement, SyntheticEvent } from "react";
import { loadMotesApiTypes } from "../editor/api-types.ts";
import { ModelEditor } from "../editor/editor.tsx";
import { loadLanguageAsset } from "../editor/language-assets.ts";
import { runPythonModel } from "../runtime/python-client.ts";

/** The TypeScript sources of the models written as examples on the engine package, by file name, each loaded as text on first use. A registered model without one shows no TypeScript source. */
const TYPESCRIPT_SOURCES = import.meta.glob<string>("../../../examples/typescript/*.ts", {
  import: "default",
  query: "?raw",
});
/** The Python sources of the models written as examples on the Python package, by file name. */
const PYTHON_SOURCES = import.meta.glob<string>("../../../examples/python/*.py", {
  import: "default",
  query: "?raw",
});
const DEFAULT_SEED = 1;
const DEFAULT_TICKS = 50;

/** A language a model's source is shown in. */
type SourceLanguage = "python" | "typescript";

interface SourceFile {
  readonly fileName: string;
  readonly load: () => Promise<string>;
}

/**
 * The source files of a model, by language: its TypeScript module and its Python module, each when the examples hold one.
 * @param model - The model.
 * @returns The files.
 */
function sourcesOf(model: ModelDefinition): ReadonlyMap<SourceLanguage, SourceFile> {
  const files = new Map<SourceLanguage, SourceFile>();
  const typescript = TYPESCRIPT_SOURCES[`../../../examples/typescript/${model.id}.ts`];
  if (typescript !== undefined) {
    files.set("typescript", { fileName: `${model.id}.ts`, load: typescript });
  }
  const module = model.id.replaceAll("-", "_");
  const python = PYTHON_SOURCES[`../../../examples/python/${module}.py`];
  if (python !== undefined) {
    files.set("python", { fileName: `${module}.py`, load: python });
  }

  return files;
}

/** The state of a Python run: idle, running, the world it gave, or the exception it raised. */
type RunState =
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "idle" }
  | { readonly kind: "ran"; readonly tick: number; readonly digest: string }
  | { readonly kind: "running" };

/**
 * The diagnostic of a Python exception at the line of the model it points at.
 * @param source - The model's source.
 * @param line - The line, counted from 1.
 * @param message - The exception.
 * @returns The diagnostic spanning the line.
 */
function diagnosticAt(source: string, line: number, message: string): SourceDiagnostic {
  const lines = source.split("\n");
  const start = lines.slice(0, line - 1).reduce((offset, text) => offset + text.length + 1, 0);

  return {
    length: lines[line - 1]?.length ?? 0,
    message,
    severity: "error",
    start,
    syntactic: false,
  };
}

/** The props of {@link ModelSource}. */
interface ModelSourceProps {
  readonly model: ModelDefinition;
}

/**
 * The source of a model in the block editor, with a switch between its TypeScript and its Python module when it has both. A Python model runs in Pyodide on the motes engine for a number of ticks from a seed, giving the world's tick and the digest of its snapshot, which equal the registered model's for the same seed; an exception it raises is marked on its line.
 * @param props - The model.
 * @returns The section.
 */
export function ModelSource(props: ModelSourceProps): ReactElement | null {
  const { model } = props;
  const files = sourcesOf(model);
  const [language, setLanguage] = useState<SourceLanguage>("typescript");
  const [sources, setSources] = useState<Partial<Record<SourceLanguage, string>>>({});
  const [shipped, setShipped] = useState<Partial<Record<SourceLanguage, string>>>({});
  const [seed, setSeed] = useState(DEFAULT_SEED);
  const [ticks, setTicks] = useState(DEFAULT_TICKS);
  const [run, setRun] = useState<RunState>({ kind: "idle" });
  const [diagnostics, setDiagnostics] = useState<readonly SourceDiagnostic[]>([]);
  const file = files.get(language);
  const source = sources[language];

  useEffect(() => {
    if (file === undefined || shipped[language] !== undefined) {
      return undefined;
    }
    let live = true;
    void file.load().then((text) => {
      if (live) {
        setShipped((known) => ({ ...known, [language]: text }));
        setSources((known) => ({ ...known, [language]: text }));
      }
    });

    return () => {
      live = false;
    };
  }, [file, language, shipped]);

  if (files.size === 0) {
    return null;
  }
  const runModel = (event: SyntheticEvent): void => {
    event.preventDefault();
    if (source === undefined) {
      return;
    }
    setRun({ kind: "running" });
    void runPythonModel({ seed, source, ticks }).then((result) => {
      if (result.type === "ran") {
        setDiagnostics([]);
        setRun({ digest: fnv1a64(result.snapshot), kind: "ran", tick: result.tick });
      } else {
        setDiagnostics(
          result.line === undefined ? [] : [diagnosticAt(source, result.line, result.message)],
        );
        setRun({ kind: "failed", message: result.message });
      }
    });
  };
  let outcome = "";
  if (run.kind === "running") {
    outcome = "Running in Python";
  } else if (run.kind === "ran") {
    outcome = `Tick ${String(run.tick)}, snapshot digest ${run.digest}`;
  } else if (run.kind === "failed") {
    outcome = run.message;
  }

  return (
    <section aria-label="Model source" className="model-source">
      <h2>Source</h2>
      {files.size > 1 ? (
        <div aria-label="Source language" role="tablist">
          {[...files.keys()].map((choice) => (
            <button
              aria-selected={choice === language}
              key={choice}
              onClick={() => {
                setLanguage(choice);
                setRun({ kind: "idle" });
                setDiagnostics([]);
              }}
              role="tab"
              type="button"
            >
              {choice === "python" ? "Python" : "TypeScript"}
            </button>
          ))}
        </div>
      ) : undefined}
      {source !== undefined && file !== undefined ? (
        <ModelEditor
          diagnostics={diagnostics}
          fileName={file.fileName}
          key={language}
          loadApiTypes={loadMotesApiTypes}
          loadAsset={loadLanguageAsset}
          onChange={(text) => {
            setSources((known) => ({ ...known, [language]: text }));
          }}
          source={source}
        />
      ) : (
        <p role="status">Loading the source.</p>
      )}
      {source !== undefined && source !== shipped[language] ? (
        <button
          onClick={() => {
            setSources((known) => ({ ...known, [language]: shipped[language] }));
          }}
          type="button"
        >
          Restore the shipped source
        </button>
      ) : undefined}
      {language === "python" ? (
        <form aria-label="Run in Python" className="python-run" onSubmit={runModel}>
          <label>
            Seed{" "}
            <input
              min={0}
              onChange={(event) => {
                setSeed(Number(event.target.value));
              }}
              type="number"
              value={seed}
            />
          </label>
          <label>
            Ticks{" "}
            <input
              min={0}
              onChange={(event) => {
                setTicks(Number(event.target.value));
              }}
              type="number"
              value={ticks}
            />
          </label>
          <button disabled={run.kind === "running" || source === undefined} type="submit">
            Run in Python
          </button>
          <output aria-label="Python run">{outcome}</output>
        </form>
      ) : undefined}
    </section>
  );
}
