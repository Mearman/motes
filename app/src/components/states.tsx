import { Alert, Button, Center, Loader, Stack, Text, Title } from "@mantine/core";
import { IconAlertTriangle, IconArrowLeft } from "@tabler/icons-react";
import { Component } from "react";
import type { ReactElement, ReactNode } from "react";
import { log } from "../workbench/output-log.ts";
import { centred } from "./pages.css.ts";

const ICON = 18;

/** The properties of {@link LoadingState}. */
interface LoadingStateProps {
  readonly label: string;
}

/**
 * A page that is loading: a spinner with what it waits for, announced to assistive technology.
 * @param props - What is loading.
 * @returns The state.
 */
export function LoadingState(props: LoadingStateProps): ReactElement {
  return (
    <Center className={centred} role="status">
      <Stack align="center" gap="sm">
        <Loader size="md" type="dots" />
        <Text c="dimmed" size="sm">
          {props.label}.
        </Text>
      </Stack>
    </Center>
  );
}

/** The properties of a page that cannot be shown. */
interface ProblemStateProps {
  readonly title: string;
  readonly message: string;
  /** Where the way back leads, and what it is called. */
  readonly back?: { readonly href: string; readonly label: string };
}

/**
 * A page that cannot be shown: what went wrong, as an alert with a heading, and a way back.
 * @param props - The title, the message and the way back.
 * @returns The state.
 */
export function ProblemState(props: ProblemStateProps): ReactElement {
  const back = props.back ?? { href: "#/", label: "Back to the models" };

  return (
    <div className={centred}>
      <Alert
        color="red"
        icon={<IconAlertTriangle aria-hidden size={ICON} />}
        maw="36rem"
        role="alert"
        title={
          <Title order={1} size="h5">
            {props.title}
          </Title>
        }
        variant="light"
        w="100%"
      >
        <Text size="sm">{props.message}</Text>
        <Button
          component="a"
          href={back.href}
          leftSection={<IconArrowLeft aria-hidden size={ICON} />}
          mt="md"
          size="xs"
          variant="default"
        >
          {back.label}
        </Button>
      </Alert>
    </div>
  );
}

/** What the error boundary knows. */
interface BoundaryState {
  readonly error: Error | undefined;
}

/**
 * Catches a page that throws while rendering and shows the error with a way back, so one broken page never blanks the workbench around it.
 */
export class PageErrorBoundary extends Component<{ readonly children: ReactNode }, BoundaryState> {
  /**
   * The state after a descendant threw.
   * @param error - What it threw.
   * @returns The state that shows it.
   */
  public static getDerivedStateFromError(error: unknown): BoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  public override state: BoundaryState = { error: undefined };

  /**
   * Keeps the error in the output log.
   * @param error - What was thrown.
   */
  public override componentDidCatch(error: Error): void {
    log("problem", `A page stopped working: ${error.message}`);
  }

  /**
   * The page, or the error it threw.
   * @returns The content.
   */
  public override render(): ReactNode {
    if (this.state.error === undefined) {
      return this.props.children;
    }

    return <ProblemState message={this.state.error.message} title="This page stopped working" />;
  }
}
