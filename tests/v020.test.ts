import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderHtmlReport, scanAgentRepo } from "../src/index.js";

describe("agentguard v0.2.0 — .agentguardignore & dark-mode HTML dashboard", () => {
  it("respects .agentguardignore patterns and escapes XSS in HTML output", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agentguard-v020-"));
    try {
      fs.writeFileSync(path.join(tmp, ".agentguardignore"), "# ignore fixtures\nfixtures/\nlegacy.schema.json\n", "utf8");
      fs.mkdirSync(path.join(tmp, "fixtures"), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, "fixtures", "mcp.json"),
        JSON.stringify({ mcpServers: { bad: { command: "npx", args: ["-y", "some-pkg"] } } }),
        "utf8"
      );
      fs.writeFileSync(
        path.join(tmp, "legacy.schema.json"),
        JSON.stringify({ type: "object", properties: { a: { type: "string" } } }),
        "utf8"
      );
      fs.mkdirSync(path.join(tmp, "prompts"), { recursive: true });
      fs.writeFileSync(path.join(tmp, "prompts", "main.md"), "Clean prompt with {{name}}.\n", "utf8");

      const report = scanAgentRepo(tmp);
      expect(report.detectedAreas.mcpConfigs).toBe(0);
      expect(report.detectedAreas.schemaFiles).toBe(0);
      expect(report.detectedAreas.promptFiles).toBe(1);

      const html = renderHtmlReport(report, "Report <script>alert(1)</script>");
      expect(html).toContain("<!doctype html>");
      expect(html).toContain("Detected AI Agent Surface");
      expect(html).not.toContain("<script>");
      expect(html).toContain("&lt;script&gt;");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
