import { Button, Text, Tooltip } from "@mantine/core";
import { fnv1a64 } from "@mearman/motes/web";
import IconEqual from "@tabler/icons-react/icons/IconEqual";
import IconPlayerPlay from "@tabler/icons-react/icons/IconPlayerPlay";
import type { ReactElement, SyntheticEvent } from "react";
import { outcomeFor } from "../hooks/use-python-run.ts";
import type { PythonOutcome, PythonRun } from "../hooks/use-python-run.ts";
import { SEED_LIMITS } from "../number-entry.ts";
import { useStageRuns } from "../workbench/status-store.ts";
import { NumberEntryField } from "./number-entry-field.tsx";
import {
  pythonButton,
  pythonCheckPart,
  pythonField,
  pythonLabel,
  pythonPanel,
  pythonRow,
  pythonRunPart,
  wideOnly,
} from "./python-run-form.css.ts";

const ICON = 14;
/** The width of the labels inside the fields, in pixels. */
const SEED_LABEL_PX = 40;
const TICKS_LABEL_PX = 44;
/** The tick counts the form takes: whole numbers from 0, with no upper limit. */
const TICKS_LIMITS = { max: Number.POSITIVE_INFINITY, min: 0, whole: true } as const;

/**
 * What the form says of an outcome.
 * @param outcome - The outcome.
 * @returns The sentence; empty before the first run.
 */
function told(outcome: PythonOutcome): string {
  switch (outcome.type) {
    case "checking":
      return "Checking against the stage in Python";
    case "differs":
      return `Not the same world as the stage from tick ${String(outcome.tick)}: digest ${outcome.python} in Python, ${outcome.stage} on the stage`;
    case "failed":
      return outcome.message;
    case "identical":
      return `Same world as the stage at tick ${String(outcome.tick)} (digest ${outcome.digest})`;
    case "idle":
      return "";
    case "ran":
      return `Ran to tick ${String(outcome.tick)} (digest ${fnv1a64(outcome.snapshot)})`;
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
  /** What the form starts and what came of it, held by whatever outlives the form (`usePythonRun`). */
  readonly python: PythonRun;
  /** Whether the code is the model on the stage, which it can then be checked against, and not an edit of it that is refused; undefined for code the stage does not run, which has no check. */
  readonly checkable?: boolean;
}

/**
 * Runs a Python model in Pyodide on the motes engine, in one of two ways: for a number of ticks from a seed, giving the world's tick and the digest of its snapshot, or as the stage is running the model, at its seed, values and tick, saying whether the two worlds are the same or the tick they part at.
 * @param props - The code, what runs it and whether it can be checked against the stage.
 * @returns The form.
 */
export function PythonRunForm(props: PythonRunFormProps): ReactElement {
  const { checkable, python, source } = props;
  const staged = useStageRuns();
  const outcome = outcomeFor(python.attempt, source);
  const { type } = outcome;
  const busy = type === "running" || type === "checking";
  const failed = type === "failed" || type === "differs";
  const run = (event: SyntheticEvent): void => {
    event.preventDefault();
    python.run(source);
  };

  return (
    <form aria-label="Run in Python" className={pythonPanel} onSubmit={run}>
      <div className={pythonRow}>
        <div aria-label="From the first tick" className={pythonRunPart} role="group">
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
            onValue={python.setSeed}
            size="xs"
            subject="The seed"
            value={python.seed}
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
            onValue={python.setTicks}
            size="xs"
            subject="The tick count"
            value={python.ticks}
          />
          <Button
            className={pythonButton}
            disabled={busy}
            loading={type === "running"}
            size="xs"
            type="submit"
            // Drawn lighter than the button on the stage that starts a model's code, so the two runs are told apart at a glance.
            variant="light"
          >
            <span className={pythonLabel}>
              <IconPlayerPlay aria-hidden className={wideOnly} size={ICON} />
              Run in Python
            </span>
          </Button>
        </div>
        {checkable === undefined ? undefined : (
          <div className={pythonCheckPart}>
            <Tooltip label="Check in Python: compare this code with the stage at its seed, values and tick">
              <Button
                aria-label="Check in Python"
                className={pythonButton}
                disabled={busy || !checkable || !staged}
                loading={type === "checking"}
                onClick={() => {
                  python.check(source);
                }}
                size="xs"
                variant="default"
              >
                <span className={pythonLabel}>
                  <IconEqual aria-hidden className={wideOnly} size={ICON} />
                  <span>
                    Check<span className={wideOnly}> in Python</span>
                  </span>
                </span>
              </Button>
            </Tooltip>
          </div>
        )}
      </div>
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
