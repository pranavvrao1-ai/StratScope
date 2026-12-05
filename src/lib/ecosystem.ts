// StratScope is an independent publication within the AgentDaemon ecosystem. This is the only link between the
// two: no shared database, accounts or editorial data. The address can be changed with NEXT_PUBLIC_AGENTDAEMON_URL.

export const AGENTDAEMON_URL = (process.env.NEXT_PUBLIC_AGENTDAEMON_URL || "https://agentdaemon.xyz").replace(/\/+$/, "");

/** The parent-platform link, tagged so AgentDaemon's own analytics can count visits that come from StratScope. */
export function agentDaemonLink(): string {
  const url = new URL(`${AGENTDAEMON_URL}/`);
  url.searchParams.set("utm_source", "stratscope");
  url.searchParams.set("utm_medium", "referral");
  url.searchParams.set("utm_campaign", "ecosystem");
  return url.toString();
}
