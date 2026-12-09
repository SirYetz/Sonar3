// Seeded, reproducible random numbers (xoshiro128** seeded by splitmix32). No Math.random anywhere in simulation code.
function splitmix32(a) {
  return function () {
    a |= 0; a = (a + 0x9e3779b9) | 0;
    let t = a ^ (a >>> 16); t = Math.imul(t, 0x21f0aaad);
    t = t ^ (t >>> 15); t = Math.imul(t, 0x735a2d97);
    return ((t = t ^ (t >>> 15)) >>> 0);
  };
}
const rotl = (x, k) => (x << k) | (x >>> (32 - k));
export function hashSeed(str) { let h = 2166136261 >>> 0; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; }

export function makeRng(seed = 1) {
  const sm = splitmix32(typeof seed === 'string' ? hashSeed(seed) : seed >>> 0);
  let s0 = sm(), s1 = sm(), s2 = sm(), s3 = sm(), spare = null;
  if ((s0 | s1 | s2 | s3) === 0) s0 = 1;
  const u32 = () => {
    const r = Math.imul(rotl(Math.imul(s1, 5), 7), 9) >>> 0;
    const t = s1 << 9;
    s2 ^= s0; s3 ^= s1; s1 ^= s2; s0 ^= s3; s2 ^= t; s3 = rotl(s3, 11);
    return r;
  };
  const rng = {
    seed,
    u32,
    next: () => u32() / 4294967296,                                   // [0, 1)
    range: (a, b) => a + (b - a) * (u32() / 4294967296),
    int: n => Math.floor((u32() / 4294967296) * n),                   // 0..n-1
    pick: arr => arr[Math.floor((u32() / 4294967296) * arr.length)],
    normal: (mean = 0, sd = 1) => {                                   // Box-Muller, caches the spare value
      if (spare !== null) { const v = spare; spare = null; return mean + sd * v; }
      let u = 0; while (u === 0) u = u32() / 4294967296;
      const v = u32() / 4294967296, m = Math.sqrt(-2 * Math.log(u)), a = 2 * Math.PI * v;
      spare = m * Math.sin(a); return mean + sd * m * Math.cos(a);
    },
    // Independent child stream, deterministic in (parent seed, label). Use one per entity/sensor so adding an entity does not reshuffle the others.
    fork: label => makeRng((hashSeed(String(label)) ^ Math.imul(typeof seed === 'string' ? hashSeed(seed) : seed >>> 0, 0x9e3779b1)) >>> 0),
  };
  return rng;
}
