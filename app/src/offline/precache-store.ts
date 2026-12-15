/** The part of a cache that storing a precached file touches. */
export interface PrecacheWriter {
  delete: (request: string) => Promise<boolean>;
  put: (request: string, response: Response) => Promise<void>;
}

/**
 * Stores a file in the precache under its key.
 * @param cache - The precache.
 * @param key - The address the file is stored under.
 * @param response - The file's response.
 */
export async function storePrecached(
  cache: PrecacheWriter,
  key: string,
  response: Response,
): Promise<void> {
  await cache.put(key, response);
}
