import { OperationsMission } from './operations.js';
import { BOMBS } from './types.js';

const WALL_BLAST_REACH = 14;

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
    this.projectileBounds = { x, y, z,
      halfWidth: Math.max(...obstacles.map(t => Math.abs(t.x - x) + t.halfWidth)),
      halfDepth: Math.max(...obstacles.map(t => Math.abs(t.z - z) + t.halfDepth)),
      h: Math.max(...obstacles.map(t => t.y + t.h - y)) };
    this.cellMarker = { x, y: y + 14, z: z + 12, alive: true, kind: 'housing', name: 'PROTECTED CELL BLOCKS' };
    this.damagedBuildings = new Set();
    this.singleBombRelease = true;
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
    return this.lastStrike && this.sim.time - this.lastStrike.time < 7 ? this.lastStrike.text : 'B / RMB · RELEASE BOMB';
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

  bulletHitStructure(target, owner) {
    if (this.complete || owner?.team !== this.sim.playerTeam || !target.protectedName || this.damagedBuildings.has(target)) return;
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
    if (!p.alive) { super.step(); return; }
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
