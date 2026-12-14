import type { Dock, Panel } from "./dock-layout.ts";

/** The name of each panel, as its tab and its menus read it. */
export const PANEL_LABELS: Readonly<Record<Panel, string>> = {
  inspector: "Inspector",
  layers: "Layers",
  parameters: "Parameters",
  plots: "Plots",
  source: "Source",
  table: "Run table",
};

/** Where each dock is, as a phrase after "to": "Move Parameters to the bottom". */
export const DOCK_PHRASES: Readonly<Record<Dock, string>> = {
  bottom: "the bottom",
  left: "the left",
  main: "the main area",
  right: "the right",
};

/** The key that moves a focused panel's tab to each dock with Alt and Shift held: the arrow that points there, and Up for the main area. */
export const MOVE_KEYS: Readonly<Record<string, Dock>> = {
  ArrowDown: "bottom",
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "main",
};
