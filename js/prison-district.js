import { mulberry32 } from './math.js';

// Fictional town on the inland edge of the game's compressed France map.
export const PRISON_SITE = { x: -7200, z: 18200, y: 42 };

export const districtColumns = [-820, -580, -340, -145, 145, 340, 580, 820];
export const districtRows = [-820, -590, -360, -145, 145, 360, 580, 760];

export const districtRoads = [
  ...districtColumns.map(x => ({ x, z: -30, w: Math.abs(x) === 145 ? 26 : 15, d: 1595 })),
  ...districtRows.map(z => ({ x: 0, z, w: 1655, d: Math.abs(z) === 145 ? 26 : 15 })),
  { x: 0, z: -489, w: 34, d: 665 },
];

export const districtTracks = [860, 874, 888];
export const railPatrol = { track: districtTracks[1], north: -850, south: 850, start: 640, speed: 14,
  cars: [
    { kind: 'railEngine', offset: 0, width: 3.9, length: 18, height: 5.6, hp: 115 },
    { kind: 'railWagon', offset: 18, width: 4.1, length: 15, height: 2.3, hp: 90, gun: 'lightAA' },
    { kind: 'railWagon', offset: 35, width: 4.1, length: 15, height: 2.3, hp: 90, gun: 'flak' },
  ] };
export const districtBreaches = [
  { name: 'NORTH WALL', dx: -64, dz: -107 },
  { name: 'SOUTH WALL', dx: 0, dz: 107 },
];
export const districtBalloons = [
  [-455, -950, 112], [-210, -865, 86], [185, -985, 116], [460, -885, 142],
  [-310, -455, 133], [275, -602, 105], [915, -465, 156], [915, 110, 116],
];
export const balloonYaw = -.85;
export const balloonEnvelopes = [
  { y: 0, z: 0, rx: 5.2, ry: 5.9, rz: 14.5 },
  { y: 4.4, z: 9.5, rx: 1.6, ry: 4.8, rz: 5.4 },
  { y: -.4, z: 10, rx: 8.3, ry: 1.5, rz: 4.8 },
];

// Dimensions are shared by the meshes and the aircraft obstacles.
export const districtBuildings = {
  prisonTerrace: { w: 17, d: 20, h: 7, roof: 3.5, wallColor: [.65, .47, .36], roofColor: [.33, .26, .23], storeys: 2 },
  prisonShop: { w: 20, d: 20, h: 10, roof: 3, wallColor: [.69, .64, .53], roofColor: [.25, .29, .32], storeys: 3 },
  prisonFlats: { w: 28, d: 26, h: 17, roof: 4, wallColor: [.55, .54, .49], roofColor: [.25, .29, .31], storeys: 5 },
  prisonShed: { w: 44, d: 36, h: 9, roof: 6, wallColor: [.48, .39, .33], roofColor: [.29, .32, .33], storeys: 2 },
  prisonCell: { w: 29, d: 131, h: 17, roof: 5, wallColor: [.52, .51, .47], roofColor: [.20, .24, .27], storeys: 4 },
  prisonGate: { w: 42, d: 23, h: 13, roof: 4, wallColor: [.61, .58, .51], roofColor: [.22, .25, .28], storeys: 2 },
  prisonWall: { w: 214, d: 4, h: 8 },
  prisonBreach: { w: 28, d: 4, h: 8 },
  prisonWatch: { w: 10, d: 10, h: 16 },
  prisonTower: { w: 13, d: 13, h: 42 },
  prisonStack: { w: 8, d: 8, h: 34 },
};

// Cut each target section out of its continuous wall. The remaining masonry stays in place.
const districtWallLengths = Object.fromEntries(districtBreaches.flatMap(({ dx, dz }) => {
  const half = districtBuildings.prisonBreach.w / 2;
  return [[`prisonWall${dz}Left`, 107 + dx - half], [`prisonWall${dz}Right`, 107 - dx - half]];
}));
for (const [key, w] of Object.entries(districtWallLengths)) districtBuildings[key] = { ...districtBuildings.prisonWall, w };

export function prisonBuildings() {
  const { x, y, z } = PRISON_SITE;
  const rnd = mulberry32(19440218);
  const obstacles = [];
  const building = (key, dx, dz, quarterTurn = false, protectedName = null) => {
    const { w, d, h, roof = 0, storeys } = districtBuildings[key];
    const overhang = roof ? .35 : 0;
    obstacles.push({ mesh: key, yaw: quarterTurn ? Math.PI / 2 : 0,
      x: x + dx, y, z: z + dz, h: h + roof, alive: true, protectedName,
      roof: roof ? { rise: roof, hip: storeys > 2, ridgeAlongX: quarterTurn === (key === 'prisonCell') } : null,
      halfWidth: (quarterTurn ? d : w) / 2 + overhang, halfDepth: (quarterTurn ? w : d) / 2 + overhang });
  };

  for (const { dz } of districtBreaches) {
    const left = `prisonWall${dz}Left`, right = `prisonWall${dz}Right`;
    building(left, -107 + districtBuildings[left].w / 2, dz);
    building(right, 107 - districtBuildings[right].w / 2, dz);
  }
  building('prisonWall', -107, 0, true);
  building('prisonWall', 107, 0, true);
  for (const dx of [-107, 107]) {
    for (const dz of [-107, 107]) building('prisonWatch', dx, dz);
    building('prisonCell', dx * .48, 12, false, 'CELL BLOCK');
  }
  building('prisonGate', 0, -105);

  for (let row = 0; row < districtRows.length - 1; row++) {
    for (let column = 0; column < districtColumns.length - 1; column++) {
      const west = districtColumns[column], east = districtColumns[column + 1];
      const north = districtRows[row], south = districtRows[row + 1];
      if (row === 3 && column === 3) continue;
      const mx = (west + east) / 2, mz = (north + south) / 2;
      if (row === 2 && column === 2) {
        building('prisonTower', mx, mz - 24);
        building('prisonGate', mx, mz - 6, true);
        continue;
      }
      if (column >= 5 && (row + column) % 3 !== 0) {
        for (const dx of [-50, 50]) for (const dz of [-45, 45]) building('prisonShed', mx + dx, mz + dz);
        if (column === 6) building('prisonStack', mx, mz);
        continue;
      }
      for (const edge of [north + 31, south - 31]) {
        for (let dx = west + 30; dx <= east - 30; dx += 23) {
          // Leave the broad approach street and occasional yards open.
          if ((row < 3 && Math.abs(dx) < 34) || rnd() < .12) continue;
          const key = rnd() < .68 ? 'prisonTerrace' : 'prisonShop';
          building(key, dx, edge, edge > mz && rnd() < .5, 'OCCUPIED BUILDING');
        }
      }
      for (const dx of [west + 43, east - 43]) {
        building('prisonFlats', dx, mz + (rnd() - .5) * 35, false, 'OCCUPIED BUILDING');
      }
    }
  }
  return obstacles;
}

export function placePrisonDistrict(world) {
  const { x, y, z } = PRISON_SITE;
  world.add('prisonStreets', x, z, 0, 1, y);
  for (const [dx, dz, height] of districtBalloons) {
    world.add('prisonBalloon', x + dx, z + dz, balloonYaw, 1, y + height);
    world.add('prisonCable', x + dx, z + dz, 0, height, y);
    world.add('prisonAnchor', x + dx, z + dz, 0, 1, y);
  }
  const buildings = prisonBuildings();
  for (const { mesh, x, y, z, yaw } of buildings) world.add(mesh, x, z, yaw, 1, y);
  return buildings;
}
