import { decodeState, deflateCodec } from "@mearman/motes/web";
import { findModel } from "../catalogue.ts";
import type { Route } from "../route.ts";
import { PYTHON_NOT_DOWNLOADED } from "../runtime/python-start.ts";
import { isApproved } from "../runtime/run-approval.ts";
import { templates } from "../templates.ts";
import { decodeExperiment } from "./codec.ts";
import { ModelWorkerError } from "./program-client.ts";
import { defaultExperiment } from "./experiment.ts";
import type { Experiment, ExperimentModel } from "./experiment.ts";
import { modelLink } from "./log-files.ts";
import { findPreset } from "./presets.ts";
import { openTarget, readCode } from "./target.ts";
import type { Target } from "./target.ts";

/** The routes the experiment page opens: an experiment link, a new experiment on a model of the library or on the model a stored state carries, or a worked example. */
export type ExperimentRoute = Extract<
  Route,
  { kind: "experiment" | "new-experiment" | "new-own-experiment" | "preset" }
>;

/** What an experiment route opens to. */
export type Opened =
  | {
      readonly kind: "open";
      readonly experiment: Experiment;
      readonly target: Target;
      /** The fragment that opens the model on its own. */
      readonly model: string;
      readonly question?: string | undefined;
    }
  | {
      /** The experiment is on code the user has not run in this page, which runs only once they say so. */
      readonly kind: "ask";
      readonly source: string;
    }
  | {
      readonly kind: "problem";
      readonly title: string;
      readonly message: string;
      /** Whether opening the route again may succeed, as after a download that failed. */
      readonly passing: boolean;
    };

/** What a route names: an experiment, or a model to begin one on. */
interface Named {
  readonly model: ExperimentModel;
  readonly experiment: Experiment | undefined;
  readonly question?: string;
}

/**
 * What a page says of a route that cannot be opened.
 * @param title - The heading.
 * @param error - What went wrong.
 * @returns The problem.
 */
function problemOf(title: string, error: unknown): Extract<Opened, { kind: "problem" }> {
  return {
    kind: "problem",
    message: error instanceof Error ? error.message : String(error),
    passing: false,
    title,
  };
}

/**
 * What a page says of a model that did not open: that it could not be fetched, which another try may mend and which says nothing against the model, or that it does not run.
 * @param error - What went wrong.
 * @returns The problem.
 */
function modelProblem(error: unknown): Extract<Opened, { kind: "problem" }> {
  if (error instanceof Error && error.message.startsWith(PYTHON_NOT_DOWNLOADED)) {
    return {
      kind: "problem",
      message: "The model needs Python to run. Check the connection and try again.",
      passing: true,
      title: PYTHON_NOT_DOWNLOADED,
    };
  }

  return error instanceof ModelWorkerError
    ? { ...problemOf("This model could not be loaded", error), passing: true }
    : problemOf("This model does not run", error);
}

/**
 * Reads what a route names.
 * @param route - The route.
 * @returns The model and the experiment, or why the route names none.
 */
async function readRoute(
  route: ExperimentRoute,
): Promise<Named | Extract<Opened, { kind: "problem" }>> {
  switch (route.kind) {
    case "experiment":
      try {
        const experiment = await decodeExperiment(route.state);

        return { experiment, model: experiment.model };
      } catch (error) {
        return problemOf("This experiment link cannot be read", error);
      }
    case "preset": {
      const preset = findPreset(route.id);

      return preset === undefined
        ? problemOf("No such example", `There is no worked example called ${route.id}.`)
        : {
            experiment: preset.experiment,
            model: preset.experiment.model,
            question: preset.question,
          };
    }
    case "new-experiment":
      return { experiment: undefined, model: route.model };
    case "new-own-experiment":
      try {
        const { model } = await decodeState(route.state, deflateCodec, templates);

        return { experiment: undefined, model: model.kind === "id" ? model.id : model };
      } catch (error) {
        return problemOf("This link's model cannot be read", error);
      }
    default:
      throw new Error(`Unknown route ${JSON.stringify(route satisfies never)}`);
  }
}

/**
 * Opens a route: the experiment it holds, or a new one on the model it names.
 * @param route - The route.
 * @returns The experiment with its model, a question before code the user has not run, or why it cannot be opened.
 */
export async function openExperiment(route: ExperimentRoute): Promise<Opened> {
  const named = await readRoute(route);
  if ("kind" in named) {
    return named;
  }
  const { experiment, model, question } = named;
  let target: Target | undefined;
  try {
    // Code of the block dialect is a document, whose printed program runs, so only other code waits for the user.
    if (
      typeof model !== "string" &&
      model.kind === "source" &&
      readCode(model.source).kind === "code" &&
      !isApproved(model.source)
    ) {
      return { kind: "ask", source: model.source };
    }
    target = await openTarget(model);

    return {
      experiment: experiment ?? defaultExperiment(target, target.metrics({})),
      kind: "open",
      model: await modelLink(target),
      question,
      target,
    };
  } catch (error) {
    target?.close();

    return typeof model === "string" && findModel(model) === undefined
      ? problemOf("No such model", error)
      : modelProblem(error);
  }
}
