import { useId } from "react";
import type { ReactElement } from "react";
import type { ViewOptions } from "@mearman/motes/web";

/** The properties of the slice controls. */
interface SliceControlsProps {
  /** The number of cells along each lattice axis. */
  readonly sizes: readonly number[];
  /** The current view. */
  readonly view: ViewOptions;
  /** Called with the new view. */
  readonly onChange: (view: ViewOptions) => void;
}

const AXIS_NAMES: readonly string[] = ["x", "y", "z", "w"];

function axisName(index: number): string {
  return AXIS_NAMES[index] ?? `axis ${String(index + 1)}`;
}

/**
 * Chooses which two axes of a lattice of more than two dimensions are drawn, and where the picture cuts through each of the others.
 * @param props - The axis sizes, the view and the change handler.
 * @returns The controls, or nothing for a lattice of one or two dimensions.
 */
export function SliceControls(props: SliceControlsProps): ReactElement | undefined {
  const { onChange, sizes, view } = props;
  const acrossId = useId();
  const downId = useId();
  const positionId = useId();
  if (sizes.length <= 2) {
    return undefined;
  }
  const [across, down] = view.axes;
  const axisOptions = sizes.map((_, index) => (
    <option key={axisName(index)} value={index}>
      {axisName(index)}
    </option>
  ));

  return (
    <fieldset className="panel">
      <legend>Slice</legend>
      <div className="field">
        <label htmlFor={acrossId}>Horizontal axis</label>
        <select
          id={acrossId}
          onChange={(event) => {
            onChange({ ...view, axes: [Number(event.target.value), down] });
          }}
          value={across}
        >
          {axisOptions}
        </select>
      </div>
      <div className="field">
        <label htmlFor={downId}>Vertical axis</label>
        <select
          id={downId}
          onChange={(event) => {
            onChange({ ...view, axes: [across, Number(event.target.value)] });
          }}
          value={down}
        >
          {axisOptions}
        </select>
      </div>
      {sizes.map((size, index) => {
        if (index === across || index === down) {
          return undefined;
        }
        const position = view.fixed[index] ?? 0;
        const id = `${positionId}-${String(index)}`;

        return (
          <div className="field" key={axisName(index)}>
            <label htmlFor={id}>
              Position along {axisName(index)}
              <output className="readout">{position}</output>
            </label>
            <input
              id={id}
              max={size - 1}
              min={0}
              onChange={(event) => {
                onChange({
                  ...view,
                  fixed: view.fixed.map((entry, at) =>
                    at === index ? Number(event.target.value) : entry,
                  ),
                });
              }}
              type="range"
              value={position}
            />
          </div>
        );
      })}
    </fieldset>
  );
}
