import {
  Anchor,
  Box,
  Button,
  CloseButton,
  Divider,
  NativeSelect,
  Group,
  NavLink,
  Paper,
  ScrollArea,
  SegmentedControl,
  Stack,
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
import { useMyModels } from "../my-models/my-models.ts";
import {
  experimentsHash,
  modelHash,
  myModelHash,
  myModelsHash,
  newModelHash,
  presetHash,
} from "../route.ts";
import { headlineOf } from "../runtime/printed.ts";
import type { Route } from "../route.ts";
import { DOCK_PHRASES, PANEL_LABELS } from "./dock-labels.ts";
import { DockTabs } from "./dock-tabs.tsx";
import { DOCKS, PANELS } from "./dock-layout.ts";
import type { Dock, SideView } from "./dock-layout.ts";
import { useLayout } from "./layout.tsx";
import { exampleLabel, sideCategoryDot } from "./workbench.css.ts";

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
 * The model explorer: the user's own models, then every model of the library by category, filtered as the user types, the open one marked.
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
  const { route } = props;
  const mine = useMyModels().flatMap((entry) =>
    entry.kind === "model"
      ? [{ href: myModelHash(entry.id), id: entry.id, title: headlineOf(entry.document).title }]
      : [],
  );
  const mineShown = mine.filter(({ title }) => title.toLowerCase().includes(words));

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
      {words !== "" && shown.length + mineShown.length > 0 ? (
        <Text c="dimmed" px="sm" size="xs">
          {shown.length + mineShown.length}{" "}
          {shown.length + mineShown.length === 1 ? "model" : "models"} shown
        </Text>
      ) : undefined}
      <ScrollArea flex={1} type="auto">
        <nav aria-label="Models">
          <Group gap={6} pb={2} pt="xs" px="sm" wrap="nowrap">
            <Text c="dimmed" fw={600} size="xs">
              My models ({mineShown.length})
            </Text>
          </Group>
          <NavLink
            active={route.kind === "my-models"}
            aria-current={route.kind === "my-models" ? "page" : undefined}
            href={myModelsHash()}
            label="All my models"
            py={5}
          />
          <NavLink
            active={route.kind === "new-model"}
            aria-current={route.kind === "new-model" ? "page" : undefined}
            href={newModelHash()}
            label="New block model"
            leftSection={<IconPlus aria-hidden size={16} stroke={1.5} />}
            py={5}
          />
          {mineShown.map(({ href, id, title }) => {
            const open = route.kind === "my-model" && route.id === id;

            return (
              <NavLink
                active={open}
                aria-current={open ? "page" : undefined}
                href={href}
                key={id}
                label={title}
                py={5}
              />
            );
          })}
          {categories.length === 0 && mineShown.length === 0 ? (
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
              classNames={{ label: exampleLabel }}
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

function isScheme(value: string): value is MantineColorScheme {
  return SCHEMES.some((scheme) => scheme.value === value);
}

function isDock(value: string): value is Dock {
  return DOCKS.some((dock) => dock === value);
}

/**
 * The settings view: the colour scheme, where each panel docks, and the layout.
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
            Panels
          </Title>
          {PANELS.map((panel) => (
            <NativeSelect
              data={DOCKS.map((dock) => ({
                label: DOCK_PHRASES[dock].replace("the ", ""),
                value: dock,
              }))}
              key={panel}
              label={PANEL_LABELS[panel]}
              onChange={(event) => {
                if (isDock(event.currentTarget.value)) {
                  layout.place(panel, event.currentTarget.value);
                }
              }}
              size="xs"
              value={layout.placement[panel]}
            />
          ))}
          <Text c="dimmed" size="xs">
            Where each of the open model&apos;s panels docks: left, right, bottom, or as a tab of
            the main area beside the world.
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
                    Every panel goes back to the dock it first opens in, and the docks to their
                    first sizes.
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

/**
 * The open model's left dock: the panels docked on the left as tabs, each a slot the model's page fills, so the controls act on the running model.
 * @returns The view.
 */
function ModelView(): ReactElement {
  return <DockTabs dock="left" label="Left panel" />;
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
