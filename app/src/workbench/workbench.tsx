import {
  ActionIcon,
  AppShell,
  Box,
  Burger,
  Button,
  Drawer,
  Group,
  Text,
  Tooltip,
  VisuallyHidden,
  useAppShellResize,
} from "@mantine/core";
import { useDisclosure, useElementSize, useHotkeys, useMediaQuery } from "@mantine/hooks";
import type { HotkeyItem } from "@mantine/hooks";
import { spotlight } from "@mantine/spotlight";
import IconAdjustmentsHorizontal from "@tabler/icons-react/icons/IconAdjustmentsHorizontal";
import IconBox from "@tabler/icons-react/icons/IconBox";
import IconCode from "@tabler/icons-react/icons/IconCode";
import IconFlask from "@tabler/icons-react/icons/IconFlask";
import IconHelp from "@tabler/icons-react/icons/IconHelp";
import IconKeyboard from "@tabler/icons-react/icons/IconKeyboard";
import IconLayoutSidebarLeftCollapse from "@tabler/icons-react/icons/IconLayoutSidebarLeftCollapse";
import IconSearch from "@tabler/icons-react/icons/IconSearch";
import IconSettings from "@tabler/icons-react/icons/IconSettings";
import { useEffect, useEffectEvent, useId } from "react";
import type { KeyboardEvent, ReactElement, ReactNode } from "react";
import type { Route } from "../route.ts";
import { CommandPalette } from "./command-palette.tsx";
import { hotkeyBindings, HOTKEYS, useCommands } from "./commands.tsx";
import { NARROW_QUERY, useLayout } from "./layout.tsx";
import {
  ACTIVITY_WIDTH,
  BOTTOM_HEIGHT,
  HEADER_HEIGHT,
  PAGE_MIN_HEIGHT_PX,
  SIDE_WIDTH,
  PHONE_STATUS_HEIGHT,
  SKIP_ROW_HEIGHT,
  STATUS_HEIGHT,
} from "./sizes.ts";
import type { SideView } from "./dock-layout.ts";
import { BottomPanel } from "./bottom-panel.tsx";
import { DROP_DOCK, DROP_MAIN, DropOverlay } from "./dock-drag.tsx";
import { ShortcutKeys } from "./shortcut-keys.tsx";
import { ShortcutsDialog } from "./shortcuts-dialog.tsx";
import { SIDE_TITLES, SideViewContent } from "./side-views.tsx";
import { PAGE_ID } from "./page-focus.ts";
import { SkipLink } from "./skip-link.tsx";
import { Splitter } from "./splitter.tsx";
import { sizeAfterKey } from "./splitter-keys.ts";
import { StatusBar } from "./status-bar.tsx";
import { useWorkbenchStatus } from "./status-store.ts";
import {
  activity,
  activityBar,
  activityHint,
  activityLabel,
  activitySpacer,
  bottomPanel,
  brand,
  header,
  headerCrumb,
  headerRow,
  headerSep,
  main,
  navbar,
  page,
  paletteButton,
  sidePanel,
  sideTitle,
  touchTarget,
} from "./workbench.css.ts";

const ICON = 22;
/** The size of an activity button, in pixels: wide enough to fit "Experiments" in the 76px bar while keeping compact 54px vertical rhythm. */
const ACTIVITY_BUTTON_W = 72;
const ACTIVITY_BUTTON_H = 54;
const SMALL_ICON = 16;
/** The height of the events drawer on a narrow screen, as a share of the window: the list and no more, so the page stays in view behind it. */
const DRAWER_HEIGHT_PERCENT = 40;

/** Why the rail's Source item does nothing while no model is open: shown in its tooltip and given to assistive technology as its description. */
const SOURCE_UNAVAILABLE = "Open a model to see its source";
/** The start of the reason, which fits the rail's width: drawn under the item, so it shows without a pointer over it. */
const SOURCE_UNAVAILABLE_SHORT = "Open a model";

/** Each activity of the bar: the side view it opens, its icon and its label. */
const ACTIVITIES: readonly {
  readonly view: SideView;
  readonly label: string;
  readonly icon: ReactElement;
}[] = [
  { icon: <IconBox aria-hidden size={ICON} stroke={1.5} />, label: "Models", view: "models" },
  {
    icon: <IconFlask aria-hidden size={ICON} stroke={1.5} />,
    label: "Experiments",
    view: "experiments",
  },
];

/** The activity of the open model: its parameters, layers and inspector. */
const MODEL_ACTIVITY: (typeof ACTIVITIES)[number] = {
  icon: <IconAdjustmentsHorizontal aria-hidden size={ICON} stroke={1.5} />,
  label: "Model",
  view: "model",
};

const LOWER_ACTIVITIES: typeof ACTIVITIES = [
  {
    icon: <IconSettings aria-hidden size={ICON} stroke={1.5} />,
    label: "Settings",
    view: "settings",
  },
  { icon: <IconHelp aria-hidden size={ICON} stroke={1.5} />, label: "Help", view: "help" },
];

/** The properties of the workbench. */
interface WorkbenchProps {
  /** Where the address says the app is. */
  readonly route: Route;
  /** The page the address names. */
  readonly children: ReactNode;
}

/** A label with its shortcut, for a tooltip. */
function withKeys(label: string, hotkey: string): ReactElement {
  return (
    <Group component="span" gap="xs" wrap="nowrap">
      {label} <ShortcutKeys hotkey={hotkey} />
    </Group>
  );
}

/**
 * The workbench around every page, in the manner of a code editor: a header with the command palette, an activity bar and a resizable side panel on the left, the page in the main area above a resizable bottom panel, and a status bar. It fills the window and never scrolls: each pane scrolls inside itself. Below the `sm` breakpoint the side panel becomes a drawer opened from the header, and the bottom panel a drawer from the bottom.
 * @param props - The route and the page.
 * @returns The workbench.
 */
export function Workbench(props: WorkbenchProps): ReactElement {
  const { children, route } = props;
  const layout = useLayout();
  const status = useWorkbenchStatus();
  const narrow = useMediaQuery(NARROW_QUERY, false, { getInitialValueInEffect: false });
  const [skipLinkShown, skipLink] = useDisclosure(false);
  // The link past the header takes a row of the header's while it has the focus, so it covers none of the controls it goes past.
  const headerHeight = HEADER_HEIGHT + (skipLinkShown ? SKIP_ROW_HEIGHT : 0);
  const { height: mainHeight, ref: mainRef } = useElementSize();
  // The panel is as tall as the user set it, shortened while the area (the main element's border box, which holds the header's and the status bar's room as padding) cannot also hold the page at its least height; the height is set in CSS (`bottomPanel`) so it is right from the first paint, and the measurement only bounds the separator.
  const bottomMax = Math.max(
    BOTTOM_HEIGHT.min,
    Math.min(
      BOTTOM_HEIGHT.max,
      mainHeight === 0
        ? BOTTOM_HEIGHT.max
        : mainHeight - headerHeight - STATUS_HEIGHT - PAGE_MIN_HEIGHT_PX,
    ),
  );
  const bottomHeight = Math.min(layout.bottomHeight, bottomMax);
  const [navOpen, nav] = useDisclosure(false);
  const [shortcutsOpen, shortcuts] = useDisclosure(false);
  // Pressing the unavailable Source item says why, since a tap or a click without hovering shows no tooltip; it closes when the pointer or focus leaves.
  const [sourceReasonShown, sourceReason] = useDisclosure(false);
  const commands = useCommands(shortcuts.open);
  const sideId = useId();
  const bottomId = useId();
  const sourceReasonId = useId();
  const modelOpen = status.model !== undefined;
  /* The model view belongs to an open model; without one the panel shows the models instead, keeping the choice for the next model. On a narrow screen the model's panels are tabs of its page, so the drawer never shows the model view. */
  const leftHasPanels = layout.panels.left.length > 0;
  const chosenSide =
    layout.side === "model" && (!modelOpen || narrow || !leftHasPanels) ? "models" : layout.side;
  const sideOpen = chosenSide !== undefined;
  const shownSide: SideView = chosenSide ?? "models";
  const navWidth = ACTIVITY_WIDTH + (sideOpen ? layout.sideWidth : 0);

  // The side panel's separator is Mantine's, which steps by 10 px, 50 with Shift, and has no Page keys. Its keys are taken here, from the limits and size it announces, so it moves by the same steps and to the same limits as every other separator (`sizeAfterKey`); a key the table does not move goes on to Mantine's handler.
  const moveSideSeparator = (event: KeyboardEvent): void => {
    const separator = event.target;
    if (!(separator instanceof HTMLElement) || separator.getAttribute("role") !== "separator") {
      return;
    }
    const announced = (name: string): number => Number(separator.getAttribute(name));
    const next = sizeAfterKey(
      event.key,
      announced("aria-valuenow"),
      { max: announced("aria-valuemax"), min: announced("aria-valuemin") },
      { direction: 1, orientation: "vertical" },
    );
    if (next !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      layout.setSideWidth(Math.round(next - ACTIVITY_WIDTH));
    }
  };

  const hotkeys: HotkeyItem[] = commands.flatMap((command): HotkeyItem[] =>
    command.hotkey === undefined
      ? []
      : hotkeyBindings(command.hotkey).map((binding): HotkeyItem => [binding, command.run]),
  );
  useHotkeys(hotkeys);

  const resize = useAppShellResize({
    ...(sideOpen
      ? {
          navbar: {
            label: "Resize the side panel",
            max: ACTIVITY_WIDTH + SIDE_WIDTH.max,
            min: ACTIVITY_WIDTH + SIDE_WIDTH.min,
          },
        }
      : {}),
    onResizeEnd: (sizes) => {
      if (sizes.navbar !== undefined) {
        layout.setSideWidth(Math.round(sizes.navbar - ACTIVITY_WIDTH));
      }
    },
  });
  // The layout keeps the side panel's width; the resize controller's size follows it, so the separator announces the width, a reset of the layout reaches the panel and a collapsed panel leaves only the activity bar.
  const syncNavbar = useEffectEvent(() => {
    const width = ACTIVITY_WIDTH + layout.sideWidth;
    if (!sideOpen) {
      resize.navbar.reset();
    } else if (resize.navbar.size !== width) {
      resize.navbar.setSize(width);
    }
  });
  useEffect(() => {
    syncNavbar();
  }, [sideOpen, layout.sideWidth]);

  // The bottom panel is a drawer on a narrow screen, where it shows only the events: one left open on a wider window is closed on arriving there, not carried over as a drawer covering the page.
  const closeBottom = useEffectEvent(() => {
    if (layout.bottomOpen) {
      layout.hide("bottom");
    }
  });
  useEffect(() => {
    if (narrow) {
      closeBottom();
    }
  }, [narrow]);

  // Arriving at the experiments pages turns the side panel to the experiments view, as arriving at a model turns it to the model's own (`ModelPage`), so the activity pressed is the page's own; leaving them for another page drops that view, and a view the user chose is otherwise left alone.
  const onExperimentsRoute =
    route.kind === "experiments" ||
    route.kind === "experiment" ||
    route.kind === "new-experiment" ||
    route.kind === "new-own-experiment" ||
    route.kind === "preset";
  const followRoute = useEffectEvent(() => {
    if (onExperimentsRoute && (layout.side === "models" || layout.side === "model")) {
      layout.showSide("experiments");
    } else if (!onExperimentsRoute && layout.side === "experiments") {
      layout.showSide("models");
    }
  });
  useEffect(() => {
    followRoute();
  }, [onExperimentsRoute]);

  // A page opened from the drawer closes it, so the page is what the user sees. The effect follows the route and the stable close callback only: the handlers object around it is new on every render, so depending on it closed the drawer straight after the header's button opened it.
  const closeNav = nav.close;
  useEffect(() => {
    closeNav();
  }, [route, closeNav]);

  const activityButton = (entry: (typeof ACTIVITIES)[number]): ReactElement => {
    const pressed = narrow ? shownSide === entry.view : chosenSide === entry.view;

    return (
      <Tooltip key={entry.view} label={entry.label} position="right">
        <ActionIcon
          aria-controls={sideId}
          aria-label={entry.label}
          aria-pressed={pressed}
          className={activity}
          color={pressed ? "moss" : "gray"}
          onClick={() => {
            // The drawer always shows a view, so on a narrow screen an activity only switches it.
            if (narrow) {
              layout.showSide(entry.view);
            } else {
              layout.toggleSide(entry.view);
            }
          }}
          w={ACTIVITY_BUTTON_W}
          h={ACTIVITY_BUTTON_H}
          variant={pressed ? "light" : "subtle"}
        >
          {entry.icon}
          <span className={activityLabel}>{entry.label}</span>
        </ActionIcon>
      </Tooltip>
    );
  };
  const sourceShown = layout.shown.has("source");
  let crumb: string | undefined;
  if (
    route.kind === "model" ||
    route.kind === "my-model" ||
    route.kind === "new-model" ||
    route.kind === "run"
  ) {
    crumb = status.model?.title;
  } else if (route.kind === "my-models") {
    crumb = "My models";
  } else if (
    route.kind === "experiments" ||
    route.kind === "experiment" ||
    route.kind === "new-experiment" ||
    route.kind === "new-own-experiment" ||
    route.kind === "preset"
  ) {
    crumb = "Experiments";
  }

  return (
    <AppShell
      footer={{ height: { base: PHONE_STATUS_HEIGHT, sm: STATUS_HEIGHT } }}
      header={{ height: headerHeight }}
      navbar={{
        breakpoint: "sm",
        collapsed: { desktop: false, mobile: !navOpen },
        width: navWidth,
      }}
      padding={0}
      resize={resize}
    >
      <AppShell.Header className={header}>
        <SkipLink onBlur={skipLink.close} onFocus={skipLink.open} shown={skipLinkShown} />
        <div className={headerRow}>
          <Burger
            aria-label={navOpen ? "Close the side panel" : "Open the side panel"}
            className={touchTarget}
            hiddenFrom="sm"
            onClick={nav.toggle}
            opened={navOpen}
            size="sm"
          />
          <Group component="span" gap={6} wrap="nowrap">
            <a className={brand} href="#/">
              <svg aria-hidden height="22" viewBox="0 0 24 24" width="22">
                <circle cx="7" cy="8" fill="var(--mantine-primary-color-filled)" r="3.5" />
                <circle cx="16.5" cy="7" fill="var(--mantine-color-orange-5)" r="2.5" />
                <circle cx="12" cy="16" fill="var(--mantine-color-cyan-5)" r="4" />
              </svg>
              <span>motes</span>
            </a>
            {crumb === undefined ? undefined : (
              <Group component="span" gap={6} visibleFrom="sm" wrap="nowrap">
                <span aria-hidden className={headerSep}>
                  /
                </span>
                <Text className={headerCrumb} component="span" size="sm" truncate>
                  {crumb}
                </Text>
              </Group>
            )}
          </Group>
          <Tooltip label={withKeys("Search commands and models", HOTKEYS.palette)}>
            <Button
              aria-keyshortcuts="Control+K Meta+K"
              className={paletteButton}
              color="gray"
              justify="space-between"
              leftSection={<IconSearch aria-hidden size={SMALL_ICON} />}
              onClick={spotlight.open}
              rightSection={
                <Box visibleFrom="sm">
                  <ShortcutKeys hotkey={HOTKEYS.palette} />
                </Box>
              }
              size="xs"
              variant="default"
            >
              <Text c="dimmed" inherit truncate visibleFrom="sm">
                Search commands and models
              </Text>
              <Text c="dimmed" hiddenFrom="sm" inherit truncate>
                Search<VisuallyHidden> commands and models</VisuallyHidden>
              </Text>
            </Button>
          </Tooltip>
          <Tooltip label={withKeys("Keyboard shortcuts", HOTKEYS.shortcuts)}>
            <ActionIcon
              aria-label="Keyboard shortcuts"
              className={touchTarget}
              color="gray"
              onClick={shortcuts.open}
              size="lg"
            >
              <IconKeyboard aria-hidden size={SMALL_ICON + 2} stroke={1.5} />
            </ActionIcon>
          </Tooltip>
        </div>
      </AppShell.Header>

      <AppShell.Navbar
        aria-label="Side panel"
        className={navbar}
        id={sideId}
        onKeyDownCapture={moveSideSeparator}
      >
        <nav aria-label="Activities" className={activityBar}>
          {ACTIVITIES.map(activityButton)}
          {modelOpen && !narrow && leftHasPanels ? activityButton(MODEL_ACTIVITY) : undefined}
          <Tooltip
            label={
              modelOpen
                ? withKeys(sourceShown ? "Hide the source" : "Show the source", HOTKEYS.source)
                : SOURCE_UNAVAILABLE
            }
            // Controlled only while pressed, so hovering still opens and closes it as usual.
            {...(!modelOpen && sourceReasonShown ? { opened: true } : {})}
            position="right"
          >
            <ActionIcon
              aria-describedby={modelOpen ? undefined : sourceReasonId}
              aria-disabled={!modelOpen}
              aria-label="Source"
              aria-pressed={modelOpen && sourceShown}
              className={activity}
              color={modelOpen && sourceShown ? "moss" : "gray"}
              // Its own attribute rather than Mantine's `data-disabled`, whose disabled colours fall below the contrast the item's words need; it stays pressable, so pressing it can say why.
              {...(modelOpen ? {} : { "data-unavailable": true })}
              onBlur={sourceReason.close}
              onMouseLeave={sourceReason.close}
              onClick={(event) => {
                if (!modelOpen) {
                  event.preventDefault();
                  sourceReason.open();

                  return;
                }
                layout.toggle("source");
                nav.close();
              }}
              w={ACTIVITY_BUTTON_W}
              h={ACTIVITY_BUTTON_H}
              variant={modelOpen && sourceShown ? "light" : "subtle"}
            >
              <IconCode aria-hidden size={ICON} stroke={1.5} />
              <span className={activityLabel}>Source</span>
            </ActionIcon>
          </Tooltip>
          {/* Under the item and outside it, so the item's visible name stays its accessible name; the note is its description, the shown words and the rest of the reason read together. */}
          {modelOpen ? undefined : (
            <span className={activityHint} id={sourceReasonId}>
              {SOURCE_UNAVAILABLE_SHORT}
              <VisuallyHidden>
                {SOURCE_UNAVAILABLE.slice(SOURCE_UNAVAILABLE_SHORT.length)}
              </VisuallyHidden>
            </span>
          )}
          <span className={activitySpacer} />
          {LOWER_ACTIVITIES.map(activityButton)}
        </nav>
        {sideOpen || narrow ? (
          <section
            aria-label={SIDE_TITLES[shownSide]}
            className={sidePanel}
            {...(narrow ? {} : { [DROP_DOCK]: "left" })}
          >
            <div className={sideTitle}>
              <span>{SIDE_TITLES[shownSide]}</span>
              <Tooltip label={withKeys("Hide the side panel", HOTKEYS.side)}>
                <ActionIcon
                  aria-label="Hide the side panel"
                  className={touchTarget}
                  color="gray"
                  onClick={narrow ? nav.close : layout.toggleSidePanel}
                  size="sm"
                >
                  <IconLayoutSidebarLeftCollapse aria-hidden size={SMALL_ICON} />
                </ActionIcon>
              </Tooltip>
            </div>
            <SideViewContent
              openModel={status.model?.id}
              openShortcuts={shortcuts.open}
              route={route}
              view={shownSide}
            />
          </section>
        ) : undefined}
      </AppShell.Navbar>

      <AppShell.Main
        className={main}
        id={PAGE_ID}
        ref={mainRef}
        tabIndex={-1}
        {...{ [DROP_MAIN]: true }}
      >
        <div className={page}>{children}</div>
        {layout.bottomOpen && !narrow ? (
          <>
            <Splitter
              controls={bottomId}
              direction={-1}
              label="Resize the bottom panel"
              onResize={layout.setBottomHeight}
              orientation="horizontal"
              size={{ max: bottomMax, min: BOTTOM_HEIGHT.min, value: bottomHeight }}
            />
            <Box className={bottomPanel} h={layout.bottomHeight}>
              <BottomPanel id={bottomId} narrow={narrow} />
            </Box>
          </>
        ) : undefined}
      </AppShell.Main>

      <Drawer
        onClose={layout.toggleBottom}
        opened={layout.bottomOpen && narrow}
        position="bottom"
        size={`${String(DRAWER_HEIGHT_PERCENT)}%`}
        title="Events"
        withCloseButton
      >
        <BottomPanel id={bottomId} narrow={narrow} />
      </Drawer>

      <AppShell.Footer aria-label="Status bar" component="footer">
        <StatusBar />
      </AppShell.Footer>

      <DropOverlay />
      <CommandPalette commands={commands} />
      <ShortcutsDialog commands={commands} onClose={shortcuts.close} opened={shortcutsOpen} />
    </AppShell>
  );
}
