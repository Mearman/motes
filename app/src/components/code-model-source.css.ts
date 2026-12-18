import { style } from "@vanilla-extract/css";

/** The code view of a model written as code, taking the height the source panel leaves it. */
export const codePane = style({ display: "flex", flex: 1, flexDirection: "column", minHeight: 0 });
