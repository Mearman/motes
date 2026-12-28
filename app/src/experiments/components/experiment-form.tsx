import {
  Badge,
  Button,
  Checkbox,
  Fieldset,
  Group,
  List,
  NativeSelect,
  NumberInput,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import IconPlus from "@tabler/icons-react/icons/IconPlus";
import { useId, useMemo } from "react";
import type { ReactElement } from "react";
import type {
  ObjectiveSpec,
  Observation,
  ParameterSpec,
  ParameterValue,
  RangeSpec,
  SearcherSpec,
} from "@mearman/motes-wasm";
import { suggestedObservation } from "@mearman/motes-wasm";
import { parseSearcher } from "../codec.ts";
import { fullRange, SEARCHERS, singleObjective } from "../experiment.ts";
import type { Experiment } from "../experiment.ts";
import { metricGroups, samplesOf, STATISTICS, suggested, withTicks } from "../observation.ts";
import type { MetricGroup } from "../observation.ts";
import type { Target } from "../target.ts";
import { form, pairGrid, panel, row, variedFieldset } from "./experiments.css.ts";

/** The properties of the experiment form. */
interface ExperimentFormProps {
  readonly experiment: Experiment;
  readonly model: Target;
  /** The metrics the model reports at the end of a run, in order. */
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

/** A labelled number input that reports only finite numbers, whole ones where it takes whole ones, so a half-typed value never reaches the experiment. */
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

  return (
    <NumberInput
      allowDecimal={step !== 1}
      allowNegative={min === undefined || min < 0}
      clampBehavior="none"
      description={hint}
      label={label}
      onChange={(next) => {
        if (next === "" && optional) {
          onChange(undefined);

          return;
        }
        if (
          typeof next === "number" &&
          (step === 1 ? Number.isSafeInteger(next) : Number.isFinite(next))
        ) {
          onChange(next);
        }
      }}
      placeholder={optional ? "default" : undefined}
      size="xs"
      value={value ?? ""}
      {...(max === undefined ? {} : { max })}
      {...(min === undefined ? {} : { min })}
      {...(step === "any" ? {} : { step })}
    />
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
  const varied = range !== undefined;

  return (
    <Fieldset
      className={`${row} ${variedFieldset}`}
      data-varied={varied ? "" : undefined}
      legend={name}
    >
      <Group align="center" gap="xs" justify="space-between" wrap="nowrap">
        <Text c="dimmed" size="xs">
          Declared: {declared(spec)}.
        </Text>
        {varied ? (
          <Badge color="moss" size="xs" variant="light">
            Varied
          </Badge>
        ) : undefined}
      </Group>
      <NativeSelect
        label="Treatment"
        onChange={(event) => {
          if (event.target.value === "vary") {
            setRange(fullRange(spec));
          } else {
            setValue(value);
          }
        }}
        size="xs"
        value={varied ? "vary" : "fix"}
      >
        <option value="fix">Hold at a value</option>
        <option value="vary">Vary over a range</option>
      </NativeSelect>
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
        <Fieldset className={row} legend="Choices searched" variant="unstyled">
          {spec.choices.map((choice) => (
            <Checkbox
              checked={range.choices.includes(choice)}
              key={String(choice)}
              label={String(choice)}
              onChange={(event) => {
                const chosen = spec.choices.filter((entry) =>
                  entry === choice ? event.currentTarget.checked : range.choices.includes(entry),
                );
                if (chosen.length > 0) {
                  setRange({ choices: chosen });
                }
              }}
              size="xs"
            />
          ))}
        </Fieldset>
      ) : undefined}
      {range !== undefined && "min" in range && spec.kind !== "choice" ? (
        <SimpleGrid className={pairGrid} cols={2} spacing="sm">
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
        </SimpleGrid>
      ) : undefined}
    </Fieldset>
  );
}

function ChoiceField(props: {
  readonly label: string;
  readonly choices: readonly ParameterValue[];
  readonly value: ParameterValue;
  readonly onChange: (value: ParameterValue) => void;
}): ReactElement {
  const { choices, label, onChange, value } = props;

  return (
    <NativeSelect
      label={label}
      onChange={(event) => {
        const chosen = choices.find((choice) => String(choice) === event.target.value);
        if (chosen !== undefined) {
          onChange(chosen);
        }
      }}
      size="xs"
      value={String(value)}
    >
      {choices.map((choice) => (
        <option key={String(choice)} value={String(choice)}>
          {String(choice)}
        </option>
      ))}
    </NativeSelect>
  );
}

/** A choice of a metric: each metric of an observed run heads its statistics, so the list stays short to read. */
function MetricSelect(props: {
  readonly groups: readonly MetricGroup[];
  readonly value: string;
  readonly onChange: (name: string) => void;
}): ReactElement {
  const { groups, onChange, value } = props;
  const known = groups.some((group) => group.choices.some((choice) => choice.name === value));
  const options = (group: MetricGroup): ReactElement[] =>
    group.choices.map((choice) => (
      <option key={choice.name} value={choice.name}>
        {choice.label}
      </option>
    ));

  return (
    <NativeSelect
      label="Metric"
      onChange={(event) => {
        onChange(event.target.value);
      }}
      size="xs"
      value={value}
    >
      {known ? undefined : <option value={value}>{value}</option>}
      {groups.map((group) =>
        group.choices.length > 1 ? (
          <optgroup key={group.metric} label={group.metric}>
            {options(group)}
          </optgroup>
        ) : (
          options(group)
        ),
      )}
    </NativeSelect>
  );
}

function ObjectiveRow(props: {
  readonly objective: ObjectiveSpec;
  readonly groups: readonly MetricGroup[];
  readonly position: number;
  /** How the replicates count, as the hint of a bound says it: "mean" or "worst replicate". */
  readonly judged: string;
  readonly onChange: (objective: ObjectiveSpec | undefined) => void;
}): ReactElement {
  const { groups, judged, objective, onChange, position } = props;

  return (
    <Fieldset className={row} legend={`Objective ${String(position + 1)}`}>
      <SimpleGrid className={pairGrid} cols={2} spacing="xs">
        <MetricSelect
          groups={groups}
          onChange={(name) => {
            onChange({ ...objective, name });
          }}
          value={objective.name}
        />
        <NativeSelect
          label="Direction"
          onChange={(event) => {
            onChange({
              ...objective,
              direction: event.target.value === "maximise" ? "maximise" : "minimise",
            });
          }}
          size="xs"
          value={objective.direction}
        >
          <option value="minimise">Minimise</option>
          <option value="maximise">Maximise</option>
        </NativeSelect>
      </SimpleGrid>
      <NumberField
        hint={`Optional: a candidate whose ${judged} is ${objective.direction === "minimise" ? "above" : "below"} this is infeasible.`}
        label="Bound"
        onChange={(bound) => {
          const rest = { direction: objective.direction, name: objective.name };
          onChange(bound === undefined ? rest : { ...rest, bound });
        }}
        optional
        step="any"
        value={objective.bound}
      />
      <Button
        color="red"
        onClick={() => {
          onChange(undefined);
        }}
        size="xs"
        variant="subtle"
      >
        Remove objective {position + 1}
      </Button>
    </Fieldset>
  );
}

/** How many samples an observation takes and when; nothing for one the form refuses. */
function SampleNote(props: {
  readonly observe: Observation;
  readonly ticks: number;
}): ReactElement | undefined {
  const { observe, ticks } = props;
  if (observe.every < 1 || observe.from > ticks) {
    return undefined;
  }
  const { count, last } = samplesOf(observe, ticks);

  return (
    <Text size="xs">
      {count === 1 ? "1 sample" : `${String(count)} samples`} of each run, from tick {observe.from}{" "}
      to tick {last}.
      {suggested(observe, ticks) ? " These follow the ticks per run until you change them." : ""}
    </Text>
  );
}

/** Whether the runs are also sampled on their way, and when. */
function ObservationFields(props: {
  readonly experiment: Experiment;
  readonly onChange: (experiment: Experiment) => void;
}): ReactElement {
  const { experiment, onChange } = props;
  const { observe, ...rest } = experiment;

  return (
    <Stack gap={4}>
      <Checkbox
        checked={observe !== undefined}
        label="Observe each run on its way"
        onChange={(event) => {
          onChange(
            event.currentTarget.checked
              ? { ...rest, observe: suggestedObservation(experiment.ticks) }
              : rest,
          );
        }}
        size="xs"
      />
      <Text c="dimmed" size="xs">
        Samples each run after a warm-up, so an objective can ask what a metric does all along, not
        only where it ends.
      </Text>
      {observe === undefined ? undefined : (
        <>
          <SimpleGrid className={pairGrid} cols={2} spacing="sm">
            <NumberField
              label="First tick sampled"
              max={experiment.ticks}
              min={0}
              onChange={(from) => {
                if (from !== undefined) {
                  onChange({ ...rest, observe: { ...observe, from } });
                }
              }}
              value={observe.from}
            />
            <NumberField
              label="Ticks between samples"
              min={1}
              onChange={(every) => {
                if (every !== undefined) {
                  onChange({ ...rest, observe: { ...observe, every } });
                }
              }}
              value={observe.every}
            />
          </SimpleGrid>
          <SampleNote observe={observe} ticks={experiment.ticks} />
          <Text c="dimmed" size="xs">
            Each metric then also has, over its samples:
          </Text>
          <List size="xs">
            {Object.entries(STATISTICS).map(([name, { meaning }]) => (
              <List.Item key={name}>
                <strong>{name}</strong>: {meaning}
              </List.Item>
            ))}
          </List>
        </>
      )}
    </Stack>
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
  const { aggregate = "mean", ...unjudged } = experiment;
  const searcherId = useId();
  const multi = !singleObjective(experiment.searcher);
  const set = (change: Partial<Experiment>): void => {
    onChange({ ...experiment, ...change });
  };
  const observed = experiment.observe !== undefined;
  const groups = useMemo(() => metricGroups(metrics, observed), [metrics, observed]);
  const { method } = experiment.sensitivity;
  const variedCount = Object.keys(experiment.ranges).length;

  return (
    <Fieldset
      aria-label="Experiment settings"
      className={form}
      disabled={locked}
      variant="unstyled"
    >
      <Paper
        aria-labelledby={`${searcherId}-parameters`}
        className={panel}
        component="section"
        withBorder
      >
        <Group align="center" justify="space-between" wrap="nowrap">
          <Title id={`${searcherId}-parameters`} order={2} size="h5">
            Parameters
          </Title>
          <Badge color={variedCount > 0 ? "moss" : "gray"} size="xs" variant="light">
            {variedCount} varied
          </Badge>
        </Group>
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
      </Paper>
      <Paper
        aria-labelledby={`${searcherId}-objectives`}
        className={panel}
        component="section"
        withBorder
      >
        <Group align="center" justify="space-between" wrap="nowrap">
          <Title id={`${searcherId}-objectives`} order={2} size="h5">
            Objectives
          </Title>
          <Badge color="gray" size="xs" variant="light">
            {experiment.objectives.length}
          </Badge>
        </Group>
        {experiment.objectives.map((objective, position) => (
          <ObjectiveRow
            groups={groups}
            judged={aggregate === "worst" ? "worst replicate" : "mean"}
            key={objective.name}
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
        <Button
          disabled={!multi && experiment.objectives.length > 0}
          leftSection={<IconPlus aria-hidden size={16} />}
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
          size="xs"
          variant="light"
        >
          Add an objective
        </Button>
        {multi ? undefined : (
          <Text c="dimmed" size="xs">
            This searcher optimises one objective; choose a grid, random, Latin hypercube, Sobol or
            NSGA-II search for several.
          </Text>
        )}
      </Paper>
      <Paper
        aria-labelledby={`${searcherId}-search`}
        className={panel}
        component="section"
        withBorder
      >
        <Title id={`${searcherId}-search`} order={2} size="h5">
          Search
        </Title>
        <NativeSelect
          label="Searcher"
          onChange={(event) => {
            set({ searcher: parseSearcher({ name: event.target.value }) });
          }}
          size="xs"
          value={experiment.searcher.name}
        >
          {SEARCHERS.map((entry) => (
            <option key={entry.name} value={entry.name}>
              {entry.label}
            </option>
          ))}
        </NativeSelect>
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
        <Stack gap={4}>
          <SimpleGrid className={pairGrid} cols={2} spacing="sm">
            <NumberField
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
              label="Replicates"
              min={1}
              onChange={(replicates) => {
                if (replicates !== undefined) {
                  set({ replicates });
                }
              }}
              value={experiment.replicates}
            />
          </SimpleGrid>
          <Text c="dimmed" size="xs">
            Budget: max runs to spend. Replicates: runs per candidate with shared seeds.
          </Text>
        </Stack>
        <NativeSelect
          description={
            experiment.replicates > 1
              ? "The worst replicate makes a bound hold at every seed."
              : "With 1 replicate both are the same run; set 2 or more for this to matter."
          }
          label="Judge a candidate by"
          onChange={(event) => {
            onChange(
              event.target.value === "worst" ? { ...unjudged, aggregate: "worst" } : unjudged,
            );
          }}
          size="xs"
          value={aggregate}
        >
          <option value="mean">The mean of its replicates</option>
          <option value="worst">Its worst replicate</option>
        </NativeSelect>
        <Stack gap={4}>
          <SimpleGrid className={pairGrid} cols={2} spacing="sm">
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
              label="Batch size"
              min={1}
              onChange={(batchSize) => {
                if (batchSize !== undefined) {
                  set({ batchSize });
                }
              }}
              value={experiment.batchSize}
            />
          </SimpleGrid>
          <Text c="dimmed" size="xs">
            Candidates proposed per batch; seed and batch size determine reproducibility.
          </Text>
        </Stack>
        <NumberField
          hint={`Ticks each run lasts before its metrics are read${model.baselineTicks === undefined ? "" : `; the model's baseline is ${String(model.baselineTicks)}`}.`}
          label="Ticks per run"
          min={0}
          onChange={(ticks) => {
            if (ticks !== undefined) {
              onChange(withTicks(experiment, ticks));
            }
          }}
          value={experiment.ticks}
        />
        <ObservationFields experiment={experiment} onChange={onChange} />
        <Stack gap={4}>
          <SimpleGrid className={pairGrid} cols={2} spacing="sm">
            <NumberField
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
          </SimpleGrid>
          <Text c="dimmed" size="xs">
            Run only this shard of the search or of the sensitivity analysis, as motes search
            --shard i/n and motes analyse --shard i/n.
          </Text>
        </Stack>
      </Paper>
      <Paper
        aria-labelledby={`${searcherId}-sensitivity`}
        className={panel}
        component="section"
        withBorder
      >
        <Title id={`${searcherId}-sensitivity`} order={2} size="h5">
          Sensitivity analysis
        </Title>
        <MetricSelect
          groups={groups}
          onChange={(metric) => {
            set({ sensitivity: { ...experiment.sensitivity, metric } });
          }}
          value={experiment.sensitivity.metric}
        />
        <NativeSelect
          label="Method"
          onChange={(event) => {
            set({
              sensitivity: {
                ...experiment.sensitivity,
                method: event.target.value === "sobol" ? SOBOL_DEFAULT : MORRIS_DEFAULT,
              },
            });
          }}
          size="xs"
          value={method.name}
        >
          <option value="morris">Morris elementary effects</option>
          <option value="sobol">Sobol indices</option>
        </NativeSelect>
        {method.name === "morris" ? (
          <SimpleGrid className={pairGrid} cols={2} spacing="sm">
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
          </SimpleGrid>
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
      </Paper>
    </Fieldset>
  );
}
