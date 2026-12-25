import { Button, Group, Text, Tooltip } from "@mantine/core";
import { fnv1a64 } from "@mearman/motes/web";
import IconEqual from "@tabler/icons-react/icons/IconEqual";
import IconPlayerPlay from "@tabler/icons-react/icons/IconPlayerPlay";
import { useState } from "react";
import type { ReactElement, SyntheticEvent } from "react";
import type { Raised } from "../document-editor/stage-findings.ts";
import { SEED_LIMITS } from "../number-entry.ts";
import { checkInPython } from "../runtime/python-check.ts";
import type { PythonCheckResult } from "../runtime/python-check.ts";
import { digestPythonModel, runPythonModel } from "../runtime/python-client.ts";
import type { PythonRunRequest, PythonRunResult } from "../runtime/python.ts";
import { stageRun, useStageRuns } from "../workbench/status-store.ts";
import { NumberEntryField } from "./number-entry-field.tsx";
import {
  pythonButton,
  pythonField,
  pythonLabel,
  pythonPanel,
  pythonRow,
  wideOnly,
} from "./python-run-form.css.ts";

const DEFAULT_SEED = 1;
const DEFAULT_TICKS = 50;
const ICON = 14;
/** The width of the labels inside the fields, in pixels. */
const SEED_LABEL_PX = 40;
const TICKS_LABEL_PX = 44;
/** The tick counts the form takes: whole numbers from 0, with no upper limit. */
const TICKS_LIMITS = { max: Number.POSITIVE_INFINITY, min: 0, whole: true } as const;

/** What the form last did: nothing, a run or a check under way, or what one of them found. */
type Outcome =
  | PythonCheckResult
  | PythonRunResult
  | { readonly type: "checking" }
  | { readonly type: "idle" }
  | { readonly type: "running" };

/**
 * What the form says of an outcome.
 * @param outcome - The outcome.
 * @returns The sentence; empty before the first run.
 */
function told(outcome: Outcome): string {
  switch (outcome.type) {
    case "checking":
      return "Checking against the stage in Python";
    case "differs":
      return `Differs from the stage first at tick ${String(outcome.tick)}: snapshot digest ${outcome.python} in Python, ${outcome.stage} on the stage`;
    case "failed":
      return outcome.message;
    case "identical":
      return `Identical to the stage at tick ${String(outcome.tick)}, snapshot digest ${outcome.digest}`;
    case "idle":
      return "";
    case "ran":
      return `Tick ${String(outcome.tick)}, snapshot digest ${fnv1a64(outcome.snapshot)}`;
    case "running":
      return "Running in Python";
    default:
      throw new Error(`Unknown outcome ${JSON.stringify(outcome satisfies never)}`);
  }
}

/** The props of {@link PythonRunForm}. */
interface PythonRunFormProps {
  /** The Python model to run. */
  readonly source: string;
  /** Whether the code is the model on the stage, which it can then be checked against, and not an edit of it that is refused; undefined for code the stage does not run, which has no check. */
  readonly checkable?: boolean;
  /** Called as a run or a check ends, with the exception it raised and its line, or undefined for one that raised nothing. */
  readonly onRaised?: (raised: Raised | undefined) => void;
  /** The seed and the ticks the form opens with, as a link that carries a Python model gives them; the defaults without it. */
  readonly initial?: { readonly seed: number; readonly ticks: number };
  /** Called with the seed and the ticks of each run that ends with a world, which a link that carries the model records. */
  readonly onRan?: (seed: number, ticks: number) => void;
  /** Runs the model: in the worker the editor's models share unless given, as a link's code is run in a worker of its own. */
  readonly run?: (request: PythonRunRequest) => Promise<PythonRunResult>;
}

/**
 * Runs a Python model in Pyodide on the motes engine, in one of two ways: for a number of ticks from a seed, giving the world's tick and the digest of its snapshot, or as the stage is running the model, at its seed, values and tick, saying whether the two worlds are identical or the tick they part at. An exception the code raises is reported, and its line given to whatever shows the code.
 * @param props - The code, whether it can be checked against the stage, and where what a run gives goes.
 * @returns The form.
 */
export function PythonRunForm(props: PythonRunFormProps): ReactElement {
  const { checkable, initial, onRaised, onRan, run: runIn = runPythonModel, source } = props;
  const [seed, setSeed] = useState(initial?.seed ?? DEFAULT_SEED);
  const [ticks, setTicks] = useState(initial?.ticks ?? DEFAULT_TICKS);
  const [last, setLast] = useState<{ readonly outcome: Outcome; readonly source: string }>({
    outcome: { type: "idle" },
    source,
  });
  const staged = useStageRuns();
  const { type } = last.outcome;
  const busy = type === "running" || type === "checking";
  // What a check found is of the code and the stage it compared, so it goes once the code is another.
  const compared = type === "identical" || type === "differs";
  const outcome: Outcome = compared && last.source !== source ? { type: "idle" } : last.outcome;
  const settle = (result: PythonCheckResult | PythonRunResult): void => {
    onRaised?.(
      result.type === "failed" && result.line !== undefined
        ? { line: result.line, message: result.message }
        : undefined,
    );
    setLast({ outcome: result, source });
  };
  const run = (event: SyntheticEvent): void => {
    event.preventDefault();
    setLast({ outcome: { type: "running" }, source });
    void runIn({ seed, source, ticks }).then((result) => {
      if (result.type === "ran") {
        onRan?.(seed, ticks);
      }
      settle(result);
    });
  };
  const check = (): void => {
    const stage = stageRun();
    if (stage === undefined) {
      return;
    }
    setLast({ outcome: { type: "checking" }, source });
    void checkInPython(source, stage, digestPythonModel).then(settle);
  };
  const failed = type === "failed" || outcome.type === "differs";

  return (
    <form aria-label="Run in Python" className={pythonPanel} onSubmit={run}>
      <Group className={pythonRow} gap="xs" wrap="nowrap">
        <NumberEntryField
          aria-label="Seed"
          className={pythonField}
          leftSection={
            <Text c="dimmed" component="span" size="xs">
              Seed
            </Text>
          }
          leftSectionWidth={SEED_LABEL_PX}
          limits={SEED_LIMITS}
          onValue={setSeed}
          size="xs"
          subject="The seed"
          value={seed}
        />
        <NumberEntryField
          aria-label="Ticks"
          className={pythonField}
          leftSection={
            <Text c="dimmed" component="span" size="xs">
              Ticks
            </Text>
          }
          leftSectionWidth={TICKS_LABEL_PX}
          limits={TICKS_LIMITS}
          onValue={setTicks}
          size="xs"
          subject="The tick count"
          value={ticks}
        />
        <Button
          className={pythonButton}
          disabled={busy}
          loading={type === "running"}
          size="xs"
          type="submit"
          // Drawn lighter than the header's Run, which plays the model here, so the two runs are told apart at a glance.
          variant="light"
        >
          <span className={pythonLabel}>
            <IconPlayerPlay aria-hidden className={wideOnly} size={ICON} />
            Run in Python
          </span>
        </Button>
        {checkable === undefined ? undefined : (
          <Tooltip label="Check in Python: compare this code with the stage at its seed, values and tick">
            <Button
              aria-label="Check in Python"
              className={pythonButton}
              disabled={busy || !checkable || !staged}
              loading={type === "checking"}
              onClick={check}
              size="xs"
              variant="default"
            >
              <span className={pythonLabel}>
                <IconEqual aria-hidden size={ICON} />
                <span className={wideOnly}>Check in Python</span>
              </span>
            </Button>
          </Tooltip>
        )}
      </Group>
      <Text
        aria-label="Python run"
        c={failed ? "red" : "dimmed"}
        component="output"
        display="block"
        ff="monospace"
        mt={4}
        size="xs"
      >
        {told(outcome)}
      </Text>
    </form>
  );
}
