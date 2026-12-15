/**
 * node:sqlite (built in since Node 22.5, unflagged since 22.13) prints an ExperimentalWarning
 * when it loads. This drops just that warning. It must run before node:sqlite is loaded: the
 * entry point imports it first and loads the app with a dynamic import; Vitest runs it as a
 * setup file.
 */
const emitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const text = typeof warning === 'string' ? warning : warning.message;
  if (/SQLite is an experimental feature/.test(text)) return;
  (emitWarning as (...args: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;
