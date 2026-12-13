import { describe, expect, it } from "vitest";
import { deflateCodec } from "../src/web/deflate-codec.ts";
import { utf8Encode } from "../src/web/utf8.ts";

/** Bytes that are no deflate stream: a stored-block header that promises more data than follows. */
const CORRUPT = Uint8Array.of(0, 0, 0);

describe("the deflate codec", () => {
  it("round trips bytes", async () => {
    const bytes = utf8Encode("a link carries this".repeat(10));
    expect(await deflateCodec.decompress(await deflateCodec.compress(bytes))).toEqual(bytes);
  });

  it("rejects corrupt input once, leaving no write rejection unhandled", async () => {
    await expect(deflateCodec.decompress(CORRUPT)).rejects.toThrow();
  });
});
