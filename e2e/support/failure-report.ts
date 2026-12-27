/** The headers of an answer that say which of the host's machines gave it and when to ask again, which is what the host's operator needs to look one up. */
const EDGE_HEADERS = ["x-served-by", "x-cache", "x-github-request-id", "retry-after"] as const;

/** An answer from a host. */
interface HostAnswer {
  /** Its headers, by lower-case name. */
  readonly headers: Readonly<Record<string, string>>;
  /** Its HTTP status. */
  readonly status: number;
  /** The address it was for. */
  readonly url: string;
}

/**
 * Describes an answer that was not a success: its status, the file it was for and what the host's edge says of itself, so a refusal of the host's own is told apart from a file that is missing.
 * @param answer - The answer.
 * @returns The description, in one line.
 */
export function describeRefusal(answer: HostAnswer): string {
  const edge = EDGE_HEADERS.flatMap((name) => {
    const value = answer.headers[name];

    return value === undefined ? [] : [`${name}: ${value}`];
  });

  return `${String(answer.status)} ${answer.url}${edge.length === 0 ? "" : ` (${edge.join(", ")})`}`;
}

/**
 * Adds evidence to a failure, in its message, so the evidence is printed in full wherever the failure is: the list reporter cuts a text attachment to its first 300 characters, while it prints a failure's message whole.
 * @param failure - What was thrown.
 * @param subject - What the evidence describes, which heads it in the message.
 * @param evidence - The evidence, one fact per line.
 * @returns An error whose message is the failure's own followed by the evidence, and whose cause is the failure.
 */
export function withEvidence(failure: unknown, subject: string, evidence: string): Error {
  const message = failure instanceof Error ? failure.message : String(failure);

  return new Error(`${message}\n\n${subject}:\n${evidence}`, { cause: failure });
}
