import { useId } from "react";
import type { ReactElement } from "react";
import type { AgentLayerMarks, LayerInfo, ViewOptions } from "@mearman/motes/web";
import type { AgentLayerSpec } from "@mearman/motes-wasm";
import { agentSwatch, paletteSwatch } from "../agent-drawing.ts";
import { agentSummary } from "../agent-summary.ts";

/** The properties of the panel that says what is drawn and switches each layer on and off. */
interface LayerPanelProps {
  /** The cell layer shown. */
  readonly cells: LayerInfo;
  /** The model's agent layers. */
  readonly agentLayers: readonly AgentLayerSpec[];
  /** The marks of the drawn agent layers in the latest frame. */
  readonly drawn: readonly AgentLayerMarks[];
  /** The view, whose switches the panel reads. */
  readonly view: ViewOptions;
  /** Called with the view after a switch. */
  readonly onChange: (view: ViewOptions) => void;
}

/**
 * The legend of the picture and the switch of each layer: the cells (patches) and each layer of free motes (agents) with its swatch and how many of its motes the slice shows. Each switch is a checkbox, so the keyboard and a screen reader reach it, and the counts are plain text.
 * @param props - The layers, the latest marks, the view and the change handler.
 * @returns The panel.
 */
export function LayerPanel(props: LayerPanelProps): ReactElement {
  const { agentLayers, cells, drawn, onChange, view } = props;
  const cellsId = useId();
  const agentsId = useId();

  return (
    <fieldset className="panel layers">
      <legend>Layers</legend>
      <p className="layer-group">Patches</p>
      <label className="layer-toggle" htmlFor={cellsId}>
        <input
          checked={view.cells}
          id={cellsId}
          onChange={(event) => {
            onChange({ ...view, cells: event.target.checked });
          }}
          type="checkbox"
        />
        <span
          className="swatch cells-swatch"
          style={{ background: paletteSwatch(cells.palette) }}
        />
        {cells.label}
      </label>
      {agentLayers.length === 0 ? (
        <p className="hint">This model has no free agents: everything is a patch.</p>
      ) : (
        <>
          <p className="layer-group">Agents</p>
          {agentLayers.map((spec, index) => {
            const hidden = view.hiddenAgents.includes(index);
            const marks = drawn.find((entry) => entry.index === index)?.marks;
            const id = `${agentsId}-${String(index)}`;

            return (
              <label className="layer-toggle" htmlFor={id} key={spec.label}>
                <input
                  checked={!hidden}
                  id={id}
                  onChange={(event) => {
                    const others = view.hiddenAgents.filter((entry) => entry !== index);
                    onChange({
                      ...view,
                      hiddenAgents: event.target.checked
                        ? others
                        : [...others, index].toSorted((a, b) => a - b),
                    });
                  }}
                  type="checkbox"
                />
                <span
                  className={
                    spec.heading === undefined
                      ? "swatch agent-swatch"
                      : "swatch agent-swatch headed"
                  }
                  style={{ background: agentSwatch(spec) }}
                />
                {spec.label}
                <span className="layer-count">{agentSummary(spec, marks, hidden)}</span>
              </label>
            );
          })}
        </>
      )}
    </fieldset>
  );
}
