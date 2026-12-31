import { VERSION } from './version.js';
import { safeResolve, samePath } from './paths.js';
import { configPath, readConfig, inspectConfig, finding } from './config.js';
import { probeReadiness } from './probe.js';
import { localTarget } from './readiness.js';
import { probeGpu } from './gpu.js';
import { buildRepairPreview } from './preview.js';
import { buildReport, renderText, writeLocalReport } from './report.js';

const HELP = `OpenClaw Doctor Pro ${VERSION} — experimental source beta
Usage: openclaw-doctor [--config PATH | --profile NAME] [--json] [--html PATH] [--probe-local] [--probe-gpu] [--preview-repair]
  --config PATH    inspect a specified bounded regular JSON/JSON5 file
  --profile NAME   inspect a named profile (explicit environment paths take precedence)
  --json           write one structured report to stdout
  --html PATH      optionally create a new local offline HTML file (no overwrite)
  --probe-local    opt in to fixed loopback-only Ollama catalogue/running GETs (no inference)
  --probe-gpu      opt in to bounded NVIDIA, AMD and Intel inventory checks
  --preview-repair generate a redacted OFFLINE review plan only (no apply)
  --help           show help
  --version        show experimental source beta version
Default: no writes, subprocesses, external requests, credential changes or repairs.
Legacy repair, activation, deactivation and publishing are disabled in this review.
Exit codes: 0 no failed/unknown checks; 1 failed check; 2 usage/I/O error; 3 incomplete.
`;

const BLOCKED = new Set(['--fix', '--activate', '--deactivate', '--publish', '--apply', '--apply-repair', '--repair']);

export function parseArgs(args, pathOptions = {}) {
  if (args.some((arg) => BLOCKED.has(arg.split('=')[0]))) return { error: 'Legacy repair, licensing and publishing commands are disabled in this safety review.' };
  const flags = { json: false, probe: false, gpu: false, preview: false, html: null, config: null, profile: null, help: false, version: false };
  const seen = new Set();
  const mapping = { '--json': 'json', '--probe-local': 'probe', '--probe-gpu': 'gpu', '--preview-repair': 'preview', '--profile': 'profile', '--html': 'html', '--config': 'config', '--help': 'help', '--version': 'version' };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!Object.hasOwn(mapping, arg) || seen.has(arg)) return { error: 'Unknown or repeated option. See --help.' };
    seen.add(arg);
    const field = mapping[arg];
    if (field === 'profile') {
      const value = args[++i];
      if (!value || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value)) return { error: 'Unsupported profile name.' };
      flags.profile = value;
    } else if (field === 'html' || field === 'config') {
      const value = args[++i];
      if (!value || value.startsWith('-')) return { error: 'A required path is missing. See --help.' };
      try { flags[field] = safeResolve(value, pathOptions); } catch { return { error: 'Unsupported network, device, host-mount or ambiguous path.' }; }
    } else {
      flags[field] = true;
    }
  }
  if ((flags.help || flags.version) && seen.size !== 1) return { error: '--help and --version must be used alone.' };
  if (flags.config && flags.profile) return { error: 'Choose an explicit configuration path or a named profile, not both.' };
  if (flags.html && !flags.html.toLowerCase().endsWith('.html')) return { error: 'Report output must have an .html extension.' };
  if (flags.preview && (flags.probe || flags.gpu)) return { error: 'Repair preview is offline-only; run optional probes separately.' };
  if (flags.html && flags.config && samePath(flags.html, flags.config, pathOptions.platform)) return { error: 'Report location must differ from the configuration file.' };
  return flags;
}

export async function runCli(args, deps = {}) {
  const out = deps.stdout ?? process.stdout;
  const err = deps.stderr ?? process.stderr;
  const opts = parseArgs(args);
  if (opts.error) {
    err.write(opts.error + '\n');
    return 2;
  }
  if (opts.help) { out.write(HELP); return 0; }
  if (opts.version) { out.write(`OpenClaw Doctor Pro ${VERSION} (experimental source beta; Linux fixture-tested)\n`); return 0; }

  let findings, preview;
  try {
    const selectedConfig = safeResolve(opts.config ?? configPath(process.env, undefined, opts.profile ?? undefined));
    if (opts.html && samePath(opts.html, selectedConfig)) {
      err.write('Report location must differ from the configuration file.\n');
      return 2;
    }
    const reader = deps.readConfig ?? readConfig;
    const result = await reader(selectedConfig);
    findings = inspectConfig(result);
    if (opts.preview) preview = buildRepairPreview(result, findings);
    let gpu = null;
    if (opts.gpu) {
      gpu = await (deps.gpu ?? probeGpu)();
      findings.push(...gpu.findings);
    } else {
      findings.push(finding('GPU_NVIDIA', 'skip', 'GPU inventory was not requested.'));
    }
    if (opts.probe) {
      // Legacy test injection retained; production uses only the richer fixed GET adapter.
      if (deps.probe) findings.push(await deps.probe());
      else findings.push(...await (deps.readiness ?? probeReadiness)(localTarget(result), gpu));
    } else {
      findings.push(finding('OLLAMA_LOCAL_PROBE', 'skip', 'Local network probe was not requested.'));
    }
  } catch {
    err.write('Inspection could not be completed.\n');
    return 2;
  }
  const report = buildReport(findings, deps.now, preview);
  if (opts.html) {
    try {
      await (deps.writeReport ?? writeLocalReport)(opts.html, report);
    } catch {
      err.write('Could not create a new local HTML report; no existing file was overwritten.\n');
      return 2;
    }
  }
  out.write(opts.json ? JSON.stringify(report, null, 2) + '\n' : renderText(report));
  return report.exitCode;
}
