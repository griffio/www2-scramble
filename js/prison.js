import { OperationsMission } from './operations.js';
import { BOMBS } from './types.js';
import { balloonEnvelopes, balloonYaw, railPatrol } from './prison-district.js';
import { clamp } from './math.js';

const WALL_BLAST_REACH = 14;
const balloonCos = Math.cos(balloonYaw), balloonSin = Math.sin(balloonYaw);

function segmentDistanceSq(x, y, z, dx, dy, dz, first = 0, last = 1) {
  const lengthSq = dx * dx + dy * dy + dz * dz;
  const t = lengthSq ? clamp(-(x * dx + y * dy + z * dz) / lengthSq, first, last) : first;
  return (x + dx * t) ** 2 + (y + dy * t) ** 2 + (z + dz * t) ** 2;
}

function hitsTether(x, y, z, dx, dy, dz, height) {
  if (Math.max(y, y + dy) < 0 || Math.min(y, y + dy) > height) return false;
  const a = dy ? -y / dy : 0, b = dy ? (height - y) / dy : 1;
  return segmentDistanceSq(x, 0, z, dx, 0, dz, Math.max(0, Math.min(a, b)), Math.min(1, Math.max(a, b))) < 1.3 ** 2;
}

function distanceToStructure(x, y, z, target) {
  const dx = Math.max(0, Math.abs(x - target.x) - target.halfWidth);
  const dy = Math.max(0, target.y - y, y - target.y - target.h);
  const dz = Math.max(0, Math.abs(z - target.z) - target.halfDepth);
  return Math.hypot(dx, dy, dz);
}

export class PrisonMission extends OperationsMission {
  constructor(sim, options) {
    super(sim, options);
    const { x, y, z, obstacles } = this.target;
    const trackReach = Math.max(-railPatrol.north, railPatrol.south) +
      Math.max(...this.target.train.map(car => car.offset + car.halfDepth));
    this.projectileBounds = { x, y, z,
      halfWidth: Math.max(...obstacles.map(t => Math.abs(t.x - x) + t.halfWidth)),
      halfDepth: Math.max(...obstacles.map(t => Math.abs(t.z - z) + t.halfDepth), trackReach),
      h: Math.max(...obstacles.map(t => t.y + t.h - y)) };
    this.cellMarker = { x, y: y + 14, z: z + 12, alive: true, kind: 'housing', name: 'PROTECTED CELL BLOCKS' };
    this.damagedBuildings = new Set();
    this.singleBombRelease = true;
    this.railTravel = railPatrol.south - railPatrol.start;
    this.phaseText = 'BREACH BOTH WALLS · SPARE CELLS AND HOMES';
    this.escapeRoute = [{ name: 'WITHDRAW WEST', x: x - 3600, z: z + 250, agl: 85 }];
  }

  get waypoint() {
    return (this.sim.player.bombs && this.target.halls.find(t => t.alive)) || this.escapeRoute[0];
  }

  get groundTargets() {
    return [...this.target.halls, this.cellMarker, ...this.target.guns];
  }

  get statusText() {
    return `${this.hits}/2 BREACHED · ${this.damagedBuildings.size ? 'PROTECTED BUILDING HIT' : 'PROTECTED BUILDINGS CLEAR'}`;
  }

  get defenceState() {
    if (this.lastStrike && this.sim.time - this.lastStrike.time < 7) return this.lastStrike.text;
    if (this.sim.time < this.underFireUntil) return 'UNDER FIRE FROM THE RAIL YARD';
    const suppressed = this.target.guns.filter(g => g.alive && this.sim.time < (g.suppressedUntil ?? 0)).length;
    if (suppressed) return `${suppressed}/${this.activeGuns} RAIL GUNS SUPPRESSED`;
    return this.activeGuns ? 'B / RMB · RELEASE BOMB' : 'RAIL AA SILENCED';
  }

  beforeStep(dt) {
    const { train, guns, z } = this.target;
    const { north, south, speed } = railPatrol, length = south - north;
    const moving = train.every(car => car.alive);
    if (moving) this.railTravel = (this.railTravel + speed * dt) % (2 * length);
    const northbound = this.railTravel < length;
    const offset = northbound ? south - this.railTravel : north + this.railTravel - length;
    for (const car of train) car.z = z + offset + car.offset;
    for (const gun of guns) {
      gun.z = gun.wagon.z;
      gun.vz = moving ? (northbound ? -speed : speed) : 0;
      if (!gun.wagon.alive) gun.alive = false;
    }
  }

  thinkPilot(pilot) {
    const order = this.sim.playerGroup.order;
    const attacker = order === 'suppress' && this.flight.find(a => !a.isPlayer && a.alive && a.hp >= a.type.hp * .22 && a.ammo[0] > 0);
    const clearing = pilot.state === 'strafe' && pilot.strafePhase === 'off';
    if (order === 'suppress' && (pilot.ac !== attacker || (this.railPassComplete && !clearing)) && pilot.ac.hp >= pilot.ac.type.hp * .22) {
      pilot.state = 'navigate';
      pilot.gtarget = null;
      return;
    }
    super.thinkPilot(pilot);
  }

  orderWingmen(order) {
    if (!super.orderWingmen(order)) return false;
    if (order === 'suppress') this.railPassComplete = false;
    return true;
  }

  suppressGun(pilot, dt) {
    const a = pilot.ac, gun = pilot.gtarget;
    if (gun?.alive && pilot.strafePhase === 'in') {
      const dx = gun.x - a.pos.x, dz = gun.z - a.pos.z, distance = Math.hypot(dx, dz) || 1;
      if (distance < 1850 && dz > 650 && Math.abs(dx) < 115 && (dx * a.fwd.x + dz * a.fwd.z) / distance > .85) {
        pilot.strafePhase = 'run';
        pilot.strafeT = 0;
        pilot.railBurst = 0;
      } else {
        if (dz > 1050 && a.fwd.z > .25) {
          const cross = clamp((dx + 50) * .0025 - a.vel.x * .012, -.65, .85);
          this.flyLevel(pilot, a.pos.x + cross * 1000, gun.y + 115, a.pos.z + 1000, 120);
        } else pilot.flyTo(gun.x + 420, gun.y + 135, gun.z - 2200, .85);
        if ((pilot.strafeT += dt) > 55) { pilot.state = 'navigate'; pilot.gtarget = null; }
        return;
      }
    }
    super.suppressGun(pilot, dt);
    // Keep the cannon run over the rail yard, clear of the occupied blocks.
    if (a.pos.x < this.target.x + 815) a.ctl.fire = false;
    if (a.ctl.fire && (pilot.railBurst += dt) > .35) {
      a.ctl.fire = false;
      pilot.strafePhase = 'off';
      pilot.strafeT = 0;
    }
    if (pilot.strafePhase === 'off' && pilot.railBurst > 0) this.railPassComplete = true;
  }

  defenceSpotted(aircraft) {
    if (aircraft.team !== this.sim.playerTeam || this.defencesAlerted) return;
    this.defencesAlerted = true;
    this.sim.radio(aircraft.team, 'NAVIGATOR: Flak train on the east side. Order one to suppress its guns.', 'alert');
  }

  defenceFired(aircraft) {
    if (aircraft.isPlayer) this.underFireUntil = this.sim.time + 3;
  }

  checkAirObstacle(ac, fromX, fromY, fromZ) {
    const dx = ac.pos.x - fromX, dy = ac.pos.y - fromY, dz = ac.pos.z - fromZ;
    const halfWing = (ac.type.geom?.span ?? 12) * .45;
    const drift = Math.hypot(dx, dz) + halfWing + 22;
    for (const balloon of this.target.balloons) {
      if (Math.abs(fromX - balloon.x) > drift || Math.abs(fromZ - balloon.z) > drift) continue;
      if (Math.min(fromY, ac.pos.y) > balloon.y + halfWing + 10 || Math.max(fromY, ac.pos.y) < balloon.anchorY) continue;
      const localDX = balloonCos * dx - balloonSin * dz, localDZ = balloonSin * dx + balloonCos * dz;
      // Sweep samples across the full wing, including the fuselage at offset zero.
      for (let i = -5; i <= 5; i++) {
        const offset = i * halfWing / 5;
        const x = fromX - balloon.x + ac.right.x * offset;
        const y = fromY - balloon.y + ac.right.y * offset;
        const z = fromZ - balloon.z + ac.right.z * offset;
        const localX = balloonCos * x - balloonSin * z, localZ = balloonSin * x + balloonCos * z;
        const body = balloonEnvelopes.some(({ y: centreY, z: centreZ, rx, ry, rz }) =>
          segmentDistanceSq(localX / rx, (y - centreY) / ry, (localZ - centreZ) / rz, localDX / rx, dy / ry, localDZ / rz) <= 1);
        const height = balloon.y - balloon.anchorY;
        if (!body && !hitsTether(x, y + height, z, dx, dy, dz, height)) continue;
        const hazard = body ? 'BARRAGE BALLOON' : 'BALLOON TETHER';
        ac.crash('balloon');
        if (ac.isPlayer) this.balloonLoss = hazard;
        this.sim.radio(ac.team, `${ac.callsign}: ${hazard} STRIKE`, 'alert');
        return;
      }
    }
  }

  get partial() { return this.escaped && this.hits === 1 && !this.damagedBuildings.size; }

  get resultTitle() {
    if (!this.sim.player.alive) return 'AIRCRAFT LOST';
    if (this.damagedBuildings.size) return 'PROTECTED BUILDING HIT';
    if (this.partial) return 'PARTIAL SUCCESS';
    return this.hits === 2 ? 'RAID COMPLETE' : 'TARGET MISSED';
  }

  assessBomb(b, y = b.y) {
    const radius = (BOMBS[b.kind] || BOMBS.bomb500).radius;
    const damage = this.target.protected.filter(t => distanceToStructure(b.x, y, b.z, t) < radius);
    const wall = this.target.halls.find(t => t.alive && (b.surface === t ||
      (!b.surface && distanceToStructure(b.x, y, b.z, t) <= WALL_BLAST_REACH)));
    if (damage.length) return { wall, damage, color: '#ff6b55', text: 'PROTECTED BUILDING' };
    if (wall) return { wall, damage, color: '#8ff2a6', text: `${wall.name} · CLEAR` };
    return { wall, damage, text: b.surface ? 'STRUCTURE IMPACT' : 'BOMBS' };
  }

  strikeMessage(text, style = 'wing') {
    this.lastStrike = { text, time: this.sim.time };
    this.sim.radio(this.sim.playerTeam, `NAVIGATOR: ${text}`, style);
  }

  bulletHitStructure(target, owner, kind, damage) {
    if (this.complete || owner?.team !== this.sim.playerTeam) return;
    if (target.railCar || target.wagon) {
      const gun = target.wagon ? target : this.target.guns.find(g => g.wagon === target);
      if (gun?.alive) gun.suppressedUntil = this.sim.time + (kind === 'cannon' ? 9 : 5);
      const scale = owner.isPlayer ? (target.wagon ? 16 : 6) : (target.wagon ? 2 : 1);
      this.sim.damageStructure(target, damage * scale, owner);
      return;
    }
    if (!target.protectedName || this.damagedBuildings.has(target)) return;
    this.damagedBuildings.add(target);
    this.strikeMessage(`${target.protectedName} HIT`, 'alert');
  }

  canReleaseWeapon(a) {
    return !this.complete && !this.damagedBuildings.size && super.canReleaseWeapon(a);
  }

  bombDetonated(b, y) {
    if (this.complete || b.owner?.team !== this.sim.playerTeam) return;
    const { wall, damage } = this.assessBomb(b, y);
    if (wall) {
      wall.alive = false;
      this.hits++;
      if (b.owner.isPlayer) {
        this.playerHits++;
        this.sim.playerStats.bombsHit++;
      }
    }
    for (const building of damage) this.damagedBuildings.add(building);
    if (damage.length) this.strikeMessage(`${b.surface?.protectedName ?? damage[0].protectedName} HIT`, 'alert');
    else if (wall) this.strikeMessage(`${wall.name} BREACHED`, 'good');
    else if (b.surface) this.strikeMessage('STRUCTURE HIT · NO BREACH');
    else if (Math.hypot(b.x - this.target.x, b.z - this.target.z) < 300) this.strikeMessage('NEAR MISS · NO BREACH');
    else this.strikeMessage('BOMB OFF TARGET');
  }

  makeDebrief(won) {
    const p = this.sim.player, wingmen = this.flight.filter(a => a !== p && a.alive).length;
    const integrity = p.alive ? Math.round(p.hp / p.type.hp * 100) : 0;
    const rating = Math.round(this.hits * 28 + (this.escaped ? 14 : 0) + wingmen * 5 + integrity * .15);
    const grade = won ? (rating >= 90 ? 'S' : 'A') : this.partial ? 'C' : 'D';
    return { totalScore: won || this.partial ? rating * 10 : 0, grade, rating,
      rows: [['WALL SECTIONS BREACHED', `${this.hits}/2`], ['BOMBS RELEASED', this.playerDrops],
        ['PROTECTED BUILDINGS HIT', this.damagedBuildings.size], ['WITHDRAWAL', this.escaped ? 'COMPLETE' : 'INCOMPLETE'],
        ['WINGMEN SURVIVING', `${wingmen}/3`]] };
  }

  step() {
    if (this.complete) return;
    const { sim, target } = this, p = sim.player;
    if (!p.alive) {
      if (!this.balloonLoss) { super.step(); return; }
      this.failureTime ??= sim.time;
      if (sim.time - this.failureTime > 3) this.finish(false, `Your Mosquito struck a ${this.balloonLoss.toLowerCase()}.`);
      return;
    }
    const pending = sim.bombs.some(b => b.team === sim.playerTeam);
    if (this.damagedBuildings.size) {
      this.phaseText = 'PROTECTED BUILDING HIT';
      if (!pending) this.finish(false, 'The strike damaged protected buildings.');
      return;
    }
    if (Math.hypot(p.pos.x - target.x, p.pos.z - target.z) < 1800) this.approached = true;
    if (this.hits === 2) this.phaseText = 'BOTH WALLS BREACHED · WITHDRAW WEST';
    else if (!p.bombs) this.phaseText = 'BOMBS EXPENDED · WITHDRAW WEST';
    else if (this.hits === 1) this.phaseText = 'ONE BREACH · CIRCLE EAST FOR THE OTHER WALL';
    if (this.approached && p.pos.x <= this.escapeRoute[0].x && !pending) {
      this.escaped = true;
      this.finish(this.hits === 2, [
        'The flight is clear. Both target walls are still standing.',
        'One escape breach was opened. Protected buildings are intact and the flight is clear.',
        'Both escape breaches were opened. Protected buildings are intact and the flight is clear.',
      ][this.hits]);
    }
  }
}
