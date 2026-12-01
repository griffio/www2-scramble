import { PRISON_SITE, districtBalloons, districtBreaches, districtBuildings, districtRoads,
  districtTracks, prisonBuildings, railPatrol } from './prison-district.js';

const chartWidth = 300, chartHeight = 260;
const ink = '#e7eff1', route = '#bbdbc1', amber = '#ffd48b';
const balloonColor = '#c4b0ec', railColor = '#f19880';

function chart(canvas, buildings, centreX, centreZ, scale) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(canvas.width / chartWidth, 0, 0, canvas.height / chartHeight, 0, 0);
  ctx.fillStyle = '#182126';
  ctx.fillRect(0, 0, chartWidth, chartHeight);
  const x = dx => centreX + dx * scale, z = dz => centreZ + dz * scale;
  const rect = (dx, dz, width, depth, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x(dx - width / 2), z(dz - depth / 2), width * scale, depth * scale);
  };
  const label = (text, px, py, color = ink) => {
    ctx.font = 'bold 14px "Gill Sans", "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#182126';
    ctx.strokeText(text, px, py);
    ctx.fillStyle = color;
    ctx.fillText(text, px, py);
  };
  for (const road of districtRoads) rect(road.x, road.z, road.w, road.d, '#718187');
  for (const b of buildings) {
    const cell = b.protectedName === 'CELL BLOCK';
    const color = cell ? '#78cbd8' : b.protectedName ? '#477a89' : b.mesh.startsWith('prisonWall') ? '#82939a' : '#4a575d';
    rect(b.x - PRISON_SITE.x, b.z - PRISON_SITE.z, b.halfWidth * 2, b.halfDepth * 2, color);
  }
  return { ctx, x, z, rect, label };
}

function arrow(ctx, x1, y1, x2, y2, color, dashed = false) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  if (dashed) ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  for (const side of [-1, 1]) ctx.lineTo(x2 - Math.cos(angle + side * .48) * 9, y2 - Math.sin(angle + side * .48) * 9);
  ctx.fill();
}

export function drawPrisonBriefing(districtCanvas, compoundCanvas) {
  const buildings = prisonBuildings();
  const district = chart(districtCanvas, buildings, 143, 140, .11);
  if (district) {
    const { ctx, x, z, rect, label } = district;
    for (const track of districtTracks) rect(track, -30, 6, 1910, '#8b6460');
    rect(railPatrol.track, (railPatrol.north + railPatrol.south) / 2, 17, railPatrol.south - railPatrol.north, railColor);
    ctx.strokeStyle = balloonColor;
    ctx.lineWidth = 1.7;
    for (const [dx, dz] of districtBalloons) {
      ctx.beginPath();
      ctx.ellipse(x(dx), z(dz), 4.8, 3.5, -.55, 0, Math.PI * 2);
      ctx.stroke();
    }
    const firstPassX = x(districtBreaches[0].dx);
    arrow(ctx, firstPassX, z(-955), firstPassX, z(-155), route, true);
    arrow(ctx, x(-185), z(232), x(-1060), z(232), route, true);
    arrow(ctx, 25, 47, 25, 25, ink);
    ctx.strokeStyle = amber;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x(-116), z(-116), 232 * .11, 232 * .11);
    label('N', 25, 18);
    label('APPROACH', firstPassX, 23, route);
    label('PRISON', x(295), z(-75), amber);
    label('WEST EXIT', x(-645), z(370), route);
    label('FLAK TRAIN', x(874), z(971), railColor);
  }

  const compound = chart(compoundCanvas, buildings, 150, 128, .51);
  if (compound) {
    const { ctx, x, z, rect, label } = compound;
    const { w, d } = districtBuildings.prisonBreach;
    for (const wall of districtBreaches) {
      const px = x(wall.dx), py = z(wall.dz), side = Math.sign(wall.dz);
      rect(wall.dx, wall.dz, w, d + 5, amber);
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = amber;
      ctx.beginPath();
      ctx.moveTo(px, py + side * 5); ctx.lineTo(px, py + side * 16);
      ctx.stroke();
      label(wall.name, px, py + (side < 0 ? -22 : 28), amber);
    }
    label('CELL BLOCKS', x(0), z(19), '#a8e0e8');
    label('OCCUPIED HOMES', x(0), z(225), '#a8e0e8');
  }
}
