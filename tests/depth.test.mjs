import { rangeByDepth } from '../src/physics/detection.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
// synthetic 3-row field: row0 detects out to 4 km; row1 detects 0-2 km and 6-8 km; row2 never
const nr = 10, nz = 3, dr = 1000, dz = 100;
const pd1 = new Float32Array(nr * nz).fill(0), pd2 = new Float32Array(nr * nz).fill(0);
for (let j = 0; j < 4; j++) pd1[0 * nr + j] = 1;
for (const j of [0, 1, 6, 7]) pd1[1 * nr + j] = 1;
const env = { bottomDepth: () => 1000 };
const D = rangeByDepth({ nr, nz, dr, dz }, pd1, pd2, env, 0.5);
ok('first range row0 = 4 km', D.first1[0] === 4000);
ok('first range row1 = 2 km, furthest 8 km', D.first1[1] === 2000 && D.far1[1] === 8000);
ok('no detection -> NaN', Number.isNaN(D.first1[2]) && Number.isNaN(D.far2[0]));
const shallow = { bottomDepth: () => 120 };
const D2 = rangeByDepth({ nr, nz, dr, dz }, pd1, pd2, shallow, 0.5);
ok('cells below seabed never count', Number.isNaN(D2.first1[1]));
console.log(fails ? fails + ' FAILED' : 'All depth tests passed'); process.exit(fails ? 1 : 0);
