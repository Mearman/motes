/**
 * The first block fenced as `language` in the section of a Markdown page under the third-level heading `heading`.
 * @param page - The page.
 * @param heading - The heading's text.
 * @param language - The language the fence names.
 * @returns The lines inside the fence, each ended by a newline.
 * @throws Error when there is no such heading, or no such block before the next heading of its level or above.
 */
export function readmeBlock(page: string, heading: string, language: string): string {
  const lines = page.split("\n");
  const start = lines.indexOf(`### ${heading}`);
  if (start === -1) {
    throw new Error(`no section ${heading}`);
  }
  let fence: string | undefined;
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (fence === undefined) {
      if (/^#{1,3} /u.test(line)) {
        break;
      }
      if (line.startsWith("```")) {
        fence = line.slice("```".length);
      }
    } else if (line !== "```") {
      body.push(line);
    } else if (fence === language) {
      return body.map((text) => `${text}\n`).join("");
    } else {
      fence = undefined;
      body.length = 0;
    }
  }
  throw new Error(`no ${language} block under ${heading}`);
}
