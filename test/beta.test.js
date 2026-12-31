import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {VERSION,RELEASE_STATE} from '../src/version.js';
import {runCli} from '../src/cli.js';
import {buildReport,renderText,renderHtml} from '../src/report.js';
import {classifyRuntime,parseVerifierArgs,validateManifest,verifyCandidate,isolatedEnv,tapSummary,EXPECTED_TESTS} from '../tools/verification.js';
const root=fileURLToPath(new URL('../',import.meta.url));
const manifest=()=>readFile(new URL('../candidate-files.json',import.meta.url),'utf8').then(JSON.parse);

test('beta manifest stays private with explicit provisional version, target runtime, no dependencies or lifecycle hooks',async()=>{
  const p=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
  assert.equal(p.version,VERSION);
  assert.match(VERSION,/^3\.0\.0-beta\.1$/);
  assert.equal(p.private,true);
  assert.equal(p.license,'MIT');
  assert.match(await readFile(new URL('../LICENSE',import.meta.url),'utf8'),/Copyright \(c\) 2026 André Luiz \(MetadataKing\)/);
  assert.equal(p.engines.node,'>=24 <25');
  assert.deepEqual(Object.keys(p.scripts),['test']);
  assert.equal(p.dependencies,undefined);
  assert.equal(p.devDependencies,undefined);
  assert.equal(p.publishConfig,undefined);
});
test('beta help/version have no config, report, GPU or network I/O',async()=>{
  for(const flag of ['--version','--help']){
    let out='',calls=0;
    const forbidden=()=>{calls++;throw Error('unexpected I/O');};
    const status=await runCli([flag],{stdout:{write:s=>out+=s},stderr:{write:forbidden},
      readConfig:forbidden,gpu:forbidden,readiness:forbidden,writeReport:forbidden});
    assert.equal(status,0);assert.equal(calls,0);assert.ok(out.includes(VERSION));assert.match(out,/experimental source beta/);
  }
});
test('report identifies same candidate version and read-only state across formats',()=>{
  const r=buildReport([]);
  assert.equal(r.productVersion,VERSION);assert.equal(r.releaseState,RELEASE_STATE);
  assert.equal(r.reviewBuild,true);assert.equal(r.mode,'read-only');assert.equal(r.schemaVersion,1);
  assert.ok(renderText(r).includes(VERSION));assert.ok(renderHtml(r).includes(VERSION));
  assert.match(renderHtml(r),/Linux fixture-tested/);
});
test('runner distinguishes actual platform classification and refuses ambiguous WSL kernel',()=>{
  assert.equal(classifyRuntime('win32','10.0.22631'),'windows');
  assert.equal(classifyRuntime('linux','6.6.87.2-microsoft-standard-WSL2'),'wsl2');
  assert.equal(classifyRuntime('linux','4.4.0-Microsoft'),'wsl-unconfirmed');
  assert.equal(classifyRuntime('linux','6.18.64'),'linux');
  assert.equal(classifyRuntime('darwin','24.0.0'),'unsupported');
});
test('verification requires explicit expected runtime, workspace and isolation attestation',()=>{
  const args=['--expect','windows','--workspace','C:/isolated','--attest-isolated'];
  assert.deepEqual(parseVerifierArgs(args),{expect:'windows',workspace:'C:/isolated'});
  for(const a of [[],args.slice(0,4),['--expect','macos','--workspace','x','--attest-isolated'],
    ['--expect','linux','--expect','linux','--attest-isolated'],['--expect','linux','--workspace','--x','--attest-isolated']]){
    assert.equal(parseVerifierArgs(a),null);
  }
});
test('candidate manifest contains exact allowlisted paths and all covered files match SHA-256',async()=>{
  const m=await manifest();assert.equal(validateManifest(m),true);assert.equal(await verifyCandidate(root,m),true);
  const bad=structuredClone(m);bad.files[0].path='../outside';assert.equal(validateManifest(bad),false);
  const altered=structuredClone(m);altered.files[0].sha256='0'.repeat(64);assert.equal(await verifyCandidate(root,altered),false);
  const omitted=structuredClone(m);omitted.files.pop();assert.equal(validateManifest(omitted),false);
});
test('verification subprocess environment excludes credentials, proxies, NODE_OPTIONS, and actual home',()=>{
  const supplied={HOME:'ACTUAL_HOME',USERPROFILE:'ACTUAL_PROFILE',NODE_OPTIONS:'--require unexpected',HTTPS_PROXY:'secret',OPENAI_API_KEY:'secret',SystemRoot:'C:/Windows',WINDIR:'C:/Windows',PATH:'untrusted'};
  const e=isolatedEnv(root,supplied,'win32');
  assert.deepEqual(Object.keys(e).sort(),['HOME','USERPROFILE','TMPDIR','TMP','TEMP','OPENCLAW_CONFIG_PATH','OPENCLAW_STATE_DIR','LANG','LC_ALL','NO_COLOR','FORCE_COLOR','SystemRoot','WINDIR'].sort());
  assert.ok(!JSON.stringify(e).includes('ACTUAL_HOME'));assert.ok(!JSON.stringify(e).includes('secret'));
  assert.equal(e.SystemRoot,'C:/Windows');
});
test('verification TAP receipt is on hold for skipped, failed, missing, duplicate or incomplete tests',()=>{
  const tap=(p=EXPECTED_TESTS,skip=0)=>`# tests ${EXPECTED_TESTS}\n# pass ${p}\n# fail 0\n# cancelled 0\n# skipped ${skip}\n# todo 0\n`;
  assert.equal(tapSummary(tap(),0).state,'pass');
  assert.equal(tapSummary(tap(EXPECTED_TESTS-1,1),0).state,'hold');
  assert.equal(tapSummary(tap(),1).state,'hold');
  assert.equal(tapSummary(tap(),0,new Error('timeout')).state,'hold');
  assert.equal(tapSummary(tap()+'# tests 66\n',0).state,'hold');
  assert.equal(tapSummary('# tests 66\n',0).state,'hold');
});
