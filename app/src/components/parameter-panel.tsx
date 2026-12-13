import {
  Accordion,
  CloseButton,
  Fieldset,
  Group,
  NumberInput,
  SegmentedControl,
  Select,
  Slider,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { IconFilter } from "@tabler/icons-react";
import { useId, useState } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import type { ModelDefinition, ParameterSpec, ParameterValue } from "@mearman/motes-wasm";
import { formatValue, positionOf, SLIDER_STEPS, valueAt } from "../parameter-control.ts";
import { IdentifierText } from "./identifier-words.tsx";
import { filterParameters } from "./parameter-filter.ts";
import { numberField, parameterLabel } from "./parameter-panel.css.ts";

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

/** The most parameters listed without a filter and groups; a longer list gets both, so any parameter is a few keys away. */
export const FILTER_THRESHOLD = 6;
const ICON = 14;

/** The groups a long list of parameters is shown in, each collapsible. */
const GROUPS = [
  { kinds: ["real", "integer"], label: "Quantities", value: "quantities" },
  { kinds: ["choice"], label: "Choices", value: "choices" },
] as const;

/** The most choices shown as a segmented control; more open a select, so the row never overflows. */
const MAX_SEGMENTS = 3;
/** The most characters of a choice shown as a segment. */
const MAX_SEGMENT_LENGTH = 10;

/** The viewer plays and steps on the space bar and the arrow keys anywhere on its page; a key meant for a control stops at the control. */
function keepKey(event: KeyboardEvent): void {
  event.stopPropagation();
}

function ChoiceControl(
  props: ControlProps & { readonly spec: Extract<ParameterSpec, { kind: "choice" }> },
): ReactElement {
  const { name, onChange, spec, value } = props;
  const labelId = useId();
  const data = spec.choices.map((choice) => String(choice));
  const choose = (text: string | null): void => {
    const chosen = spec.choices.find((choice) => String(choice) === text);
    if (chosen !== undefined) {
      onChange(chosen);
    }
  };
  if (data.length <= MAX_SEGMENTS && data.every((choice) => choice.length <= MAX_SEGMENT_LENGTH)) {
    return (
      <Stack gap={4}>
        <Text fw={600} id={labelId} size="sm">
          <IdentifierText name={name} />
        </Text>
        <SegmentedControl
          aria-labelledby={labelId}
          data={data}
          fullWidth
          onChange={choose}
          size="xs"
          value={String(value)}
        />
      </Stack>
    );
  }

  return (
    <Select
      allowDeselect={false}
      data={data}
      label={<IdentifierText name={name} />}
      onChange={choose}
      onKeyDown={keepKey}
      size="xs"
      value={String(value)}
    />
  );
}

function NumberControl(
  props: ControlProps & { readonly spec: Exclude<ParameterSpec, { kind: "choice" }> },
): ReactElement {
  const { name, onChange, spec, value } = props;
  const inputId = useId();
  const text = formatValue(spec, value);
  if (typeof value !== "number") {
    throw new RangeError(`the parameter ${name} holds ${value}, not a number`);
  }

  return (
    <Stack gap={2}>
      {/* The value drops below the name only where the panel is too narrow for the name's longest word beside it. */}
      <Group align="center" gap="xs" justify="space-between" wrap="wrap">
        <Text
          className={parameterLabel}
          component="label"
          data-parameter-label
          fw={600}
          htmlFor={inputId}
          size="sm"
        >
          <IdentifierText name={name} />
        </Text>
        <NumberInput
          allowDecimal={spec.kind === "real"}
          className={numberField}
          clampBehavior="blur"
          hideControls
          id={inputId}
          max={spec.max}
          min={spec.min}
          onChange={(next) => {
            if (typeof next === "number" && next >= spec.min && next <= spec.max) {
              onChange(next);
            }
          }}
          rightSection={
            spec.unit === undefined ? undefined : (
              <Text c="dimmed" size="xs">
                {spec.unit}
              </Text>
            )
          }
          size="xs"
          value={value}
        />
      </Group>
      <Slider
        label={() => text}
        max={SLIDER_STEPS}
        min={0}
        onChange={(position) => {
          onChange(valueAt(spec, position / SLIDER_STEPS));
        }}
        onKeyDown={keepKey}
        size="sm"
        step={1}
        thumbLabel={
          spec.kind === "real" && spec.scale === "log" ? `${name}, on a logarithmic scale` : name
        }
        thumbValueText={() => text}
        value={Math.round(positionOf(spec, value) * SLIDER_STEPS)}
      />
    </Stack>
  );
}

/**
 * The controls of a model's parameters, generated from its parameter space: for each real and integer a slider (on its logarithm when the parameter says so) with an exact number field showing its unit, and for each choice a segmented control or, with many choices, a select. A long list gets a filter by name and collapsible groups of quantities and choices.
 * @param props - The model, the values and the change handler.
 * @returns The panel.
 */
export function ParameterPanel(props: ParameterPanelProps): ReactElement {
  const { model, onChange, values } = props;
  const [filter, setFilter] = useState("");
  const names = Object.keys(model.parameters);
  const long = names.length > FILTER_THRESHOLD;
  const shown = filterParameters(names, filter);
  const control = (name: string): ReactElement => {
    const spec = model.parameters[name];
    const value = values[name];
    if (spec === undefined || value === undefined) {
      throw new RangeError(`the parameter ${name} has no spec or no value`);
    }
    const change = (next: ParameterValue): void => {
      onChange({ ...values, [name]: next });
    };

    return spec.kind === "choice" ? (
      <ChoiceControl key={name} name={name} onChange={change} spec={spec} value={value} />
    ) : (
      <NumberControl key={name} name={name} onChange={change} spec={spec} value={value} />
    );
  };
  if (!long) {
    return (
      <Fieldset legend="Parameters" variant="filled">
        <Stack gap="md">{names.map(control)}</Stack>
      </Fieldset>
    );
  }
  const groups = GROUPS.map((group) => ({
    ...group,
    names: shown.filter((name) => {
      const kind = model.parameters[name]?.kind;

      return group.kinds.some((each) => each === kind);
    }),
  })).filter((group) => group.names.length > 0);

  return (
    <Fieldset legend="Parameters" variant="filled">
      <Stack gap="sm">
        <TextInput
          aria-label="Filter the parameters"
          leftSection={<IconFilter aria-hidden size={ICON} />}
          onChange={(event) => {
            setFilter(event.currentTarget.value);
          }}
          onKeyDown={keepKey}
          placeholder="Filter by name"
          rightSection={
            filter === "" ? undefined : (
              <CloseButton
                aria-label="Clear the filter"
                onClick={() => {
                  setFilter("");
                }}
                size="sm"
              />
            )
          }
          size="xs"
          value={filter}
        />
        {groups.length === 0 ? (
          <Text c="dimmed" size="sm">
            No parameter&apos;s name holds &ldquo;{filter}&rdquo;.
          </Text>
        ) : (
          <Accordion defaultValue={GROUPS.map((group) => group.value)} multiple variant="contained">
            {groups.map((group) => (
              <Accordion.Item key={group.value} value={group.value}>
                <Accordion.Control>
                  {group.label} ({group.names.length})
                </Accordion.Control>
                <Accordion.Panel>
                  <Stack gap="md">{group.names.map(control)}</Stack>
                </Accordion.Panel>
              </Accordion.Item>
            ))}
          </Accordion>
        )}
      </Stack>
    </Fieldset>
  );
}
