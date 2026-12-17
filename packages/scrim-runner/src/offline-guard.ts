/**
 * `ARENA_OFFLINE=1` refuses every outbound model call, including the local Codex CLI.
 * Providers check it only on the global `fetch`; a caller that injects its own transport must call this itself.
 */
export function assertLiveModelCallsAllowed(channel: string, env: Readonly<Record<string, string | undefined>> = process.env): void {
  if (env.ARENA_OFFLINE === '1') throw new Error(`ARENA_OFFLINE=1 blocked ${channel}`);
}
