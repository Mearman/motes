import { Button, Code, NativeSelect, Paper, Stack, Text, Title } from "@mantine/core";
import IconRoute from "@tabler/icons-react/icons/IconRoute";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactElement } from "react";
import type { MotesDocument } from "@mearman/motes/document";
import type { Trace, TracedVisit } from "@mearman/motes/web";
import { rulesOf, tracedProgram } from "../runtime/traced-program.ts";
import type { Probe, TraceableRule } from "../runtime/traced-program.ts";
import { showStep, useSourceDocument } from "../workbench/trace-store.ts";
import { partRow, stepList, stepRow, stepValue } from "./trace-panel.css.ts";

const ICON = 14;
/** What `findIndex` gives when no entry matches: a click between the steps. */
const NOWHERE = -1;

type Traced = Extract<Trace, { outcome: "traced" }>;

/** What the panel last did: a trace under way, or one that ended, with what its numbers stand for and the document it is of. */
interface Asked {
  readonly document: MotesDocument;
  readonly probes: readonly Probe[];
  readonly rule: TraceableRule;
  /** What it found, or undefined while it is under way. */
  readonly trace: Trace | undefined;
}

/** The step the panel is on: which visit, and which of its steps. */
interface Place {
  readonly visit: number;
  readonly step: number;
}

const FIRST: Place = { step: 0, visit: 0 };

function counted(count: number, one: string, many: string): string {
  return `${count.toLocaleString("en-GB")} ${count === 1 ? one : many}`;
}

/**
 * What a trace says before its steps: the tick, and how many motes the rule came to.
 * @param rule - The rule's name.
 * @param trace - The trace.
 * @returns The sentences.
 */
function summaryOf(rule: string, trace: Traced): string {
  const { omitted, tick, visited, visits } = trace;
  const when = `Tick ${String(tick)} to ${String(tick + 1)}: `;
  if (visited === 0) {
    return `${when}"${rule}" visited no motes.`;
  }
  if (visits.length === 0) {
    return `${when}"${rule}" visited ${counted(visited, "mote", "motes")}, none in this cell.`;
  }
  const here = `${when}"${rule}" visited ${counted(visits.length, "mote", "motes")} in this cell.`;

  return omitted === 0
    ? here
    : `${here} ${counted(omitted, "later step is", "later steps are")} left out.`;
}

/** The properties of {@link Steps}. */
interface StepsProps {
  readonly label: string;
  readonly probes: readonly Probe[];
  readonly steps: TracedVisit["steps"];
  /** The step chosen. */
  readonly chosen: number;
  readonly onChoose: (step: number) => void;
}

/**
 * The steps of a visit in the order the rule took them, one of them chosen: by a click, or with the arrow keys, Home and End once the list has the focus.
 * @param props - The steps, what they stand for and the one chosen.
 * @returns The list.
 */
function Steps(props: StepsProps): ReactElement {
  const { chosen, label, onChoose, probes, steps } = props;
  const id = useId();
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    row.current?.scrollIntoView({ block: "nearest" });
  }, [chosen, steps]);
  const last = steps.length - 1;
  const optionId = (step: number): string => `${id}-${String(step)}`;
  const move = (event: KeyboardEvent): void => {
    const moves: Readonly<Record<string, number>> = {
      ArrowDown: Math.min(last, chosen + 1),
      ArrowUp: Math.max(0, chosen - 1),
      End: last,
      Home: 0,
    };
    const next = moves[event.key];
    if (next !== undefined) {
      event.preventDefault();
      onChoose(next);
    }
  };

  const choose = (event: MouseEvent<HTMLDivElement>): void => {
    const { target } = event;
    const step =
      target instanceof Node
        ? [...event.currentTarget.children].findIndex((option) => option.contains(target))
        : NOWHERE;
    if (step !== NOWHERE) {
      onChoose(step);
    }
  };

  return (
    <div
      aria-activedescendant={optionId(chosen)}
      aria-label={label}
      className={stepList}
      onClick={choose}
      onKeyDown={move}
      role="listbox"
      tabIndex={0}
    >
      {steps.map(({ probe, value }, index) => (
        <div
          aria-selected={index === chosen}
          className={value === undefined ? stepRow : `${stepRow} ${partRow}`}
          id={optionId(index)}
          key={optionId(index)}
          ref={index === chosen ? row : undefined}
          role="option"
        >
          <span>{probes[probe]?.text}</span>
          {value === undefined ? undefined : <b className={stepValue}>{value}</b>}
        </div>
      ))}
    </div>
  );
}

/** The properties of {@link TracePanel}. */
interface TracePanelProps {
  /** Runs a traced program for the motes in the cell inspected. */
  readonly trace: (program: string) => Promise<Trace>;
}

/**
 * Explains a rule by what it did: traces one rule of the model over the next tick for the motes in the cell inspected and lists each statement it came to and each value its expressions gave, with the step chosen marked in the source. The tick is computed in a world of its own, so the stage stays where it is. Nothing is drawn while the stage runs a model that is not a block model.
 * @param props - What runs a trace.
 * @returns The section, or undefined without a rule to trace.
 */
export function TracePanel(props: TracePanelProps): ReactElement | undefined {
  const document = useSourceDocument();
  const rules = useMemo(() => (document === undefined ? [] : rulesOf(document)), [document]);
  const [chosen, setChosen] = useState(0);
  const [asked, setAsked] = useState<Asked>();
  const [place, setPlace] = useState(FIRST);
  /** The trace asked for last, whose answer is the only one shown. */
  const latest = useRef<Asked>(undefined);
  useEffect(
    () => () => {
      latest.current = undefined;
      showStep(undefined);
    },
    [],
  );
  const rule = rules[chosen] ?? rules[0];
  if (document === undefined || rule === undefined) {
    return undefined;
  }
  // A trace is of the document it was asked of, so an edit takes it away.
  const last = asked?.document === document ? asked : undefined;
  const found = last?.trace?.outcome === "traced" ? last.trace : undefined;
  const visit = found?.visits[place.visit];
  const go = (trace: Trace, probes: readonly Probe[], to: Place): void => {
    const step = trace.outcome === "traced" ? trace.visits[to.visit]?.steps[to.step] : undefined;
    const path = step === undefined ? undefined : probes[step.probe]?.path;
    setPlace(to);
    showStep(path === undefined ? undefined : { document, path });
  };
  const run = (): void => {
    const { probes, program } = tracedProgram(document, rule.path);
    const asking: Asked = { document, probes, rule, trace: undefined };
    showStep(undefined);
    latest.current = asking;
    setAsked(asking);
    void props
      .trace(program)
      .catch((error: unknown): Trace => ({
        outcome: "refused",
        reason: error instanceof Error ? error.message : String(error),
      }))
      .then((trace) => {
        if (latest.current === asking) {
          setAsked({ ...asking, trace });
          go(trace, probes, FIRST);
        }
      });
  };
  const busy = last !== undefined && last.trace === undefined;
  const problem = last?.trace?.outcome === "refused" ? last.trace.reason : found?.failure;

  return (
    <Paper aria-label="Trace a rule" component="section" p="xs" radius="md" withBorder>
      <Stack gap="xs">
        <Title order={3} size="sm">
          Trace a rule
        </Title>
        <NativeSelect
          data={rules.map(({ name, tier }, index) => ({
            label: tier === undefined ? name : `${name} (${tier})`,
            value: String(index),
          }))}
          label="Rule"
          onChange={(event) => {
            setChosen(Number(event.currentTarget.value));
          }}
          size="xs"
          value={String(rules.indexOf(rule))}
        />
        <Button
          leftSection={<IconRoute aria-hidden size={ICON} />}
          loading={busy}
          onClick={run}
          size="xs"
          variant="light"
        >
          Trace the next tick
        </Button>
        <Text aria-label="Trace" c="dimmed" component="output" display="block" size="xs">
          {last === undefined
            ? "See what the rule computes for the motes in this cell."
            : busy
              ? "Tracing"
              : found === undefined
                ? ""
                : summaryOf(last.rule.name, found)}
        </Text>
        {problem === undefined ? undefined : (
          <Text c="red" ff="monospace" role="alert" size="xs">
            {found === undefined ? problem : `The tick failed: ${problem}`}
          </Text>
        )}
        {last === undefined || found === undefined || visit === undefined ? undefined : (
          <>
            {found.visits.length === 1 ? (
              <Text size="xs">
                The mote is <Code>{`${visit.kind} ${String(visit.slot)}`}</Code>
              </Text>
            ) : (
              <NativeSelect
                data={found.visits.map(({ kind, slot }, index) => ({
                  label: `${kind} ${String(slot)}`,
                  value: String(index),
                }))}
                label="Mote"
                onChange={(event) => {
                  go(found, last.probes, { step: 0, visit: Number(event.currentTarget.value) });
                }}
                size="xs"
                value={String(place.visit)}
              />
            )}
            {visit.steps.length === 0 ? undefined : (
              <Steps
                chosen={place.step}
                label={`Steps of ${last.rule.name}`}
                onChoose={(step) => {
                  go(found, last.probes, { ...place, step });
                }}
                probes={last.probes}
                steps={visit.steps}
              />
            )}
          </>
        )}
      </Stack>
    </Paper>
  );
}
