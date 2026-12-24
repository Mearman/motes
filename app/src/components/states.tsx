import { Alert, Button, Group, Skeleton, Stack, Text, Title } from "@mantine/core";
import IconAlertTriangle from "@tabler/icons-react/icons/IconAlertTriangle";
import IconArrowLeft from "@tabler/icons-react/icons/IconArrowLeft";
import { Component } from "react";
import type { ReactElement, ReactNode } from "react";
import type { WayBack } from "../open.ts";
import { log } from "../workbench/output-log.ts";
import { centred, documentPage, skeletonFill, skeletonPage } from "./pages.css.ts";

const ICON = 18;

/** The properties of a skeleton that says what loads. */
interface LoadingStateProps {
  readonly label: string;
}

/** What a model's stage waits for before its first frame, by the language its program runs in: Python is started, and on the first visit downloaded, before any model of it is built. */
export const BUILDING = {
  python: "Starting Python and building the model",
  typescript: "Building the model",
} as const;

/** The heights of the parts of a skeleton, in pixels: a title, a bar of controls and a line of text. */
const SKELETON = { bar: 40, block: 160, line: 12, title: 22 } as const;
/** The width of a skeleton's title, as a share of its row. */
const TITLE_SHARE = "40%";

/**
 * What a skeleton stands for, in words on the screen: grey shapes alone look the same whether the page works or has stopped.
 * @param props - What is loading.
 * @returns The line of text.
 */
export function LoadingLabel(props: LoadingStateProps): ReactElement {
  return (
    <Text c="dimmed" size="sm">
      {props.label}.
    </Text>
  );
}

/**
 * The model page while it opens, in the shape it opens to: the model's name, the run controls and the world, under a line that says so.
 * @returns The skeleton.
 */
export function ModelSkeleton(): ReactElement {
  return (
    <Stack className={skeletonPage} gap="xs" p="sm" role="status">
      <LoadingLabel label="Opening the model" />
      <Skeleton h={SKELETON.title} w={TITLE_SHARE} />
      <Skeleton h={SKELETON.bar} radius="md" />
      <Skeleton className={skeletonFill} radius="md" />
      <Skeleton h={SKELETON.line} w="60%" />
    </Stack>
  );
}

/**
 * The editor while its code loads, in the shape it opens to: the bar of views above the workspace.
 * @returns The skeleton.
 */
export function EditorSkeleton(): ReactElement {
  return (
    <Stack className={skeletonPage} gap="xs" p="xs" role="status">
      <LoadingLabel label="Loading the editor" />
      <Group gap="xs">
        <Skeleton h={SKELETON.title} w={180} />
        <Skeleton h={SKELETON.title} w={120} />
      </Group>
      <Skeleton className={skeletonFill} radius="md" />
    </Stack>
  );
}

/**
 * A document page while its code loads: a title and the first lines of its content.
 * @param props - What is loading.
 * @returns The skeleton.
 */
export function DocumentSkeleton(props: LoadingStateProps): ReactElement {
  return (
    <Stack className={documentPage} gap="sm" role="status">
      <LoadingLabel label={props.label} />
      <Skeleton h={SKELETON.title * 2} w={TITLE_SHARE} />
      <Skeleton h={SKELETON.line} w="70%" />
      <Skeleton h={SKELETON.block} radius="md" />
      <Skeleton h={SKELETON.block} radius="md" />
    </Stack>
  );
}

/** The properties of a page that cannot be shown. */
interface ProblemStateProps {
  readonly title: string;
  readonly message: string;
  /** Where the way back leads, and what it is called. */
  readonly back?: WayBack | undefined;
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
