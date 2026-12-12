import { useId } from "react";
import type { ReactElement } from "react";
import type {
  ModelDefinition,
  ObjectiveSpec,
  ParameterSpec,
  ParameterValue,
  RangeSpec,
  SearcherSpec,
} from "@mearman/motes-wasm";
import { parseSearcher } from "../codec.ts";
import { fullRange, SEARCHERS, singleObjective } from "../experiment.ts";
import type { Experiment } from "../experiment.ts";

/** The properties of the experiment form. */
interface ExperimentFormProps {
  readonly experiment: Experiment;
  readonly model: ModelDefinition;
  /** The metrics the model reports, in order. */
  readonly metrics: readonly string[];
  readonly onChange: (experiment: Experiment) => void;
  /** Whether a search is running, while the settings are locked. */
  readonly locked: boolean;
}

/** The analyses a method switch starts from. */
const MORRIS_DEFAULT = { levels: 4, name: "morris", trajectories: 4 } as const;
const SOBOL_DEFAULT = { name: "sobol", samples: 16 } as const;

/**
 * A record without one key.
 * @param record - The record.
 * @param key - The key to leave out.
 * @returns A copy without it.
 */
function without<V>(record: Readonly<Record<string, V>>, key: string): Record<string, V> {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
}

/** A labelled number input that reports only finite numbers, so a half-typed value never reaches the experiment. */
function NumberField(props: {
  readonly label: string;
  readonly value: number | undefined;
  readonly onChange: (value: number | undefined) => void;
  readonly hint?: string;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number | "any";
  /** Whether an empty field means "the searcher's default". */
  readonly optional?: boolean;
}): ReactElement {
  const { hint, label, max, min, onChange, optional = false, step = 1, value } = props;
  const id = useId();
  const hintId = useId();

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        aria-describedby={hint === undefined ? undefined : hintId}
        id={id}
        inputMode={step === 1 ? "numeric" : "decimal"}
        max={max}
        min={min}
        onChange={(event) => {
          const text = event.target.value.trim();
          if (text === "" && optional) {
            onChange(undefined);

            return;
          }
          const parsed = Number(text);
          if (text !== "" && Number.isFinite(parsed)) {
            onChange(parsed);
          }
        }}
        placeholder={optional ? "default" : undefined}
        step={step}
        type="number"
        value={value ?? ""}
      />
      {hint === undefined ? undefined : (
        <p className="hint" id={hintId}>
          {hint}
        </p>
      )}
    </div>
  );
}

function declared(spec: ParameterSpec): string {
  if (spec.kind === "choice") {
    return `one of ${spec.choices.map(String).join(", ")}`;
  }
  const scale = spec.kind === "real" && spec.scale === "log" ? ", log scale" : "";
  const unit = spec.unit === undefined ? "" : ` ${spec.unit}`;

  return `${spec.kind} from ${String(spec.min)} to ${String(spec.max)}${unit}${scale}`;
}

/** One parameter: held at a value or varied over a range within its declared one. */
function ParameterRow(props: {
  readonly name: string;
  readonly spec: ParameterSpec;
  readonly experiment: Experiment;
  readonly fallback: ParameterValue;
  readonly onChange: (experiment: Experiment) => void;
}): ReactElement {
  const { experiment, fallback, name, onChange, spec } = props;
  const modeId = useId();
  const range = experiment.ranges[name];
  const value = experiment.values[name] ?? fallback;
  const otherRanges = without(experiment.ranges, name);
  const otherValues = without(experiment.values, name);
  const setRange = (next: RangeSpec): void => {
    onChange({
      ...experiment,
      ranges: { ...experiment.ranges, [name]: next },
      values: otherValues,
    });
  };
  const setValue = (next: ParameterValue): void => {
    onChange({ ...experiment, ranges: otherRanges, values: { ...otherValues, [name]: next } });
  };
  const step = spec.kind === "integer" ? 1 : "any";

  return (
    <fieldset className="parameter-row">
      <legend>{name}</legend>
      <p className="hint">Declared: {declared(spec)}.</p>
      <div className="field">
        <label htmlFor={modeId}>Treatment</label>
        <select
          id={modeId}
          onChange={(event) => {
            if (event.target.value === "vary") {
              setRange(fullRange(spec));
            } else {
              setValue(value);
            }
          }}
          value={range === undefined ? "fix" : "vary"}
        >
          <option value="fix">Hold at a value</option>
          <option value="vary">Vary over a range</option>
        </select>
      </div>
      {range === undefined && spec.kind === "choice" ? (
        <ChoiceField
          choices={spec.choices}
          label={`${name} value`}
          onChange={setValue}
          value={value}
        />
      ) : undefined}
      {range === undefined && spec.kind !== "choice" ? (
        <NumberField
          label={`${name} value`}
          max={spec.max}
          min={spec.min}
          onChange={(next) => {
            if (next !== undefined) {
              setValue(next);
            }
          }}
          step={step}
          value={typeof value === "number" ? value : undefined}
        />
      ) : undefined}
      {range !== undefined && "choices" in range && spec.kind === "choice" ? (
        <fieldset className="choices">
          <legend>Choices searched</legend>
          {spec.choices.map((choice) => (
            <label key={String(choice)}>
              <input
                checked={range.choices.includes(choice)}
                onChange={(event) => {
                  const chosen = spec.choices.filter((entry) =>
                    entry === choice ? event.target.checked : range.choices.includes(entry),
                  );
                  if (chosen.length > 0) {
                    setRange({ choices: chosen });
                  }
                }}
                type="checkbox"
              />{" "}
              {String(choice)}
            </label>
          ))}
        </fieldset>
      ) : undefined}
      {range !== undefined && "min" in range && spec.kind !== "choice" ? (
        <div className="pair">
          <NumberField
            label={`${name} from`}
            max={spec.max}
            min={spec.min}
            onChange={(next) => {
              if (next !== undefined) {
                setRange({ max: range.max, min: next });
              }
            }}
            step={step}
            value={range.min}
          />
          <NumberField
            label={`${name} to`}
            max={spec.max}
            min={spec.min}
            onChange={(next) => {
              if (next !== undefined) {
                setRange({ max: next, min: range.min });
              }
            }}
            step={step}
            value={range.max}
          />
        </div>
      ) : undefined}
    </fieldset>
  );
}

function ChoiceField(props: {
  readonly label: string;
  readonly choices: readonly ParameterValue[];
  readonly value: ParameterValue;
  readonly onChange: (value: ParameterValue) => void;
}): ReactElement {
  const { choices, label, onChange, value } = props;
  const id = useId();

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        onChange={(event) => {
          const chosen = choices.find((choice) => String(choice) === event.target.value);
          if (chosen !== undefined) {
            onChange(chosen);
          }
        }}
        value={String(value)}
      >
        {choices.map((choice) => (
          <option key={String(choice)} value={String(choice)}>
            {String(choice)}
          </option>
        ))}
      </select>
    </div>
  );
}

function ObjectiveRow(props: {
  readonly objective: ObjectiveSpec;
  readonly metrics: readonly string[];
  readonly position: number;
  readonly onChange: (objective: ObjectiveSpec | undefined) => void;
}): ReactElement {
  const { metrics, objective, onChange, position } = props;
  const metricId = useId();
  const directionId = useId();
  const options = metrics.includes(objective.name) ? metrics : [objective.name, ...metrics];

  return (
    <fieldset className="objective-row">
      <legend>Objective {position + 1}</legend>
      <div className="field">
        <label htmlFor={metricId}>Metric</label>
        <select
          id={metricId}
          onChange={(event) => {
            onChange({ ...objective, name: event.target.value });
          }}
          value={objective.name}
        >
          {options.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor={directionId}>Direction</label>
        <select
          id={directionId}
          onChange={(event) => {
            onChange({
              ...objective,
              direction: event.target.value === "maximise" ? "maximise" : "minimise",
            });
          }}
          value={objective.direction}
        >
          <option value="minimise">Minimise</option>
          <option value="maximise">Maximise</option>
        </select>
      </div>
      <NumberField
        hint={
          objective.direction === "minimise"
            ? "Optional: a candidate whose mean is above this is infeasible."
            : "Optional: a candidate whose mean is below this is infeasible."
        }
        label="Bound"
        onChange={(bound) => {
          const rest = { direction: objective.direction, name: objective.name };
          onChange(bound === undefined ? rest : { ...rest, bound });
        }}
        optional
        step="any"
        value={objective.bound}
      />
      <button
        onClick={() => {
          onChange(undefined);
        }}
        type="button"
      >
        Remove objective {position + 1}
      </button>
    </fieldset>
  );
}

/** The settings each searcher takes, with their labels; every one is optional and takes the searcher's default when empty. */
const SETTINGS: Readonly<
  Record<
    SearcherSpec["name"],
    readonly { readonly key: string; readonly label: string; readonly whole: boolean }[]
  >
> = {
  annealing: [
    { key: "initialTemperature", label: "Initial temperature", whole: false },
    { key: "finalTemperature", label: "Final temperature", whole: false },
    { key: "coolingMoves", label: "Cooling moves", whole: true },
    { key: "stepSize", label: "Step size (unit cube)", whole: false },
  ],
  bayesian: [
    { key: "initialSamples", label: "Initial samples", whole: true },
    { key: "candidateCount", label: "Random points per proposal", whole: true },
    { key: "localCount", label: "Local points per proposal", whole: true },
  ],
  cmaes: [
    { key: "populationSize", label: "Population size", whole: true },
    { key: "initialSigma", label: "Initial step size", whole: false },
  ],
  genetic: [
    { key: "populationSize", label: "Population size", whole: true },
    { key: "eliteCount", label: "Elite count", whole: true },
    { key: "tournamentSize", label: "Tournament size", whole: true },
  ],
  grid: [{ key: "levels", label: "Levels per parameter", whole: true }],
  "latin-hypercube": [{ key: "samples", label: "Samples", whole: true }],
  nsga2: [{ key: "populationSize", label: "Population size", whole: true }],
  random: [],
  sobol: [],
};

function setting(searcher: SearcherSpec, key: string): number | undefined {
  const value: unknown = Object.entries(searcher).find(([name]) => name === key)?.[1];

  return typeof value === "number" ? value : undefined;
}

/**
 * The settings of an experiment: the parameters held or varied, the objectives, the searcher and its settings, the budget, replicates, seed, batch size, ticks, shard and sensitivity analysis.
 * @param props - The experiment, its model and metrics, and where changes go.
 * @returns The form.
 */
export function ExperimentForm(props: ExperimentFormProps): ReactElement {
  const { experiment, locked, metrics, model, onChange } = props;
  const searcherId = useId();
  const methodId = useId();
  const sensitivityMetricId = useId();
  const multi = !singleObjective(experiment.searcher);
  const set = (change: Partial<Experiment>): void => {
    onChange({ ...experiment, ...change });
  };
  const { method } = experiment.sensitivity;

  return (
    <fieldset className="experiment-form" disabled={locked}>
      <legend className="visually-hidden">Experiment settings</legend>
      <section aria-labelledby={`${searcherId}-parameters`} className="panel">
        <h2 id={`${searcherId}-parameters`}>Parameters</h2>
        {Object.entries(model.parameters).map(([name, spec]) => {
          const fallback = model.defaults[name];
          if (fallback === undefined) {
            throw new RangeError(`${model.id} declares ${name} without a default`);
          }

          return (
            <ParameterRow
              experiment={experiment}
              fallback={fallback}
              key={name}
              name={name}
              onChange={onChange}
              spec={spec}
            />
          );
        })}
      </section>
      <section aria-labelledby={`${searcherId}-objectives`} className="panel">
        <h2 id={`${searcherId}-objectives`}>Objectives</h2>
        {experiment.objectives.map((objective, position) => (
          <ObjectiveRow
            key={objective.name}
            metrics={metrics}
            objective={objective}
            onChange={(next) => {
              set({
                objectives: experiment.objectives.flatMap((entry, index) => {
                  if (index !== position) {
                    return [entry];
                  }

                  return next === undefined ? [] : [next];
                }),
              });
            }}
            position={position}
          />
        ))}
        <button
          disabled={!multi && experiment.objectives.length > 0}
          onClick={() => {
            const unused = metrics.find(
              (name) => !experiment.objectives.some((objective) => objective.name === name),
            );
            if (unused !== undefined) {
              set({
                objectives: [...experiment.objectives, { direction: "minimise", name: unused }],
              });
            }
          }}
          type="button"
        >
          Add an objective
        </button>
        {multi ? undefined : (
          <p className="hint">
            This searcher optimises one objective; choose a grid, random, Latin hypercube, Sobol or
            NSGA-II search for several.
          </p>
        )}
      </section>
      <section aria-labelledby={`${searcherId}-search`} className="panel">
        <h2 id={`${searcherId}-search`}>Search</h2>
        <div className="field">
          <label htmlFor={searcherId}>Searcher</label>
          <select
            id={searcherId}
            onChange={(event) => {
              set({ searcher: parseSearcher({ name: event.target.value }) });
            }}
            value={experiment.searcher.name}
          >
            {SEARCHERS.map((entry) => (
              <option key={entry.name} value={entry.name}>
                {entry.label}
              </option>
            ))}
          </select>
        </div>
        {SETTINGS[experiment.searcher.name].map((entry) => (
          <NumberField
            key={entry.key}
            label={entry.label}
            min={entry.whole ? 1 : 0}
            onChange={(value) => {
              set({ searcher: parseSearcher({ ...experiment.searcher, [entry.key]: value }) });
            }}
            optional
            step={entry.whole ? 1 : "any"}
            value={setting(experiment.searcher, entry.key)}
          />
        ))}
        <div className="pair">
          <NumberField
            hint="The most model runs to spend."
            label="Budget"
            min={1}
            onChange={(budget) => {
              if (budget !== undefined) {
                set({ budget });
              }
            }}
            value={experiment.budget}
          />
          <NumberField
            hint="Runs per candidate, averaged; each replicate uses the same seed for every candidate."
            label="Replicates"
            min={1}
            onChange={(replicates) => {
              if (replicates !== undefined) {
                set({ replicates });
              }
            }}
            value={experiment.replicates}
          />
        </div>
        <div className="pair">
          <NumberField
            label="Search seed"
            min={0}
            onChange={(seed) => {
              if (seed !== undefined) {
                set({ seed });
              }
            }}
            value={experiment.seed}
          />
          <NumberField
            hint="Candidates proposed at once; part of what makes the search reproducible."
            label="Batch size"
            min={1}
            onChange={(batchSize) => {
              if (batchSize !== undefined) {
                set({ batchSize });
              }
            }}
            value={experiment.batchSize}
          />
        </div>
        <NumberField
          hint={`Ticks each run lasts before its metrics are read; the model's baseline is ${String(model.baselineTicks)}.`}
          label="Ticks per run"
          min={0}
          onChange={(ticks) => {
            if (ticks !== undefined) {
              set({ ticks });
            }
          }}
          value={experiment.ticks}
        />
        <div className="pair">
          <NumberField
            hint="Run only this shard of the search, as motes search --shard i/n."
            label="Shard"
            min={1}
            onChange={(index) => {
              if (index !== undefined) {
                set({ shard: { ...experiment.shard, index } });
              }
            }}
            value={experiment.shard.index}
          />
          <NumberField
            label="of shards"
            min={1}
            onChange={(count) => {
              if (count !== undefined) {
                set({ shard: { ...experiment.shard, count } });
              }
            }}
            value={experiment.shard.count}
          />
        </div>
      </section>
      <section aria-labelledby={`${searcherId}-sensitivity`} className="panel">
        <h2 id={`${searcherId}-sensitivity`}>Sensitivity analysis</h2>
        <div className="field">
          <label htmlFor={sensitivityMetricId}>Metric</label>
          <select
            id={sensitivityMetricId}
            onChange={(event) => {
              set({ sensitivity: { ...experiment.sensitivity, metric: event.target.value } });
            }}
            value={experiment.sensitivity.metric}
          >
            {metrics.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={methodId}>Method</label>
          <select
            id={methodId}
            onChange={(event) => {
              set({
                sensitivity: {
                  ...experiment.sensitivity,
                  method: event.target.value === "sobol" ? SOBOL_DEFAULT : MORRIS_DEFAULT,
                },
              });
            }}
            value={method.name}
          >
            <option value="morris">Morris elementary effects</option>
            <option value="sobol">Sobol indices</option>
          </select>
        </div>
        {method.name === "morris" ? (
          <div className="pair">
            <NumberField
              label="Levels"
              min={2}
              onChange={(levels) => {
                if (levels !== undefined) {
                  set({
                    sensitivity: { ...experiment.sensitivity, method: { ...method, levels } },
                  });
                }
              }}
              value={method.levels}
            />
            <NumberField
              label="Trajectories"
              min={1}
              onChange={(trajectories) => {
                if (trajectories !== undefined) {
                  set({
                    sensitivity: { ...experiment.sensitivity, method: { ...method, trajectories } },
                  });
                }
              }}
              value={method.trajectories}
            />
          </div>
        ) : (
          <NumberField
            hint="Base samples; the analysis runs the model samples times (parameters + 2)."
            label="Samples"
            min={1}
            onChange={(samples) => {
              if (samples !== undefined) {
                set({ sensitivity: { ...experiment.sensitivity, method: { ...method, samples } } });
              }
            }}
            value={method.samples}
          />
        )}
      </section>
    </fieldset>
  );
}
