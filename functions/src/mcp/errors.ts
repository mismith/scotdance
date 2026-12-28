/** A problem to tell the assistant as it is (a wrong id, a missing field), not an unexpected failure */
export class ToolError extends Error {}

/** Everything wrong with a call, said at once: one problem as it is, several as a list */
export function throwAll(problems: string[]): void {
  if (!problems.length) return;
  if (problems.length === 1) throw new ToolError(problems[0]);
  const shown = problems.slice(0, 8).map((p) => `- ${p}`);
  if (problems.length > 8) shown.push(`- and ${problems.length - 8} more`);
  throw new ToolError(`${problems.length} things to fix:\n${shown.join('\n')}`);
}

/** “A”, “A and B”, “A, B, and C” */
export const andList = (names: string[]) => (names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`);
