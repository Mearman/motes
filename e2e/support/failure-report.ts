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
