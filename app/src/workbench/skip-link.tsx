import { Button } from "@mantine/core";
import type { ReactElement } from "react";
import { focusPage, PAGE_ID } from "./page-focus.ts";
import { skipRow } from "./workbench.css.ts";

/** The properties of the link past the header. */
interface SkipLinkProps {
  /** Whether the link has the focus, and so is drawn. */
  readonly shown: boolean;
  /** Told when the link takes the focus. */
  readonly onFocus: () => void;
  /** Told when the link loses the focus. */
  readonly onBlur: () => void;
}

/**
 * The first stop of the keyboard's focus, which takes it past the header and the side panel to the page (WCAG 2.2 SC 2.4.1 Bypass Blocks); drawn only while it has the focus, in a row the header makes room for.
 * @param props - Whether it is drawn, and what is told of its focus.
 * @returns The link.
 */
export function SkipLink(props: SkipLinkProps): ReactElement {
  const { onBlur, onFocus, shown } = props;

  return (
    <div className={skipRow} {...(shown ? { "data-shown": true } : {})}>
      <Button
        component="a"
        href={`#${PAGE_ID}`}
        onBlur={onBlur}
        onClick={(event) => {
          // The address names the page by its fragment, so following the link would leave the page.
          event.preventDefault();
          focusPage();
        }}
        onFocus={onFocus}
      >
        Skip to content
      </Button>
    </div>
  );
}
