import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnalyticsPanel } from "../lab/AnalyticsPanel";

describe("AnalyticsPanel", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("shows the local-only heading and an empty state when no events exist", async () => {
    vi.stubGlobal("indexedDB", undefined);
    render(<AnalyticsPanel notify={vi.fn()} />);

    expect(screen.getByText(/Your local learning analytics/i)).toBeInTheDocument();
    expect(screen.getByText(/Local only/i)).toBeInTheDocument();
    expect(await screen.findByText(/No local analytics yet/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Export JSON/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Clear local analytics/i })).toBeDisabled();
  });
});
