import {
  Alert,
  Button,
  Card,
  FileButton,
  Group,
  Paper,
  Stack,
  Text,
  Textarea,
  Title,
  VisuallyHidden,
} from "@mantine/core";
import { modals } from "@mantine/modals";
import IconArrowRight from "@tabler/icons-react/icons/IconArrowRight";
import IconDownload from "@tabler/icons-react/icons/IconDownload";
import IconFileImport from "@tabler/icons-react/icons/IconFileImport";
import IconPlus from "@tabler/icons-react/icons/IconPlus";
import IconTrash from "@tabler/icons-react/icons/IconTrash";
import { useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import { models } from "../catalogue.ts";
import { CODE_EXAMPLES } from "../my-models/code-examples.ts";
import type { CodeExample } from "../my-models/code-examples.ts";
import { download } from "../download.ts";
import { creditedCopy, STARTING_TEMPLATES } from "../my-models/copies.ts";
import { importCode } from "../my-models/import-code.ts";
import { myModels, useMyModels } from "../my-models/my-models.ts";
import { openMyModel } from "../my-models/open-my-model.ts";
import type { MyModel } from "../my-models/store.ts";
import { myModelHash, newModelHash } from "../route.ts";
import { LANGUAGE_NAMES } from "../runtime/code-language.ts";
import { headlineOf } from "../runtime/printed.ts";
import { templateLoader } from "../templates.ts";
import { go } from "../workbench/commands.tsx";
import { announce } from "../workbench/output-log.ts";
import { cardGrid, codeField, documentPage, rowGrid, thumbnailFrame } from "./pages.css.ts";
import { Thumbnail } from "./thumbnail.tsx";

const ICON = 15;
/** The least and most lines the pasting field shows before it scrolls. */
const PASTE_ROWS = { max: 16, min: 5 } as const;
/** How the page writes when a model was saved: in the app's language, whatever the browser's. */
const SAVED_FORMAT = { dateStyle: "medium", timeStyle: "short" } as const;
/** The files a model's code is imported from. */
const CODE_FILES = ".ts,.py";

/** The library models offered to start from, each with what loads its template. */
const TEMPLATES = STARTING_TEMPLATES.map((id) => {
  const model = models.find((entry) => entry.id === id);
  const load = templateLoader(id);
  if (model === undefined || load === undefined) {
    throw new Error(`the library has no template of ${id}`);
  }

  return { load, model };
});

/**
 * Opens a model's code: kept in My models when it is of the block dialect, else as code from its address.
 * @param text - The code.
 * @returns Why it is no model, or undefined once it opens.
 */
async function openImported(text: string): Promise<string | undefined> {
  const imported = await importCode(text);
  if (imported.kind === "problem") {
    return imported.message;
  }
  if (imported.kind === "address") {
    go(imported.hash);
  } else {
    await openMyModel(myModels, imported.document);
  }

  return undefined;
}

/** The properties of {@link SavedModel}. */
interface SavedModelProps {
  readonly entry: MyModel;
  /** Called once the user has deleted it, when its card goes from the page with the focus the card held. */
  readonly onDeleted: () => void;
}

/**
 * A model kept in My models: its name, what it says of itself and when it was last saved, with a way to open it; or why it cannot be read, with a way to keep what was saved as a file. Either can be deleted.
 * @param props - The entry and what follows its deletion.
 * @returns The card.
 */
function SavedModel(props: SavedModelProps): ReactElement {
  const { entry, onDeleted } = props;
  const { summary, title } =
    entry.kind === "model"
      ? headlineOf(entry.document)
      : { summary: entry.reason, title: "A model that cannot be read" };
  const saved =
    entry.kind === "model"
      ? `Saved ${new Date(entry.saved).toLocaleString("en-GB", SAVED_FORMAT)}`
      : entry.id;
  const lost =
    entry.kind === "model"
      ? `${title} is deleted from this browser. Only a link copied from its page can bring it back.`
      : "What was saved is deleted from this browser and cannot be brought back. Download it first to keep it.";

  return (
    <Card h="100%" padding="md" withBorder>
      <Title order={3} size="sm">
        {title}
      </Title>
      <Text c="dimmed" lineClamp={3} mb="sm" mt={4} size="sm">
        {summary}
      </Text>
      <Group gap="xs" justify="space-between" mt="auto" wrap="wrap">
        <Text c="dimmed" size="xs">
          {saved}
        </Text>
        <Group gap={6} wrap="nowrap">
          <Button
            color="red"
            leftSection={<IconTrash aria-hidden size={ICON} />}
            onClick={() => {
              modals.openConfirmModal({
                children: <Text size="sm">{lost}</Text>,
                confirmProps: { color: "red" },
                labels: { cancel: "Keep it", confirm: "Delete the model" },
                onConfirm: () => {
                  myModels.remove(entry.id);
                  announce("success", `Deleted ${title}.`);
                  onDeleted();
                },
                title: "Delete the model?",
              });
            }}
            size="compact-xs"
            variant="subtle"
          >
            Delete<VisuallyHidden> {title}</VisuallyHidden>
          </Button>
          {entry.kind === "model" ? (
            <Button component="a" href={myModelHash(entry.id)} size="compact-xs" variant="light">
              Open<VisuallyHidden> {title}</VisuallyHidden>
            </Button>
          ) : (
            <Button
              leftSection={<IconDownload aria-hidden size={ICON} />}
              onClick={() => {
                download(`motes-model-${entry.id}.json`, entry.text, "application/json");
              }}
              size="compact-xs"
              variant="light"
            >
              Download<VisuallyHidden> the saved data of {entry.id}</VisuallyHidden>
            </Button>
          )}
        </Group>
      </Group>
    </Card>
  );
}

/** The properties of {@link ImportForm}. */
interface ImportFormProps {
  /** The pasting field, which the page's head leads to. */
  readonly ref: RefObject<HTMLTextAreaElement | null>;
}

/**
 * Opens a model's code pasted into a field or read from a file, saying under the field when it is no model.
 * @param props - Where the page keeps the field.
 * @returns The form.
 */
function ImportForm(props: ImportFormProps): ReactElement {
  const { ref } = props;
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();
  const open = (code: string): void => {
    void openImported(code).then(setProblem);
  };

  return (
    <Paper p="md" radius="md" withBorder>
      <form
        aria-label="Paste or import a model"
        onSubmit={(event) => {
          event.preventDefault();
          open(text);
        }}
      >
        <Textarea
          autosize
          classNames={{ input: codeField }}
          description="TypeScript or Python. Code the blocks can show is kept in My models and opens as blocks and code; other code opens as code alone, kept in its address."
          error={problem}
          label="A model’s code"
          maxRows={PASTE_ROWS.max}
          minRows={PASTE_ROWS.min}
          onChange={(event) => {
            setText(event.currentTarget.value);
            setProblem(undefined);
          }}
          ref={ref}
          spellCheck={false}
          value={text}
        />
        <Group gap="xs" mt="sm">
          <Button disabled={text.trim() === ""} size="xs" type="submit">
            Open the code
          </Button>
          <FileButton
            accept={CODE_FILES}
            inputProps={{ "aria-label": "A file of a model’s code" }}
            onChange={(file) => {
              void file?.text().then((code) => {
                setText(code);
                open(code);
              });
            }}
          >
            {(fileProps) => (
              <Button
                {...fileProps}
                leftSection={<IconFileImport aria-hidden size={ICON} />}
                size="xs"
                variant="default"
              >
                Import a file
              </Button>
            )}
          </FileButton>
        </Group>
      </form>
    </Paper>
  );
}

/** The properties of {@link CodeExampleCard}. */
interface CodeExampleCardProps {
  readonly example: CodeExample;
}

/**
 * An example written as code, which opens in the code view alone.
 * @param props - The example.
 * @returns The card.
 */
function CodeExampleCard(props: CodeExampleCardProps): ReactElement {
  const { example } = props;
  const language = LANGUAGE_NAMES[example.language];

  return (
    <Card h="100%" padding="md" withBorder>
      <Title order={3} size="sm">
        {example.title} in {language}
      </Title>
      <Group justify="flex-end" mt="sm">
        <Button
          onClick={() => {
            void example
              .load()
              .then(openImported)
              .then((problem) => {
                if (problem !== undefined) {
                  announce("problem", problem);
                }
              });
          }}
          size="compact-xs"
          variant="light"
        >
          Open
          <VisuallyHidden>
            {" "}
            {example.title} in {language}
          </VisuallyHidden>
        </Button>
      </Group>
    </Card>
  );
}

/**
 * My models: the models the user keeps in this browser, and every way to begin one: blank, from a template, from pasted or imported code, or from an example written as code.
 * @returns The page.
 */
export function MyModelsPage(): ReactElement {
  const entries = useMyModels();
  const savedHeading = useRef<HTMLHeadingElement>(null);
  const pasteField = useRef<HTMLTextAreaElement>(null);

  return (
    <div className={documentPage}>
      <Group align="flex-start" gap="md" justify="space-between" mb="lg" wrap="wrap">
        <Stack gap="xs" maw="44rem">
          <Title order={1}>My models</Title>
          <Text c="dimmed">
            The models you make, kept in this browser alone and saved with every edit. Copy a
            model&apos;s link from its page to share it or to open it elsewhere.
          </Text>
        </Stack>
        <Group gap="xs">
          <Button
            component="a"
            href={newModelHash()}
            leftSection={<IconPlus aria-hidden size={ICON} />}
            size="xs"
          >
            New block model
          </Button>
          <Button
            leftSection={<IconFileImport aria-hidden size={ICON} />}
            onClick={() => {
              pasteField.current?.focus();
            }}
            size="xs"
            variant="default"
          >
            Paste or import
          </Button>
        </Group>
      </Group>
      <Stack gap="xl">
        <section aria-labelledby="saved-models">
          <Title id="saved-models" mb="sm" order={2} ref={savedHeading} size="h4" tabIndex={-1}>
            Saved
          </Title>
          {entries.length === 0 ? (
            <Alert variant="light">
              Nothing is saved yet. Begin a blank model, or start from a template below.
            </Alert>
          ) : (
            <ul className={cardGrid}>
              {entries.map((entry) => (
                <li key={entry.id}>
                  <SavedModel
                    entry={entry}
                    onDeleted={() => {
                      savedHeading.current?.focus();
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="templates">
          <Title id="templates" mb={4} order={2} size="h4">
            Templates
          </Title>
          <Text c="dimmed" mb="sm" size="sm">
            Each opens a copy of a library model as blocks and code, yours to change.
          </Text>
          <ul className={cardGrid}>
            {TEMPLATES.map(({ load, model }) => (
              <li key={model.id}>
                <Card h="100%" padding="md" withBorder>
                  <Card.Section className={thumbnailFrame}>
                    <Thumbnail model={model} />
                  </Card.Section>
                  <Title mt="sm" order={3} size="sm">
                    {model.title}
                  </Title>
                  <Text c="dimmed" lineClamp={3} mb="sm" mt={4} size="sm">
                    {model.summary}
                  </Text>
                  <Button
                    mt="auto"
                    onClick={() => {
                      void load().then(async (document) =>
                        openMyModel(myModels, creditedCopy(document, model)),
                      );
                    }}
                    rightSection={<IconArrowRight aria-hidden size={ICON} />}
                    size="xs"
                    variant="light"
                  >
                    Start from {model.title}
                  </Button>
                </Card>
              </li>
            ))}
          </ul>
        </section>
        <section aria-labelledby="import-model">
          <Title id="import-model" mb="sm" order={2} size="h4">
            Paste or import
          </Title>
          <ImportForm ref={pasteField} />
        </section>
        <section aria-labelledby="code-examples">
          <Title id="code-examples" mb={4} order={2} size="h4">
            Written as code
          </Title>
          <Text c="dimmed" mb="sm" size="sm">
            Models that use more of either language than the blocks can show, which open as code
            alone.
          </Text>
          <ul className={rowGrid}>
            {CODE_EXAMPLES.map((example) => (
              <li key={`${example.language} ${example.title}`}>
                <CodeExampleCard example={example} />
              </li>
            ))}
          </ul>
        </section>
      </Stack>
    </div>
  );
}
