import { useSyncExternalStore } from "react";
import type { DocumentPath, MotesDocument } from "@mearman/motes/document";

// The inspector traces a rule of the model whose source another panel shows, and the source marks the step the inspector is on: each side leaves what the other reads here.

/** The step of a traced rule the inspector is on. Choosing the same step again is another object, so the source marks it again after something else was selected there. */
export interface ShownStep {
  /** The document the rule was traced in. */
  readonly document: MotesDocument;
  /** Where the step is in the document. */
  readonly path: DocumentPath;
}

let source: MotesDocument | undefined;
let step: ShownStep | undefined;
const listeners = new Set<() => void>();

function tell(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/**
 * Records the document the source panel holds, which the stage runs; a step shown is of the one before, so it goes.
 * @param document - The document, or undefined when no block model is open.
 */
export function setSourceDocument(document: MotesDocument | undefined): void {
  source = document;
  step = undefined;
  tell();
}

/**
 * Records the step of a traced rule the inspector is on, for the source to mark. A step of a document the source has been edited from since is in none of its views, so it is not shown.
 * @param next - The step, or undefined when the inspector is on none.
 */
export function showStep(next: ShownStep | undefined): void {
  step = next?.document === source ? next : undefined;
  tell();
}

/**
 * The document the source panel holds, re-rendering the caller when it changes.
 * @returns The document, or undefined when no block model is open.
 */
export function useSourceDocument(): MotesDocument | undefined {
  return useSyncExternalStore(subscribe, () => source);
}

/**
 * The step of a traced rule the inspector is on, re-rendering the caller when it changes.
 * @returns The step, or undefined when it is on none.
 */
export function useShownStep(): ShownStep | undefined {
  return useSyncExternalStore(subscribe, () => step);
}
