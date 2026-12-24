import { Button } from "@mantine/core";
import type { ReactElement } from "react";
import { focusPage, PAGE_ID } from "./page-focus.ts";
import { skipLink } from "./workbench.css.ts";

/**
 * The first stop of the keyboard's focus, which takes it past the header and the side panel to the page (WCAG 2.2 SC 2.4.1 Bypass Blocks); drawn only while it has the focus.
 * @returns The link.
 */
export function SkipLink(): ReactElement {
  return (
    <Button
      className={skipLink}
      component="a"
      href={`#${PAGE_ID}`}
      onClick={(event) => {
        // The address names the page by its fragment, so following the link would leave the page.
        event.preventDefault();
        focusPage();
      }}
    >
      Skip to content
    </Button>
  );
}
