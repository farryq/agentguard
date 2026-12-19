import { describe, expect, it } from "vitest";
import { renderMarkdownReport, scanAgentRepo } from "../src/index.js";

describe("agentguard v0.3.0 — Markdown PR report", () => {
  it("renders a clean Markdown readiness report", () => {
    const report = scanAgentRepo(".");
    const md = renderMarkdownReport(report);
    expect(md).toContain("### 🛡️ agentguard AI Agent Readiness");
    expect(md).toContain(`${report.score}/100`);
  });
});
