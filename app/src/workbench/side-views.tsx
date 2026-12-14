import {
  Anchor,
  Box,
  Button,
  CloseButton,
  Divider,
  Group,
  NavLink,
  Paper,
  ScrollArea,
  SegmentedControl,
  Stack,
  Tabs,
  Text,
  TextInput,
  Title,
  useMantineColorScheme,
} from "@mantine/core";
import type { MantineColorScheme } from "@mantine/core";
import { modals } from "@mantine/modals";
import IconExternalLink from "@tabler/icons-react/icons/IconExternalLink";
import IconFlask from "@tabler/icons-react/icons/IconFlask";
import IconKeyboard from "@tabler/icons-react/icons/IconKeyboard";
import IconPlus from "@tabler/icons-react/icons/IconPlus";
import IconSearch from "@tabler/icons-react/icons/IconSearch";
import { useState } from "react";
import type { ReactElement } from "react";
import { CATEGORY_COLOURS, CATEGORY_TITLES } from "../components/categories.ts";
import { models } from "../catalogue.ts";
import { PRESETS } from "../experiments/presets.ts";
import { experimentsHash, modelHash, presetHash } from "../route.ts";
import type { Route } from "../route.ts";
import { MODEL_TABS, SOURCE_DOCKS, useLayout } from "./layout.tsx";
import type { ModelTab, SideView, SourceDock } from "./layout.tsx";
import { Slot } from "./slots.tsx";
import { modelTab, modelTabList, panelTabs, sideCategoryDot, tabPanel } from "./workbench.css.ts";

/** The repository, where the documentation lives. */
const REPOSITORY = "https://github.com/Mearman/motes";
const ICON = 14;

function modelOf(route: Route): string | undefined {
  if (route.kind === "model") {
    return route.id;
  }

  return undefined;
}

/** The properties of {@link ModelsView}. */
interface ModelsViewProps {
  readonly route: Route;
  readonly openModel: string | undefined;
}

/**
 * The model explorer: every model by category, filtered as the user types, the open one marked.
 * @param props - The route, to mark the open model.
 * @returns The view.
 */
function ModelsView(props: ModelsViewProps): ReactElement {
  const [filter, setFilter] = useState("");
  const current = props.openModel ?? modelOf(props.route);
  const words = filter.trim().toLowerCase();
  const shown = models.filter((model) =>
    `${model.title} ${model.summary} ${model.category}`.toLowerCase().includes(words),
  );
  const categories = [...new Set(shown.map((model) => model.category))];

  return (
    <Stack flex={1} gap="xs" mih={0} pt="xs">
      <TextInput
        aria-label="Filter the models"
        leftSection={<IconSearch aria-hidden size={16} stroke={1.5} />}
        onChange={(event) => {
          setFilter(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && filter !== "") {
            event.stopPropagation();
            setFilter("");
          }
        }}
        placeholder="Filter the models"
        px="sm"
        rightSection={
          filter === "" ? undefined : (
            <CloseButton
              aria-label="Clear model filter"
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
      {words !== "" && shown.length > 0 ? (
        <Text c="dimmed" px="sm" size="xs">
          {shown.length} {shown.length === 1 ? "model" : "models"} shown
        </Text>
      ) : undefined}
      <ScrollArea flex={1} type="auto">
        <nav aria-label="Models">
          {categories.length === 0 ? (
            <Text c="dimmed" px="sm" size="sm">
              No model matches “{filter}”.
            </Text>
          ) : undefined}
          {categories.map((category) => {
            const entries = shown.filter((model) => model.category === category);

            return (
              <div key={category}>
                <Group gap={6} pb={2} pt="xs" px="sm" wrap="nowrap">
                  <Box bg={`${CATEGORY_COLOURS[category]}.6`} className={sideCategoryDot} />
                  <Text c="dimmed" fw={600} size="xs">
                    {CATEGORY_TITLES[category]} ({entries.length})
                  </Text>
                </Group>
                {entries.map((model) => (
                  <NavLink
                    active={model.id === current}
                    aria-current={model.id === current ? "page" : undefined}
                    href={modelHash(model.id)}
                    key={model.id}
                    label={model.title}
                    py={5}
                  />
                ))}
              </div>
            );
          })}
        </nav>
      </ScrollArea>
    </Stack>
  );
}

/** The properties of {@link ExperimentsView}. */
interface ExperimentsViewProps {
  readonly route: Route;
}

/**
 * The experiments view: the worked examples and a way to start a new experiment.
 * @param props - The route, to mark the open example.
 * @returns The view.
 */
function ExperimentsView(props: ExperimentsViewProps): ReactElement {
  const { route } = props;

  return (
    <ScrollArea flex={1} type="auto">
      <nav aria-label="Worked examples">
        {PRESETS.map((preset) => {
          const active = route.kind === "preset" && route.id === preset.id;

          return (
            <NavLink
              active={active}
              aria-current={active ? "page" : undefined}
              description={
                <Text c="dimmed" lineClamp={2} size="xs">
                  {preset.question}
                </Text>
              }
              href={presetHash(preset.id)}
              key={preset.id}
              label={preset.title}
              leftSection={<IconFlask aria-hidden size={16} stroke={1.5} />}
            />
          );
        })}
      </nav>
      <Box p="sm">
        <Button
          component="a"
          fullWidth
          href={experimentsHash()}
          leftSection={<IconPlus aria-hidden size={16} />}
          size="xs"
          variant="light"
        >
          A new experiment
        </Button>
      </Box>
    </ScrollArea>
  );
}

const SCHEMES: readonly { readonly value: MantineColorScheme; readonly label: string }[] = [
  { label: "System", value: "auto" },
  { label: "Light", value: "light" },
  { label: "Dark", value: "dark" },
];

const DOCK_CHOICES: readonly { readonly value: SourceDock; readonly label: string }[] = [
  { label: "Right", value: "right" },
  { label: "Bottom", value: "bottom" },
  { label: "Tab", value: "main" },
];

function isScheme(value: string): value is MantineColorScheme {
  return SCHEMES.some((scheme) => scheme.value === value);
}

function isDock(value: string): value is SourceDock {
  return SOURCE_DOCKS.some((dock) => dock === value);
}

/**
 * The settings view: the colour scheme, the source dock, and the layout.
 * @returns The view.
 */
function SettingsView(): ReactElement {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const layout = useLayout();

  return (
    <ScrollArea flex={1} type="auto">
      <Stack gap="md" p="sm">
        <Stack gap={6}>
          <Title order={3} size="sm">
            Colour scheme
          </Title>
          <SegmentedControl
            aria-label="Colour scheme"
            data={[...SCHEMES]}
            fullWidth
            onChange={(value) => {
              if (isScheme(value)) {
                setColorScheme(value);
              }
            }}
            size="xs"
            value={colorScheme}
          />
          <Text c="dimmed" size="xs">
            System follows your device and changes with it.
          </Text>
        </Stack>
        <Divider />
        <Stack gap={6}>
          <Title order={3} size="sm">
            Source dock
          </Title>
          <SegmentedControl
            aria-label="Source dock"
            data={[...DOCK_CHOICES]}
            fullWidth
            onChange={(value) => {
              if (isDock(value)) {
                layout.setSourceDock(value);
              }
            }}
            size="xs"
            value={layout.sourceDock}
          />
          <Text c="dimmed" size="xs">
            Where the block and code editor appears beside the world.
          </Text>
        </Stack>
        <Divider />
        <Stack gap={6}>
          <Title order={3} size="sm">
            Layout
          </Title>
          <Text c="dimmed" size="xs">
            Panel sizes and the panels you open are kept on this device.
          </Text>
          <Button
            onClick={() => {
              modals.openConfirmModal({
                children: (
                  <Text size="sm">
                    The side and bottom panels and the source go back to their first sizes and
                    places.
                  </Text>
                ),
                labels: { cancel: "Keep it", confirm: "Reset the layout" },
                onConfirm: layout.reset,
                title: "Reset the layout?",
              });
            }}
            size="xs"
            variant="default"
          >
            Reset the layout
          </Button>
        </Stack>
      </Stack>
    </ScrollArea>
  );
}

/** The properties of {@link HelpView}. */
interface HelpViewProps {
  readonly openShortcuts: () => void;
}

/**
 * The help view: how to get around, quick tips, and where the documentation is.
 * @param props - Opens the shortcuts dialog.
 * @returns The view.
 */
function HelpView(props: HelpViewProps): ReactElement {
  return (
    <ScrollArea flex={1} type="auto">
      <Stack gap="md" p="sm">
        <Text size="sm">
          Open a model to watch it run, change its parameters, and edit its source as blocks or as
          code. Every page is a link: the address holds the whole state, so sharing it shares
          exactly what you see.
        </Text>
        <Paper p="xs" radius="md" withBorder>
          <Stack gap={4}>
            <Text fw={650} size="xs">
              Quick tips
            </Text>
            <Text c="dimmed" size="xs">
              • Press Space to play or pause, and Left/Right arrows to step.
            </Text>
            <Text c="dimmed" size="xs">
              • Click any cell or agent on the stage to read its values in the Inspector.
            </Text>
            <Text c="dimmed" size="xs">
              • Press Ctrl+K (Cmd+K on Mac) to jump to any model or command.
            </Text>
          </Stack>
        </Paper>
        <Button
          leftSection={<IconKeyboard aria-hidden size={16} />}
          onClick={props.openShortcuts}
          size="xs"
          variant="default"
        >
          Keyboard shortcuts
        </Button>
        <Divider />
        <Stack gap={6}>
          <Anchor href={`${REPOSITORY}#readme`} rel="noopener noreferrer" size="sm" target="_blank">
            <Group component="span" gap={4} wrap="nowrap">
              <span>The motes documentation</span>
              <IconExternalLink aria-hidden size={ICON} />
            </Group>
          </Anchor>
          <Anchor
            href={`${REPOSITORY}/blob/main/docs/experiments.md`}
            rel="noopener noreferrer"
            size="sm"
            target="_blank"
          >
            <Group component="span" gap={4} wrap="nowrap">
              <span>How experiments work</span>
              <IconExternalLink aria-hidden size={ICON} />
            </Group>
          </Anchor>
          <Anchor href={`${REPOSITORY}/issues`} rel="noopener noreferrer" size="sm" target="_blank">
            <Group component="span" gap={4} wrap="nowrap">
              <span>Report a problem</span>
              <IconExternalLink aria-hidden size={ICON} />
            </Group>
          </Anchor>
        </Stack>
      </Stack>
    </ScrollArea>
  );
}

/** The label of each tab of the model view. */
const MODEL_TAB_LABELS: Readonly<Record<ModelTab, string>> = {
  inspector: "Inspector",
  layers: "Layers",
  parameters: "Parameters",
};

function isModelTab(value: string | null): value is ModelTab {
  return MODEL_TABS.some((tab) => tab === value);
}

/**
 * The open model's view: its parameters, its layers and the inspector as tabs, each a slot the model's page fills, so the controls act on the running model. Each tab scrolls on its own.
 * @returns The view.
 */
function ModelView(): ReactElement {
  const layout = useLayout();

  return (
    <Tabs
      className={panelTabs}
      keepMounted
      onChange={(value) => {
        if (isModelTab(value)) {
          layout.showModelTab(value);
        }
      }}
      value={layout.modelTab}
    >
      <Tabs.List className={modelTabList} grow>
        {MODEL_TABS.map((tab) => (
          <Tabs.Tab className={modelTab} key={tab} size="xs" value={tab}>
            {MODEL_TAB_LABELS[tab]}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {MODEL_TABS.map((tab) => (
        <Tabs.Panel className={tabPanel} key={tab} value={tab}>
          <Slot name={tab} />
        </Tabs.Panel>
      ))}
    </Tabs>
  );
}

/** The title of each side view. */
export const SIDE_TITLES: Readonly<Record<SideView, string>> = {
  experiments: "Experiments",
  help: "Help",
  model: "Model",
  models: "Models",
  settings: "Settings",
};

/** The properties of {@link SideViewContent}. */
interface SideViewContentProps {
  readonly view: SideView;
  readonly route: Route;
  readonly openModel: string | undefined;
  readonly openShortcuts: () => void;
}

/**
 * The content of the side panel for a view.
 * @param props - The view, the route and the shortcuts dialog opener.
 * @returns The content.
 */
export function SideViewContent(props: SideViewContentProps): ReactElement {
  switch (props.view) {
    case "models":
      return <ModelsView openModel={props.openModel} route={props.route} />;
    case "model":
      return <ModelView />;
    case "experiments":
      return <ExperimentsView route={props.route} />;
    case "settings":
      return <SettingsView />;
    case "help":
      return <HelpView openShortcuts={props.openShortcuts} />;
  }
}
