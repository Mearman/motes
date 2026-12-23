import { sequence } from "./parse-declarations.ts";
import { fieldReference } from "./parse-expressions.ts";
import { recordOf } from "./parse-tiers.ts";
import { modelCall, unbound, withTrivia } from "./parse-site.ts";
import type { ParseContext } from "./parse-context.ts";
import type { Reading, Request } from "./parse-site.ts";
import type { Expr } from "./parse-syntax.ts";
import type { Projection } from "./schema.ts";

/** Reads each member of a projection, by its name, which both languages share. */
const MEMBERS: Readonly<
  Record<
    Exclude<keyof Projection, "trivia">,
    (context: ParseContext, node: Expr) => Partial<Projection>
  >
> = {
  ring: (context, node) => ({ ring: tierNamed(context, node) }),
  window: (context, node) => ({ window: tierNamed(context, node) }),
  segment: (context, node) => ({ segment: reporterNamed(context, node) }),
  focus: (context, node) => ({ focus: parameterNamed(context, node) }),
  temperature: (context, node) => ({ temperature: fieldReference(context, node) }),
  alert: (context, node) => ({ alert: fieldReference(context, node) }),
  population: (context, node) => ({ population: fieldReference(context, node) }),
  day: (context, node) => ({ day: reporterNamed(context, node) }),
  climate: (context, node) => ({ climate: reporterNamed(context, node) }),
  template: (context, node) => ({ template: reporterNamed(context, node) }),
  elsewhere: (context, node) => ({
    elsewhere: sequence(context, node, "what is elsewhere").map((pair) => {
      const [field, reporter, ...more] = sequence(context, pair, "a field and its reporter");
      if (field === undefined || reporter === undefined || more.length > 0) {
        return context.reject(
          pair,
          "a pair of this form",
          "what a field is elsewhere is a pair of the field and the reporter that gives it",
        );
      }

      return {
        field: fieldReference(context, field),
        reporter: reporterNamed(context, reporter),
      };
    }),
  }),
};

function parameterNamed(context: ParseContext, node: Expr): string {
  const found = node.t === "name" ? context.parameterVariables.get(node.name) : undefined;

  return (
    found ??
    context.reject(node, "a focus of this form", "the focus of a projection is a parameter")
  );
}

function tierNamed(context: ParseContext, node: Expr): string {
  const found = node.t === "name" ? context.tierNamed(node.name) : undefined;

  return (
    found ??
    context.reject(
      node,
      "a tier of this form",
      "the ring and the window of a projection are the variables of tiers",
    )
  );
}

function reporterNamed(context: ParseContext, node: Expr): string {
  const found = node.t === "name" ? context.routineNamed(node.name) : undefined;

  return (
    found ??
    context.reject(
      node,
      "a reporter of this form",
      "a projection names the functions it draws with; declare the function above and give its name",
    )
  );
}

/**
 * Reads the members a projection gives, each at most once.
 * @param context - The parse.
 * @param entries - The keys and values as written.
 * @returns The members.
 * @throws Rejection at a key that is not a member or is given twice.
 */
function membersOf(
  context: ParseContext,
  entries: readonly { readonly key: string | undefined; readonly value: Expr }[],
): Partial<Projection> {
  const seen = new Set<string>();

  return entries.reduce<Partial<Projection>>((members, { key, value }) => {
    if (key === undefined || !isMember(key) || seen.has(key)) {
      return context.reject(
        value,
        key === undefined ? "a member of this form" : `the member ${key} of a projection`,
        `a projection takes each of its members at most once: ${Object.keys(MEMBERS).join(", ")}`,
      );
    }
    seen.add(key);

    return { ...members, ...MEMBERS[key](context, value) };
  }, {});
}

function isMember(key: string): key is keyof typeof MEMBERS {
  return Object.hasOwn(MEMBERS, key);
}

/**
 * Reads how a ring is drawn, `model.projection({ ring, window, segment, ... })` in TypeScript and keyword arguments in Python, its members in any order.
 * @param request - The declaration.
 * @returns The projection.
 * @throws Rejection when it is not of that form, or the program has one already.
 */
export function projection(request: Request): Reading {
  const { context, program, site } = request;
  modelCall(context, site, "a projection");
  unbound(context, site);
  if (program.projection !== undefined) {
    return context.reject(site, "a second projection", "a program has at most one projection");
  }
  const [object] = site.args;
  const entries =
    context.language === "python"
      ? site.args.map((argument) => ({ key: argument.name, value: argument.value }))
      : object !== undefined && site.args.length === 1
        ? recordOf(context, object.value, "a projection")
        : [];
  const { ring, ...rest } = membersOf(context, entries);
  if (ring === undefined) {
    return context.reject(
      site,
      "a projection of this form",
      `a projection takes its ring and what else it draws ${context.language === "python" ? "as keyword arguments" : "as one object"}`,
    );
  }
  const node: Projection = { ...rest, ring };

  return {
    commit: (trivia) => {
      program.projection = withTrivia(node, trivia);
    },
    end: site.to,
    head: site.to,
  };
}
