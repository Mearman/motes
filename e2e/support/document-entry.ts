import {
  checkDocument,
  decodeDocumentPayload,
  documentHash,
  encodeDocumentPayload,
} from "../../src/document/index.ts";
import { deflateCodec } from "../../src/web/deflate-codec.ts";

/** The entry the engines' check of the document bundles: the library's document functions and the platform compression, published as one global on a page. */
Reflect.set(globalThis, "motesDocument", {
  checkDocument,
  decodeDocumentPayload,
  deflateCodec,
  documentHash,
  encodeDocumentPayload,
});
