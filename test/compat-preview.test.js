import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { safeResolve, unsafePath, samePath, plainParents, isWsl } from '../src/paths.js';
import { configPath, readConfig, inspectConfig } from '../src/config.js';
import { parseArgs, runCli } from '../src/cli.js';
import { parseWindowsDisplayVendors, parseAmdMemory, probeGpu } from '../src/gpu.js';
import { probeReadiness } from '../src/probe.js';
import { checkReadiness } from '../src/readiness.js';
import { buildRepairPreview } from '../src/preview.js';
import { buildReport, renderHtml, renderText, writeLocalReport } from '../src/report.js';

const win={platform:'win32',kernel:'win',cwd:'C:\\fixture'};
const wsl={platform:'linux',kernel:'6.6.87.2-microsoft-standard-WSL2',cwd:'/home/fixture'};
const linux={platform:'linux',kernel:'6.8.0',cwd:'/home/fixture'};
const SECRET='SYNTHETIC_NOT_REAL_SECRET_0123456789';
const fixtureConfig=()=>({kind:'ok',value:{
  models:{providers:{ollama:{api:'ollama',baseUrl:'http://127.0.0.1:11434/v1',apiKey:SECRET}}},
  gateway:{bind:'lan',auth:{mode:'none'}},
  channels:{telegram:{dmPolicy:'open',botToken:SECRET}},
  agents:{defaults:{sandbox:{mode:'off'}}}
}});
const status=(r,code)=>r.findings.find(f=>f.code===code)?.status;
const noNvidia=async()=>({devices:[],findings:[]});
const MIB=1048576;
const file=resolve('fixture','openclaw.json');

test('Windows native drive paths, relative paths, and named profile precedence use win32 semantics',()=>{
  assert.equal(safeResolve('D:/safe/openclaw.json',win),'D:\\safe\\openclaw.json');
  assert.equal(safeResolve('fixtures/config.json',win),'C:\\fixture\\fixtures\\config.json');
  assert.equal(configPath({OPENCLAW_PROFILE:'dev'},'C:\\Users\\fixture',undefined,win),'C:\\Users\\fixture\\.openclaw-dev\\openclaw.json');
  assert.equal(configPath({OPENCLAW_STATE_DIR:'D:\\state'},'C:\\Users\\fixture','dev',win),'D:\\state\\openclaw.json');
  assert.equal(configPath({OPENCLAW_CONFIG_PATH:'C:\\safe\\chosen.json'},'C:\\Users\\fixture',undefined,win),'C:\\safe\\chosen.json');
});
test('Windows UNC, WSL UNC, device namespace, ADS, reserved names and ambiguous paths rejected',()=>{
  for (const p of [
    String.raw`\\server\share\file.json`,String.raw`\\wsl$\Ubuntu\home\file.json`,
    String.raw`\\wsl.localhost\Ubuntu\file.json`,String.raw`\\?\C:\file.json`,
    String.raw`\\.\PhysicalDrive0`,String.raw`C:relative.json`,String.raw`\rooted.json`,
    'C:/safe/file.json:stream','C:/safe/NUL.json','C:/safe/COM¹.txt','C:/safe/CON .txt',
    'C:/safe/PRN/file.json','C:/safe/config.json.','C:/safe/config.json ','C:/safe/a*file',
    'C:/safe/file\0.json'
  ]) {
    assert.equal(unsafePath(p,'win32','win'),true,p);
    assert.throws(()=>safeResolve(p,win));
    assert.ok(parseArgs(['--config',p],win).error);
  }
});
test('Windows case-only report/config aliases rejected before any I/O',()=>{
  assert.equal(samePath('C:\\Fixture\\report.html','c:\\fixture\\REPORT.HTML','win32'),true);
  assert.ok(parseArgs(['--config','C:/Fixture/report.html','--html','c:/fixture/REPORT.HTML'],win).error);
});
test('WSL detection and default mounted Windows paths refused; native WSL paths allowed',()=>{
  assert.equal(isWsl('linux',wsl.kernel),true);
  assert.equal(isWsl('linux',linux.kernel),false);
  for(const p of ['/mnt/c/Users/config.json','/mnt/D/output.html','/mnt/wsl/share/file','/mnt/wslg/runtime/file','../../mnt/c/Users/config.json','C:\\Users\\file.json']){
    assert.throws(()=>safeResolve(p,wsl));
    assert.ok(parseArgs(['--config',p],wsl).error);
  }
  assert.equal(safeResolve('/home/fixture/.openclaw/openclaw.json',wsl),'/home/fixture/.openclaw/openclaw.json');
  assert.equal(safeResolve('/mnt/data/example.json',linux),'/mnt/data/example.json');
  assert.throws(()=>configPath({OPENCLAW_STATE_DIR:'/mnt/c/fixture'},'/home/fixture',undefined,wsl));
});
test('mock Windows reparse/junction parent is refused; deeper parent never read',async()=>{
  const observed=[];
  const ok=await plainParents('C:/fixture/junction/private/config.json',{...win,lstat:async p=>{
    observed.push(p);
    return {isSymbolicLink:()=>p.endsWith('junction'),isDirectory:()=>true};
  }});
  assert.equal(ok,false);
  assert.deepEqual(observed,['C:\\','C:\\fixture','C:\\fixture\\junction']);
});
test('real Linux fixture: symlinked parent refuses read and report creation',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'doctor-compat-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const target=join(dir,'target'), link=join(dir,'link');
  await mkdir(target); await writeFile(join(target,'openclaw.json'),'{}');
  try { await symlink(target,link,'junction'); } catch(e) { if(['EPERM','ENOSYS','EACCES'].includes(e.code)) return t.skip('symlinks unavailable'); throw e; }
  assert.equal((await readConfig(join(link,'openclaw.json'))).kind,'unsupported');
  await assert.rejects(writeLocalReport(join(link,'report.html'),buildReport([])),/Unsupported parent/);
  assert.deepEqual(await readdir(target),['openclaw.json']);
});

test('Windows PCI display vendor parser is language independent and deduplicates vendor presence',()=>{
  const output=String.raw`Instans-ID: PCI\VEN_1002&DEV_1234&SUBSYS_0000
  Privat: ${SECRET}
  Geräte-ID: PCI\VEN_8086&DEV_5678&REV_01
  PCI\VEN_1002&DEV_1111
  PCI\VEN_10DE&DEV_ABCD
  PCI\VEN_9999&DEV_0000`;
  assert.deepEqual(parseWindowsDisplayVendors(output),['AMD','Intel','NVIDIA']);
  assert.deepEqual(parseWindowsDisplayVendors('AMD Intel NVIDIA '+SECRET),[]);
  assert.deepEqual(parseWindowsDisplayVendors(output.repeat(10000)),[]);
});
test('Windows PnPUtil mock uses fixed enumeration-only flags, no shell or credentials',async()=>{
  const calls=[];
  const f=await probeGpu({platform:'win32',kernel:'win',nvidia:noNvidia,
    lstat:async()=>({isFile:()=>true}),realpath:async p=>p,
    execute:async(...args)=>{calls.push(args);return String.raw`PCI\VEN_1002&DEV_ABCD  PCI\VEN_8086&DEV_EF01 ${SECRET}`;}
  });
  assert.equal(calls.length,1);
  const [path,args,opts]=calls[0];
  assert.equal(path,'C:\\Windows\\System32\\pnputil.exe');
  assert.deepEqual(args,['/enum-devices','/connected','/class','{4d36e968-e325-11ce-bfc1-08002be10318}']);
  assert.equal(opts.shell,false); assert.equal(opts.timeout,2500); assert.equal(opts.maxBuffer,65536);
  assert.deepEqual(Object.keys(opts.env).sort(),['PATH','SystemRoot','WINDIR'].sort());
  assert.deepEqual(f.devices,[]);
  assert.equal(f.findings.filter(x=>x.code==='GPU_DISPLAY_VENDOR').length,2);
  assert.equal(status(f,'GPU_DISPLAY_MEMORY'),'unknown');
  assert.ok(!JSON.stringify(f).includes(SECRET));
});
test('Windows untrusted binary or inaccessible PnPUtil fails closed',async()=>{
  let executed=0;
  for (const opts of [
    {lstat:async()=>({isFile:()=>false}),realpath:async p=>p},
    {lstat:async()=>({isFile:()=>true}),realpath:async()=> 'C:\\fixture\\fake.exe'}
  ]) {
    const f=await probeGpu({platform:'win32',nvidia:noNvidia,...opts,execute:async()=>{executed++;return 'fake';}});
    assert.equal(status(f,'GPU_DISPLAY_INVENTORY'),'unknown');
  }
  assert.equal(executed,0);
});
test('AMD driver byte counters are bounded; no bogus VRAM estimates',()=>{
  assert.deepEqual(parseAmdMemory(String(16384*MIB),String(4096*MIB)),{vendor:'AMD',totalMiB:16384,freeMiB:12288});
  for(const [a,b] of [['0','0'],['1000','2000'],['16777216','16777217'],['9999999999999999','0'],['NaN','0'],['16777216',SECRET]]){
    assert.equal(parseAmdMemory(a,b),null);
  }
});
test('Linux DRM mock recognizes AMD and Intel, deduplicates devices, never exposes paths or raw IDs',async()=>{
  const observed=[];
  const amd='/sys/devices/pci0000:00/0000:00:01.0', intel='/sys/devices/pci0000:00/0000:00:02.0';
  const f=await probeGpu({platform:'linux',kernel:'6.8.0',nvidia:noNvidia,
    listDrm:async()=>['card0','card1','card2','card0-DP-1','renderD128','../../private'],
    realpath:async p=>p.includes('card1')?intel:amd,
    readSys:async p=>{
      observed.push(p);
      if(p===amd+'/vendor')return '0x1002';
      if(p===intel+'/vendor')return '0x8086';
      if(p.endsWith('mem_info_vram_total'))return String(16384*MIB);
      if(p.endsWith('mem_info_vram_used'))return String(4096*MIB);
      throw Error(SECRET);
    }
  });
  assert.deepEqual(f.devices,[{vendor:'AMD',totalMiB:16384,freeMiB:12288}]);
  assert.equal(status(f,'GPU_AMD_VRAM'),'pass');
  assert.equal(status(f,'GPU_INTEL_MEMORY'),'unknown');
  assert.equal(observed.length,4);
  assert.ok(!JSON.stringify(f).includes('pci0000'));
  assert.ok(!JSON.stringify(f).includes(SECRET));
});
test('Linux DRM canonical path escape, oversized inventory and unknown memory fail closed',async()=>{
  let reads=0;
  for(const opts of [
    {listDrm:async()=>['card0'],realpath:async()=>'/home/private'},
    {listDrm:async()=>['card0'],realpath:async()=>'/sys/devices/../private'},
    {listDrm:async()=>Array(257).fill('card0'),realpath:async()=>'/sys/devices/fake'}
  ]){
    const f=await probeGpu({platform:'linux',kernel:'6.8.0',nvidia:noNvidia,...opts,readSys:async()=>{reads++;return '0x1002';}});
    assert.equal(status(f,'GPU_DISPLAY_INVENTORY'),'unknown');
    assert.deepEqual(f.devices,[]);
  }
  assert.equal(reads,0);
  const f=await probeGpu({platform:'linux',kernel:'6.8.0',nvidia:noNvidia,
    listDrm:async()=>['card0'],realpath:async()=>'/sys/devices/fake',
    readSys:async p=>p.endsWith('/vendor')?'0x1002':'N/A'});
  assert.equal(status(f,'GPU_AMD_VRAM'),'unknown');
});
test('WSL2 bridge metadata only: no opening device, Windows interop, DRM traversal or shell',async()=>{
  const paths=[]; let other=0;
  const f=await probeGpu({platform:'linux',kernel:wsl.kernel,nvidia:noNvidia,
    lstat:async p=>{paths.push(p);return {isCharacterDevice:()=>true};},
    listDrm:async()=>{other++;return [];},readSys:async()=>{other++;return '';},
    execute:async()=>{other++;return '';}
  });
  assert.deepEqual(paths,['/dev/dxg']);assert.equal(other,0);
  assert.equal(status(f,'GPU_WSL_BRIDGE'),'pass');assert.deepEqual(f.devices,[]);
  const absent=await probeGpu({platform:'linux',kernel:wsl.kernel,nvidia:noNvidia,lstat:async()=>{throw Error(SECRET);}});
  assert.equal(status(absent,'GPU_WSL_BRIDGE'),'unknown');
});
test('model artifact comparison does not mix total and free VRAM from different devices',()=>{
  const f=checkReadiness({kind:'local',name:'sample',selection:'fixed'},
    {kind:'ok',models:[{name:'sample:latest',size:16000*MIB}]},{kind:'ok',models:[]},
    {devices:[{vendor:'AMD',totalMiB:16000,freeMiB:1000},{vendor:'NVIDIA',totalMiB:12000,freeMiB:11000}]});
  const compare=f.find(x=>x.code==='MODEL_DISK_VS_VRAM');
  assert.match(compare.message,/16000 MiB; free memory on that device: 1000 MiB/);
  assert.doesNotMatch(compare.message,/11000/);
});
test('repair preview suggests only allowlisted fields and fixed values, leaves input intact',()=>{
  const cfg=fixtureConfig();const before=JSON.stringify(cfg);
  const p=buildRepairPreview(cfg,inspectConfig(cfg));
  assert.equal(p.state,'review-required');assert.equal(p.applied,false);
  assert.deepEqual(p.items.filter(x=>x.kind==='candidate-change').map(x=>[x.field,x.suggestedValue]),[
    ['models.providers.ollama.baseUrl','http://127.0.0.1:11434'],['gateway.bind','loopback']]);
  assert.ok(p.items.some(x=>x.id==='SANDBOX_REVIEW'));
  assert.ok(p.items.some(x=>x.id==='CHANNEL_REVIEW'));
  assert.equal(JSON.stringify(cfg),before);assert.ok(!JSON.stringify(p).includes(SECRET));
});
test('repair preview refuses unknown config, includes and secret references; no untrusted transformation',()=>{
  const cases=[{kind:'missing'},{kind:'unparsed'},{kind:'unsupported'},
    {kind:'ok',value:{$include:SECRET}}, {kind:'ok',value:{gateway:{auth:{token:'${'+SECRET+'}'}}}}];
  for(const cfg of cases){
    const p=buildRepairPreview(cfg,inspectConfig(cfg));assert.equal(p.state,'blocked');
    assert.equal(p.applied,false);assert.ok(p.items.every(x=>x.kind==='manual-review'));assert.ok(!JSON.stringify(p).includes(SECRET));
  }
});
test('remote or custom provider and injected raw input are never reproduced as repair values',()=>{
  const cfg=fixtureConfig();
  cfg.value.models.providers.ollama.baseUrl='https://example.invalid/'+SECRET+'/v1';
  cfg.value.models.providers[SECRET]={api:'ollama',baseUrl:'http://127.0.0.1:11434/v1'};
  cfg.value.gateway.auth={token:'short',mode:'token'};
  const p=buildRepairPreview(cfg,inspectConfig(cfg));
  assert.equal(p.state,'review-required');
  assert.ok(p.items.some(x=>x.id==='OLLAMA_REVIEW'));assert.ok(p.items.some(x=>x.id==='TOKEN_REVIEW'));
  assert.ok(p.items.every(x=>x.kind==='manual-review'));
  assert.ok(!JSON.stringify(p).includes(SECRET));assert.ok(!JSON.stringify(p).includes('example.invalid'));
});
test('repair preview blocks apply aliases and combined hardware/network flags before any I/O',async()=>{
  for(const args of [['--apply'],['--apply-repair'],['--repair'],['--fix','--preview-repair'],['--preview-repair','--probe-gpu'],['--preview-repair','--probe-local']]){
    let writes=0,reads=0,probes=0;const code=await runCli(args,{
      stdout:{write:()=>writes++},stderr:{write:()=>{}},
      readConfig:async()=>{reads++;return fixtureConfig();},
      gpu:async()=>{probes++;return {findings:[]};},readiness:async()=>{probes++;return [];},
      writeReport:async()=>{writes++;}
    });
    assert.equal(code,2);assert.equal(reads,0);assert.equal(probes,0);assert.equal(writes,0);
  }
});
test('preview CLI remains offline, emits valid JSON and text, default report excludes preview',async()=>{
  let output='',network=0,write=0;
  const deps={stdout:{write:s=>output+=s},stderr:{write:()=>{}},readConfig:async()=>fixtureConfig(),
    gpu:async()=>{network++;return {findings:[]};},readiness:async()=>{network++;return [];},
    writeReport:async()=>{write++;}};
  await runCli(['--config',file,'--preview-repair','--json'],deps);
  assert.equal(JSON.parse(output).repairPreview.applied,false);assert.ok(!output.includes(SECRET));
  assert.equal(network,0);assert.equal(write,0);
  output='';await runCli(['--config',file,'--preview-repair'],deps);assert.match(output,/REPAIR PREVIEW/);
  output='';await runCli(['--config',file,'--json'],deps);assert.equal(JSON.parse(output).repairPreview,undefined);
});
test('offline HTML escapes preview content and contains no application controls or scripts',()=>{
  const p=buildRepairPreview(fixtureConfig(),inspectConfig(fixtureConfig()));
  const r=buildReport([],()=>new Date('2026-12-31T12:00:00Z'),p);
  assert.match(renderText(r),/review only; no apply feature/);
  assert.match(renderHtml(r),/Repair preview — review only/);
  assert.doesNotMatch(renderHtml(r),/<script|<form|<button|<a href=/i);
  p.items[0].title='<script>'+SECRET+'</script>'; // test defensive encoder only
  assert.match(renderHtml(r),/&lt;script&gt;/);
  assert.doesNotMatch(renderHtml(r),/<script/i);
});
test('actual fixture CLI preview leaves JSON5 bytes and directory unchanged',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'doctor-preview-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const source=join(dir,'openclaw.json');
  const original="{ // preserve this comment\n gateway:{bind:'lan',auth:{mode:'none'},},\n}";
  await writeFile(source,original);
  const cli=fileURLToPath(new URL('../src/index.js',import.meta.url));
  const r=spawnSync(process.execPath,[cli,'--config',source,'--preview-repair','--json'],{cwd:dir,timeout:5000,encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
  const parsed=JSON.parse(r.stdout);assert.equal(parsed.repairPreview.applied,false);
  assert.equal(await readFile(source,'utf8'),original);assert.deepEqual(await readdir(dir),['openclaw.json']);
});

test('WSL2 mirrored-vs-NAT topology unknown: loopback readiness withheld without any HTTP request',async()=>{
  let calls=0;
  const f=await probeReadiness({kind:'local',name:'fixture',selection:'fixed'},null,()=>{calls++;throw Error('unexpected request');},wsl);
  assert.equal(calls,0);
  assert.equal(f.find(x=>x.code==='OLLAMA_LOCAL_PROBE').status,'unknown');
  assert.equal(f.find(x=>x.code==='OLLAMA_RUNNING_PROBE').status,'skip');
  assert.equal(f.find(x=>x.code==='MODEL_INSTALLED').status,'unknown');
});
