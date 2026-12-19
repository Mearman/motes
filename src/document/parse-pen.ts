import type { Args } from "./parse-expressions.ts";
import type { Statement } from "./schema-nodes.ts";

/** The methods of a mote that change its pen, by the TypeScript name, and the number of arguments each takes. */
export const PEN_ARITY: ReadonlyMap<string, number> = new Map([
  ["penDown", 0],
  ["penUp", 0],
  ["setPenColour", 1],
  ["setPenWidth", 1],
  ["clearDrawing", 0],
]);

/**
 * The pen statement a call of a pen method on a mote is.
 * @param args - The call's arguments, as many as the method takes, with the mote it is called on as the receiver.
 * @param method - The method's TypeScript name, one of `PEN_ARITY`'s.
 * @returns The statement.
 */
export function penStatement(args: Args, method: string): Statement {
  switch (method) {
    case "penDown": {
      return { k: "penDown", mote: args.receiver("mote") };
    }
    case "penUp": {
      return { k: "penUp", mote: args.receiver("mote") };
    }
    case "setPenColour": {
      return { colour: args.expression(0, "colour"), k: "penColour", mote: args.receiver("mote") };
    }
    case "setPenWidth": {
      return { k: "penWidth", mote: args.receiver("mote"), width: args.expression(0, "width") };
    }
    default: {
      return { k: "clearDrawing", mote: args.receiver("mote") };
    }
  }
}
