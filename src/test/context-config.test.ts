import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_CONTEXT_CONFIG, type ContextConfig } from "../context/types";
import { loadContextConfig, saveContextConfig } from "../context/store";

const config = (key: string): ContextConfig => ({
  ...DEFAULT_CONTEXT_CONFIG,
  engine: "meko",
  mekoApiKey: key,
  mekoAccountId: "account-1",
  mekoDatapackId: "dp-1",
  profileId: "profile-1",
});

describe("Lab context config persistence", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it("keeps non-secret context settings in localStorage and Meko key in tab session only", () => {
    saveContextConfig(config("meko-secret-key"));
    const raw = window.localStorage.getItem("xolio-context-config") ?? "";
    expect(raw).toContain("dp-1");
    expect(raw).not.toContain("meko-secret-key");
    expect(window.sessionStorage.getItem("xolio-context-meko-key")).toBe("meko-secret-key");

    const loaded = loadContextConfig();
    expect(loaded.mekoDatapackId).toBe("dp-1");
    expect(loaded.mekoApiKey).toBe("meko-secret-key");
  });

  it("migrates a legacy plaintext Meko key out of localStorage", () => {
    window.localStorage.setItem(
      "xolio-context-config",
      JSON.stringify({
        engine: "meko",
        mekoApiKey: "legacy-meko-key",
        mekoAccountId: "account-1",
        mekoDatapackId: "dp-1",
        profileId: "profile-1",
        mekoPrepared: {},
      }),
    );

    const loaded = loadContextConfig();
    expect(loaded.mekoApiKey).toBe("legacy-meko-key");
    expect(window.localStorage.getItem("xolio-context-config")).not.toContain("legacy-meko-key");
    expect(window.sessionStorage.getItem("xolio-context-meko-key")).toBe("legacy-meko-key");
  });
});
