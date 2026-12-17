// Normalize S16 CommonJS template modules while preserving 2-space indentation,
// comments, operator spacing, and line boundaries for readable LLM patching.
export function compactStrategySource(source: string): string {
  return source
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(line => line.replace(/[ \t]+$/, ''))
    .filter(line => line.trim().length > 0)
    .join('\n') + '\n';
}
