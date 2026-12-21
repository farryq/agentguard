import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { renderHtmlReport } from "./html.js";
import { toSarif } from "./sarif.js";
import { renderMarkdownReport, renderTerminalReport, scanAgentRepo } from "./scanner.js";

function argVal(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}

const CI_WORKFLOW_TEMPLATE = `name: agentguard
on:
  pull_request:
  push:
    branches: [main]

jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npx -y @farryq/agentguard . --ci --min-score 75
`;

const HOOK_TEMPLATE = `#!/bin/sh
# Installed by @farryq/agentguard --init-hook
npx -y @farryq/agentguard . --ci --min-score 75
`;

function runDemo(isJson: boolean, isSarif: boolean, htmlPath?: string, isMarkdown = false): void {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agentguard-demo-"));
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
      "Current date: 2026-12-19T21:20:00Z\nHello {{user_name}, follow rules strictly.\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(tmp, "tool.schema.json"),
      JSON.stringify({ type: "object", properties: { q: { type: "string" } } }),
      "utf8"
    );

    const report = scanAgentRepo(tmp);
    report.rootDir = "<demo-repo>";
    if (htmlPath) {
      const dest = path.resolve(htmlPath);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, renderHtmlReport(report, "agentguard Demo Readiness Report"), "utf8");
      console.log(`Wrote HTML readiness report to ${htmlPath}`);
    } else if (isSarif) {
      console.log(JSON.stringify(toSarif(report), null, 2));
    } else if (isJson) {
      console.log(JSON.stringify(report, null, 2));
    } else if (isMarkdown) {
      console.log(renderMarkdownReport(report));
    } else {
      console.log(renderTerminalReport(report));
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.includes("-v") || args.includes("--version")) {
    console.log("0.5.0");
    return;
  }
  if (args.includes("-h") || args.includes("--help")) {
    console.log(`agentguard v0.5.0 — 1-command AI Agent repository auditor & CI gatekeeper

Usage:
  agentguard [dir] [--ci] [--min-score 75] [--fail-on critical|high|medium|low] [--markdown] [--json] [--sarif] [--html <report.html>] [--out <file>]
  agentguard --init-ci [dir]
  agentguard --init-hook [dir]
  agentguard --demo [--markdown] [--json] [--sarif] [--html <report.html>]`);
    return;
  }

  const isMarkdown = args.includes("--markdown");
  const isJson = args.includes("--json");
  const isSarif = args.includes("--sarif");
  const isCi = args.includes("--ci");
  const htmlPath = argVal(args, "--html");
  const outPath = argVal(args, "--out") ?? argVal(args, "--output");
  const minScoreRaw = argVal(args, "--min-score");
  const minScore = minScoreRaw && Number.isFinite(Number(minScoreRaw)) ? Number(minScoreRaw) : 75;
  const failOn = argVal(args, "--fail-on")?.toLowerCase();

  if (args.includes("--demo")) {
    runDemo(isJson, isSarif, htmlPath, isMarkdown);
    return;
  }

  const flagsWithValues = new Set(["--min-score", "--fail-on", "--out", "--output", "--html"]);
  const targetDir = args.find((a, i) => !a.startsWith("-") && !flagsWithValues.has(args[i - 1] ?? "")) ?? ".";

  if (args.includes("--init-ci")) {
    const dest = path.resolve(targetDir, ".github", "workflows", "agentguard.yml");
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, CI_WORKFLOW_TEMPLATE, "utf8");
    console.log(`Created ${path.relative(process.cwd(), dest)}`);
    return;
  }

  if (args.includes("--init-hook")) {
    const gitDir = path.resolve(targetDir, ".git");
    if (!fs.existsSync(gitDir)) {
      console.error(`Error: ${targetDir} does not contain a .git directory.`);
      process.exitCode = 2;
      return;
    }
    const hookDest = path.join(gitDir, "hooks", "pre-commit");
    fs.mkdirSync(path.dirname(hookDest), { recursive: true });
    fs.writeFileSync(hookDest, HOOK_TEMPLATE, { encoding: "utf8", mode: 0o755 });
    fs.chmodSync(hookDest, 0o755);
    console.log(`Installed pre-commit hook at ${path.relative(process.cwd(), hookDest)}`);
    return;
  }

  const report = scanAgentRepo(targetDir);
  if (htmlPath) {
    const dest = path.resolve(htmlPath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, renderHtmlReport(report), "utf8");
    console.log(`Wrote HTML readiness report to ${htmlPath}`);
  }
  const rendered = isSarif
    ? JSON.stringify(toSarif(report), null, 2)
    : isJson
      ? JSON.stringify(report, null, 2)
      : isMarkdown
        ? renderMarkdownReport(report)
        : renderTerminalReport(report);

  if (outPath) {
    const dest = path.resolve(outPath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, rendered + "\n", "utf8");
    console.log(`Wrote agentguard report to ${outPath}`);
  } else if (!htmlPath) {
    console.log(rendered);
  }

  if (isCi && report.score < minScore) {
    process.exitCode = 1;
  }

  if (failOn) {
    const order = ["low", "medium", "high", "critical"];
    const threshold = order.indexOf(failOn);
    if (threshold >= 0 && report.findings.some((f) => order.indexOf(f.severity) >= threshold)) {
      process.exitCode = 1;
    }
  }
}

main();
