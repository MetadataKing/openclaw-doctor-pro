// Explicit opt-in only. No shell, no PATH search, no elevation, no device mutation flags.
import { execFile } from 'node:child_process';
import { lstat, realpath, opendir, open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { release } from 'node:os';
import { isWsl } from './paths.js';
import { win32, posix } from 'node:path';
import { finding } from './config.js';

const ARGS = Object.freeze(['--query-gpu=memory.total,memory.free', '--format=csv,noheader,nounits']);
const locations = Object.freeze({
  linux: ['/usr/bin/nvidia-smi', '/usr/lib/wsl/lib/nvidia-smi'],
  win32: ['C:\\Windows\\System32\\nvidia-smi.exe', 'C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe'],
});
export function parseGpuCsv(stdout) {
  if (typeof stdout !== 'string' || stdout.length > 65536) return null;
  const lines = stdout.trim().split(/\r?\n/);
  if (!lines[0] || lines.length > 64) return null;
  const devices = [];
  for (const l of lines) {
    const m = /^\s*(\d{1,7})\s*,\s*(\d{1,7})\s*$/.exec(l);
    if (!m) return null;
    const totalMiB = Number(m[1]), freeMiB = Number(m[2]);
    if (totalMiB <= 0 || freeMiB > totalMiB) return null;
    devices.push({ totalMiB, freeMiB });
  }
  return devices;
}
function execQuery(file, args, options) {
  return new Promise((resolve, reject) => execFile(file, args, options, (err, stdout) => err ? reject(err) : resolve(stdout)));
}

/** Must not be called by default. Trust assumes an uncompromised OS driver installation. */
export async function probeNvidiaGpu(deps = {}) {
  const platform = deps.platform ?? process.platform;
  const uid = deps.uid ?? process.getuid?.();
  const lookup = deps.lstat ?? lstat, canonical = deps.realpath ?? realpath, execute = deps.execute ?? execQuery;
  const unavailable = () => ({ devices: [], findings: [finding('GPU_NVIDIA', 'unknown', 'NVIDIA memory inventory was unavailable or not trusted.',
    'No driver installation or privileged query was attempted. Other inventory sources may be incomplete.')] });
  if (!locations[platform] || (platform === 'linux' && uid === 0)) return unavailable();
  for (const path of locations[platform]) {
    try {
      const info = await lookup(path), actual = await canonical(path);
      const same = platform === 'win32' ? actual.toLowerCase() === path.toLowerCase() : actual === path;
      if (!info.isFile() || !same || (platform === 'linux' && (info.uid !== 0 || (info.mode & 0o022) !== 0))) continue;
      const cwd = platform === 'win32' ? win32.dirname(path) : posix.dirname(path);
      const env = platform === 'win32'
        ? { SystemRoot: 'C:\\Windows', WINDIR: 'C:\\Windows', PATH: 'C:\\Windows\\System32' }
        : { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' };
      const stdout = await execute(path, [...ARGS], { cwd, env, shell: false, windowsHide: true, timeout: 2500, maxBuffer: 65536, encoding: 'utf8' });
      const devices = parseGpuCsv(stdout);
      if (!devices) return unavailable();
      return { devices, findings: [
        finding('GPU_NVIDIA', 'pass', `${devices.length} NVIDIA device(s) reported framebuffer memory.`, 'Snapshot only; not a performance, driver-health or inference guarantee.'),
        ...devices.map((d, index) => finding('GPU_VRAM', 'pass', `Device ${index + 1}: ${d.freeMiB} MiB free / ${d.totalMiB} MiB total.`, 'Free memory changes with workload; other devices and shared memory may be unreported.')),
      ] };
    } catch { /* fixed vendor location unavailable; never emit paths or command errors */ }
  }
  return unavailable();
}

const VENDORS = Object.freeze({ '10de':'NVIDIA', '1002':'AMD', '8086':'Intel' });
const PNP = 'C:\\Windows\\System32\\pnputil.exe';
const PNP_ARGS = Object.freeze(['/enum-devices','/connected','/class','{4d36e968-e325-11ce-bfc1-08002be10318}']);

// Match invariant PCI vendor identifiers, not localized labels, instance IDs or names.
export function parseWindowsDisplayVendors(stdout) {
  if (typeof stdout !== 'string' || stdout.length > 65536) return [];
  const found = new Set();
  for (const match of stdout.matchAll(/\bPCI\\VEN_([0-9a-f]{4})&DEV_[0-9a-f]{4}\b/gi)) {
    const vendor = VENDORS[match[1].toLowerCase()];
    if (vendor) found.add(vendor);
  }
  return [...found].sort();
}

async function probeWindowsDisplay(deps = {}) {
  const lookup = deps.lstat ?? lstat, canonical = deps.realpath ?? realpath, execute = deps.execute ?? execQuery;
  const unknown = () => ({ devices:[], findings:[finding('GPU_DISPLAY_INVENTORY','unknown',
    'Windows display-vendor inventory was inconclusive.', 'No device names or IDs were retained. No alternative shell or driver tool was attempted.')] });
  try {
    const info = await lookup(PNP), actual = await canonical(PNP);
    if (!info.isFile() || actual.toLowerCase() !== PNP.toLowerCase()) return unknown();
    const stdout = await execute(PNP, [...PNP_ARGS], {
      cwd:win32.dirname(PNP), env:{SystemRoot:'C:\\Windows',WINDIR:'C:\\Windows',PATH:'C:\\Windows\\System32'},
      shell:false, windowsHide:true, timeout:2500, maxBuffer:65536, encoding:'utf8',
    });
    const vendors = parseWindowsDisplayVendors(stdout);
    if (!vendors.length) return unknown();
    return {devices:[],findings:[
      ...vendors.map(vendor => finding('GPU_DISPLAY_VENDOR','pass',`${vendor} display-vendor evidence reported by the Windows inventory.`,
        'Presence only; not proof of compute support, driver health, VRAM or available memory.')),
      ...(vendors.some(v => v !== 'NVIDIA') ? [finding('GPU_DISPLAY_MEMORY','unknown','Windows display inventory does not report reliable non-NVIDIA dedicated/free VRAM.',
        'No Windows adapter memory or acceleration capability was inferred from device presence.')] : [])
    ]};
  } catch { return unknown(); }
}

async function listDrmCards() {
  const dir = await opendir('/sys/class/drm');
  const names = [];
  for await (const entry of dir) {
    if (names.length >= 256) throw Error('Inventory limit');
    names.push(entry.name);
  }
  return names;
}
async function readSysAttribute(file) {
  // Known sysfs attribute; intentionally do not use readFile with unbounded output.
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const info = await handle.stat();
    if (!info.isFile()) return null;
    const buf = Buffer.alloc(129);
    const {bytesRead} = await handle.read(buf,0,buf.length,0);
    if (bytesRead > 128) return null;
    return buf.subarray(0,bytesRead).toString('utf8').trim();
  } finally { if (handle) await handle.close().catch(()=>{}); }
}
export function parseAmdMemory(total, used) {
  if (typeof total !== 'string' || typeof used !== 'string' || !/^\d{1,16}$/.test(total) || !/^\d{1,16}$/.test(used)) return null;
  const t=Number(total), u=Number(used);
  if (!Number.isSafeInteger(t) || !Number.isSafeInteger(u) || t < 1048576 || u > t) return null;
  return {vendor:'AMD',totalMiB:Math.floor(t/1048576),freeMiB:Math.floor((t-u)/1048576)};
}
async function probeLinuxDisplay(deps = {}) {
  const canonical = deps.realpath ?? realpath, list = deps.listDrm ?? listDrmCards, read = deps.readSys ?? readSysAttribute;
  const devices = [], findings = [], seen = new Set(), seenVendors = new Set();
  let partial = false;
  try {
    const names = await list();
    if (!Array.isArray(names) || names.length > 256) throw Error('Inventory limit');
    const cards = names.filter(n => typeof n === 'string' && /^card[0-9]{1,3}$/.test(n));
    if (cards.length > 32) throw Error('Device limit');
    for (const card of cards) {
      try {
        // DRM device links are expected; canonical destinations must remain under kernel sysfs devices.
        const device = await canonical('/sys/class/drm/'+card+'/device');
        if (typeof device !== 'string' || device.length > 1024 || !device.startsWith('/sys/devices/') ||
            posix.normalize(device) !== device || device.includes('\\')) { partial=true; continue; }
        if (seen.has(device)) continue;
        seen.add(device);
        const attr = await read(device+'/vendor');
        const m = typeof attr === 'string' && /^0x([0-9a-f]{4})$/i.exec(attr);
        const vendor = m && VENDORS[m[1].toLowerCase()];
        if (!vendor) { partial=true; continue; }
        if (!seenVendors.has(vendor)) {
          seenVendors.add(vendor);
          findings.push(finding('GPU_DISPLAY_VENDOR','pass',`${vendor} DRM vendor evidence was found.`,
            'Presence only; not proof of driver health or usable compute acceleration.'));
        }
        if (vendor === 'AMD') {
          let mem = null;
          try { mem = parseAmdMemory(await read(device+'/mem_info_vram_total'),await read(device+'/mem_info_vram_used')); } catch {}
          if (mem) {
            devices.push(mem);
            findings.push(finding('GPU_AMD_VRAM','pass',`AMD VRAM snapshot: approximately ${mem.freeMiB} MiB free / ${mem.totalMiB} MiB total.`,
              'Free is estimated from total minus used driver counters; shared/visible memory and allocatable capacity may differ.'));
          } else {
            partial=true;
            findings.push(finding('GPU_AMD_VRAM','unknown','AMD VRAM accounting was unavailable or inconsistent.'));
          }
        }
        if (vendor === 'Intel') findings.push(finding('GPU_INTEL_MEMORY','unknown','Intel device presence was detected; dedicated/shared memory capacity was not measured.'));
      } catch { partial=true; }
    }
  } catch { partial=true; }
  if (!seenVendors.size || partial) findings.push(finding('GPU_DISPLAY_INVENTORY','unknown','Linux DRM display inventory was incomplete.',
    'Missing sysfs attributes or display devices do not prove that no accelerator exists.'));
  return {devices,findings};
}
async function probeWslDisplay(deps) {
  const lookup=deps.lstat ?? lstat;
  let present=false;
  try { present=(await lookup('/dev/dxg')).isCharacterDevice(); } catch {}
  return {devices:[],findings:[finding('GPU_WSL_BRIDGE',present?'pass':'unknown',
    present?'WSL GPU bridge device metadata was detected.':'WSL GPU bridge metadata was unavailable.',
    'No device handle was opened, Windows executable launched, host address queried, or GPU capability inferred. AMD/Intel memory requires separate Windows-side validation.')]};
}

/** Independent vendor sources, invoked only after explicit GPU opt-in. */
export async function probeGpu(deps = {}) {
  const platform=deps.platform ?? process.platform, kernel=deps.kernel ?? release();
  const nvidia=await (deps.nvidia ?? probeNvidiaGpu)(deps);
  const display=platform==='win32' ? await probeWindowsDisplay(deps) :
    isWsl(platform,kernel) ? await probeWslDisplay(deps) :
    platform==='linux' ? await probeLinuxDisplay(deps) :
    {devices:[],findings:[finding('GPU_DISPLAY_INVENTORY','unknown','Additional GPU inventory is unsupported on this platform.')]};
  return {devices:[...nvidia.devices.map(d=>({...d,vendor:'NVIDIA'})),...display.devices],
    findings:[...nvidia.findings,...display.findings]};
}
