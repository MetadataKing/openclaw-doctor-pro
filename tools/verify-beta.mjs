#!/usr/bin/env node
// The caller must supply an already provisioned, isolated native OS runner.
// This program installs nothing, contacts no networks, and has no production probe flags.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, mkdir, mkdtemp, writeFile, realpath } from 'node:fs/promises';
import { release } from 'node:os';
import { join, relative, isAbsolute, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../src/version.js';
import { safeResolve, plainParents, samePath } from '../src/paths.js';
import { classifyRuntime, parseVerifierArgs, isolatedEnv, tapSummary, verifyCandidate, TEST_FILES } from './verification.js';
const root=fileURLToPath(new URL('../',import.meta.url));
const usage='Usage: node tools/verify-beta.mjs --expect windows|wsl2|linux --workspace ABSOLUTE_ISOLATED_DIRECTORY --attest-isolated';
function reject(message) { console.error(message); process.exitCode=2; }
async function run(){
  const args=parseVerifierArgs(process.argv.slice(2));
  if(!args){reject(usage);return;}
  const actual=classifyRuntime(process.platform,release());
  if(actual!==args.expect){reject('Expected OS does not match observed runtime. No test files created.');return;}
  if(!/^24\./.test(process.versions.node)){reject('Node 24 is required for this candidate. No installation performed.');return;}
  if(!isAbsolute(args.workspace)){reject('An existing absolute isolated directory is required.');return;}
  let workspace, source, manifest, manifestDigest;
  try {
    workspace=safeResolve(args.workspace);
    if(samePath(workspace,parse(workspace).root))throw Error('Root directory not allowed');
    source=safeResolve(root);
    if(!await plainParents(join(workspace,'verification.guard')) || !await plainParents(join(source,'verification.guard')))throw Error('Unsupported parents');
    if(!(await lstat(workspace)).isDirectory() || !samePath(await realpath(workspace),workspace) ||
      !samePath(await realpath(source),source))throw Error('Untrusted workspace');
    const child=relative(workspace,source);
    if(child==='..'||child.startsWith('..'+(process.platform==='win32'?'\\':'/'))||isAbsolute(child))throw Error('Source outside workspace');
    const manifestPath=join(source,'candidate-files.json');
    const info=await lstat(manifestPath);
    if(!info.isFile()||info.isSymbolicLink()||info.size>65536)throw Error('Invalid manifest');
    const bytes=await readFile(manifestPath);
    if(bytes.length>65536)throw Error('Invalid manifest');
    manifest=JSON.parse(bytes.toString('utf8'));
    manifestDigest=createHash('sha256').update(bytes).digest('hex');
    if(!await verifyCandidate(source,manifest))throw Error('Candidate integrity failed');
  } catch {reject('Workspace or candidate integrity validation failed. No test files created.');return;}
  let dir;
  try{
    dir=await mkdtemp(join(workspace,'doctor-beta-verification-'));
    for(const name of ['home','tmp','state'])await mkdir(join(dir,name),{mode:0o700});
    await writeFile(join(dir,'fixture.json5'),'{ gateway: { mode: "local" }, }\n',{flag:'wx',mode:0o600});
    const result=spawnSync(process.execPath,['--test','--test-reporter=tap',...TEST_FILES],{
      cwd:source,env:isolatedEnv(dir,process.env),shell:false,windowsHide:true,
      encoding:'utf8',timeout:90000,maxBuffer:4*1024*1024,
    });
    const summary=tapSummary(result.stdout??'',result.status,result.error);
    const receipt={version:VERSION,manifestSha256:manifestDigest,observedRuntime:actual,
      node:process.versions.node,arch:process.arch,scope:'fixture-tests-on-observed-native-runtime',
      isolation:'caller-attested; not independently certified',liveGpu:false,liveModelService:false,
      installPerformed:false,publishPerformed:false,summary,
      releaseGate:'native-target-receipt-only-no-publication-authorization'};
    await writeFile(join(dir,'test.tap'),result.stdout??'',{flag:'wx',mode:0o600});
    await writeFile(join(dir,'diagnostics.txt'),result.stderr??'',{flag:'wx',mode:0o600});
    await writeFile(join(dir,'receipt.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o600});
    console.log(JSON.stringify(receipt,null,2));
    console.log('Private evidence saved in the newly created doctor-beta-verification directory.');
    process.exitCode=summary.state==='pass'?0:1;
  }catch{reject('Fixture-verification operation was incomplete. Any newly created evidence remains private in the chosen workspace.');}
}
await run();
