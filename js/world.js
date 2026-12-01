// The map: a compressed Strait of Dover. England (Kent) to the north (-z), France (Pas-de-Calais)
// to the south (+z), the Channel between. Heights, land-use masks, airfields, towns and targets
// are all generated deterministically here. Pure JS (runs in Node for headless tests).
import { fbm, vnoise, mulberry32, clamp, smoothstep, lerp } from './math.js';
import { PRISON_SITE, districtBalloons, districtBreaches, districtBuildings, placePrisonDistrict, railPatrol } from './prison-district.js';

export const HM_N = 1024;            // heightmap samples per side
export const HM_CELL = 48;           // metres between samples
export const HM_X0 = -(HM_N - 1) * HM_CELL / 2;
export const MAP_HALF = 22000;       // playable area half-size (soft boundary)

export const TEAM = { RAF: 0, LW: 1 };

// ---------------------------------------------------------------- coastlines (depend on x only)
const noiseRow = (x, f, seed) => fbm(x * f + seed, seed * 0.37, 4) * 2 - 1;
export function coastN(x) { return -3300 + 900 * noiseRow(x, 1 / 9000, 11.3) + 260 * noiseRow(x, 1 / 1700, 3.7); }
export function coastS(x) { return 3100 + 800 * noiseRow(x, 1 / 8500, 27.1) + 220 * noiseRow(x, 1 / 1900, 8.9); }
// the White Cliffs: Folkestone Warren to Dover, broken by Dover harbour, and on to South Foreland
const cliffN = (x) => smoothstep(-2600, -1200, x) * (1 - smoothstep(10500, 12000, x)) * (1 - 0.9 * Math.exp(-(((x - 6200) / 450) ** 2)));
const cliffS = (x) => smoothstep(-6000, -3500, x) * (1 - smoothstep(2500, 5000, x));

// ---------------------------------------------------------------- airfields
// u = along the runway (take-off direction), v = right of it.
function makeField(team, name, x, z, hdg, elev) {
  const ux = Math.sin(hdg), uz = -Math.cos(hdg);
  return { team, name, x, z, hdg, elev, ux, uz, vx: Math.cos(hdg), vz: Math.sin(hdg), rwyLen: 1500, rwyW: 46 };
}
export const FIELDS = [
  makeField(TEAM.RAF, 'RAF HAWKINGE', -1800, -9200, 195 * Math.PI / 180, 62),
  makeField(TEAM.LW, 'JG 26 AUDEMBERT', 2600, 9000, 12 * Math.PI / 180, 38),
];
export function fieldToWorld(f, u, v) { return [f.x + f.ux * u + f.vx * v, f.z + f.uz * u + f.vz * v]; }
export function worldToField(f, x, z) { const dx = x - f.x, dz = z - f.z; return [dx * f.ux + dz * f.uz, dx * f.vx + dz * f.vz]; }

// ---------------------------------------------------------------- towns
const TOWNS = [
  // England
  { name: 'FOLKESTONE', x: -6500, z: -3900, r: 900, n: 260, side: 0, church: 2 },
  { name: 'DOVER', x: 6200, z: -3800, r: 1000, n: 300, side: 0, church: 2 },
  { name: 'HYTHE', x: -12500, z: -3500, r: 600, n: 120, side: 0, church: 1 },
  { name: 'CANTERBURY', x: 1500, z: -17500, r: 1300, n: 380, side: 0, church: 3 },
  { name: 'ELHAM', x: -5500, z: -12000, r: 350, n: 45, side: 0, church: 1 },
  { name: 'LYMINGE', x: -9000, z: -9000, r: 350, n: 50, side: 0, church: 1 },
  { name: 'BARHAM', x: 3500, z: -12500, r: 300, n: 40, side: 0, church: 1 },
  { name: 'WOOTTON', x: 6500, z: -9000, r: 280, n: 35, side: 0, church: 1 },
  { name: 'ASHFORD', x: -16500, z: -11000, r: 900, n: 240, side: 0, church: 2 },
  { name: 'DEAL', x: 13500, z: -7000, r: 700, n: 160, side: 0, church: 1 },
  // France
  { name: 'CALAIS', x: 11000, z: 4400, r: 1300, n: 420, side: 1, church: 3 },
  { name: 'BOULOGNE', x: -11000, z: 4600, r: 1200, n: 380, side: 1, church: 3 },
  { name: 'WISSANT', x: -1500, z: 3900, r: 400, n: 70, side: 1, church: 1 },
  { name: 'MARQUISE', x: -5000, z: 9500, r: 500, n: 90, side: 1, church: 1 },
  { name: 'GUINES', x: 8500, z: 10500, r: 500, n: 90, side: 1, church: 1 },
  { name: 'LICQUES', x: 3500, z: 15000, r: 350, n: 50, side: 1, church: 1 },
  { name: 'DESVRES', x: -9000, z: 15000, r: 500, n: 90, side: 1, church: 1 },
  { name: 'ARDRES', x: 13500, z: 12500, r: 450, n: 80, side: 1, church: 1 },
  { name: 'AUDRESSELLES', x: -7500, z: 5000, r: 300, n: 40, side: 1, church: 1 },
  { name: 'HERMELINGHEN', x: 400, z: 13500, r: 280, n: 35, side: 1, church: 1 },
];

// ---------------------------------------------------------------- terrain generation
function fieldMask(x, z, fields) {
  let m = 0, e = 0;
  for (const f of fields) {
    const [u, v] = worldToField(f, x, z);
    const d = Math.max(Math.abs(u) - 1150, Math.abs(v) - 650, 0);
    const k = 1 - smoothstep(0, 700, d);
    if (k > m) { m = k; e = f.elev; }
  }
  return [m, e];
}

// Compressed navigable fjord: broad mouth, a gentle dogleg and steep rock walls.
export const fjordCentre = x => 800 + 400 * Math.sin(x / 1900);
export const fjordWidth = x => 760 + 1050 * (1 - smoothstep(-6500, -2800, x));

export class World {
  constructor({ scenario = 'channel' } = {}) {
    this.scenario = scenario;
    const raid = scenario === 'factory' || scenario === 'convoy';
    const prison = scenario === 'prison' ? PRISON_SITE : null;
    this.fields = raid ? [makeField(TEAM.RAF, 'RAF HAWKINGE', -1800, -9200, Math.PI, 62),
      makeField(TEAM.LW, 'OCCUPIED DUTCH AIRFIELD', 12000, 16000, 0, 18)] : FIELDS.map((f) => ({ ...f }));
    this.towns = raid ? [...TOWNS.filter((t) => t.side === 0),
      { name: 'EINDHOVEN', x: 500, z: 12300, r: 1000, n: 320, side: 1, church: 2 },
      { name: 'DUTCH FARMLAND', x: -4500, z: 6500, r: 500, n: 75, side: 1, church: 1 }] : TOWNS;
    if (scenario === 'fjord') {
      this.fields = [makeField(TEAM.RAF, 'COASTAL COMMAND RECOVERY', -14000, -8000, Math.PI, 62),
        makeField(TEAM.LW, 'JG 5 HILLTOP STRIP', 12000, 12000, 0, 300)];
      this.towns = [{name:'FJORD HAMLET',x:2200,z:2600,r:350,n:35,side:1,church:0}];
    }
    const t0 = Date.now();
    const N = HM_N;
    this.N = N; this.cell = HM_CELL; this.x0 = HM_X0;
    this.h = new Float32Array(N * N);
    this.mat = new Uint8Array(N * N * 4);     // r forest, g town, b airfield, a chalk
    this.nrm = new Uint8Array(N * N * 4);
    const cN = new Float32Array(N), cS = new Float32Array(N), clN = new Float32Array(N), clS = new Float32Array(N);
    for (let i = 0; i < N; i++) { const x = HM_X0 + i * HM_CELL; cN[i] = coastN(x); cS[i] = coastS(x); clN[i] = cliffN(x); clS[i] = raid ? 0 : cliffS(x); }
    const townMaskAt = (x, z) => {
      let m = 0;
      for (const t of this.towns) { const d2 = ((x - t.x) ** 2 + (z - t.z) ** 2) / (t.r * t.r); if (d2 < 2.5) m = Math.max(m, Math.exp(-d2 * 1.6)); }
      return m;
    };
    for (let j = 0; j < N; j++) {
      const z = HM_X0 + j * HM_CELL;
      for (let i = 0; i < N; i++) {
        const x = HM_X0 + i * HM_CELL;
        const north = z < (cN[i] + cS[i]) / 2;
        const d = north ? cN[i] - z : z - cS[i];        // distance inland (negative = at sea)
        const cliff = north ? clN[i] : clS[i];
        // rolling downland: England higher and hillier
        const hn = fbm(x / 5200, z / 5200, 5);
        let land = north
          ? 50 + (hn - 0.42) * 260 + 70 * Math.exp(-(((z + 6200 + 900 * Math.sin(x / 4300)) / 1700) ** 2))
          : 32 + (hn - 0.45) * 170 + 45 * Math.exp(-(((z - 7000 - 700 * Math.sin(x / 3900 + 1)) / 2200) ** 2));
        land += (fbm(x / 900, z / 900, 3) - 0.5) * 18;
        land = Math.max(land, 6);
        if (raid && !north) land = 12 + (hn - 0.4) * 16;
        if (cliff > 0) land = Math.max(land, lerp(land, 78 + 40 * vnoise(x / 1500, 7.7), cliff));
        let h;
        if (d < 0) {
          h = -2.5 - 38 * smoothstep(0, 2200, -d) - 4 * vnoise(x / 700, z / 700);
          if (cliff > 0.3) h = Math.min(h, -1.5 - 10 * smoothstep(0, 120, -d));
        } else {
          const L = lerp(650, 30, cliff);
          const s = Math.pow(smoothstep(0, L, d), cliff > 0.5 ? 0.35 : 0.8);
          h = 1.2 + (land - 1.2) * s;
          if (d < 60 && cliff < 0.4) h = Math.min(h, 1.2 + d * 0.03);   // beaches
        }
        // Broad, flat Dutch polders, crossed by drainage canals. Geography is compressed for the film.
        if (raid && !north && d > 900) {
          const canal = Math.min(Math.abs(z - 6200), Math.abs(z - 8800), Math.abs(x + 4200));
          h = lerp(-3, h, smoothstep(18, 65, canal));
          if (Math.abs(x + 1800) < 380 && Math.abs(z - 11500) < 420) h = 16;
        }
        if (scenario === 'fjord') {
          const bank = Math.abs(z - fjordCentre(x)) - fjordWidth(x);
          const shore = smoothstep(0, 1700, bank);
          h = x < -8500 ? -45 : bank < 0 ? -35 : 2 + shore * (640 + hn * 560);
          // The head closes beyond the anchorage; the western mouth stays open.
          h = Math.max(h, smoothstep(4300, 6500, x) * (650 + hn * 300) - 35);
          if (bank < 0 && x < 4300) h = -35;
          h = Math.max(h, 62 - 110 * smoothstep(1400, 3000, Math.hypot(x + 14000, z + 8000)));
        }
        const districtDistance = prison ? Math.max(Math.abs(x - prison.x), Math.abs(z - prison.z)) : Infinity;
        if (districtDistance < 1690) h = lerp(prison.y, h, smoothstep(1110, 1690, districtDistance));
        const [fm, fe] = fieldMask(x, z, this.fields);
        if (fm > 0 && h > 0) h = lerp(h, fe, fm);
        const k = j * N + i;
        this.h[k] = h;
        // land use
        const tm = townMaskAt(x, z), district = 1 - smoothstep(770, 1080, districtDistance);
        const forestN = fbm(x / 2600 + 50, z / 2600 - 20, 4);
        const forest = smoothstep(0.6, 0.66, forestN) * (h > 4 ? 1 : 0) * (1 - fm) * (1 - smoothstep(0.15, 0.4, tm)) * (1 - district);
        this.mat[k * 4] = Math.round(forest * 255);
        this.mat[k * 4 + 1] = Math.round(Math.max(tm, district * .24) * 255 * (h > 1 ? 1 : 0));
        this.mat[k * 4 + 2] = Math.round(fm * 255);
        this.mat[k * 4 + 3] = Math.round((scenario === 'fjord' ? .7 : cliff) * 255 * (h > 0 ? 1 : 0) * (1 - smoothstep(30, 160, d)));
      }
    }
    // normals
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const hl = this.h[j * N + Math.max(0, i - 1)], hr = this.h[j * N + Math.min(N - 1, i + 1)];
        const hd = this.h[Math.max(0, j - 1) * N + i], hu = this.h[Math.min(N - 1, j + 1) * N + i];
        let nx = (hl - hr), ny = 2 * HM_CELL, nz = (hd - hu);
        const l = Math.hypot(nx, ny, nz);
        const k = (j * N + i) * 4;
        this.nrm[k] = Math.round((nx / l * 0.5 + 0.5) * 255);
        this.nrm[k + 1] = Math.round((ny / l * 0.5 + 0.5) * 255);
        this.nrm[k + 2] = Math.round((nz / l * 0.5 + 0.5) * 255);
        this.nrm[k + 3] = 255;
      }
    }
    this.genTime = Date.now() - t0;
    this.placeObjects();
  }

  // bilinear terrain height (sea floor is negative; water surface is y = 0)
  heightAt(x, z) {
    const N = this.N;
    let fx = (x - HM_X0) / HM_CELL, fz = (z - HM_X0) / HM_CELL;
    fx = fx < 0 ? 0 : fx > N - 1.001 ? N - 1.001 : fx;
    fz = fz < 0 ? 0 : fz > N - 1.001 ? N - 1.001 : fz;
    const i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j, k = j * N + i, h = this.h;
    const a = h[k], b = h[k + 1], c = h[k + N], d = h[k + N + 1];
    return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
  }
  // surface the aircraft can hit: max(terrain, water)
  groundAt(x, z) { const h = this.heightAt(x, z); return h > 0 ? h : 0; }
  matAt(x, z, ch) {
    const i = clamp(Math.round((x - HM_X0) / HM_CELL), 0, this.N - 1), j = clamp(Math.round((z - HM_X0) / HM_CELL), 0, this.N - 1);
    return this.mat[(j * this.N + i) * 4 + ch] / 255;
  }
  slopeAt(x, z) {
    const i = clamp(Math.round((x - HM_X0) / HM_CELL), 0, this.N - 1), j = clamp(Math.round((z - HM_X0) / HM_CELL), 0, this.N - 1);
    return this.nrm[(j * this.N + i) * 4 + 1] / 127.5 - 1;
  }

  // -------------------------------------------------------------- static objects + targets
  placeObjects() {
    const rnd = mulberry32(1940);
    // scenery instances by mesh key: arrays of [x, y, z, yaw, scale]
    const S = this.scenery = {};
    const add = (key, x, z, yaw = 0, scale = 1, y) => {
      (S[key] || (S[key] = [])).push([x, y ?? this.heightAt(x, z), z, yaw, scale]);
    };
    this.add = add;
    const nearField = (x, z, m = 0) => this.fields.some((f) => { const [u, v] = worldToField(f, x, z); return Math.abs(u) < 1250 + m && Math.abs(v) < 760 + m; });
    const nearPrison = (x, z) => this.scenario === 'prison' && Math.max(Math.abs(x - PRISON_SITE.x), Math.abs(z - PRISON_SITE.z)) < 1060;
    // houses
    const nearFactory = (x, z) => (this.scenario === 'factory' && Math.abs(x + 1800) < 430 && Math.abs(z - 11500) < 470) || (!['channel', 'factory', 'convoy'].includes(this.scenario) && Math.abs(x + 7000) < 450 && Math.abs(z - 11000) < 500);
    for (const t of this.towns) {
      let placed = 0, tries = 0;
      // a few streets: houses line up along random directions through the centre
      const streets = [];
      for (let s = 0; s < 3 + (t.n > 200 ? 4 : 0); s++) streets.push(rnd() * Math.PI);
      while (placed < t.n && tries < t.n * 8) {
        tries++;
        const st = streets[(rnd() * streets.length) | 0];
        const along = (rnd() * 2 - 1) * t.r * 1.2, off = (rnd() < 0.5 ? -1 : 1) * (14 + rnd() * 10) + (rnd() - 0.5) * t.r * 0.6 * rnd();
        const x = t.x + Math.cos(st) * along - Math.sin(st) * off, z = t.z + Math.sin(st) * along + Math.cos(st) * off;
        const h = this.heightAt(x, z);
        if (h < 2 || this.slopeAt(x, z) < 0.93 || nearField(x, z, 100) || nearFactory(x, z) || nearPrison(x, z)) continue;
        const r = rnd();
        add(r < 0.45 ? 'house1' : r < 0.8 ? 'house2' : 'house3', x, z, -st + (rnd() < 0.5 ? 0 : Math.PI), 0.85 + rnd() * 0.35);
        placed++;
      }
      for (let c = 0; c < t.church; c++) {
        const x = t.x + (rnd() - 0.5) * t.r * 0.4, z = t.z + (rnd() - 0.5) * t.r * 0.4;
        if (this.heightAt(x, z) > 2) add('church', x, z, rnd() * 6.28, 1);
      }
      if (t.side === 1 && rnd() < 0.8) {
        const a = rnd() * 6.28, x = t.x + Math.cos(a) * t.r * 1.3, z = t.z + Math.sin(a) * t.r * 1.3;
        if (this.heightAt(x, z) > 3) add('windmill', x, z, rnd() * 6.28, 1);
      }
    }
    // isolated farms and windmills
    for (let k = 0; k < 420; k++) {
      const x = (rnd() * 2 - 1) * 21000, z = (rnd() * 2 - 1) * 21000;
      const h = this.heightAt(x, z);
      if (h < 3 || this.slopeAt(x, z) < 0.95 || nearField(x, z, 200) || nearFactory(x, z) || nearPrison(x, z) || this.matAt(x, z, 0) > 0.3) continue;
      const yaw = rnd() * 6.28;
      add(rnd() < 0.5 ? 'house1' : 'house2', x, z, yaw, 1);
      if (rnd() < 0.6) add('house3', x + Math.cos(yaw) * 22, z + Math.sin(yaw) * 22, yaw + 1.57, 0.8);
      if (z > 0 && rnd() < 0.15) add('windmill', x + 60, z - 40, rnd() * 6.28, 1);
    }
    // trees: forests (dense) + scattered hedgerow trees, kept in 2 km chunks for streaming
    const trees = [];
    for (let z = -21000; z < 21000; z += 62) {
      for (let x = -21000; x < 21000; x += 62) {
        const jx = x + (rnd() - 0.5) * 56, jz = z + (rnd() - 0.5) * 56;
        const f = this.matAt(jx, jz, 0);
        const p = f > 0.5 ? 0.8 : 0.008;
        if (rnd() > p) continue;
        const h = this.heightAt(jx, jz);
        if (h < 3 || nearField(jx, jz) || nearFactory(jx, jz) || nearPrison(jx, jz) || this.matAt(jx, jz, 1) > 0.25 || this.slopeAt(jx, jz) < 0.8) continue;
        trees.push([jx, h, jz, rnd() * 6.28, 0.75 + rnd() * 0.6, rnd() < (z < 0 ? 0.35 : 0.55) ? 1 : 0]);
      }
    }
    this.trees = trees;
    // coastal landmarks
    if(this.scenario !== 'fjord') {
    add('lighthouse', 4300, coastN(4300) - 120, 0, 1);
    add('lighthouse', -500, coastS(-500) + 90, 0, 1);
    // Chain Home radar station (four tall masts) on the English cliffs
    for (let k = 0; k < 4; k++) add('radarMast', 9000 + k * 160, coastN(9000) - 700 - (k % 2) * 90, 0, 1);
    }
    this.masts = (S.radarMast || []).map((m) => ({ x: m[0], z: m[2], y: m[1], h: 100, r: 9 }));
    if (this.scenario === 'prison') this.prisonObstacles = placePrisonDistrict(this);

    // ---------------------------------------------------------- airfields
    this.targets = [];
    for (const f of this.fields) this.buildField(f, rnd, true);
    if (this.scenario === 'factory') this.buildFactory(true);
    else if (this.scenario !== 'channel') this.buildOperation();
  }
  // fresh airfield targets for a new battle (the decorative scenery stays)
  resetTargets() {
    const rnd = mulberry32(1941);
    this.targets = [];
    for (const f of this.fields) this.buildField(f, rnd, false);
    if (this.scenario === 'factory') this.buildFactory(false);
    else if (this.scenario !== 'channel') this.buildOperation();
  }

  buildOperation() {
    if (this.scenario === 'prison') {
      const { w, d, h } = districtBuildings.prisonBreach;
      const halls = districtBreaches.map(({ name, dx, dz }) => ({ name, kind: 'prisonBreach',
        x: PRISON_SITE.x + dx, y: PRISON_SITE.y, z: PRISON_SITE.z + dz,
        h, halfWidth: w / 2, halfDepth: d / 2, alive: true, agl: 85 }));
      const trainX = PRISON_SITE.x + railPatrol.track, trainZ = PRISON_SITE.z + railPatrol.start;
      const train = railPatrol.cars.map(({ kind, offset, width, length, height, hp }) => ({ kind, offset,
        x: trainX, y: PRISON_SITE.y, z: trainZ + offset, halfWidth: width / 2, halfDepth: length / 2,
        h: height, r: length / 2, yaw: 0, hp, maxHp: hp, alive: true, wreckSolid: true, railCar: true, team: TEAM.LW }));
      const guns = railPatrol.cars.flatMap(({ gun }, i) => {
        if (!gun) return [];
        const heavy = gun === 'flak', wagon = train[i], hp = heavy ? 45 : 30;
        return [{ kind: gun, name: heavy ? 'RAIL FLAK' : 'RAIL AA', wagon,
          x: wagon.x, y: wagon.y + wagon.h, z: wagon.z, r: 2, h: 3.2, halfWidth: 1.7, halfDepth: 2.1,
          hp, maxHp: hp, alive: true, team: TEAM.LW, yaw: 0, raidGun: true, heavy,
          range: heavy ? 2650 : 1600, minAlt: heavy ? 104 : 10, burstFloor: PRISON_SITE.y + 90,
          reaction: heavy ? 1.9 : 1.6, reload: 4.1, shotGap: .28, burstLength: 5, burstPause: 2.8,
          damageScale: heavy ? .38 : .28, aimError: heavy ? 1.55 : 2.1, playerPriority: heavy ? 1 : .77,
          aimYaw: 0, aimPitch: .4, cool: .3 }];
      });
      const balloons = districtBalloons.map(([x, z, height]) => ({ x: PRISON_SITE.x + x, z: PRISON_SITE.z + z,
        anchorY: PRISON_SITE.y, y: PRISON_SITE.y + height }));
      this.targets.push(...train, ...guns);
      this.operationTarget = { name: 'PRISON COMPOUND', ...PRISON_SITE, halls, guns, train, balloons,
        protected: this.prisonObstacles.filter(t => t.protectedName), obstacles: [...this.prisonObstacles, ...halls, ...train, ...guns] };
      return;
    }
    const fjord = this.scenario === 'fjord', convoy = this.scenario === 'convoy', norway = this.scenario === 'norway' || fjord, precision = this.scenario === 'precision';
    const f = this.operationTarget = { name: fjord ? 'Z33 — DESTROYER ANCHORAGE' : convoy ? 'MERCHANT CONVOY' : norway ? 'COASTAL SHIPPING' : precision ? 'HEADQUARTERS' : 'SUPPLY DEPOT',
      x: (convoy || norway) ? -1500 : -7000, z: (convoy || norway) ? 800 : 11000, y: 0, halls: [], guns: [], protected: [] };
    if(fjord) { f.x=1800; f.z=fjordCentre(f.x); }
    f.y = this.groundAt(f.x, f.z);
    const add = (kind, x, z, r, h, hp, extra = {}) => {
      const t = { kind, operationTarget: true, team: TEAM.LW, field: this.fields[1], x, z, y: this.groundAt(x,z),
        yaw: 0, r, h, hp, maxHp: hp, alive: true, ...extra };
      this.targets.push(t); return t;
    };
    if (fjord) {
      f.halls.push(add('ship',f.x,f.z,64,17,460,{y:0,yaw:0,speed:0,length:128,beam:12,escort:true,destroyer:true,primary:true,sink:0}));
      for(const [dx,dz] of [[-550,-350],[650,200]]) f.halls.push(add('ship',f.x+dx,f.z+dz,35,14,220,
        {y:0,yaw:0,speed:0,length:65,beam:10,escort:true,sink:0}));
    } else if (norway) {
      // Six merchants in two columns, a destroyer on the exposed flank, and a U-boat.
      for(let i=0;i<6;i++) f.halls.push(add('ship',f.x+(i%3)*650,f.z-Math.floor(i/3)*650,55,14,220,
        {y:0,yaw:-Math.PI/2,speed:4.5,length:105,beam:15,escort:false,sink:0}));
      f.halls.push(add('ship',f.x+650,f.z+700,64,17,460,
        {y:0,yaw:-Math.PI/2,speed:4.5,length:128,beam:12,escort:true,destroyer:true,sink:0}));
      f.halls.push(add('ship',f.x+1800,f.z+450,35,12,160,
        {y:0,yaw:-Math.PI/2,speed:4.5,length:65,beam:8,escort:true,submarine:true,sink:0}));
    } else if (convoy) {
      for (let i=0;i<3;i++) f.halls.push(add('ship', f.x + i*650, f.z + (i===2?450:0), i===2?35:55, 14, i===2?160:220,
        { y: 0, yaw: -Math.PI/2, speed: 4.5, length: i===2?65:105, beam: i===2?10:15, escort: i===2, sink: 0 }));
    } else {
      for (let i=0;i<(precision?1:3);i++) f.halls.push(add('objective', f.x+i*110, f.z, precision?18:45, precision?13:20, precision?65:110));
      if (precision) for (let i=0;i<3;i++) f.protected.push(add('housing', f.x+100, f.z-85+i*85, 21, 13, 40, { team: TEAM.RAF }));
    }
    f.obstacles=[...f.halls,...f.protected];
    if(norway) {
      for(const vessel of f.halls) {
        // Mount coordinates follow the ship's heading, rather than sharing its centre.
        const mounts=vessel.destroyer?[[0,-35,10,false],[0,31,10,false],[-3,-8,13,true],[3,12,13,true]]:
          [[0,vessel.submarine?5:25,vessel.submarine?7:10,false]];
        for(const [mountX,mountZ,mountY,heavy] of mounts) {
          const sin=Math.sin(vessel.yaw),cos=Math.cos(vessel.yaw);
          f.guns.push(add(heavy?'flak':'lightAA',vessel.x+cos*mountX+sin*mountZ,vessel.z-sin*mountX+cos*mountZ,4,2.5,heavy?42:24,
            {y:mountY,vessel,mountX,mountZ,mountY,raidGun:true,heavy,range:heavy?3600:1800,minAlt:heavy?90:3,
              reaction:1.4,reload:4,shotGap:.4,burstLength:4,burstPause:2.8,damageScale:.5,aimError:1.4,
              aimYaw:0,aimPitch:.4,cool:f.guns.length*.17}));
        }
      }
      if(fjord) for(const [x,side,heavy,barrage] of [
        [-3900,-1,false,false],[-3200,1,true,true],[-2100,1,false,false],[-1500,-1,true,true],
        [-900,-1,false,false],[1000,1,false,false],[2500,-1,true,false]]) {
        const z=fjordCentre(x)+side*(fjordWidth(x)+120);
        f.guns.push(add(heavy?'flak':'lightAA',x,z,4,2.5,heavy?42:24,
          {raidGun:true,heavy,barrage,burstFloor:barrage?140:0,range:heavy?3400:2300,minAlt:barrage?0:heavy?100:3,reaction:1.6,reload:barrage?2.5:4,
           shotGap:.45,burstLength:3,burstPause:3.2,damageScale:.45,aimError:1.6,aimYaw:0,aimPitch:.4,cool:1}));
      }
      if(fjord) for(const gun of f.guns) if(!gun.heavy) {
        // Denser tracer bursts, with less damage per round and a wider pattern.
        gun.shotGap=.2;gun.burstLength=6;gun.burstPause=2.6;
        gun.damageScale=.27;gun.aimError=1.9;
      }
      return;
    }
    const positions = (convoy || norway) ? [[0,0,false],[650,0,false],[1300,450,true]] : [[-350,-600,false],[350,400,false],[-850,800,true],[850,-600,true]];
    positions.forEach(([dx,dz,heavy],i) => {
      const gun=add(heavy?'flak':'lightAA',f.x+dx,f.z+dz,4,2.5,heavy?42:24,
        { raidGun:true, heavy, range:heavy?3400:1800, minAlt:heavy?70:3, reaction:1.3, reload:3.2,
          shotGap:.35, burstLength:4, burstPause:2.4, damageScale:.65, aimError:1.3, aimYaw:0, aimPitch:.4, cool:i*.2 });
      if(convoy || norway) { gun.vessel=f.halls[i]; gun.y=10; }
      f.guns.push(gun);
    });
  }

  buildFactory(decor) {
    this.factory = { name: 'WIRELESS & VALVE WORKS', x: -1800, z: 11500, y: 16, halls: [], guns: [] };
    const f = this.factory;
    for (const dx of [-200, -100, 0, 100, 200]) for (const dz of [-150, 0, 150]) {
      const t = { kind: 'factory', team: TEAM.LW, field: this.fields[1], x: f.x + dx, z: f.z + dz,
        y: 16, yaw: 0, hp: 110, maxHp: 110, r: 60, h: 20, alive: true };
      this.targets.push(t); f.halls.push(t);
    }
    for (let k = 0; k < 3; k++) this.targets.push({ kind: 'fuel', team: TEAM.LW, field: this.fields[1],
      x: f.x + 280, z: f.z - 130 + k * 32, y: 16, yaw: 0, hp: 25, maxHp: 25, r: 6, h: 6, alive: true });
    // Approach, perimeter and escape batteries. Low flight avoids the heavy guns;
    // light AA still makes a straight, slow pass dangerous.
    const batteries = [
      [-650, -2400, false], [720, 1900, false],
      [-360, -320, false], [360, -320, false], [-360, 320, false], [360, 320, false],
      [-900, 800, true], [900, -900, true],
    ];
    for (let i = 0; i < batteries.length; i++) {
      const [dx, dz, heavy] = batteries[i], x = f.x + dx, z = f.z + dz;
      const gun = { kind: heavy ? 'flak' : 'lightAA', raidGun: true, heavy, team: TEAM.LW, field: this.fields[1],
        x, z, y: this.groundAt(x, z), yaw: 0, hp: heavy ? 42 : 24, maxHp: heavy ? 42 : 24,
        r: heavy ? 5 : 3.5, h: 2.5, alive: true, aimYaw: 0, aimPitch: 0.4, cool: i * 0.15,
        range: heavy ? 3400 : 1700, minAlt: heavy ? 70 : 3, reaction: heavy ? 1.6 : 1.0,
        reload: 2.8, shotGap: 0.32, burstLength: 4, burstPause: 2.2, damageScale: 0.8,
        aimError: heavy ? 1.15 : 1.25 };
      this.targets.push(gun); f.guns.push(gun);
      if (decor) this.add(heavy ? 'flakBase' : 'sandbags', x, z, 0, heavy ? 1 : 1.2);
    }
    if (decor) {
      this.add('factoryOffice', f.x, f.z - 285, 0, 1, 16);
      for (const dx of [-280, 280]) this.add('factoryChimney', f.x + dx, f.z + 230, 0, 1, 16);
      for (let k = 0; k < 4; k++) this.add('windmill', -3400 - k * 650, 5200 + k * 1300, 0, 1);
    }
  }

  buildField(f, rnd, decor) {
    const T = (kind, u, v, extra = {}) => {
      const [x, z] = fieldToWorld(f, u, v);
      const t = { kind, team: f.team, field: f, x, z, y: this.heightAt(x, z), u, v, yaw: -f.hdg, alive: true, ...extra };
      t.maxHp = t.hp;
      this.targets.push(t);
      return t;
    };
    f.hangars = [];
    for (const u of [-330, 0, 330]) f.hangars.push(T('hangar', u, 290, { hp: 220, r: 30, h: 14, stock: {} }));
    // the runway as three segments
    f.runway = [];
    for (let s = 0; s < 3; s++) f.runway.push(T('runway', -500 + s * 500, 0, { hp: 90, r: 250, h: 1, seg: s, craters: [] }));
    f.tower = T('tower', 560, 230, { hp: 50, r: 9, h: 9, yaw: -f.hdg + Math.PI });
    f.fuel = [];
    for (let k = 0; k < 3; k++) f.fuel.push(T('fuel', 660 + k * 26, 420 + (k % 2) * 18, { hp: 25, r: 6, h: 6 }));
    f.guns = [];
    for (const [u, v, heavy] of [[-850, -380, 1], [850, -380, 1], [-850, 420, 1], [850, 430, 1], [-420, -170, 0], [420, -170, 0], [0, 520, 0], [-620, 170, 0], [700, 170, 0]]) {
      f.guns.push(T(heavy ? 'flak' : 'lightAA', u, v, { hp: heavy ? 30 : 20, r: heavy ? 5 : 3, h: 2.5, heavy: !!heavy, aimYaw: rnd() * 6.28, aimPitch: 0.6, cool: rnd() * 2 }));
    }
    // parking slots in front of each hangar (filled from the hangar's stock by the sim)
    f.parking = [];
    for (const hg of f.hangars) for (const du of [-22, 22]) f.parking.push({ u: hg.u + du, v: 225, hangar: hg, plane: null });
    if (!decor) return;
    // decorative: huts, tents, sandbags, windsock
    for (let k = 0; k < 6; k++) { const [x, z] = fieldToWorld(f, -700 + k * 70, 470); this.add('hut', x, z, -f.hdg + Math.PI / 2, 1); }
    for (let k = 0; k < 8; k++) { const [x, z] = fieldToWorld(f, -300 + k * 18 + rnd() * 6, 520 + rnd() * 20); this.add('tent', x, z, rnd() * 6.28, 1); }
    for (const g of f.guns) {
      const [x, z] = [g.x, g.z];
      this.add(g.heavy ? 'flakBase' : 'sandbags', x, z, rnd() * 6.28, g.heavy ? 1 : 1.2);
    }
    { const [x, z] = fieldToWorld(f, -780, 60); this.add('windsock', x, z, 0, 1); }
  }

  // is a point on a field's runway (for landing / take-off)? returns {field, u, v} or null
  onRunway(x, z, margin = 0) {
    for (const f of this.fields) {
      const [u, v] = worldToField(f, x, z);
      if (Math.abs(u) < f.rwyLen / 2 + 60 + margin && Math.abs(v) < f.rwyW / 2 + 30 + margin) return { field: f, u, v };
    }
    return null;
  }
  inField(x, z) {
    for (const f of this.fields) { const [u, v] = worldToField(f, x, z); if (Math.abs(u) < 1150 && Math.abs(v) < 650) return f; }
    return null;
  }
}
