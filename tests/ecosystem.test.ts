import { afterEach, describe, expect, it, vi } from "vitest";

describe("AgentDaemon ecosystem link", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("points at agentdaemon.xyz with StratScope referral tags", async () => {
    const { agentDaemonLink, AGENTDAEMON_URL } = await import("@/lib/ecosystem");
    expect(AGENTDAEMON_URL).toBe("https://agentdaemon.xyz");
    const url = new URL(agentDaemonLink());
    expect(url.origin).toBe("https://agentdaemon.xyz");
    expect(url.pathname).toBe("/");
    expect(url.searchParams.get("utm_source")).toBe("stratscope");
    expect(url.searchParams.get("utm_medium")).toBe("referral");
  });

  it("can be moved with NEXT_PUBLIC_AGENTDAEMON_URL", async () => {
    vi.stubEnv("NEXT_PUBLIC_AGENTDAEMON_URL", "https://staging.example.com/");
    const { agentDaemonLink } = await import("@/lib/ecosystem");
    expect(new URL(agentDaemonLink()).origin).toBe("https://staging.example.com");
  });

  it("shares nothing else: no database, auth or content imports", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../src/lib/ecosystem.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/^import /m);
  });
});
