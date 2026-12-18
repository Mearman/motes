import { ActionIcon, Group, Menu, Tabs, Tooltip } from "@mantine/core";
import IconArrowsMove from "@tabler/icons-react/icons/IconArrowsMove";
import IconCheck from "@tabler/icons-react/icons/IconCheck";
import IconLayoutBottombar from "@tabler/icons-react/icons/IconLayoutBottombar";
import IconLayoutNavbar from "@tabler/icons-react/icons/IconLayoutNavbar";
import IconLayoutSidebar from "@tabler/icons-react/icons/IconLayoutSidebar";
import IconLayoutSidebarRight from "@tabler/icons-react/icons/IconLayoutSidebarRight";
import IconX from "@tabler/icons-react/icons/IconX";
import { useDisclosure } from "@mantine/hooks";
import type { KeyboardEvent, ReactElement, ReactNode } from "react";
import { DOCKS, EVENTS_TAB, PANELS } from "./dock-layout.ts";
import type { Dock, Panel } from "./dock-layout.ts";
import { useLayout } from "./layout.tsx";
import type { DockTab } from "./layout.tsx";
import { DOCK_PHRASES, MOVE_KEYS, PANEL_LABELS } from "./dock-labels.ts";
import { movePanel, takesFocus } from "./panel-focus.ts";
import { DROP_DOCK, DROP_STRIP, useTabDrag } from "./dock-drag.tsx";
import { Slot } from "./slots.tsx";
import { useWorkbenchStatus } from "./status-store.ts";
import { bottomHeader, bottomTabList, compactTab, panelTabs, tabPanel } from "./workbench.css.ts";

const ICON = 16;
/** The padding after the buttons of the side panel's header, in pixels: little, so its three tabs and the move button share the narrowest side panel's row. */
const COMPACT_ACTIONS_PAD_PX = 2;

/** The icon of each dock, drawn on the side of the window the dock is on. */
const DOCK_ICONS: Readonly<Record<Dock, typeof IconCheck>> = {
  bottom: IconLayoutBottombar,
  left: IconLayoutSidebar,
  main: IconLayoutNavbar,
  right: IconLayoutSidebarRight,
};

/**
 * A handler of the keys that move the panel a tab belongs to: Alt and Shift with an arrow key, each arrow sending the panel to the dock it points at. It runs before the tab list's own arrow keys, which would otherwise also move the focus along the tabs.
 * @param panelOf - The panel the key was pressed on, found from the event's target.
 * @returns The handler.
 */
export function useMoveKeys(
  panelOf: (target: Readonly<EventTarget>) => Panel | undefined,
): (event: KeyboardEvent) => void {
  const layout = useLayout();

  return (event) => {
    const dock = event.altKey && event.shiftKey ? MOVE_KEYS[event.key] : undefined;
    const panel = dock === undefined ? undefined : panelOf(event.target);
    if (dock === undefined || panel === undefined) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    movePanel(layout.place, panel, dock);
  };
}

/** The properties of {@link MoveMenu}. */
interface MoveMenuProps {
  readonly panel: Panel;
}

/**
 * The menu that moves a panel to another dock, in the header of the dock the panel is in.
 * @param props - The panel.
 * @returns The menu.
 */
export function MoveMenu(props: MoveMenuProps): ReactElement {
  const { panel } = props;
  const layout = useLayout();
  const label = `Move ${PANEL_LABELS[panel]}`;
  const [opened, { close, open }] = useDisclosure(false);

  return (
    <Menu onClose={close} onOpen={open} position="bottom-end" shadow="md" withinPortal>
      <Menu.Target>
        {/* The menu is the control's own answer while it is open, so its tooltip, which would sit over the page above the button, waits for it to close. */}
        <Tooltip disabled={opened} label={label}>
          <ActionIcon aria-label={label} color="gray" flex="none" size="sm" variant="subtle">
            <IconArrowsMove aria-hidden size={ICON} />
          </ActionIcon>
        </Tooltip>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>Move {PANEL_LABELS[panel]}</Menu.Label>
        {DOCKS.map((dock) => {
          const Icon = DOCK_ICONS[dock];

          return (
            <Menu.Item
              key={dock}
              leftSection={<Icon aria-hidden size={ICON} />}
              onClick={() => {
                movePanel(layout.place, panel, dock);
              }}
              rightSection={
                dock === layout.placement[panel] ? <IconCheck aria-hidden size={ICON} /> : undefined
              }
            >
              Move to {DOCK_PHRASES[dock]}
            </Menu.Item>
          );
        })}
      </Menu.Dropdown>
    </Menu>
  );
}

/**
 * The panel named by a tab's value.
 * @param value - The value.
 * @returns The panel, or undefined for the events or the world.
 */
function asPanel(value: string | null | undefined): Panel | undefined {
  return PANELS.find((panel) => panel === value);
}

/** The panel a tab stands for, read from the tab an event came from. */
function panelOfTab(target: Readonly<EventTarget>): Panel | undefined {
  return target instanceof Element
    ? asPanel(target.closest("[role=tab]")?.getAttribute("data-panel"))
    : undefined;
}

/** The properties of {@link DraggedTab}. */
interface DraggedTabProps {
  readonly panel: Panel;
  readonly className?: string;
}

/**
 * A panel's tab in a dock, which shows the panel when clicked and is dragged with the mouse to another dock; it takes the keyboard's focus when its panel has just been moved here from the keyboard.
 * @param props - The panel and the tab's class.
 * @returns The tab.
 */
function DraggedTab(props: DraggedTabProps): ReactElement {
  const { className, panel } = props;
  const onPointerDown = useTabDrag(panel);

  return (
    <Tabs.Tab
      {...(className === undefined ? {} : { className })}
      data-panel={panel}
      onPointerDown={onPointerDown}
      ref={(element) => {
        if (element !== null && takesFocus(panel)) {
          element.focus();
        }
      }}
      size="xs"
      value={panel}
    >
      {PANEL_LABELS[panel]}
    </Tabs.Tab>
  );
}

/** The properties of {@link DockTabs}. */
interface DockTabsProps {
  /** The dock the tabs are the panels of. */
  readonly dock: "bottom" | "left" | "right";
  /** The dock's accessible name. */
  readonly label: string;
  /** Whether the screen is narrow, where the panels are tabs of the model's page and a dock lists none. */
  readonly narrow?: boolean;
  /** The id of the dock, which its separator controls. */
  readonly id?: string;
  /** The bottom dock's events, shown after the panels docked there. */
  readonly events?: ReactNode;
  /** What the header holds beside the move menu, for the tab shown. */
  readonly actions?: (tab: DockTab) => ReactNode;
  /** Hides the dock, for a dock that has no other way of hiding. */
  readonly onHide?: () => void;
  /** The name of the button that hides the dock. */
  readonly hideLabel?: string;
}

/**
 * A dock of panels as tabs: one tab for each panel docked here, with the move menu of the panel shown and the keys that move it. Every panel stays mounted, so a tab hidden behind another keeps its state, and each scrolls on its own. A panel's content is drawn into its slot by the page that owns it.
 * @param props - The dock, its name and what its header holds.
 * @returns The dock.
 */
export function DockTabs(props: DockTabsProps): ReactElement {
  const { dock, events, hideLabel, onHide } = props;
  const layout = useLayout();
  const { model } = useWorkbenchStatus();
  // The panels are the open model's, drawn into their slots by its page: with no model, or where its page holds them itself, a dock lists none.
  const panels = props.narrow === true || model === undefined ? [] : layout.panels[dock];
  const chosen = layout.active[dock];
  const active = panels.find((panel) => panel === chosen) ?? EVENTS_TAB;
  const onKeyDownCapture = useMoveKeys(panelOfTab);
  const activePanel = asPanel(active);

  return (
    <Tabs
      aria-label={props.label}
      className={panelTabs}
      component="section"
      {...{ [DROP_DOCK]: dock }}
      {...(props.id === undefined ? {} : { id: props.id })}
      keepMounted
      onChange={(value) => {
        const tab = asPanel(value) ?? (value === EVENTS_TAB ? EVENTS_TAB : undefined);
        if (tab !== undefined) {
          layout.showTab(dock, tab);
        }
      }}
      value={active}
      variant="default"
    >
      <div className={bottomHeader}>
        <Tabs.List
          className={bottomTabList}
          {...{ [DROP_STRIP]: dock }}
          onKeyDownCapture={onKeyDownCapture}
        >
          {panels.map((panel) => (
            <DraggedTab
              {...(dock === "left" ? { className: compactTab } : {})}
              key={panel}
              panel={panel}
            />
          ))}
          {events === undefined ? undefined : (
            <Tabs.Tab size="xs" value={EVENTS_TAB}>
              Events
            </Tabs.Tab>
          )}
        </Tabs.List>
        <Group
          flex="none"
          gap={2}
          ml="auto"
          pr={dock === "left" ? COMPACT_ACTIONS_PAD_PX : "xs"}
          wrap="nowrap"
        >
          {props.actions?.(active)}
          {activePanel === undefined ? undefined : <MoveMenu panel={activePanel} />}
          {onHide === undefined ? undefined : (
            <Tooltip label={hideLabel}>
              <ActionIcon aria-label={hideLabel} color="gray" onClick={onHide} size="sm">
                <IconX aria-hidden size={ICON} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      </div>
      {panels.map((panel) => (
        <Tabs.Panel className={tabPanel} key={panel} value={panel}>
          <Slot name={panel} />
        </Tabs.Panel>
      ))}
      {events === undefined ? undefined : (
        <Tabs.Panel className={tabPanel} value={EVENTS_TAB}>
          {events}
        </Tabs.Panel>
      )}
    </Tabs>
  );
}
