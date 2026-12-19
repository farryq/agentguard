import type { AgentGuardReport } from "./scanner.js";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderHtmlReport(report: AgentGuardReport, title = "agentguard Readiness Report"): string {
  const gradeColor: Record<AgentGuardReport["grade"], string> = {
    A: "#22c55e",
    B: "#38bdf8",
    C: "#eab308",
    D: "#f97316",
    F: "#ef4444",
  };
  const accent = gradeColor[report.grade];

  const findingsRows =
    report.findings.length === 0
      ? `<p class="ok">Zero AI agent safety, schema, or prompt-cache issues detected.</p>`
      : `<table>
          <thead><tr><th>Severity</th><th>Rule</th><th>Location</th><th>Issue &amp; Remediation</th></tr></thead>
          <tbody>
            ${report.findings
              .map(
                (f) => `<tr>
                  <td><span class="badge sev-${f.severity}">${f.severity.toUpperCase()}</span></td>
                  <td><code>${escapeHtml(f.ruleId)}</code></td>
                  <td><code>${escapeHtml(f.file)}:${f.line}</code></td>
                  <td>
                    <div>${escapeHtml(f.message)}</div>
                    <div class="fix">Fix: ${escapeHtml(f.fix)}</div>
                  </td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table>`;

  const recList =
    report.recommendedCommands.length === 0
      ? ""
      : `<section class="card">
          <h2>Recommended Deep-Dive CLIs</h2>
          <div class="cmds">${report.recommendedCommands.map((c) => `<code>$ ${escapeHtml(c)}</code>`).join("")}</div>
        </section>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0b1020; color: #e2e8f0; line-height: 1.5; }
  .wrap { max-width: 980px; margin: 0 auto; padding: 32px 20px 64px; }
  header { display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; margin-bottom: 24px; }
  h1 { margin: 0; font-size: 24px; color: #f8fafc; }
  .sub { color: #94a3b8; font-size: 13px; margin-top: 4px; }
  .pill { display: inline-flex; align-items: center; gap: 10px; padding: 10px 16px; border-radius: 12px; background: #111827; border: 1px solid ${accent}; }
  .grade { font-size: 26px; font-weight: 800; color: ${accent}; }
  .card { background: #111827; border: 1px solid #1f2937; border-radius: 14px; padding: 20px; margin-bottom: 20px; }
  h2 { margin: 0 0 14px; font-size: 16px; color: #f1f5f9; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; }
  .metric { background: #0f172a; border: 1px solid #1e293b; border-radius: 10px; padding: 14px; }
  .label { font-size: 12px; color: #94a3b8; }
  .value { font-size: 22px; font-weight: 700; color: #f8fafc; margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #1f2937; vertical-align: top; }
  th { color: #94a3b8; background: #0f172a; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; background: #1e293b; padding: 2px 6px; border-radius: 5px; color: #93c5fd; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; }
  .sev-critical { background: rgba(220,38,38,.25); color: #fecaca; border: 1px solid rgba(239,68,68,.55); }
  .sev-high { background: rgba(239,68,68,.18); color: #fca5a5; border: 1px solid rgba(239,68,68,.4); }
  .sev-medium { background: rgba(234,179,8,.18); color: #fde047; border: 1px solid rgba(234,179,8,.4); }
  .sev-low { background: rgba(56,189,248,.18); color: #7dd3fc; border: 1px solid rgba(56,189,248,.4); }
  .fix { color: #94a3b8; font-size: 12px; margin-top: 4px; }
  .cmds { display: flex; flex-direction: column; gap: 8px; }
  .cmds code { display: block; padding: 8px 12px; }
  .ok { color: #86efac; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>${escapeHtml(title)}</h1>
      <div class="sub">Generated offline by @farryq/agentguard &middot; ${report.filesScanned} file(s) scanned</div>
    </div>
    <div class="pill">
      <span class="grade">${report.grade}</span>
      <div>
        <div style="font-weight:700;color:#f8fafc;">${report.score} / 100</div>
        <div style="font-size:12px;color:#94a3b8;">Readiness Score</div>
      </div>
    </div>
  </header>

  <section class="card">
    <h2>Detected AI Agent Surface</h2>
    <div class="grid">
      <div class="metric"><div class="label">MCP Configs</div><div class="value">${report.detectedAreas.mcpConfigs}</div></div>
      <div class="metric"><div class="label">Rule Files</div><div class="value">${report.detectedAreas.ruleFiles}</div></div>
      <div class="metric"><div class="label">Prompts</div><div class="value">${report.detectedAreas.promptFiles}</div></div>
      <div class="metric"><div class="label">Tool Schemas</div><div class="value">${report.detectedAreas.schemaFiles}</div></div>
      <div class="metric"><div class="label">Eval Datasets</div><div class="value">${report.detectedAreas.evalFiles}</div></div>
    </div>
  </section>

  <section class="card">
    <h2>Findings (${report.findings.length})</h2>
    ${findingsRows}
  </section>

  ${recList}
</div>
</body>
</html>`;
}
