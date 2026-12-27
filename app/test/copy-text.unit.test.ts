// @vitest-environment jsdom
import { Notifications, notifications } from "@mantine/notifications";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "../src/workbench/copy-text.ts";
import { mount } from "./support/mount.ts";
import type { Mounted } from "./support/mount.ts";

const SOURCE = join(import.meta.dirname, "..", "src");
const LINK = "https://example.com/#/run/3.abc";
/** A browser's own words for a refusal, which mean nothing to a reader of the page. */
const REFUSAL = "Write permission denied.";
/** The field that offers the text to select, by its name: Mantine keeps a hidden textarea of its own in the page to measure others by. */
const OFFERED = 'textarea[aria-label="Text to copy"]';

let page: Mounted;

/**
 * Copies a link in a page whose clipboard answers in a given way, and draws what the page says.
 * @param writeText - The clipboard's answer.
 */
async function copied(writeText: (text: string) => Promise<void>): Promise<void> {
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  page = mount(createElement(Notifications));
  await act(async () => copyText("link", LINK));
}

afterEach(() => {
  act(() => {
    notifications.clean();
  });
  page.unmount();
  vi.unstubAllGlobals();
});

describe("copying text", () => {
  it("offers the text to select where the browser keeps the page from the clipboard, and not the browser's own words", async () => {
    await copied(vi.fn<() => Promise<void>>().mockRejectedValue(new Error(REFUSAL)));
    const said = document.body.textContent;
    expect(said).toContain("The link was not copied");
    expect(said).not.toContain(REFUSAL);
    const offered = document.querySelector<HTMLTextAreaElement>(OFFERED);
    expect(offered?.value).toBe(LINK);
    act(() => {
      offered?.focus();
    });
    expect([offered?.selectionStart, offered?.selectionEnd]).toEqual([0, LINK.length]);
  });

  it("says what was copied where the clipboard takes it", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue();
    await copied(writeText);
    expect(writeText).toHaveBeenCalledWith(LINK);
    expect(document.body.textContent).toContain("Link copied to the clipboard.");
    expect(document.querySelector(OFFERED)).toBeNull();
  });

  it("is done in one place, so every refusal is said in the same way", () => {
    const files = readdirSync(SOURCE, { encoding: "utf8", recursive: true }).filter(
      (file) =>
        /\.tsx?$/u.test(file) &&
        readFileSync(join(SOURCE, file), "utf8").includes("clipboard.writeText"),
    );
    expect(files).toEqual([join("workbench", "copy-text.ts")]);
  });
});
