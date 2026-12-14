import { Alert, Button, Group, Text } from "@mantine/core";
import IconAlertTriangle from "@tabler/icons-react/icons/IconAlertTriangle";
import IconRefresh from "@tabler/icons-react/icons/IconRefresh";
import { Component } from "react";
import type { ReactNode } from "react";

const ICON = 16;

/** The properties of a contained part of the page. */
export interface ContainedProps {
  /** What the part is, for its message: "The editor", for one. */
  readonly name: string;
  /** The part. */
  readonly children: ReactNode;
  /** Called before the part is drawn again, to start it afresh, such as loading its code again. */
  readonly onRetry?: () => void;
}

/** The error a contained part stopped with, if it stopped. */
interface ContainedState {
  readonly error: Error | undefined;
}

/**
 * Describes an error for a person: its message, or, for code that did not load, which is what a new version of the site leaves behind in a page opened before it, a note that reloading fetches it.
 * @param error - The error.
 * @returns The description.
 */
export function describeError(error: Error): string {
  // Each engine words a failed `import()` differently: Chromium "Failed to fetch dynamically imported module", Firefox "error loading dynamically imported module", WebKit "Importing a module script failed".
  const unloaded = /dynamically imported module|Importing a module script failed/u.test(
    error.message,
  );

  return unloaded
    ? `${error.message}. The site may have been updated since this page was opened: reloading the page fetches the new version.`
    : error.message;
}

/**
 * Contains an error thrown while a part of the page draws, such as the editor, so the rest of the page keeps working: the part is replaced by its error and a way to try it again or reload the page.
 */
export class Contained extends Component<ContainedProps, ContainedState> {
  /** No error until the part throws. */
  override state: ContainedState = { error: undefined };

  /**
   * Records the error the part threw, which React passes here.
   * @param error - What the part threw.
   * @returns The state showing the error.
   */
  static getDerivedStateFromError(error: unknown): ContainedState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  /**
   * Draws the part, or its error with ways to recover.
   * @returns The part or its error.
   */
  override render(): ReactNode {
    const { children, name, onRetry } = this.props;
    const { error } = this.state;
    if (error === undefined) {
      return children;
    }

    return (
      <Alert
        color="red"
        icon={<IconAlertTriangle aria-hidden size={ICON} />}
        m="sm"
        role="alert"
        title={`${name} stopped`}
        variant="light"
      >
        <Text size="sm">{describeError(error)}</Text>
        <Group gap="xs" mt="sm">
          <Button
            leftSection={<IconRefresh aria-hidden size={ICON} />}
            onClick={() => {
              onRetry?.();
              this.setState({ error: undefined });
            }}
            size="xs"
          >
            Try again
          </Button>
          <Button
            color="gray"
            onClick={() => {
              window.location.reload();
            }}
            size="xs"
            variant="default"
          >
            Reload the page
          </Button>
        </Group>
      </Alert>
    );
  }
}
