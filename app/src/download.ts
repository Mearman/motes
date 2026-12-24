/**
 * Gives the user a text as a file, as a link with a `download` name does.
 * @param name - The file's name.
 * @param text - What it holds.
 * @param type - Its media type.
 */
export function download(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}
