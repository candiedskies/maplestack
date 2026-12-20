// Structured log lines are JSON objects so log tools can read each field.
// Never pass tokens, passwords, request bodies or email bodies to these helpers.

function write(
  target: (line: string) => void,
  level: 'info' | 'error',
  fields: Record<string, unknown>,
): void {
  target(JSON.stringify({ time: new Date().toISOString(), level, ...fields }));
}

export function logInfo(fields: Record<string, unknown>): void {
  write(console.log, 'info', fields);
}

export function logError(fields: Record<string, unknown>): void {
  write(console.error, 'error', fields);
}
