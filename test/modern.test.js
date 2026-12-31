import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';
import { parseConfigJson5 } from '../src/json5.js';
import { configFacts, configPath, inspectConfig } from '../src/config.js';
import { parseArgs, runCli } from '../src/cli.js';
import { localTarget, checkReadiness } from '../src/readiness.js';
import { getLocalModelList, probeReadiness } from '../src/probe.js';
import { parseGpuCsv, probeNvidiaGpu } from '../src/gpu.js';

const POSIX = { platform:'linux', kernel:'6.8.0', cwd:'/fixture' };
const SECRET = 'SYNTHETIC_PRIVATE_CONFIG_0123456789';
const MIB = 1048576;
const ok = models => ({ kind: 'ok', models });
const config = (provider = { api: 'ollama', baseUrl: 'http://127.0.0.1:11434' }, model = 'ollama/library/' + SECRET) => ({
  kind: 'ok', value: { models: { providers: { ollama: provider } }, agents: { defaults: { model } } }
});
const installed = { name: SECRET + ':latest', size: 14000 * MIB };
const loaded = { ...installed, size_vram: 7000 * MIB, context_length: 4096 };
const status = (findings, code) => findings.find(f => f.code === code)?.status;

test('JSON5 comments, strings, escaped keys, hex, signed decimals, exponents and trailing commas', () => {
  const parsed = parseConfigJson5(String.raw`{
    // comment
    gateway: { mode: 'local', /* another */ },
    numbers: [+0x10, -0xA, .5, 2., -1e+2,],
    \u006bey: 'it\'s \x41\u0042',
    café: true, flag: false, nothing: null,
    text: 'first\
second',
  }`);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed)), {
    gateway: { mode: 'local' }, numbers: [16, -10, .5, 2, -100],
    key: "it's AB", café: true, flag: false, nothing: null, text: 'firstsecond'
  });
});
test('JSON5 parser treats prototype names as inert data and refuses ambiguous keys', () => {
  const parsed = parseConfigJson5("{ __proto__: { polluted: true }, constructor: 1, }");
  assert.equal(Object.getPrototypeOf(parsed), null);
  assert.equal(parsed.__proto__.polluted, true);
  assert.equal({}.polluted, undefined);
  for (const input of ['{a:1,a:2}', String.raw`{ a:1, \u0061:2 }`]) assert.throws(() => parseConfigJson5(input), SyntaxError);
});
test('JSON5 bounded parser fails closed on executable syntax, invalid tokens, nonfinite and limit violations', () => {
  for (const input of ['{x: process.exit(1)}', '{x: ()=>1}', '{x: 01}', '{x: NaN}', '{x: Infinity}',
    '{x: 1e400}', '{x: 1 /* unterminated', '{x: [1,,2]}', '{x: truefalse}',
    '['.repeat(70) + '0' + ']'.repeat(70), '[' + '0,'.repeat(50001) + ']',
    ' '.repeat(1024*1024+1)]) assert.throws(() => parseConfigJson5(input), { name: 'SyntaxError', message: /Unsupported configuration/ });
});
test('named profiles and priority respect local paths; path traversal and dual flag rejected', () => {
  assert.equal(configPath({ OPENCLAW_PROFILE: 'safe-dev' }, '/fixture/home', undefined, POSIX), '/fixture/home/.openclaw-safe-dev/openclaw.json');
  assert.equal(configPath({ OPENCLAW_PROFILE: 'default' }, '/fixture/home', 'secondary', POSIX), '/fixture/home/.openclaw-secondary/openclaw.json');
  assert.equal(configPath({ OPENCLAW_STATE_DIR: '/fixture/state' }, '/fixture/home', 'secondary', POSIX), '/fixture/state/openclaw.json');
  assert.equal(configPath({ OPENCLAW_CONFIG_PATH: '/fixture/file' }, '/fixture/home', 'secondary', POSIX), '/fixture/file');
  assert.throws(() => configPath({ OPENCLAW_PROFILE: '../bad' }, '/fixture/home', undefined, POSIX));
  assert.ok(parseArgs(['--profile','../bad']).error);
  assert.ok(parseArgs(['--profile','safe','--config',resolve('fixture/file')]).error);
});
test('include and secret references stay unresolved; no names, paths or values in report', () => {
  const result = config();
  result.value.$include = '/does/not/exist/' + SECRET;
  result.value.gateway = { auth: { mode: 'token', token: '${' + SECRET + '}' }, bind: 'lan' };
  result.value.credential = { source: 'file', id: SECRET, provider: 'default' };
  assert.deepEqual(configFacts(result.value), { includes: true, refs: true });
  assert.equal(localTarget(result).kind, 'unknown');
  const findings = inspectConfig(result);
  assert.equal(status(findings, 'CONFIG_INCLUDES'), 'unknown');
  assert.equal(status(findings, 'CONFIG_REFERENCES'), 'skip');
  assert.equal(status(findings, 'GATEWAY_TOKEN'), 'skip');
  assert.ok(!JSON.stringify(findings).includes(SECRET));
});
test('native endpoint selection, alias resolution and explicit exclusions', () => {
  assert.equal(localTarget(config()).kind, 'local');
  assert.equal(localTarget(config({})).selection, 'implicit');
  for (const provider of [
    { api: 'openai-completions', baseUrl: 'http://127.0.0.1:11434/v1' },
    { api: 'ollama', baseUrl: 'https://example.invalid' },
    { api: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1' },
    { api: 'ollama', baseUrl: 'http://user:pass@127.0.0.1:11434' },
    { api: 'ollama', baseUrl: 'http://127.0.0.1:11434?x=1' },
    { api: 'ollama', baseUrl: 'http://127.0.0.1:9999' },
    { api: 'ollama', remote:true },
  ]) assert.notEqual(localTarget(config(provider)).kind, 'local');
  assert.equal(localTarget(config(undefined, 'ollama/test:cloud')).kind, 'other');
  assert.equal(localTarget(config({api:'ollama',baseUrl:'${OLLAMA_ENDPOINT}'})).kind, 'unknown');
  assert.equal(localTarget(config({api:'ollama',models:[{id:SECRET,baseUrl:'https://example.invalid'}]})).kind, 'unknown');
  const aliased = config(undefined, { primary: 'alias', fallbacks: ['other/test'] });
  aliased.value.agents.defaults.models = { ['ollama/' + SECRET]: { alias: 'alias' } };
  assert.equal(localTarget(aliased).kind, 'local');
  aliased.value.agents.defaults.models['ollama/duplicate'] = { alias: 'alias' };
  assert.equal(localTarget(aliased).kind, 'unknown');
});
test('native vs OpenAI-compatible configuration and non-loopback auth warning are distinguished', () => {
  const result = config({ api: 'openai-completions', baseUrl: 'http://127.0.0.1:11434/v1' });
  result.value.gateway = { bind: 'lan', auth: { mode: 'none' } };
  const f = inspectConfig(result);
  assert.equal(status(f, 'OLLAMA_ENDPOINT'), 'skip');
  assert.equal(status(f, 'GATEWAY_EXPOSURE'), 'warn');
});
test('installed, loaded, memory, context and unknown capability remain separate', () => {
  const target = localTarget(config());
  const gpu = { devices: [{ totalMiB: 12288, freeMiB: 8192 }] };
  const f = checkReadiness(target, ok([installed]), ok([loaded]), gpu);
  for (const [code,expected] of Object.entries({ MODEL_INSTALLED:'pass', MODEL_RUNNING:'pass', MODEL_CONTEXT:'warn', MODEL_GPU_OFFLOAD:'warn', MODEL_DISK_VS_VRAM:'warn', MODEL_TOOL_SUPPORT:'unknown' })) {
    assert.equal(status(f, code), expected);
  }
  assert.match(f.find(x=>x.code==='MODEL_GPU_OFFLOAD').message,/50%/);
  assert.ok(!JSON.stringify(f).includes(SECRET));
  assert.match(f.find(x=>x.code==='MODEL_DISK_VS_VRAM').guidance,/not runtime memory demand/);
  const full = checkReadiness(target, ok([installed]), ok([{ ...loaded, size_vram: loaded.size, context_length: 32768 }]));
  assert.equal(status(full,'MODEL_CONTEXT'),'pass');
  assert.equal(status(full,'MODEL_GPU_OFFLOAD'),'pass');
});
test('missing, ambiguous, cloud and incomplete metadata cannot prove local readiness', () => {
  const t = localTarget(config());
  assert.equal(status(checkReadiness(t,ok([]),ok([])), 'MODEL_INSTALLED'), 'fail');
  assert.equal(status(checkReadiness({...t,selection:'implicit'},ok([]),ok([])), 'MODEL_INSTALLED'), 'unknown');
  assert.equal(status(checkReadiness(t,ok([installed,installed]),ok([])), 'MODEL_INSTALLED'), 'unknown');
  assert.equal(status(checkReadiness(t,ok([{...installed,remote_host:'example.invalid'}]),ok([])), 'MODEL_INSTALLED'), 'unknown');
  assert.equal(status(checkReadiness(t,ok([{}]),ok([])), 'MODEL_INSTALLED'), 'unknown');
  assert.equal(status(checkReadiness(t,ok([installed]),ok([])), 'MODEL_RUNNING'), 'skip');
  assert.equal(status(checkReadiness(t,ok([installed]),ok([{name:installed.name}])), 'MODEL_CONTEXT'), 'unknown');
  assert.equal(status(checkReadiness(t,ok([installed]),ok([{...loaded,size_vram:loaded.size+1}])), 'MODEL_GPU_OFFLOAD'), 'unknown');
  assert.equal(status(checkReadiness({kind:'other'},ok([installed]),ok([loaded])), 'MODEL_SELECTION'), 'unknown');
});
function mockHttp(responses) {
  const calls = [];
  const request = (options, callback) => {
    calls.push(options);
    const req = new EventEmitter();
    req.destroy = () => {};
    req.end = () => queueMicrotask(() => {
      const res = new EventEmitter();
      const [code, body] = responses.shift();
      res.statusCode = code; res.destroy = () => {};
      callback(res);
      res.emit('data', Buffer.from(JSON.stringify(body)));
      res.emit('end');
    });
    return req;
  };
  return { request, calls };
}
test('two bounded GETs only, redacted responses, no model query/body or external destination', async () => {
  const fake = mockHttp([[200,{models:[installed]}],[200,{models:[loaded]}]]);
  const f = await probeReadiness(localTarget(config()), null, fake.request, POSIX);
  assert.deepEqual(fake.calls.map(x=>x.path), ['/api/tags','/api/ps']);
  for (const c of fake.calls) assert.deepEqual(c, {protocol:'http:',hostname:'127.0.0.1',port:11434,path:c.path,method:'GET',agent:false,headers:{accept:'application/json'}});
  assert.ok(!JSON.stringify(f).includes(SECRET));
  assert.equal(status(f,'MODEL_INSTALLED'),'pass');
  assert.equal(status(f,'MODEL_RUNNING'),'pass');
  assert.equal((await getLocalModelList('/api/show', () => assert.fail('request sent'))).kind, 'unknown');
});
test('failed catalogue stops before second GET; second query failure is incomplete', async () => {
  let fake = mockHttp([[302,{location:'https://example.invalid'}]]);
  let f = await probeReadiness(localTarget(config()),null,fake.request,POSIX);
  assert.equal(fake.calls.length,1);
  assert.equal(status(f,'OLLAMA_RUNNING_PROBE'),'skip');
  fake = mockHttp([[200,{models:[installed]}],[403,{}]]);
  f = await probeReadiness(localTarget(config()),null,fake.request,POSIX);
  assert.equal(fake.calls.length,2);
  assert.equal(status(f,'MODEL_RUNNING'),'unknown');
});
test('GPU CSV is bounded and numeric, supports multiple devices, refuses inconsistent or arbitrary output', () => {
  assert.deepEqual(parseGpuCsv('12288,8192\n4096,0\n'),[{totalMiB:12288,freeMiB:8192},{totalMiB:4096,freeMiB:0}]);
  for (const bad of ['N/A,32','10,11','0,0',SECRET,'1,1\n'.repeat(65),'']) assert.equal(parseGpuCsv(bad),null);
});
const gpuDeps = {
  platform:'linux',uid:1000,
  lstat: async () => ({isFile:()=>true, uid:0,mode:0o755}),
  realpath: async p=>p,
};
test('GPU adapter invokes only predetermined binary and fixed query with bounded execution options', async () => {
  const calls=[];
  const f=await probeNvidiaGpu({...gpuDeps,execute:async(...args)=>{calls.push(args);return '12288,8192\n';}});
  assert.equal(calls.length,1);
  const [path,args,options]=calls[0];
  assert.equal(path,'/usr/bin/nvidia-smi');
  assert.deepEqual(args,['--query-gpu=memory.total,memory.free','--format=csv,noheader,nounits']);
  assert.equal(options.shell,false);
  assert.equal(options.timeout,2500);
  assert.equal(options.maxBuffer,65536);
  assert.deepEqual(options.env,{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'});
  assert.equal(status(f.findings,'GPU_NVIDIA'),'pass');
});
test('GPU root, unsupported platform, unsafe executable and invalid result are inconclusive', async () => {
  for(const deps of [
    {...gpuDeps,uid:0},{...gpuDeps,platform:'darwin'},
    {...gpuDeps,realpath:async()=>'/fixture/fake'},
    {...gpuDeps,lstat:async()=>({isFile:()=>true,uid:1000,mode:0o755})},
    {...gpuDeps,lstat:async()=>({isFile:()=>true,uid:0,mode:0o777})}
  ]) {
    let calls=0;
    const f=await probeNvidiaGpu({...deps,execute:async()=>{calls++;return '1,1';}});
    assert.equal(calls,0);
    assert.equal(status(f.findings,'GPU_NVIDIA'),'unknown');
  }
  const f=await probeNvidiaGpu({...gpuDeps,execute:async()=>SECRET});
  assert.equal(status(f.findings,'GPU_NVIDIA'),'unknown');
  assert.ok(!JSON.stringify(f).includes(SECRET));
});
test('Windows GPU path is fixed; fixture only, no real execution', async () => {
  const f=await probeNvidiaGpu({...gpuDeps,platform:'win32',execute:async(path,args,options)=>{
    assert.equal(path,String.raw`C:\Windows\System32\nvidia-smi.exe`);
    assert.equal(options.shell,false);
    assert.deepEqual(args,['--query-gpu=memory.total,memory.free','--format=csv,noheader,nounits']);
    return '8192,4096';
  }});
  assert.equal(status(f.findings,'GPU_NVIDIA'),'pass');
});
test('CLI combined opt-ins use only mock GPU and loopback adapters and produce redacted findings', async () => {
  let output='', errors='', calls=0;
  const fake=mockHttp([[200,{models:[installed]}],[200,{models:[loaded]}]]);
  const code=await runCli(['--config',resolve('fixture/config.json'),'--probe-gpu','--probe-local','--json'],{
    stdout:{write:s=>output+=s},stderr:{write:s=>errors+=s},
    readConfig:async()=>config(),
    gpu:async()=>{calls++;return probeNvidiaGpu({...gpuDeps,execute:async()=> '12288,8192'});},
    readiness:(target,gpu)=>probeReadiness(target,gpu,fake.request,POSIX)
  });
  assert.equal(code,3); // model capability deliberately unknown
  assert.equal(calls,1);
  assert.equal(fake.calls.length,2);
  assert.equal(errors,'');
  assert.ok(!output.includes(SECRET));
  assert.equal(status(JSON.parse(output).findings,'GPU_NVIDIA'),'pass');
});
