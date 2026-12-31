import { writeFile } from 'node:fs/promises';
import { VERSION, RELEASE_STATE } from './version.js';
import { safeResolve, plainParents } from './paths.js';

export const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);

export function buildReport(findings, now = () => new Date(), preview) {
  const summary = { pass: 0, fail: 0, warn: 0, unknown: 0, skip: 0 };
  for (const item of findings) summary[item.status]++;
  const exitCode = summary.fail ? 1 : summary.unknown ? 3 : 0;
  return { schemaVersion: 1, product: 'OpenClaw Doctor Pro', productVersion: VERSION, releaseState: RELEASE_STATE, reviewBuild: true,
    mode: 'read-only', timestamp: now().toISOString(), exitCode, summary, findings, ...(preview ? { repairPreview: preview } : {}) };
}

export function renderText(report) {
  const rows = report.findings.flatMap((f) => [
    `${f.status.toUpperCase()} [${f.code}] ${f.message}`,
    ...(f.guidance ? [`  ${f.guidance}`] : []),
  ]);
  return [`OpenClaw Doctor Pro ${report.productVersion} — experimental source beta (Linux fixture-tested)`,
    ...rows,
    ...(report.repairPreview ? ['REPAIR PREVIEW — review only; no apply feature.',
      `State: ${report.repairPreview.state}. ${report.repairPreview.note}`,
      ...report.repairPreview.items.flatMap(item => [
        `[${item.kind.toUpperCase()}] ${item.title}`,
        `  ${item.guidance}`,
        ...(item.field ? [`  Field: ${item.field}; suggested value: ${item.suggestedValue}`] : []),
        `  Impact: ${item.impact}`
      ])] : []),
    `Summary: ${report.summary.pass} passed, ${report.summary.fail} failed, ${report.summary.warn} warnings, ${report.summary.unknown} unknown, ${report.summary.skip} skipped.`,
    'Limited inspection only; not a security or compatibility certification.'].join('\n') + '\n';
}

export function renderHtml(report) {
  const rows = report.findings.map((f) => `<tr><td>${escapeHtml(f.status)}</td><td>${escapeHtml(f.code)}</td><td>${escapeHtml(f.message)}${f.guidance ? `<small>${escapeHtml(f.guidance)}</small>` : ''}</td></tr>`).join('');
  const preview = report.repairPreview ? `<h2>Repair preview — review only</h2><p>${escapeHtml(report.repairPreview.state)}. ${escapeHtml(report.repairPreview.note)}</p><ul>${report.repairPreview.items.map(item => `<li><strong>${escapeHtml(item.kind)}: ${escapeHtml(item.title)}</strong><p>${escapeHtml(item.guidance)}</p>${item.field ? `<p>Field: ${escapeHtml(item.field)}; suggested value: ${escapeHtml(item.suggestedValue)}</p>` : ''}<small>Impact: ${escapeHtml(item.impact)}</small></li>`).join('')}</ul>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"><title>OpenClaw Doctor Pro — inspection</title><style>body{font:16px system-ui,sans-serif;margin:2rem auto;max-width:58rem;padding:0 1rem;color:#26313a;background:#f7f8fa}h1{font-size:1.6rem}table{border-collapse:collapse;width:100%;background:white}th,td{border-bottom:1px solid #d9dfe4;padding:.75rem;text-align:left;vertical-align:top}small{display:block;margin-top:.35rem;color:#56606a}th{background:#e8edf0}</style></head><body><h1>OpenClaw Doctor Pro</h1><p>Version ${escapeHtml(report.productVersion)} — experimental source beta; Linux fixture-tested. Read-only. Generated ${escapeHtml(report.timestamp)}.</p><p>Limited inspection only; not a security or compatibility certification.</p><table><thead><tr><th>Status</th><th>Check</th><th>Finding</th></tr></thead><tbody>${rows}</tbody></table>${preview}</body></html>\n`;
}

/** Only a caller-nominated new file. No overwrite, auto-directory or upload. */
export async function writeLocalReport(path, report) {
  path = safeResolve(path);
  if (!await plainParents(path)) throw new Error('Unsupported parent directory');
  await writeFile(path, renderHtml(report), { flag: 'wx', mode: 0o600, encoding: 'utf8' });
}
