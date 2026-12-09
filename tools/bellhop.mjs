// Bridge to the Bellhop reference model (bellhopcuda C++ port, CPU, 2-D). DEV/VALIDATION ONLY - never bundled into the app.
// Exports: writeBellhopCase(), runBellhop(), readShd(), bellhopTL().
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
import { BOTTOM_TYPES, surfaceLossDB } from '../src/physics/boundary.js';

export const BELLHOP_BIN = process.env.BELLHOP_BIN || '/home/claude/bellhop-ref/bellhopcuda/bin/bellhopcxx2d';
const f = (x, d = 4) => (+x).toFixed(d);

/**
 * Write <dir>/<name>.env (+ .bty when the bottom is not flat) from a Sonar TDA environment.
 * opts: { env, fHz, zs, rdepths:[m], rmax(m), nr, runType:'I'|'C'|'S', beam:'G'|'B'|'g', nRays, angleDeg, absorption:true, bottom:'tda'|'absorber', surface:'vacuum', title }
 * Units to Bellhop: depth m, range km, density g/cm3, absorption dB/wavelength (TOP option 'W').
 */
export function writeBellhopCase(dir, name, o) {
  const { env, fHz, zs, rdepths, rmax, nr = 1001, runType = 'I', beam = 'G', nRays = 0, angleDeg = 80, absorption = true } = o;
  const D = env.bottomDepth(0), flat = Math.abs(env.bottomDepth(rmax) - D) < 1e-6 && !env.bathyParams || env.bathyParams.type === 'flat';
  const Dmax = env.maxDepth, nz = Math.round(Dmax / 5) + 1, tmp = {};
  const bt = BOTTOM_TYPES[env.bathyParams.bottomType] || BOTTOM_TYPES.fineSand;
  const lines = [];
  const rdOn = !!(env.rangeDep && o.rangeDep !== false);   // front/eddy -> 'Q' quad SSP file (range-linear)
  lines.push(`'${o.title || name}'`, `${f(fHz, 3)}`, '1', `'${rdOn ? 'Q' : 'S'}${o.surfaceTRC ? 'F' : 'V'}W'`);
  lines.push(`${nz}  0.0  ${f(Dmax, 2)}`);
  for (let i = 0; i < nz; i++) {
    const z = Math.min(Dmax, i * 5); env.sample(0, z, tmp);
    const aDBm = absorption ? env.alphaAt(z, 0) / 1000 : 0;             // dB/m
    lines.push(`${f(z, 2)} ${f(tmp.c, 3)} 0.0 1.0 ${f(aDBm * tmp.c / fHz, 8)} 0.0 /`);
  }
  if (rdOn) {   // NOTE: absorption stays the range-0 profile in Bellhop (small difference at <=few kHz)
    const nrs = 81, rs = Array.from({ length: nrs }, (_, i) => i * rmax * 1.05 / (nrs - 1)), q = [String(nrs), rs.map(r => f(r / 1000, 4)).join(' ')];
    for (let i = 0; i < nz; i++) { const z = Math.min(Dmax, i * 5); q.push(rs.map(r => { env.sample(r, z, tmp); return f(tmp.c, 3); }).join(' ')); }
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name + '.ssp'), q.join('\n') + '\n');
  }
  env.sample(0, Dmax, tmp);
  const cb = env.bathyParams.bottomSoundSpeed > 0 ? env.bathyParams.bottomSoundSpeed : tmp.c * bt.cRatio;
  if (o.bottom === 'absorber') lines.push(`'A' 0.0`, `${f(Dmax, 2)} ${f(cb, 2)} 0.0 ${f(bt.rho / 1000, 3)} 20.0 0.0 /`);
  else lines.push(flat ? `'A' 0.0` : `'A~' 0.0`, `${f(Dmax, 2)} ${f(cb, 2)} 0.0 ${f(bt.rho / 1000, 3)} ${f(bt.attDBperLambda, 3)} 0.0 /`);
  lines.push('1', `${f(zs, 3)} /`);
  lines.push(`${rdepths.length}`, rdepths.map(z => f(z, 3)).join(' ') + ' /');
  lines.push(`${nr}`, `0.0 ${f(rmax / 1000, 5)} /`);
  lines.push(`'${runType}${beam}'`, `${nRays}`, `${f(-angleDeg, 2)} ${f(angleDeg, 2)} /`);
  lines.push(`${f(o.step || 0, 2)} ${f(Dmax + 50, 2)} ${f(rmax / 1000 * 1.02, 4)}`);
  fs.mkdirSync(dir, { recursive: true });
  if (o.surfaceTRC) {   // top reflection coefficient file: theta = grazing angle (deg), |R|, phase (deg). o.surfaceTRC = array of [theta, |R|, phase] or {windMS}
    const tab = Array.isArray(o.surfaceTRC) ? o.surfaceTRC : Array.from({ length: 91 }, (_, i) => [i, 10 ** (-surfaceLossDB(i * Math.PI / 180, fHz, o.surfaceTRC.windMS, 1500) / 20), 180]);
    fs.writeFileSync(path.join(dir, name + '.trc'), `${tab.length}\n` + tab.map(t => t.map(v => (+v).toFixed(6)).join(' ')).join('\n') + '\n');
  }
  fs.writeFileSync(path.join(dir, name + '.env'), lines.join('\n') + '\n');
  if (!flat && o.bottom !== 'absorber') {
    const n = Math.ceil(rmax / 100) + 2, b = [`'L'`, `${n}`];
    for (let i = 0; i < n; i++) { const r = Math.min(i * 100, rmax * 1.02); b.push(`${f(r / 1000, 4)} ${f(env.bottomDepth(r), 3)}`); }
    fs.writeFileSync(path.join(dir, name + '.bty'), b.join('\n') + '\n');
  }
  return path.join(dir, name);
}

export function runBellhop(root, { timeoutMs = 600000 } = {}) {
  const t0 = Date.now();
  const out = execFileSync(BELLHOP_BIN, [root], { cwd: path.dirname(root), timeout: timeoutMs, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return { seconds: (Date.now() - t0) / 1000, log: out };
}

/** Read a Bellhop .shd (Fortran direct access, single theta). Returns { freq, sd[], rd[], rr[] (m), p[isd][ird][ir] = [re,im] as Float32Array pairs }. */
export function readShd(file) {
  const b = fs.readFileSync(file), dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const lrec = dv.getInt32(0, true) * 4;                       // record length in bytes
  const R = k => k * lrec;
  const [nfreq, ntheta, nsx, nsy, nsd, nrd, nrr] = [0, 1, 2, 3, 4, 5, 6].map(i => dv.getInt32(R(2) + 4 * i, true));
  const rd64 = (off, n) => Array.from({ length: n }, (_, i) => dv.getFloat64(off + 8 * i, true));
  const rd32 = (off, n) => Array.from({ length: n }, (_, i) => dv.getFloat32(off + 4 * i, true));
  const freq = rd64(R(3), nfreq)[0];  // rec 3 freq, 4 theta, 5 sx/sy
  const sd = rd32(R(7), nsd), rdp = rd32(R(8), nrd), rr = rd64(R(9), nrr);   // verified against MunkB_Coh.shd: rec2 ints, 3 freq, 7 Sz, 8 Rz, 9 Rr (m), data from rec 10
  const p = [];
  for (let s = 0; s < nsd; s++) { p.push([]); for (let z = 0; z < nrd; z++) {
    const rec = 10 + s * nrd + z, a = new Float32Array(2 * nrr);
    for (let i = 0; i < 2 * nrr; i++) a[i] = dv.getFloat32(R(rec) + 4 * i, true);
    p[s].push(a);
  } }
  return { lrec, nfreq, ntheta, nsd, nrd, nrr, freq, sd, rd: rdp, rr, p };
}

/** TL (dB) = -20 log10|p| for one source depth: returns { rd, rr, TL[ird][ir] } with rr in metres. */
export function bellhopTL(file, isd = 0) {
  const s = readShd(file), TL = s.p[isd].map(a => { const t = new Float32Array(s.nrr); for (let i = 0; i < s.nrr; i++) t[i] = -20 * Math.log10(Math.max(Math.hypot(a[2 * i], a[2 * i + 1]), 1e-30)); return t; });
  return { freq: s.freq, rd: s.rd, rr: s.rr, TL, raw: s };
}
