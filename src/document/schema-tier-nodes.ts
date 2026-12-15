import * as z from "zod/mini";
import { identifier, trivia } from "./schema-primitives.ts";
import { expression } from "./schema-nodes.ts";
import type { Expression } from "./schema-nodes.ts";

// The nodes of tiers and signals. Each refers to the one recursive schema of an expression from a getter, as the other nodes do; the getters run only when a document is parsed, after both modules are loaded, so importing `expression` from the module that imports these is safe. Nothing else imports this module.

type ExpressionSchema = z.ZodMiniType<Expression>;

const receivedNode = z.strictObject({
  get channel(): ExpressionSchema {
    return expression;
  },
  k: z.literal("received"),
});

const linkTargetsNode = z.strictObject({
  get channel(): ExpressionSchema {
    return expression;
  },
  k: z.literal("linkTargets"),
});

const linkDelaysNode = z.strictObject({
  get channel(): ExpressionSchema {
    return expression;
  },
  k: z.literal("linkDelays"),
});

const lightDelayNode = z.strictObject({
  get from(): ExpressionSchema {
    return expression;
  },
  k: z.literal("lightDelay"),
  get to(): ExpressionSchema {
    return expression;
  },
});

const orbitPositionNode = z.strictObject({
  get cell(): ExpressionSchema {
    return expression;
  },
  k: z.literal("orbitPosition"),
});

const wokenNode = z.strictObject({ k: z.literal("woken"), kind: identifier });

const moteAtNode = z.strictObject({
  k: z.literal("moteAt"),
  kind: identifier,
  get slot(): ExpressionSchema {
    return expression;
  },
});

const slotNode = z.strictObject({
  k: z.literal("slot"),
  get mote(): ExpressionSchema {
    return expression;
  },
});

/** The expressions of tiers and signals: a mote of a kind by its slot, a mote's slot, the values received on a channel, the cells and delays of a channel's links, the light delay between two cells, the position of a body on its orbit and the cells a tier keeps woken. */
export const TIER_EXPRESSION_NODES = [
  moteAtNode,
  slotNode,
  receivedNode,
  linkTargetsNode,
  linkDelaysNode,
  lightDelayNode,
  orbitPositionNode,
  wokenNode,
] as const;

const emitNode = z.strictObject({
  get arrives(): ExpressionSchema {
    return expression;
  },
  get channel(): ExpressionSchema {
    return expression;
  },
  k: z.literal("emit"),
  get kind(): ExpressionSchema {
    return expression;
  },
  get source(): ExpressionSchema {
    return expression;
  },
  get target(): ExpressionSchema {
    return expression;
  },
  trivia,
  get value(): ExpressionSchema {
    return expression;
  },
});

const focusNode = z.strictObject({
  get at(): ExpressionSchema {
    return expression;
  },
  get id(): ExpressionSchema {
    return expression;
  },
  k: z.literal("focus"),
  get radius(): ExpressionSchema {
    return expression;
  },
  trivia,
});

const watermarkNode = z.strictObject({
  get cell(): ExpressionSchema {
    return expression;
  },
  k: z.literal("watermark"),
  kind: identifier,
  get tick(): ExpressionSchema {
    return expression;
  },
  trivia,
});

/** The statements of tiers and signals: a signal emitted, a focus region added and a watermark recorded. */
export const TIER_STATEMENT_NODES = [emitNode, focusNode, watermarkNode] as const;
