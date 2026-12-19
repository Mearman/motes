import type { StatementKind } from "@mearman/motes/document";
import {
  BODY,
  CONDITION,
  FIELD,
  KIND,
  LIST,
  MOTE,
  NAME,
  NUMBER,
  ROUTINE,
  single,
  STATEMENT,
} from "./spec-types.ts";
import type { BlockSpec } from "./spec-types.ts";

/** The block of every kind of statement, typed over the schema's statement kinds so a kind without a block fails to compile. */
export const STATEMENT_SPECS: Readonly<Record<StatementKind, readonly BlockSpec[]>> = {
  append: single("append", {
    members: { name: NAME, value: MOTE },
    message: "add %value to the list %name",
    shape: STATEMENT,
    tooltip: "Adds a mote to the end of a list held in a local.",
  }),
  assign: single("assign", {
    members: { name: NAME, value: NUMBER },
    message: "set %name to %value",
    shape: STATEMENT,
    tooltip: "Gives a local a new value.",
  }),
  break: single("break", {
    members: {},
    message: "leave the loop",
    shape: STATEMENT,
    tooltip: "Leaves the loop that holds it.",
  }),
  bump: single("bump", {
    members: { name: NAME, value: NUMBER },
    message: "change %name by %value",
    shape: STATEMENT,
    tooltip: "Adds to a local.",
  }),
  change: single("change", {
    members: { field: FIELD, mote: MOTE, value: NUMBER },
    message: "change %field of %mote by %value",
    shape: STATEMENT,
    tooltip: "Adds to a field of a mote.",
  }),
  clearDrawing: single("clearDrawing", {
    members: { mote: MOTE },
    message: "clear the drawing of %mote",
    shape: STATEMENT,
    tooltip: "Removes every line a mote has drawn; in a rule only the visited mote's.",
  }),
  comment: single("comment", {
    members: { text: { m: "text" } },
    message: "note %text",
    shape: STATEMENT,
    tooltip: "A comment line, which does nothing.",
  }),
  continue: single("continue", {
    members: {},
    message: "next pass of the loop",
    shape: STATEMENT,
    tooltip: "Goes on to the next pass of the loop that holds it.",
  }),
  die: single("die", {
    members: { mote: MOTE },
    message: "remove %mote",
    shape: STATEMENT,
    tooltip: "Removes an agent from the world.",
  }),
  each: single("each", {
    members: { body: BODY, list: LIST, var: NAME },
    message: "for each %var in %list %body",
    shape: STATEMENT,
    tooltip: "Runs the steps once for each item of a list, in order.",
  }),
  emit: single("emit", {
    members: {
      arrives: NUMBER,
      channel: NUMBER,
      kind: NUMBER,
      source: NUMBER,
      target: NUMBER,
      value: NUMBER,
    },
    message:
      "send %value on channel %channel as kind %kind from cell %source to cell %target arriving at tick %arrives",
    shape: STATEMENT,
    tooltip: "Sends a signal that arrives at a cell on a later tick.",
  }),
  focus: single("focus", {
    members: { at: NUMBER, id: NUMBER, radius: NUMBER },
    message: "keep cells within %radius of cell %at woken as region %id",
    shape: STATEMENT,
    tooltip: "Adds a focus region to the setup's tier, whose cells an active rule visits.",
  }),
  if: single("if", {
    members: { clauses: { m: "clauses" }, otherwise: BODY },
    message: "%clauses else %otherwise",
    shape: STATEMENT,
    tooltip: "Runs the steps of the first branch whose condition is true, else the last.",
  }),
  invoke: single("invoke", {
    members: { args: { least: 0, m: "values", socket: "number", start: 0 }, name: ROUTINE },
    message: "do %name with %args",
    shape: STATEMENT,
    tooltip: "Runs a procedure.",
  }),
  let: single("let", {
    members: { name: NAME, value: NUMBER },
    message: "let %name be %value",
    shape: STATEMENT,
    tooltip: "Makes a local that holds a value.",
  }),
  move: single("move", {
    members: { to: MOTE },
    message: "move to %to",
    shape: STATEMENT,
    tooltip: "Moves the visited agent to a patch or a position.",
  }),
  penColour: single("penColour", {
    members: { colour: NUMBER, mote: MOTE },
    message: "set the pen colour of %mote to %colour",
    shape: STATEMENT,
    tooltip:
      "Sets the colour a mote draws in, a colour of the palette counted from 0; in a rule only the visited mote's.",
  }),
  penDown: single("penDown", {
    members: { mote: MOTE },
    message: "put the pen of %mote down",
    shape: STATEMENT,
    tooltip:
      "Lowers a mote's pen, so it draws a line as it moves; in a rule only the visited mote's.",
  }),
  penUp: single("penUp", {
    members: { mote: MOTE },
    message: "lift the pen of %mote",
    shape: STATEMENT,
    tooltip: "Raises a mote's pen, so it moves without drawing; in a rule only the visited mote's.",
  }),
  penWidth: single("penWidth", {
    members: { mote: MOTE, width: NUMBER },
    message: "set the pen width of %mote to %width",
    shape: STATEMENT,
    tooltip:
      "Sets the width of the lines a mote draws, in the units of the space; in a rule only the visited mote's.",
  }),
  repeat: single("repeat", {
    members: { body: BODY, count: NUMBER, var: NAME },
    message: "repeat %count times counting %var %body",
    shape: STATEMENT,
    tooltip: "Runs the steps a number of times.",
  }),
  repeatUntil: single("repeatUntil", {
    members: { body: BODY, limit: { m: "number" }, until: CONDITION, var: NAME },
    message: "repeat until %until at most %limit times counting %var %body",
    shape: STATEMENT,
    tooltip: "Runs the steps until a condition holds, tested before each pass.",
  }),
  set: single("set", {
    members: { field: FIELD, mote: MOTE, value: NUMBER },
    message: "set %field of %mote to %value",
    shape: STATEMENT,
    tooltip: "Writes a field of a mote.",
  }),
  setItem: single("setItem", {
    members: { index: NUMBER, name: NAME, value: NUMBER },
    message: "set item %index of %name to %value",
    shape: STATEMENT,
    tooltip: "Replaces one item of a list held in a local.",
  }),
  spawn: single("spawn", {
    members: { at: MOTE, fields: { m: "fieldValues" }, kind: KIND },
    message: "make a %kind at %at %fields",
    shape: STATEMENT,
    tooltip: "Makes a new agent.",
  }),
  stop: single("stop", {
    members: {},
    message: "stop",
    shape: STATEMENT,
    tooltip: "Ends the rule, the setup or the procedure that holds it.",
  }),
  watermark: single("watermark", {
    members: { cell: NUMBER, kind: KIND, tick: NUMBER },
    message: "mark cell %cell of the tier of %kind synchronised at tick %tick",
    shape: STATEMENT,
    tooltip: "Records when a coupling last synchronised a cell.",
  }),
  transfer: single("transfer", {
    members: { amount: NUMBER, field: FIELD, from: MOTE, kind: KIND, to: MOTE },
    message: "move %amount of %kind %field from %from to %to",
    shape: STATEMENT,
    tooltip:
      "Moves some of a conserved field from one mote to another, settled when the pass ends.",
  }),
};
