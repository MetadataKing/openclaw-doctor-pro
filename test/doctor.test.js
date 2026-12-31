import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, writeFile, readFile, readdir, rm, symlink, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs, runCli } from '../src/cli.js';
import { configPath, readStrictConfig, inspectConfig } from '../src/config.js';
import { probeLocalOllama } from '../src/probe.js';
import { renderHtml, buildReport } from '../src/report.js';

const CLI = fileURLToPath(new URL('../src/index.js', import.meta.url));
const POSIX = { platform:'linux', kernel:'6.8.0', cwd:'/fixture' };
const SECRET = 'FIXTURE_ONLY_SENSITIVE_VALUE_0123456789';
const fakeConfig = {
  models: { providers: { ollama: { api: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', apiKey: SECRET },
    [SECRET]: { api: 'ollama', baseUrl: 'https://example.invalid/' + SECRET } } },
  gateway: { auth: { token: SECRET } },
  channels: { telegram: { botToken: SECRET, dmPolicy: 'open' }, discord: { botToken: SECRET } },
  agents: { defaults: { model: { primary: SECRET }, sandbox: { mode: 'off' } } },
  unrelatedPrivateData: SECRET,
};
const capture = () => {
  let data = '';
  return { write(value) { data += value; }, get data() { return data; } };
};
const fixture = async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'doctor-safe-fixture-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const config = join(dir, 'openclaw.json');
  await writeFile(config, JSON.stringify(fakeConfig, null, 2));
  return { dir, config };
};
const execFixture = (dir, config, ...args) => spawnSync(process.execPath, [CLI, '--config', config, ...args], {
  cwd: dir, encoding: 'utf8', timeout: 5000,
  env: { ...process.env, OPENCLAW_STATE_DIR: dir, OPENCLAW_CONFIG_PATH: config },
});
const digest = async (p) => createHash('sha256').update(await readFile(p)).digest('hex');

test('blocked legacy options fail before any configuration, probe, licensing or report I/O', async () => {
  for (const args of [['--fix'], ['--activate', SECRET], ['--deactivate'], ['--publish'], ['--fix=true'], ['--help', '--publish']]) {
    const out = capture(), err = capture();
    const forbidden = () => { assert.fail('I/O attempted'); };
    const code = await runCli(args, { stdout: out, stderr: err, readConfig: forbidden, probe: forbidden, gpu: forbidden, writeReport: forbidden });
    assert.equal(code, 2);
    assert.equal(out.data, '');
    assert.match(err.data, /disabled/);
    assert.ok(!err.data.includes(SECRET));
  }
});

test('invalid, missing, duplicated, and report/config alias options fail safely', () => {
  for (const args of [['--unknown', SECRET], ['--config'], ['--html'], ['--html', 'a.json'],
    ['--json', '--json'], ['--help', '--json'], ['--config', 'report.html', '--html', 'report.html']]) {
    const answer = parseArgs(args);
    assert.ok(answer.error);
    assert.ok(!answer.error.includes(SECRET));
  }
});

test('profile-aware config path uses explicit override, then state folder, then home', () => {
  assert.equal(configPath({ OPENCLAW_CONFIG_PATH: '/fixture/a.json', OPENCLAW_STATE_DIR: '/fixture/state' }, '/fixture/home', undefined, POSIX), '/fixture/a.json');
  assert.equal(configPath({ OPENCLAW_STATE_DIR: '/fixture/state' }, '/fixture/home', undefined, POSIX), '/fixture/state/openclaw.json');
  assert.equal(configPath({}, '/fixture/home', undefined, POSIX), '/fixture/home/.openclaw/openclaw.json');
});

test('default inspection does not invoke probe or report writer, and report never contains config values', async () => {
  const out = capture(), err = capture();
  const code = await runCli(['--config', resolve('fixture/config.json'), '--json'], {
    stdout: out, stderr: err, readConfig: async () => ({ kind: 'ok', value: fakeConfig }),
    probe: () => assert.fail('network called without opt-in'), gpu: () => assert.fail('GPU called without opt-in'), writeReport: () => assert.fail('report write without opt-in'),
  });
  assert.equal(code, 1);
  assert.equal(err.data, '');
  const report = JSON.parse(out.data);
  assert.equal(report.mode, 'read-only');
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.findings.find(f => f.code === 'OLLAMA_LOCAL_PROBE').status, 'skip');
  assert.ok(!out.data.includes(SECRET));
  assert.ok(!out.data.includes('example.invalid'));
  assert.equal(report.findings.filter(f => f.code === 'OLLAMA_ENDPOINT').length, 2);
});

test('real subprocess in fixture leaves input and directory unchanged; JSON output is pure', async (t) => {
  const { dir, config } = await fixture(t);
  const before = await digest(config);
  const filesBefore = await readdir(dir);
  const result = execFixture(dir, config, '--json');
  assert.equal(result.status, 1, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.equal(data.exitCode, 1);
  assert.equal(result.stderr, '');
  assert.equal(await digest(config), before);
  assert.deepEqual(await readdir(dir), filesBefore);
  assert.ok(!result.stdout.includes(SECRET));
  assert.ok(!result.stdout.includes(dir));
});

test('JSON5 is accepted; malformed syntax remains unknown without repair', async (t) => {
  const { dir, config } = await fixture(t);
  await writeFile(config, '{ // possible valid JSON5\n gateway: {mode: "local"}\n}');
  const result = execFixture(dir, config, '--json');
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).findings[0].status, 'pass');
  await writeFile(config, '{ gateway: [ }');
  const malformed = execFixture(dir, config, '--json');
  assert.equal(malformed.status, 3);
  assert.equal(JSON.parse(malformed.stdout).findings[0].status, 'unknown');
  assert.equal(await readFile(config, 'utf8'), '{ gateway: [ }');
});

test('missing, root array, oversized regular file and directory are handled explicitly', async (t) => {
  const { dir, config } = await fixture(t);
  assert.equal((await readStrictConfig(join(dir, 'missing.json'))).kind, 'missing');
  assert.equal((await readStrictConfig(dir)).kind, 'unsupported');
  await writeFile(config, '[]');
  assert.equal((await readStrictConfig(config)).kind, 'invalid');
  await writeFile(config, Buffer.alloc(1024 * 1024 + 1));
  assert.equal((await readStrictConfig(config)).kind, 'unsupported');
});

test('symlinks are refused rather than following another config or secret file', async (t) => {
  const { dir, config } = await fixture(t);
  const link = join(dir, 'link.json');
  try { await symlink(config, link); } catch (e) { if (['EPERM','ENOSYS'].includes(e.code)) return t.skip('symlinks unavailable'); throw e; }
  assert.equal((await readStrictConfig(link)).kind, 'unsupported');
});

test('HTML output requires explicit new .html path; report is offline and redacted', async (t) => {
  const { dir, config } = await fixture(t);
  const html = join(dir, 'report.html');
  const first = execFixture(dir, config, '--html', html, '--json');
  assert.equal(first.status, 1, first.stderr);
  assert.equal(JSON.parse(first.stdout).exitCode, 1);
  const content = await readFile(html, 'utf8');
  assert.ok(!content.includes(SECRET));
  assert.ok(!content.includes(dir));
  assert.match(content, /default-src 'none'/);
  assert.doesNotMatch(content, /https?:\/\/|<script\b|@import/i);
  if (process.platform !== 'win32') assert.equal((await stat(html)).mode & 0o777, 0o600);
  const before = await digest(html);
  const second = execFixture(dir, config, '--html', html);
  assert.equal(second.status, 2);
  assert.equal(await digest(html), before);
  assert.equal(second.stdout, '');
});

test('HTML output refuses to overwrite a symlink target', async (t) => {
  const { dir, config } = await fixture(t);
  const target = join(dir, 'existing.txt');
  const report = join(dir, 'report.html');
  await writeFile(target, 'UNCHANGED');
  try { await symlink(target, report); } catch (e) { if (['EPERM','ENOSYS'].includes(e.code)) return t.skip('symlinks unavailable'); throw e; }
  const result = execFixture(dir, config, '--html', report);
  assert.equal(result.status, 2);
  assert.equal(await readFile(target, 'utf8'), 'UNCHANGED');
});

test('HTML encoder escapes untrusted text and excludes script execution', () => {
  const malicious = '<script>alert("x")</script>&';
  const report = buildReport([{ code: malicious, status: 'warn', message: malicious, guidance: malicious }]);
  const rendered = renderHtml(report);
  assert.ok(!rendered.includes('<script>'));
  assert.match(rendered, /&lt;script&gt;/);
  assert.match(rendered, /&amp;/);
});

test('missing and unknown config statuses map to honest exit codes', async () => {
  for (const [kind, expected] of [['missing', 3], ['unreadable', 3], ['unsupported', 3], ['unparsed', 3]]) {
    const stdout = capture(), stderr = capture();
    const code = await runCli(['--config', resolve('fixtures/absent.json'), '--json'], {
      stdout, stderr, readConfig: async () => ({ kind })
    });
    assert.equal(code, expected);
    assert.equal(JSON.parse(stdout.data).exitCode, expected);
    assert.equal(stderr.data, '');
  }
});

test('offline config inspection preserves implicit discovery and treats sandbox/auth as limited checks', () => {
  const checks = inspectConfig({ kind: 'ok', value: {} });
  assert.equal(checks[0].status, 'pass');
  assert.equal(checks.find(f => f.code === 'OLLAMA_ENDPOINT').status, 'skip');
  assert.equal(checks.find(f => f.code === 'GATEWAY_TOKEN').status, 'skip');
  assert.equal(checks.find(f => f.code === 'SANDBOX_POLICY').status, 'skip');
});

function fakeHttp(statusCode, body, error = false) {
  let observed, calls = 0;
  const request = (options, callback) => {
    observed = options; calls++;
    const req = new EventEmitter();
    req.destroy = () => {};
    req.end = () => queueMicrotask(() => {
      if (error) return req.emit('error', Error(SECRET));
      const res = new EventEmitter();
      res.statusCode = statusCode;
      res.destroy = () => {};
      callback(res);
      res.emit('data', Buffer.from(body));
      res.emit('end');
    });
    return req;
  };
  return { request, get observed() { return observed; }, get calls() { return calls; } };
}

test('optional probe uses exactly one fixed loopback GET; model data remains private', async () => {
  const fake = fakeHttp(200, JSON.stringify({ models: [{ name: SECRET }] }));
  const result = await probeLocalOllama(fake.request);
  assert.equal(result.status, 'pass');
  assert.equal(fake.calls, 1);
  assert.deepEqual(fake.observed, { protocol: 'http:', hostname: '127.0.0.1', port: 11434,
    path: '/api/tags', method: 'GET', agent: false, headers: { accept: 'application/json' } });
  assert.ok(!JSON.stringify(result).includes(SECRET));
});

test('redirects, oversized responses, malformed responses and network errors are fail-closed', async () => {
  for (const [status, body, error, expected] of [
    [302, 'https://example.invalid/' + SECRET, false, 'unknown'],
    [200, 'x'.repeat(256 * 1024 + 1), false, 'unknown'],
    [200, '{invalid ' + SECRET, false, 'unknown'],
    [200, '{"not_models":[]}', false, 'unknown'],
    [200, '', true, 'fail'],
  ]) {
    const fake = fakeHttp(status, body, error);
    const result = await probeLocalOllama(fake.request);
    assert.equal(result.status, expected);
    assert.equal(fake.calls, 1);
    assert.ok(!JSON.stringify(result).includes(SECRET));
  }
});

test('probe timeout destroys request and completes without following an alternate endpoint', async () => {
  let destroyed = 0;
  const f = await probeLocalOllama(() => {
    const req = new EventEmitter();
    req.end = () => {};
    req.destroy = () => destroyed++;
    return req;
  });
  assert.equal(f.status, 'unknown');
  assert.equal(destroyed, 1);
  assert.match(f.message, /timed out/);
});

test('--probe-local opt-in uses only injected probe for fixture test', async () => {
  const stdout = capture(), stderr = capture();
  let probeCalls = 0;
  await runCli(['--config', resolve('fixture/config.json'), '--probe-local', '--json'], {
    stdout, stderr, readConfig: async () => ({ kind: 'ok', value: {} }),
    probe: async () => {
      probeCalls++;
      return { code: 'OLLAMA_LOCAL_PROBE', status: 'pass', message: 'Mock probe returned safely.' };
    },
  });
  assert.equal(probeCalls, 1);
  assert.equal(JSON.parse(stdout.data).findings.at(-1).status, 'pass');
  assert.equal(stderr.data, '');
});

test('explicit UNC and device paths are refused before filesystem access', async () => {
  for (const path of [String.raw`\\server\share\openclaw.json`, '//server/share/openclaw.json', String.raw`\\?\C:\temp\report.html`]) {
    assert.ok(parseArgs(['--config', path]).error);
    assert.ok(parseArgs(['--html', path]).error);
    assert.equal((await readStrictConfig(path)).kind, 'unsupported');
    assert.throws(() => configPath({ OPENCLAW_CONFIG_PATH: path }, '/fixture/home', undefined, POSIX));
  }
});

test('implicit configuration path cannot also be used as output report', async (t) => {
  const {dir} = await fixture(t);
  const config = join(dir,'missing-config.html');
  const result = spawnSync(process.execPath, [CLI, '--html', config], {
    cwd: dir, timeout: 5000, encoding: 'utf8',
    env: { ...process.env, OPENCLAW_CONFIG_PATH: config },
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /must differ/);
  await assert.rejects(readFile(config), { code: 'ENOENT' });
});

test('package is private; only the dedicated GPU adapter may import subprocess support; no shell or legacy endpoints', async () => {
  const root = new URL('../', import.meta.url);
  const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
  assert.equal(pkg.private, true);
  const sourceNames = await readdir(new URL('src/', root));
  for (const name of sourceNames) {
    const source = await readFile(new URL('src/' + name, root), 'utf8');
    if (name !== 'gpu.js') assert.doesNotMatch(source, /child_process|execFile\b/);
    assert.doesNotMatch(source, /shell:\s*true|execSync\b|spawnSync\b|api\.telegram\.org|api\.gumroad\.com|here\.now\/api\//i);
  }
});
