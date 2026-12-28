/**
 * The motes document: the versioned JSON that is the one source of truth for a block model. One schema defines its type, its validator and its JSON Schema; a validator checks what the schema cannot (scopes, modes, field existence, types); a canonical form gives it a hash for equality; and the link payload carries it, bounded, in an address.
 */
export { BLOCK_CATALOGUE, BLOCK_KINDS } from "./blocks.ts";
export type { BlockCategory, BlockForm, BlockInfo, BlockKindEntry } from "./blocks.ts";
export { canonicalJson, documentHash, identityJson } from "./canonical.ts";
export { checkDocument } from "./check.ts";
export type { CheckResult } from "./check.ts";
export { VALIDATION_RULES } from "./diagnostics.ts";
export type { Diagnostic, DocumentPath, RuleId } from "./diagnostics.ts";
export {
  CONSTANT_NAME_PATTERN,
  IDENTIFIER_PATTERN,
  NAME_PATTERN,
  RESERVED_FIELD_NAMES,
  RESERVED_IDENTIFIERS,
  SINGLE_LINE_PATTERN,
  SLUG_PATTERN,
} from "./identifiers.ts";
export { documentJsonSchema } from "./json-schema.ts";
export { MAX_LOOP_COUNT, MAX_LOOP_DEPTH, MAX_LOOP_PRODUCT } from "./loop-bounds.ts";
export { parsePython, parseTypeScript } from "./parse.ts";
export type { ParseDiagnostic, ParsedProgram, ParseOrigin, ParseResult } from "./parse.ts";
export { API_SPELLINGS, renameIdentifier } from "./print-api.ts";
export type { PrintedProgram, PrintOptions } from "./print-program.ts";
export { PRECEDENCE } from "./print-precedence.ts";
export type { Span } from "./print-writer.ts";
export { pathAt, printPython, printTypeScript, spansOf } from "./print.ts";
export {
  decodeDocumentPayload,
  decodeTemplateEdit,
  deflateBound,
  encodeDocumentPayload,
  encodeTemplateEdit,
  LinkPayloadError,
  MAX_COMPRESSED_BYTES,
  MAX_LINK_DOCUMENT_CHARACTERS,
  MAX_LINK_PAYLOAD_CHARACTERS,
  payloadCharactersBound,
  templateEdit,
  templateVersion,
} from "./link.ts";
export type { TemplateEditStep } from "./link.ts";
export { DocumentVersionError, MIGRATIONS, migrateDocument } from "./migrations.ts";
export type { Migration } from "./migrations.ts";
export {
  DECLARATION_KINDS,
  declarationSchemas,
  DOCUMENT_VERSION,
  documentSchema,
  isContinuous,
  isHex,
  isRingSystem,
  isSmallWorld,
  isSphere,
  isTopopolis,
  tiersOf,
  MAX_SALT,
  PALETTES,
} from "./schema.ts";
export { EXPRESSION_KINDS, STATEMENT_KINDS } from "./schema-nodes.ts";
export { BINARY_MATH, MATH_FUNCTIONS } from "./schema-types.ts";
export { triviaSchema } from "./schema-primitives.ts";
export type {
  AgentLayer,
  BlockKind,
  Constant,
  ContinuousSpace,
  DeclarationKind,
  Field,
  HexSpace,
  Kind,
  Lattice,
  Layer,
  Metric,
  MotesDocument,
  Parameter,
  Projection,
  Routine,
  RoutineParameter,
  RoutineResult,
  Rule,
  Setup,
  SmallWorldSpace,
  Space,
  SphereSpace,
} from "./schema.ts";
export type {
  Expression,
  ExpressionKind,
  ExpressionNode,
  Statement,
  StatementKind,
  StatementNode,
} from "./schema-nodes.ts";
export type { Trivia } from "./schema-primitives.ts";
export { VALIDATED_EXPRESSION_KINDS } from "./validate-expressions.ts";
export { VALIDATED_STATEMENT_KINDS } from "./validate-statements.ts";
export { VALIDATED_DECLARATION_KINDS, validateDocument } from "./validate.ts";
