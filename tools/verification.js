// Private offline verification helper. Not part of the runtime package.
import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { safeResolve, plainParents } from '../src/paths.js';
import { VERSION } from '../src/version.js';

export const EXPECTED_TESTS = 66;
export const TEST_FILES = Object.freeze(['test/doctor.test.js','test/modern.test.js','test/compat-preview.test.js','test/beta.test.js']);
export const CANDIDATE_FILES = Object.freeze([
  '.gitignore','README.md','CHANGELOG.md','SECURITY.md','BETA_VALIDATION.md','package.json','LICENSE','NOTICE.md','CONTRIBUTING.md','examples/fixture.json5',
  'src/index.js','src/cli.js','src/config.js','src/gpu.js','src/json5.js','src/paths.js','src/preview.js',
  'src/probe.js','src/readiness.js','src/report.js','src/version.js',
  ...TEST_FILES,'tools/verification.js','tools/verify-beta.mjs',
].sort());

export function classifyRuntime(platform, kernel) {
  if (platform === 'win32') return 'windows';
  if (platform !== 'linux') return 'unsupported';
  // Conservative: an ambiguous Microsoft kernel is not a confirmed WSL2 kernel.
  if (/microsoft-standard.*wsl2|wsl2.*microsoft/i.test(kernel)) return 'wsl2';
  return /microsoft|wsl/i.test(kernel) ? 'wsl-unconfirmed' : 'linux';
}
export function parseVerifierArgs(args) {
  if (args.length !== 5 || args.filter(x=>x==='--attest-isolated').length !== 1) return null;
  const map={};
  for(let i=0;i<args.length;i++){
    if(args[i]==='--attest-isolated')continue;
    if(!['--expect','--workspace'].includes(args[i]) || Object.hasOwn(map,args[i]))return null;
    const value=args[++i];
    if(!value || value.startsWith('--'))return null;
    map[args[i-1]]=value;
  }
  if(!['windows','wsl2','linux'].includes(map['--expect']) || !map['--workspace'])return null;
  return {expect:map['--expect'],workspace:map['--workspace']};
}
export function validateManifest(value) {
  if (!value || value.version!==VERSION || value.expectedTests!==EXPECTED_TESTS || !Array.isArray(value.files) ||
      value.files.length!==CANDIDATE_FILES.length) return false;
  const paths = value.files.map(f=>f?.path);
  if (JSON.stringify(paths)!==JSON.stringify(CANDIDATE_FILES))return false;
  return value.files.every(f=>typeof f.sha256==='string' && /^[a-f0-9]{64}$/.test(f.sha256));
}
export async function verifyCandidate(root, manifest) {
  if (!validateManifest(manifest))return false;
  try {
    for (const entry of manifest.files) {
      const p=safeResolve(join(root,...entry.path.split('/')));
      if(!await plainParents(p))return false;
      const info=await lstat(p);
      if(info.isSymbolicLink() || !info.isFile() || info.size>1024*1024)return false;
      const bytes=await readFile(p);
      if(bytes.length>1024*1024 || createHash('sha256').update(bytes).digest('hex')!==entry.sha256)return false;
    }
    return true;
  } catch {return false;}
}
export function isolatedEnv(dir, parentEnv={}, platform=process.platform) {
  const env={
    HOME:join(dir,'home'), USERPROFILE:join(dir,'home'),
    TMPDIR:join(dir,'tmp'), TMP:join(dir,'tmp'), TEMP:join(dir,'tmp'),
    OPENCLAW_CONFIG_PATH:join(dir,'fixture.json5'), OPENCLAW_STATE_DIR:join(dir,'state'),
    LANG:'C',LC_ALL:'C',NO_COLOR:'1',FORCE_COLOR:'0',
  };
  if(platform==='win32'){
    // Windows process creation expects the real OS system root, not a user-controlled PATH.
    for(const name of ['SystemRoot','WINDIR']) {
      const key=Object.keys(parentEnv).find(k=>k.toLowerCase()===name.toLowerCase());
      if(key && typeof parentEnv[key]==='string')env[name]=parentEnv[key];
    }
  }
  return env;
}
export function tapSummary(stdout, exit, error) {
  const numbers={};
  for(const key of ['tests','pass','fail','cancelled','skipped','todo']) {
    const matches=[...String(stdout).matchAll(new RegExp('^# '+key+' (\\d+)\\r?$','gm'))];
    if(matches.length!==1)return {state:'hold',reason:'Incomplete or ambiguous TAP summary'};
    numbers[key]=Number(matches[0][1]);
  }
  const pass=!error && exit===0 && numbers.tests===EXPECTED_TESTS && numbers.pass===EXPECTED_TESTS &&
    numbers.fail===0 && numbers.cancelled===0 && numbers.skipped===0 && numbers.todo===0;
  return {state:pass?'pass':'hold',...numbers};
}
