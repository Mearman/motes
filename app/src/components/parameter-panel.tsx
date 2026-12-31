import {
  Accordion,
  ActionIcon,
  Button,
  CloseButton,
  Group,
  SegmentedControl,
  Select,
  Slider,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from "@mantine/core";
import IconFilter from "@tabler/icons-react/icons/IconFilter";
import IconRotate2 from "@tabler/icons-react/icons/IconRotate2";
import { useId, useState } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import type { ParameterSpec, ParameterValue } from "@mearman/motes-wasm";
import type { ViewedModel } from "../runtime/printed.ts";
import { formatValue, sliderAxis, sliderNumber, valueOfSlider } from "../parameter-control.ts";
import { IdentifierText } from "./identifier-words.tsx";
import { NumberEntryField } from "./number-entry-field.tsx";
import { filterParameters } from "./parameter-filter.ts";
import {
  accordionControl,
  accordionPanel,
  logTag,
  modifiedDot,
  numberField,
  panelHeader,
  parameterLabel,
  parameterList,
  PARAMETER_GAP_PX,
  parameterRow,
  parameterSlider,
} from "./parameter-panel.css.ts";

/** The properties of the parameter panel. */
interface ParameterPanelProps {
  /** The model whose parameters are shown. */
  readonly model: ViewedModel;
  /** The current value of every parameter. */
  readonly values: Readonly<Record<string, ParameterValue>>;
  /** Called with the new values when one is changed. */
  readonly onChange: (values: Readonly<Record<string, ParameterValue>>) => void;
}

interface ControlProps {
  readonly name: string;
  readonly spec: ParameterSpec;
  readonly value: ParameterValue;
  readonly modified: boolean;
  readonly onReset: () => void;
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
  const { modified, name, onChange, onReset, spec, value } = props;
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
        <Group align="center" gap="xs" justify="space-between" wrap="nowrap">
          <Text fw={600} id={labelId} size="sm">
            {modified ? <span aria-hidden className={modifiedDot} /> : undefined}
            <IdentifierText name={name} />
          </Text>
          {modified ? (
            <Tooltip label={`Reset ${name} to default`}>
              <ActionIcon
                aria-label={`Reset ${name} to default`}
                color="gray"
                onClick={onReset}
                size="sm"
                variant="subtle"
              >
                <IconRotate2 aria-hidden size={ICON} />
              </ActionIcon>
            </Tooltip>
          ) : undefined}
        </Group>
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
    <Group align="end" gap={4} wrap="nowrap">
      <Select
        allowDeselect={false}
        data={data}
        flex={1}
        label={
          <span>
            {modified ? <span aria-hidden className={modifiedDot} /> : undefined}
            <IdentifierText name={name} />
          </span>
        }
        onChange={choose}
        onKeyDown={keepKey}
        size="xs"
        value={String(value)}
      />
      {modified ? (
        <Tooltip label={`Reset ${name} to default`}>
          <ActionIcon
            aria-label={`Reset ${name} to default`}
            color="gray"
            onClick={onReset}
            size="sm"
            variant="subtle"
          >
            <IconRotate2 aria-hidden size={ICON} />
          </ActionIcon>
        </Tooltip>
      ) : undefined}
    </Group>
  );
}

function NumberControl(
  props: ControlProps & { readonly spec: Exclude<ParameterSpec, { kind: "choice" }> },
): ReactElement {
  const { modified, name, onChange, onReset, spec, value } = props;
  const inputId = useId();
  const text = formatValue(spec, value);
  if (typeof value !== "number") {
    throw new RangeError(`the parameter ${name} holds ${value}, not a number`);
  }
  const logarithmic = spec.kind === "real" && spec.scale === "log";
  const axis = sliderAxis(spec);

  return (
    <Stack gap={PARAMETER_GAP_PX}>
      {/* Every value sits beside its name or every value sits under it, by the width of the list (`parameterRow`), never by its own name. Keep `<Text data-parameter-label>` directly inside the row `<div>` directly inside `<Stack>` so geometry checks remain exact. */}
      <div className={parameterRow}>
        <Text
          className={parameterLabel}
          component="label"
          data-parameter-label
          fw={600}
          htmlFor={inputId}
          size="sm"
        >
          {modified ? <span aria-hidden className={modifiedDot} /> : undefined}
          <IdentifierText name={name} />
        </Text>
        <NumberEntryField
          className={numberField}
          id={inputId}
          limits={{ max: spec.max, min: spec.min, whole: spec.kind === "integer" }}
          onValue={onChange}
          rightSection={
            spec.unit === undefined ? undefined : (
              <Text c="dimmed" size="xs">
                {spec.unit}
              </Text>
            )
          }
          size="xs"
          subject={`The ${name}`}
          value={value}
        />
        {modified ? (
          <Tooltip label={`Reset ${name} to default`}>
            <ActionIcon
              aria-label={`Reset ${name} to default`}
              color="gray"
              onClick={onReset}
              size="sm"
              variant="subtle"
            >
              <IconRotate2 aria-hidden size={ICON} />
            </ActionIcon>
          </Tooltip>
        ) : undefined}
      </div>
      <Slider
        className={parameterSlider}
        label={() => text}
        largeStep={axis.largeStep}
        max={axis.max}
        min={axis.min}
        onChange={(position) => {
          onChange(valueOfSlider(spec, position));
        }}
        onKeyDown={keepKey}
        size="sm"
        step={axis.step}
        thumbLabel={logarithmic ? `${name}, on a logarithmic scale` : name}
        thumbValueText={() => text}
        value={sliderNumber(spec, value)}
      />
      {logarithmic ? (
        <Group justify="flex-end">
          <span className={logTag}>log scale</span>
        </Group>
      ) : undefined}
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
  const modifiedCount = names.filter(
    (name) => model.defaults[name] !== undefined && !Object.is(values[name], model.defaults[name]),
  ).length;
  const resetAll = (): void => {
    onChange({ ...values, ...model.defaults });
  };
  const control = (name: string): ReactElement => {
    const spec = model.parameters[name];
    const value = values[name];
    if (spec === undefined || value === undefined) {
      throw new RangeError(`the parameter ${name} has no spec or no value`);
    }
    const fallback = model.defaults[name];
    const modified = fallback !== undefined && !Object.is(value, fallback);
    const change = (next: ParameterValue): void => {
      onChange({ ...values, [name]: next });
    };
    const onReset = (): void => {
      if (fallback !== undefined) {
        onChange({ ...values, [name]: fallback });
      }
    };

    return spec.kind === "choice" ? (
      <ChoiceControl
        key={name}
        modified={modified}
        name={name}
        onChange={change}
        onReset={onReset}
        spec={spec}
        value={value}
      />
    ) : (
      <NumberControl
        key={name}
        modified={modified}
        name={name}
        onChange={change}
        onReset={onReset}
        spec={spec}
        value={value}
      />
    );
  };
  const resetBar =
    modifiedCount === 0 ? undefined : (
      <div className={panelHeader}>
        <Text c="dimmed" size="xs">
          {modifiedCount} edited
        </Text>
        <Button
          color="gray"
          leftSection={<IconRotate2 aria-hidden size={ICON} />}
          onClick={resetAll}
          size="compact-sm"
          variant="subtle"
        >
          Reset defaults
        </Button>
      </div>
    );

  if (names.length === 0) {
    return (
      <Text c="dimmed" size="sm">
        This model has no parameters.
      </Text>
    );
  }
  if (!long) {
    return (
      <Stack gap="md">
        {resetBar}
        <Stack className={parameterList} gap="md">
          {names.map(control)}
        </Stack>
      </Stack>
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
    <Stack gap="sm">
      {resetBar}
      <TextInput
        aria-label="Filter the parameters"
        leftSection={<IconFilter aria-hidden size={ICON} />}
        onChange={(event) => {
          setFilter(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          keepKey(event);
          if (event.key === "Escape" && filter !== "") {
            setFilter("");
          }
        }}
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
        <Accordion
          classNames={{ control: accordionControl, content: accordionPanel }}
          defaultValue={GROUPS.map((group) => group.value)}
          multiple
          variant="contained"
        >
          {groups.map((group) => (
            <Accordion.Item key={group.value} value={group.value}>
              <Accordion.Control>
                {group.label} ({group.names.length})
              </Accordion.Control>
              <Accordion.Panel>
                <Stack className={parameterList} gap="md">
                  {group.names.map(control)}
                </Stack>
              </Accordion.Panel>
            </Accordion.Item>
          ))}
        </Accordion>
      )}
    </Stack>
  );
}
