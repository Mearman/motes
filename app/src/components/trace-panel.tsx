import { Button, Code, NativeSelect, Paper, Stack, Text, Title } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import IconRoute from "@tabler/icons-react/icons/IconRoute";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactElement } from "react";
import type { MotesDocument } from "@mearman/motes/document";
import type { Trace, TracedVisit } from "@mearman/motes/web";
import { rulesOf, rulesSeenOn, tracedProgram } from "../runtime/traced-program.ts";
import type { Probe, TraceableRule } from "../runtime/traced-program.ts";
import { NARROW_QUERY, useLayout } from "../workbench/layout.tsx";
import { askForSource, showStep, useSourceDocument } from "../workbench/trace-store.ts";
import { useStepWords } from "./step-words.ts";
import {
  partRow,
  stepList,
  stepRow,
  stepValue,
  traceButton,
  traceButtonLabel,
} from "./trace-panel.css.ts";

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

/**
 * What a trace says of a tick that failed: where it failed, against the cell followed, so a rule that failed before it came to the cell is not taken for one that did nothing there.
 * @param trace - The trace.
 * @param cell - The cell followed.
 * @returns The sentence, or undefined for a tick that did not fail.
 */
export function failureText(trace: Traced, cell: number): string | undefined {
  const { failedAt, failure, visits } = trace;
  if (failure === undefined) {
    return undefined;
  }
  if (failedAt === undefined) {
    return `The tick failed in another part of the model. ${failure}`;
  }
  const { kind, shown, slot } = failedAt;
  if (shown?.cell === cell) {
    return `The tick failed: ${failure}`;
  }
  const place =
    shown === undefined
      ? `${kind} ${String(slot)}, which the picture does not show`
      : `cell ${String(shown.cell)}`;
  const order =
    visits.length === 0
      ? "before the rule reached this cell"
      : "after the rule had been at this cell";

  return `The tick failed at ${place}, ${order}: ${failure}`;
}

/** The properties of {@link Steps}. */
interface StepsProps {
  readonly label: string;
  /** What each number the steps name is called. */
  readonly words: readonly string[];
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
  const { chosen, label, onChoose, steps, words } = props;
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
          <span>{words[probe]}</span>
          {value === undefined ? undefined : <b className={stepValue}>{value}</b>}
        </div>
      ))}
    </div>
  );
}

/** No steps, while there is no trace. */
const NO_PROBES: readonly Probe[] = [];

/** The cell a rule is traced at. */
export interface PickedCell {
  /** The cell. */
  readonly cell: number;
  /** Tells the cell from every other of the model, those of its other tiers included. */
  readonly key: string;
  /** The name of the tier it is of, or undefined in a model of one world. */
  readonly tier: string | undefined;
}

/** The properties of {@link TracePanel}. */
interface TracePanelProps {
  /** The cell inspected, or undefined while none is. */
  readonly picked: PickedCell | undefined;
  /** Picks the cell at an entry of the picture. */
  readonly onPickCell: (entry: number) => void;
  /** Runs a traced program for the motes in the cell inspected. */
  readonly trace: (program: string) => Promise<Trace>;
}

/**
 * Explains a rule by what it did: traces one rule of the model over the next tick for the motes in the cell inspected and lists each statement it came to and each value its expressions gave, with the step chosen marked in the source and each called what the view the source is read in shows for it. The rule stays chosen from one cell to the next, and what was traced at one goes when another is picked. The tick is computed in a world of its own, so the stage stays where it is. Nothing is drawn while the stage runs a model that is not a block model.
 * @param props - The cell, what picks another and what runs a trace.
 * @returns The section, or undefined without a cell or a rule to trace.
 */
export function TracePanel(props: TracePanelProps): ReactElement | undefined {
  const { onPickCell, picked } = props;
  const document = useSourceDocument();
  const layout = useLayout();
  const narrow = useMediaQuery(NARROW_QUERY, false, { getInitialValueInEffect: false });
  const tier = picked?.tier;
  const rules = useMemo(
    () => (document === undefined ? [] : rulesSeenOn(document, tier)),
    [document, tier],
  );
  const [chosen, setChosen] = useState<Pick<TraceableRule, "name" | "tier">>();
  const [asked, setAsked] = useState<Asked>();
  const [place, setPlace] = useState(FIRST);
  /** The trace asked for last, whose answer is the only one shown. */
  const latest = useRef<Asked>(undefined);
  const key = picked?.key;
  const [at, setAt] = useState(key);
  if (at !== key) {
    setAt(key);
    setAsked(undefined);
    setPlace(FIRST);
  }
  useEffect(
    () => () => {
      latest.current = undefined;
      showStep(undefined);
    },
    [key],
  );
  // A trace is of the document it was asked of, so an edit takes it away.
  const last = asked?.document === document ? asked : undefined;
  const words = useStepWords(document, last?.probes ?? NO_PROBES);
  if (document === undefined || picked === undefined || rulesOf(document).length === 0) {
    return undefined;
  }
  // The rule chosen stays the choice while a cell of a tier it does not visit is picked, and is offered again at the next it does.
  const rule =
    rules.find((one) => one.name === chosen?.name && one.tier === chosen.tier) ?? rules[0];
  if (rule === undefined) {
    return (
      <Paper aria-label="Trace a rule" component="section" p="xs" radius="md" withBorder>
        <Title order={3} size="sm">
          Trace a rule
        </Title>
        <Text c="dimmed" mt="xs" size="xs">
          No rule of the model visits this tier.
        </Text>
      </Paper>
    );
  }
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
  const problem =
    last?.trace?.outcome === "refused"
      ? last.trace.reason
      : found === undefined
        ? undefined
        : failureText(found, picked.cell);
  const failedAt = found?.failure === undefined ? undefined : found.failedAt?.shown;
  const sourceHidden = narrow || !layout.shown.has("source");

  return (
    <Paper aria-label="Trace a rule" component="section" p="xs" radius="md" withBorder>
      <Stack gap="xs">
        <Title order={3} size="sm">
          Trace a rule
        </Title>
        <NativeSelect
          data={rules.map(({ name, tier: of }, index) => ({
            label: of === undefined ? name : `${name} (${of})`,
            value: String(index),
          }))}
          label="Rule"
          onChange={(event) => {
            const next = rules[Number(event.currentTarget.value)];
            latest.current = undefined;
            showStep(undefined);
            setAsked(undefined);
            setChosen(next === undefined ? undefined : { name: next.name, tier: next.tier });
          }}
          size="xs"
          value={String(rules.indexOf(rule))}
        />
        <Button
          classNames={{ label: traceButtonLabel, root: traceButton }}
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
            {problem}
          </Text>
        )}
        {failedAt === undefined || failedAt.cell === picked.cell ? undefined : (
          <Button
            onClick={() => {
              onPickCell(failedAt.entry);
            }}
            size="xs"
            variant="default"
          >
            Pick cell {failedAt.cell}
          </Button>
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
              <>
                {sourceHidden ? (
                  <Button
                    onClick={() => {
                      askForSource();
                      layout.show("source");
                    }}
                    size="xs"
                    variant="default"
                  >
                    Show in source
                  </Button>
                ) : undefined}
                <Steps
                  chosen={place.step}
                  label={`Steps of ${last.rule.name}`}
                  onChoose={(step) => {
                    go(found, last.probes, { ...place, step });
                  }}
                  steps={visit.steps}
                  words={words}
                />
              </>
            )}
          </>
        )}
      </Stack>
    </Paper>
  );
}
