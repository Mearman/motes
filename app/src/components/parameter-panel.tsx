import { useId } from "react";
import type { ReactElement } from "react";
import { parameterNames } from "@mearman/motes/search";
import type { ParameterSpec, ParameterValue } from "@mearman/motes/search";
import type { ModelDefinition } from "@mearman/motes/models";
import { formatValue, positionOf, SLIDER_STEPS, valueAt } from "../parameter-control.ts";

/** The properties of the parameter panel. */
interface ParameterPanelProps {
  /** The model whose parameters are shown. */
  readonly model: ModelDefinition;
  /** The current value of every parameter. */
  readonly values: Readonly<Record<string, ParameterValue>>;
  /** Called with the new values when one is changed. */
  readonly onChange: (values: Readonly<Record<string, ParameterValue>>) => void;
}

interface ControlProps {
  readonly name: string;
  readonly spec: ParameterSpec;
  readonly value: ParameterValue;
  readonly onChange: (value: ParameterValue) => void;
}

function Control(props: ControlProps): ReactElement {
  const { name, onChange, spec, value } = props;
  const id = useId();
  if (spec.kind === "choice") {
    return (
      <div className="field">
        <label htmlFor={id}>{name}</label>
        <select
          id={id}
          onChange={(event) => {
            const chosen = spec.choices.find((choice) => String(choice) === event.target.value);
            if (chosen !== undefined) {
              onChange(chosen);
            }
          }}
          value={String(value)}
        >
          {spec.choices.map((choice) => (
            <option key={String(choice)} value={String(choice)}>
              {String(choice)}
            </option>
          ))}
        </select>
      </div>
    );
  }
  const text = formatValue(spec, value);

  return (
    <div className="field">
      <label htmlFor={id}>
        {name}
        <output className="readout">{text}</output>
      </label>
      <input
        aria-valuetext={text}
        id={id}
        max={SLIDER_STEPS}
        min={0}
        onChange={(event) => {
          onChange(valueAt(spec, Number(event.target.value) / SLIDER_STEPS));
        }}
        step={1}
        type="range"
        value={Math.round(positionOf(spec, value) * SLIDER_STEPS)}
      />
    </div>
  );
}

/**
 * The sliders and selects of a model's parameters, generated from its parameter space: a slider for each real (on its logarithm when the parameter says so) and integer, a select for each choice, with units shown.
 * @param props - The model, the values and the change handler.
 * @returns The panel.
 */
export function ParameterPanel(props: ParameterPanelProps): ReactElement {
  const { model, onChange, values } = props;

  return (
    <fieldset className="panel">
      <legend>Parameters</legend>
      {parameterNames(model.parameters).map((name) => {
        const spec = model.parameters[name];
        const value = values[name];
        if (spec === undefined || value === undefined) {
          throw new RangeError(`the parameter ${name} has no spec or no value`);
        }

        return (
          <Control
            key={name}
            name={name}
            onChange={(next) => {
              onChange({ ...values, [name]: next });
            }}
            spec={spec}
            value={value}
          />
        );
      })}
    </fieldset>
  );
}
