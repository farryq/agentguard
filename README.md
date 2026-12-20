# agentguard

[![npm version](https://img.shields.io/npm/v/@farryq/agentguard.svg)](https://www.npmjs.com/package/@farryq/agentguard)
[![CI](https://github.com/farryq/agentguard/actions/workflows/ci.yml/badge.svg)](https://github.com/farryq/agentguard/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Zero-dependency **1-command AI Agent repository auditor & CI gatekeeper** — scans MCP configs, `CLAUDE.md`/`AGENTS.md`/`SKILL.md`, prompt templates, tool JSON Schemas & eval coverage in one pass with 0–100 grading (A–F), **SARIF 2.1.0** output, and `--init-ci` GitHub Actions setup.

## Quick Start

```bash
# Audit the current AI Agent repo in 1 second
npx @farryq/agentguard .

# Fail CI if AI Agent readiness score drops below 75
npx @farryq/agentguard . --ci --min-score 75

# Export SARIF 2.1.0 for GitHub Code Scanning
npx @farryq/agentguard . --sarif --out agentguard.sarif

# Export a self-contained dark-mode HTML readiness dashboard
npx @farryq/agentguard . --html agentguard-report.html

# Scaffold a GitHub Actions CI gate or local pre-commit hook
npx @farryq/agentguard --init-ci
npx @farryq/agentguard --init-hook

# Run built-in demo
npx @farryq/agentguard --demo
```

## What It Checks

| Area | Rules | Deep-Dive Companion |
| --- | --- | --- |
| **MCP Configs** (`mcp.json`, `.mcp.json`, `claude_desktop_config.json`) | Hardcoded secrets (`AG-MCP-001`), unpinned `npx` (`AG-MCP-002`), tool bloat (`AG-MCP-003`) | `@farryq/mcpshield`, `@farryq/mcpproxy`, `@farryq/mcpweigh` |
| **Agent Rules** (`CLAUDE.md`, `AGENTS.md`, `.cursorrules`, `SKILL.md`) | Token bloat >3500 tok (`AG-RULE-001`), leaked secrets (`AG-RULE-002`) | `@farryq/ruleweigh` |
| **Prompt Templates** (`*.prompt`, `prompts/**`) | Unclosed `{{var}` placeholders (`AG-PRM-001`), cache-busting timestamps/UUIDs (`AG-PRM-002`) | `@farryq/promptlint`, `@farryq/promptcache` |
| **Tool Schemas** (`*schema*.json`, `*tools*.json`) | Missing `additionalProperties: false` (`AG-SCH-001`) | `@farryq/schemaforge` |
| **Eval Coverage** (`evals/*.jsonl`) | Missing regression eval datasets (`AG-EVAL-001`) | `@farryq/evalsynth`, `@farryq/ragcheck` |

## GitHub Actions

```yaml
- uses: farryq/agentguard@v0.4.0
  with:
    directory: .
    min-score: "80"
    markdown-summary: "true"
```

## License

MIT © farryq
