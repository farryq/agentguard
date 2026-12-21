import fs from "node:fs";
import path from "node:path";

export type Severity = "critical" | "high" | "medium" | "low";

export interface AgentFinding {
  ruleId: string;
  severity: Severity;
  file: string;
  line: number;
  category: "mcp" | "rules" | "prompt" | "schema" | "eval";
  message: string;
  fix: string;
  recommendedCli: string;
}

export interface AgentGuardReport {
  rootDir: string;
  filesScanned: number;
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  detectedAreas: {
    mcpConfigs: number;
    ruleFiles: number;
    promptFiles: number;
    schemaFiles: number;
    evalFiles: number;
  };
  findings: AgentFinding[];
  recommendedCommands: string[];
}

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", "coverage", ".venv", "__pycache__"]);

const SECRET_RE = /\b(?:sk-(?:proj-|ant-|live-)?[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|npm_[A-Za-z0-9]{20,})\b/;
const VOLATILE_RE = /\b(?:20\d{2}-\d{2}-\d{2}[T ]\d{2}:\d{2}|request_id\s*[:=]\s*["']?[A-Za-z0-9_-]{6,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i;
const RISKY_SHELL_RE = /(?:curl\b[^|\n]*\|\s*(?:sh|bash|zsh)\b|wget\b[^|\n]*\|\s*(?:sh|bash|zsh)\b|\brm\s+(?:-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r)\b)/i;

function walkFiles(dir: string, out: string[] = [], limit = 2000): string[] {
  if (out.length >= limit) return out;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ent of entries) {
    if (out.length >= limit) break;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (!SKIP_DIRS.has(ent.name)) walkFiles(full, out, limit);
    } else if (ent.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.8);
}

function findLineNumber(text: string, matchIndex: number): number {
  return text.slice(0, matchIndex).split("\n").length;
}

export function loadIgnorePatterns(rootDir: string): RegExp[] {
  const ignorePath = path.join(rootDir, ".agentguardignore");
  if (!fs.existsSync(ignorePath)) return [];
  const raw = fs.readFileSync(ignorePath, "utf8");
  const regexes: RegExp[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const escaped = line
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, "___GLOBSTAR___")
      .replace(/\*/g, "[^/]*")
      .replace(/___GLOBSTAR___/g, ".*");
    if (line.endsWith("/")) {
      regexes.push(new RegExp(`^(?:.*/)?${escaped}`));
    } else if (line.includes("/")) {
      regexes.push(new RegExp(`^${escaped}(?:/.*)?$`));
    } else {
      regexes.push(new RegExp(`(?:^|/)${escaped}(?:/.*)?$`));
    }
  }
  return regexes;
}

export function scanAgentRepo(rootDir: string): AgentGuardReport {
  const absRoot = path.resolve(rootDir);
  const ignorePatterns = loadIgnorePatterns(absRoot);
  const allFiles = walkFiles(absRoot);
  const files = allFiles.filter((full) => {
    const rel = path.relative(absRoot, full).replace(/\\/g, "/");
    return !ignorePatterns.some((re) => re.test(rel));
  });
  const findings: AgentFinding[] = [];
  const recommended = new Set<string>();

  const detectedAreas = {
    mcpConfigs: 0,
    ruleFiles: 0,
    promptFiles: 0,
    schemaFiles: 0,
    evalFiles: 0,
  };

  for (const full of files) {
    const rel = path.relative(absRoot, full).replace(/\\/g, "/");
    const base = path.basename(full);
    const lowerBase = base.toLowerCase();
    const lowerRel = rel.toLowerCase();

    // Eval dataset presence
    if (
      (lowerRel.includes("eval") || lowerRel.includes("benchmark")) &&
      (lowerBase.endsWith(".jsonl") || lowerBase.endsWith(".json") || lowerBase.endsWith(".yaml"))
    ) {
      detectedAreas.evalFiles++;
    }

    // 1. MCP config files
    const isMcp =
      lowerBase === "mcp.json" ||
      lowerBase === ".mcp.json" ||
      lowerBase === "claude_desktop_config.json" ||
      lowerBase === "mcp.config.json";
    if (isMcp) {
      detectedAreas.mcpConfigs++;
      const text = safeRead(full);
      if (text) {
        const sm = SECRET_RE.exec(text);
        if (sm) {
          findings.push({
            ruleId: "AG-MCP-001",
            severity: "critical",
            file: rel,
            line: findLineNumber(text, sm.index),
            category: "mcp",
            message: "Hardcoded API key or secret token detected inside MCP configuration.",
            fix: "Move credentials into environment variable references (${ENV_VAR}) and run `npx @farryq/mcpshield --harden`.",
            recommendedCli: "@farryq/mcpshield",
          });
          recommended.add("npx @farryq/mcpshield .");
        }
        try {
          const parsed = JSON.parse(text) as { mcpServers?: Record<string, { command?: string; args?: string[]; url?: string }> };
          const servers = parsed.mcpServers ?? {};
          for (const [name, cfg] of Object.entries(servers)) {
            const args = cfg.args ?? [];
            if (cfg.command === "npx" && args.some((a) => !a.startsWith("-") && !/@\d/.test(a))) {
              findings.push({
                ruleId: "AG-MCP-002",
                severity: "high",
                file: rel,
                line: 1,
                category: "mcp",
                message: `MCP server "${name}" uses unpinned npx package execution.`,
                fix: "Pin an exact version (e.g. pkg@1.2.3) or wrap with `npx @farryq/mcpproxy` for runtime guardrails.",
                recommendedCli: "@farryq/mcpproxy",
              });
              recommended.add("npx @farryq/mcpproxy --demo");
            }
            if (typeof cfg.url === "string" && /^http:\/\//i.test(cfg.url) && !/^http:\/\/(?:localhost|127\.0\.0\.1|\[\:\:1\])(?::\d+)?(?:\/|$)/i.test(cfg.url)) {
              findings.push({
                ruleId: "AG-MCP-004",
                severity: "high",
                file: rel,
                line: 1,
                category: "mcp",
                message: `Remote MCP server "${name}" uses insecure HTTP URL (${cfg.url}).`,
                fix: "Switch to HTTPS for remote MCP endpoints to protect tool calls and auth headers in transit.",
                recommendedCli: "@farryq/mcpshield",
              });
              recommended.add("npx @farryq/mcpshield .");
            }
          }
          if (Object.keys(servers).length >= 5) {
            findings.push({
              ruleId: "AG-MCP-003",
              severity: "medium",
              file: rel,
              line: 1,
              category: "mcp",
              message: `${Object.keys(servers).length} MCP servers configured — high upfront tool-schema token overhead.`,
              fix: "Audit context weight with `npx @farryq/mcpweigh` or lazy-load servers.",
              recommendedCli: "@farryq/mcpweigh",
            });
            recommended.add("npx @farryq/mcpweigh .");
          }
        } catch {
          // ignore invalid JSON
        }
      }
      continue;
    }

    // 2. Agent instruction / rule files
    const isRuleFile =
      lowerBase === "claude.md" ||
      lowerBase === "agents.md" ||
      lowerBase === ".cursorrules" ||
      lowerBase === "skill.md" ||
      lowerBase === "copilot-instructions.md";
    if (isRuleFile) {
      detectedAreas.ruleFiles++;
      const text = safeRead(full);
      if (text) {
        const toks = estimateTokens(text);
        if (toks > 3500) {
          findings.push({
            ruleId: "AG-RULE-001",
            severity: "medium",
            file: rel,
            line: 1,
            category: "rules",
            message: `Agent rule file weighs ~${toks} tokens (> 3500), bloating every turn's context window.`,
            fix: "Compact instructions with `npx @farryq/ruleweigh --compact`.",
            recommendedCli: "@farryq/ruleweigh",
          });
          recommended.add("npx @farryq/ruleweigh .");
        }
        const sm = SECRET_RE.exec(text);
        if (sm) {
          findings.push({
            ruleId: "AG-RULE-002",
            severity: "critical",
            file: rel,
            line: findLineNumber(text, sm.index),
            category: "rules",
            message: "Hardcoded secret leaked inside agent instruction file (sent on every prompt).",
            fix: "Remove secret immediately and rotate the credential.",
            recommendedCli: "@farryq/ruleweigh",
          });
          recommended.add("npx @farryq/ruleweigh .");
        }
        const rm = RISKY_SHELL_RE.exec(text);
        if (rm) {
          findings.push({
            ruleId: "AG-RULE-003",
            severity: "high",
            file: rel,
            line: findLineNumber(text, rm.index),
            category: "rules",
            message: `Risky shell command ("${rm[0].slice(0, 48)}") inside agent instruction/skill file.`,
            fix: "Avoid unguarded curl|sh, wget|sh, or rm -rf in agent instructions; audit changes with `npx @farryq/skilldiff`.",
            recommendedCli: "@farryq/skilldiff",
          });
          recommended.add("npx @farryq/skilldiff --demo");
        }
      }
      continue;
    }

    // 3. Prompt templates
    const isPromptFile =
      lowerBase.endsWith(".prompt") ||
      (lowerRel.includes("prompt") && (lowerBase.endsWith(".md") || lowerBase.endsWith(".txt")));
    if (isPromptFile) {
      detectedAreas.promptFiles++;
      const text = safeRead(full);
      if (text) {
        const unclosed = /\{\{[a-zA-Z0-9_]+\}(?!\})/.exec(text);
        if (unclosed) {
          findings.push({
            ruleId: "AG-PRM-001",
            severity: "high",
            file: rel,
            line: findLineNumber(text, unclosed.index),
            category: "prompt",
            message: `Unclosed template variable "${unclosed[0]}" in prompt file.`,
            fix: "Fix closing braces and validate templates with `npx @farryq/promptlint`.",
            recommendedCli: "@farryq/promptlint",
          });
          recommended.add("npx @farryq/promptlint .");
        }
        const vm = VOLATILE_RE.exec(text);
        if (vm) {
          findings.push({
            ruleId: "AG-PRM-002",
            severity: "medium",
            file: rel,
            line: findLineNumber(text, vm.index),
            category: "prompt",
            message: `Volatile token ("${vm[0]}") in prompt template may bust LLM prefix prompt caching.`,
            fix: "Move dynamic timestamps/IDs to the final user message; verify with `npx @farryq/promptcache`.",
            recommendedCli: "@farryq/promptcache",
          });
          recommended.add("npx @farryq/promptcache --demo");
        }
      }
      continue;
    }

    // 4. Tool JSON Schemas
    const isSchemaFile =
      lowerBase.endsWith(".json") &&
      (lowerBase.includes("schema") || lowerBase.includes("tools"));
    if (isSchemaFile) {
      const text = safeRead(full);
      if (text) {
        try {
          const obj = JSON.parse(text) as Record<string, unknown>;
          if (obj.type === "object" && obj.properties && obj.additionalProperties !== false) {
            detectedAreas.schemaFiles++;
            findings.push({
              ruleId: "AG-SCH-001",
              severity: "medium",
              file: rel,
              line: 1,
              category: "schema",
              message: "Root object schema is missing `additionalProperties: false` for OpenAI Structured Outputs strict mode.",
              fix: `Auto-fix with \`npx @farryq/schemaforge fix ${rel} --target openai-strict\`.`,
              recommendedCli: "@farryq/schemaforge",
            });
            recommended.add(`npx @farryq/schemaforge check ${rel} --target all`);
          }
        } catch {
          // ignore
        }
      }
    }
  }

  // Eval gap advisory when repo looks like an AI agent project
  const looksLikeAgentRepo =
    detectedAreas.mcpConfigs > 0 ||
    detectedAreas.promptFiles > 0 ||
    detectedAreas.schemaFiles > 0;
  if (looksLikeAgentRepo && detectedAreas.evalFiles === 0) {
    findings.push({
      ruleId: "AG-EVAL-001",
      severity: "low",
      file: ".",
      line: 1,
      category: "eval",
      message: "No local eval dataset (*.jsonl under evals/ or benchmarks/) detected for CI regression gating.",
      fix: "Synthesize starter evals with `npx @farryq/evalsynth from-md README.md --mutate --out evals/starter.jsonl`.",
      recommendedCli: "@farryq/evalsynth",
    });
    recommended.add("npx @farryq/evalsynth --demo");
  }

  let penalty = 0;
  for (const f of findings) {
    penalty += f.severity === "critical" ? 25 : f.severity === "high" ? 15 : f.severity === "medium" ? 8 : 3;
  }
  const score = Math.max(0, 100 - penalty);
  const grade: AgentGuardReport["grade"] =
    score >= 90 ? "A" : score >= 75 ? "B" : score >= 60 ? "C" : score >= 40 ? "D" : "F";

  return {
    rootDir: absRoot,
    filesScanned: files.length,
    score,
    grade,
    detectedAreas,
    findings,
    recommendedCommands: [...recommended],
  };
}

function safeRead(filePath: string): string | null {
  try {
    const stat = fs.statSync(filePath);
    if (stat.size > 512 * 1024) return null;
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

export function renderTerminalReport(report: AgentGuardReport): string {
  const lines = [
    `agentguard — AI Agent Readiness: ${report.score}/100 (Grade ${report.grade}) | ${report.filesScanned} file(s) scanned`,
    `  Detected: ${report.detectedAreas.mcpConfigs} MCP config(s) · ${report.detectedAreas.ruleFiles} rule file(s) · ${report.detectedAreas.promptFiles} prompt(s) · ${report.detectedAreas.schemaFiles} schema(s) · ${report.detectedAreas.evalFiles} eval file(s)`,
  ];

  if (report.findings.length === 0) {
    lines.push("", "  ✓ Zero AI agent safety, schema, or prompt-cache issues found.");
  } else {
    lines.push("", `  Findings (${report.findings.length}):`);
    for (const f of report.findings) {
      lines.push(`  [${f.severity.toUpperCase().padEnd(8)}] ${f.ruleId} (${f.file}:${f.line}) — ${f.message}`);
      lines.push(`             Fix: ${f.fix}`);
    }
  }

  if (report.recommendedCommands.length > 0) {
    lines.push("", "  Recommended Deep-Dive CLIs:");
    for (const cmd of report.recommendedCommands) {
      lines.push(`    $ ${cmd}`);
    }
  }

  return lines.join("\n");
}

export function renderMarkdownReport(report: AgentGuardReport): string {
  const lines = [
    `### 🛡️ agentguard AI Agent Readiness — **${report.score}/100 (Grade ${report.grade})**`,
    "",
    `Scanned **${report.filesScanned}** file(s) · MCP: ${report.detectedAreas.mcpConfigs} · Rules: ${report.detectedAreas.ruleFiles} · Prompts: ${report.detectedAreas.promptFiles} · Schemas: ${report.detectedAreas.schemaFiles} · Evals: ${report.detectedAreas.evalFiles}`,
    "",
  ];
  if (report.findings.length === 0) {
    lines.push("Zero AI agent safety, schema, or prompt-cache issues found.");
    return lines.join("\n");
  }
  lines.push("| Severity | Rule | Location | Issue |", "| :---: | :--- | :--- | :--- |");
  for (const f of report.findings) {
    lines.push(`| \`${f.severity.toUpperCase()}\` | \`${f.ruleId}\` | \`${f.file}:${f.line}\` | ${f.message} |`);
  }
  return lines.join("\n");
}
