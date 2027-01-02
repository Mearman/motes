import { Alert, Button, Group, Skeleton, Stack, Text, Title } from "@mantine/core";
import IconAlertTriangle from "@tabler/icons-react/icons/IconAlertTriangle";
import IconArrowLeft from "@tabler/icons-react/icons/IconArrowLeft";
import IconExternalLink from "@tabler/icons-react/icons/IconExternalLink";
import { Component } from "react";
import type { ReactElement, ReactNode } from "react";
import type { WayBack } from "../open.ts";
import { log } from "../workbench/output-log.ts";
import {
  centred,
  skeletonDocument,
  skeletonFill,
  skeletonPage,
  wrappingButton,
  wrappingLabel,
} from "./pages.css.ts";

const ICON = 18;
/** The classes of a button of a problem's ways on. */
const WRAPPING = { label: wrappingLabel, root: wrappingButton };

/** The properties of a line that says what loads. */
interface LoadingStateProps {
  readonly label: string;
}

/** The properties of a page that is loading. */
interface LoadingPageProps extends LoadingStateProps {
  /** The page's heading while it loads: a page is headed from the first thing it draws, so a reader who moves by headings, or hears the page's name, is told where they are before it is whole. */
  readonly heading: string;
}

/** The mark of a page that is loading, whose heading is the one the open page may have too: a check that reads the open page waits for the mark to go. */
const LOADING_PAGE = { "data-page-loading": true } as const;

/** What a model's stage waits for before its first frame, by the language its program runs in: Python is started, and on the first visit downloaded, before any model of it is built. */
export const BUILDING = {
  python: "Starting Python and building the model",
  typescript: "Building the model",
} as const;

/** The heights of the parts of a skeleton, in pixels: a bar of controls, a block, a line of text and the editor's switch of views. */
const SKELETON = { bar: 40, block: 160, line: 12, views: 22 } as const;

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
 * The model page while it opens, in the shape it opens to: its heading, a line that says it is opening, the run controls and the world.
 * @param props - The page's heading.
 * @returns The skeleton.
 */
export function ModelSkeleton(props: Pick<LoadingPageProps, "heading">): ReactElement {
  return (
    <Stack className={skeletonPage} gap="xs" p="sm" {...LOADING_PAGE}>
      <Title order={1} size="h4">
        {props.heading}
      </Title>
      <Stack className={skeletonPage} gap="xs" role="status">
        <LoadingLabel label="Opening the model" />
        <Skeleton h={SKELETON.bar} radius="md" />
        <Skeleton className={skeletonFill} radius="md" />
        <Skeleton h={SKELETON.line} w="60%" />
      </Stack>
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
        <Skeleton h={SKELETON.views} w={180} />
        <Skeleton h={SKELETON.views} w={120} />
      </Group>
      <Skeleton className={skeletonFill} radius="md" />
    </Stack>
  );
}

/**
 * A document page while what it shows loads: its heading, a line that says what is loading and the first of its content.
 * @param props - The page's heading and what is loading.
 * @returns The skeleton.
 */
export function DocumentSkeleton(props: LoadingPageProps): ReactElement {
  return (
    <Stack className={skeletonDocument} gap="sm" {...LOADING_PAGE}>
      <Title order={1}>{props.heading}</Title>
      <Stack gap="sm" role="status">
        <LoadingLabel label={props.label} />
        <Skeleton h={SKELETON.line} w="70%" />
        <Skeleton h={SKELETON.block} radius="md" />
        <Skeleton h={SKELETON.block} radius="md" />
      </Stack>
    </Stack>
  );
}

/** The properties of a page that cannot be shown. */
interface ProblemStateProps {
  readonly title: string;
  readonly message: string;
  /** Where the way back leads, and what it is called. */
  readonly back?: WayBack | undefined;
  /** What can be opened in its place. */
  readonly instead?: WayBack | undefined;
  /** Where to read what to do about it, outside the app. */
  readonly help?: WayBack | undefined;
  /** Opens the page again, for a problem another try may mend. */
  readonly onRetry?: (() => void) | undefined;
}

/**
 * A page that cannot be shown: what went wrong, as an alert with a heading, another try where one may help, what can be opened in its place, where to read about it, and a way back.
 * @param props - The title, the message, the ways on and what tries again.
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
        miw={0}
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
        <Group gap="xs" mt="md">
          {props.onRetry === undefined ? undefined : (
            <Button classNames={WRAPPING} onClick={props.onRetry} size="xs">
              Try again
            </Button>
          )}
          {props.instead === undefined ? undefined : (
            <Button classNames={WRAPPING} component="a" href={props.instead.href} size="xs">
              {props.instead.label}
            </Button>
          )}
          {props.help === undefined ? undefined : (
            <Button
              classNames={WRAPPING}
              component="a"
              href={props.help.href}
              rel="noopener noreferrer"
              rightSection={<IconExternalLink aria-hidden size={ICON} />}
              size="xs"
              target="_blank"
              variant="light"
            >
              {props.help.label}
            </Button>
          )}
          <Button
            classNames={WRAPPING}
            component="a"
            href={back.href}
            leftSection={<IconArrowLeft aria-hidden size={ICON} />}
            size="xs"
            variant="default"
          >
            {back.label}
          </Button>
        </Group>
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
