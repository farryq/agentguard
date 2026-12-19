import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { scanAgentRepo, toSarif } from "../src/index.js";

describe("agentguard v0.1.0", () => {
  it("audits MCP configs, rule files, prompts, tool schemas & eval gaps and emits SARIF 2.1.0", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agentguard-test-"));
    try {
      fs.writeFileSync(
        path.join(tmp, "mcp.json"),
        JSON.stringify({
          mcpServers: {
            fs: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "."] },
          },
        }),
        "utf8"
      );
      fs.mkdirSync(path.join(tmp, "prompts"), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, "prompts", "system.md"),
        "Current date: 2026-12-19T21:20:00Z\nHello {{user_name}.\n",
        "utf8"
      );
      fs.writeFileSync(
        path.join(tmp, "tool.schema.json"),
        JSON.stringify({ type: "object", properties: { q: { type: "string" } } }),
        "utf8"
      );

      const report = scanAgentRepo(tmp);
      expect(report.detectedAreas.mcpConfigs).toBe(1);
      expect(report.detectedAreas.promptFiles).toBe(1);
      expect(report.detectedAreas.schemaFiles).toBe(1);
      expect(report.findings.some((f) => f.ruleId === "AG-MCP-002")).toBe(true);
      expect(report.findings.some((f) => f.ruleId === "AG-PRM-001")).toBe(true);
      expect(report.findings.some((f) => f.ruleId === "AG-PRM-002")).toBe(true);
      expect(report.findings.some((f) => f.ruleId === "AG-SCH-001")).toBe(true);
      expect(report.findings.some((f) => f.ruleId === "AG-EVAL-001")).toBe(true);

      const sarif = toSarif(report);
      expect(sarif.version).toBe("2.1.0");
      expect(Array.isArray(sarif.runs)).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
