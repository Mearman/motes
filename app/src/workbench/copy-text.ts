import { announce } from "./output-log.ts";

/**
 * Copies text to the clipboard and says so. A browser that keeps the page from its clipboard is no reason to lose the text: what is said then holds it, to be selected and copied by hand.
 * @param what - What the text is, as it reads inside a sentence, such as "link".
 * @param text - The text.
 */
export async function copyText(what: string, text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Each browser words a refusal in terms of its own interface, and there is one thing to do about any of them.
    announce(
      "problem",
      `The ${what} was not copied, because the browser keeps this page from the clipboard. It is here to select and copy.`,
      text,
    );

    return;
  }
  announce("success", `${what.charAt(0).toUpperCase()}${what.slice(1)} copied to the clipboard.`);
}
