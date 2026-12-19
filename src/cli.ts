import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { toSarif } from "./sarif.js";
import { renderTerminalReport, scanAgentRepo } from "./scanner.js";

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

function runDemo(isJson: boolean, isSarif: boolean): void {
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
    if (isSarif) {
      console.log(JSON.stringify(toSarif(report), null, 2));
    } else if (isJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(renderTerminalReport(report));
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.includes("-h") || args.includes("--help")) {
    console.log(`agentguard v0.1.0 — 1-command AI Agent repository auditor & CI gatekeeper

Usage:
  agentguard [dir] [--ci] [--min-score 75] [--json] [--sarif] [--out <file>]
  agentguard --init-ci [dir]
  agentguard --demo [--json] [--sarif]`);
    return;
  }

  const isJson = args.includes("--json");
  const isSarif = args.includes("--sarif");
  const isCi = args.includes("--ci");
  const outPath = argVal(args, "--out") ?? argVal(args, "--output");
  const minScoreRaw = argVal(args, "--min-score");
  const minScore = minScoreRaw && Number.isFinite(Number(minScoreRaw)) ? Number(minScoreRaw) : 75;

  if (args.includes("--demo")) {
    runDemo(isJson, isSarif);
    return;
  }

  const flagsWithValues = new Set(["--min-score", "--out", "--output"]);
  const targetDir = args.find((a, i) => !a.startsWith("-") && !flagsWithValues.has(args[i - 1] ?? "")) ?? ".";

  if (args.includes("--init-ci")) {
    const dest = path.resolve(targetDir, ".github", "workflows", "agentguard.yml");
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, CI_WORKFLOW_TEMPLATE, "utf8");
    console.log(`Created ${path.relative(process.cwd(), dest)}`);
    return;
  }

  const report = scanAgentRepo(targetDir);
  const rendered = isSarif
    ? JSON.stringify(toSarif(report), null, 2)
    : isJson
      ? JSON.stringify(report, null, 2)
      : renderTerminalReport(report);

  if (outPath) {
    const dest = path.resolve(outPath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, rendered + "\n", "utf8");
    console.log(`Wrote agentguard report to ${outPath}`);
  } else {
    console.log(rendered);
  }

  if (isCi && report.score < minScore) {
    process.exitCode = 1;
  }
}

main();
