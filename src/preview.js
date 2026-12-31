// Pure advisory output. No write, apply, command execution, network or raw config diff.
import { configFacts } from './config.js';

const note = 'No change was applied. Before any future repair, independently verify the active OpenClaw schema and configuration, make a separately authorized backup, and obtain explicit approval. This preview is not an executable patch.';
const review = (id, title, guidance, impact) => ({ id, kind:'manual-review', title, guidance, impact });
const suggestion = (id, title, field, suggestedValue, guidance, impact) =>
  ({ id, kind:'candidate-change', title, field, suggestedValue, guidance, impact });

export function buildRepairPreview(result, findings) {
  const blocked = guidance => ({ state:'blocked', applied:false, note,
    items:[review('CONFIG_REVIEW','Establish the effective configuration first',guidance,'No configuration transformation was proposed.')] });
  if (result?.kind !== 'ok') return blocked('A readable, supported configuration must be reviewed. Missing or invalid files are not created or repaired.');
  const cfg = result.value;
  const facts = configFacts(cfg);
  if (facts.includes || facts.refs) return blocked('Includes or unresolved references exist; inspect the effective settings without exposing credentials.');
  const items = [];
  const has = (code, state) => findings.some(f => f.code === code && f.status === state);
  const ollama = cfg.models?.providers?.ollama;
  // Exact, allowlisted native loopback literals; no arbitrary provider identifiers or URL values.
  const known = new Set(['http://127.0.0.1:11434/v1','http://127.0.0.1:11434/v1/']);
  if (has('OLLAMA_ENDPOINT','fail') && ollama && (ollama.api === 'ollama' || ollama.api == null) &&
      known.has(ollama.baseUrl) && !ollama.remote && ollama.localService == null) {
    items.push(suggestion('NATIVE_OLLAMA_URL','Review native Ollama endpoint suffix',
      'models.providers.ollama.baseUrl','http://127.0.0.1:11434',
      'Consider the native loopback API base only if the installed OpenClaw version expects it; verify the listening service separately.',
      'Could change model routing and break connectivity if an OpenAI-compatible endpoint was intentional.'));
  } else if (has('OLLAMA_ENDPOINT','fail') || has('OLLAMA_ENDPOINT','warn') || has('OLLAMA_ENDPOINT','unknown')) {
    items.push(review('OLLAMA_REVIEW','Review the configured Ollama endpoint','Confirm the provider API and effective server address manually; no endpoint value was reproduced.','An incorrect change could break connectivity.'));
  }
  if (has('GATEWAY_EXPOSURE','warn')) {
    items.push(suggestion('GATEWAY_LOOPBACK','Review restricting gateway access',
      'gateway.bind','loopback','Consider loopback binding if this gateway is intended for local use; confirm authentication and remote access requirements first.',
      'May disconnect legitimate remote clients. No authentication setting or network service is changed.'));
  }
  if (has('GATEWAY_TOKEN','warn')) items.push(review('TOKEN_REVIEW','Review weak literal authentication','Use upstream secure authentication guidance; do not print, generate, or rotate a credential in this preview.','Rotation requires coordinated client updates and approval.'));
  if (has('SANDBOX_POLICY','warn')) items.push(review('SANDBOX_REVIEW','Review sandbox trust boundary','Review version-specific sandbox requirements and permitted tools before deciding on a policy.','Changing sandbox rules can interrupt workflows or alter access.'));
  if (has('TELEGRAM_POLICY','warn')) items.push(review('CHANNEL_REVIEW','Review open direct-message policy','Confirm intended users and supported access policies; do not change channel configuration automatically.','Changing access rules may exclude legitimate users.'));
  return { state:items.length ? 'review-required' : 'no-candidates', applied:false, note, items };
}
