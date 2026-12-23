import type { ModelReference } from "@mearman/motes/web";
import { useEffect, useState } from "react";
import { newExperimentOn } from "../experiments/new-experiment.ts";
import { setExperimentHash } from "../workbench/status-store.ts";

/**
 * The address of a new experiment on a model.
 * @param link - The model as a run link carries it; the same object while it is the same model.
 * @returns The fragment, or undefined while it is worked out.
 */
export function useExperimentHash(link: ModelReference): string | undefined {
  const [made, setMade] = useState<{ readonly hash: string; readonly link: ModelReference }>();
  useEffect(() => {
    let current = true;
    void newExperimentOn(link).then((hash) => {
      if (current) {
        setMade({ hash, link });
      }
    });

    return () => {
      current = false;
    };
  }, [link]);

  return made?.link === link ? made.hash : undefined;
}

/**
 * Follows the model on the stage with the address of a new experiment on it, and publishes the address for the command palette while the page is open.
 * @param link - The model as the address carries it.
 * @param searchable - Whether it declares a parameter to search.
 * @returns The fragment, or undefined while it is worked out or when there is nothing to search.
 */
export function useNewExperiment(link: ModelReference, searchable: boolean): string | undefined {
  const made = useExperimentHash(link);
  const hash = searchable ? made : undefined;
  useEffect(() => {
    setExperimentHash(hash);

    return () => {
      setExperimentHash(undefined);
    };
  }, [hash]);

  return hash;
}
