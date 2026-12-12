import { useId, useState } from "react";
import type { ReactElement } from "react";
import { models } from "../../catalogue.ts";
import { newExperimentHash, presetHash } from "../../route.ts";
import { PRESETS } from "../presets.ts";
import "../experiments.css";

/**
 * The experiments page: the worked examples, each opening pre-filled and runnable in one click, and a new experiment on any model.
 * @returns The page.
 */
export function ExperimentsIndex(): ReactElement {
  const [model, setModel] = useState(models[0]?.id);
  const modelId = useId();

  return (
    <div className="experiments-index">
      <h1>Experiments</h1>
      <p>
        An experiment searches a model&apos;s parameters for the values that best meet your
        objectives, running the model many times in parallel workers on this device. Every
        experiment is a link: open it again to rerun the same search to the same results.
      </p>
      <section aria-labelledby="worked-examples">
        <h2 id="worked-examples">Worked examples</h2>
        <ul className="cards">
          {PRESETS.map((preset) => (
            <li key={preset.id}>
              <a className="card" href={presetHash(preset.id)}>
                <span className="card-title">{preset.title}</span>
                <span className="card-summary">{preset.question}</span>
              </a>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="new-experiment">
        <h2 id="new-experiment">A new experiment</h2>
        <div className="buttons">
          <label htmlFor={modelId}>Model</label>
          <select
            id={modelId}
            onChange={(event) => {
              setModel(event.target.value);
            }}
            value={model}
          >
            {models.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.title}
              </option>
            ))}
          </select>
          {model === undefined ? undefined : (
            <a className="button-link" href={newExperimentHash(model)}>
              Set up an experiment
            </a>
          )}
        </div>
      </section>
    </div>
  );
}
