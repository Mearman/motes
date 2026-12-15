/** The part of a cache that storing a precached file touches. */
export interface PrecacheWriter {
  delete: (request: string) => Promise<boolean>;
  put: (request: string, response: Response) => Promise<void>;
}

/**
 * Stores a file in the precache under its key. A record an interrupted install left for the address is deleted first: WebKit's cache resolves a put without storing the file while it is there, so a file the install lost would stay lost.
 * @param cache - The precache.
 * @param key - The address the file is stored under.
 * @param response - The file's response.
 */
export async function storePrecached(
  cache: Readonly<PrecacheWriter>,
  key: string,
  response: Response,
): Promise<void> {
  await cache.delete(key);
  await cache.put(key, response);
}
