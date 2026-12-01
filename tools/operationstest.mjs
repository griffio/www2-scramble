// Scenario regressions: shared physics, finite attacks, actual weapon impacts and objective outcomes.
import assert from 'node:assert/strict';
import { World, coastN } from '../js/world.js';
import { TYPES } from '../js/types.js';
import { SCENARIOS, OPERATIONS } from '../js/scenarios.js';
import { buildModels } from '../js/models.js';
import { V3, Quat, DEG, G, clamp, wrapPi, mulberry32 } from '../js/math.js';
Math.random=mulberry32(Number(process.env.OP_TEST_SEED||1944));
const {Sim,SIM_DT}=await import('../js/sim.js');
const models=buildModels();
for(const [k,t] of Object.entries(TYPES)) {assert.ok(models.aircraft[k],`model for ${k}`);t.geom=models.aircraft[k];}
const worlds=new Map();
const fresh=(key,start='coast')=>{
  if(!worlds.has(key))worlds.set(key,new World({scenario:key}));
  const w=worlds.get(key);w.resetTargets();return new Sim(w,{headless:true,raidStart:start});
};
const tick=(s,n=1)=>{for(let i=0;i<n;i++){s.step(SIM_DT);s.events.length=0;}};
const disableDefences=s=>{s.mission.launchWave=()=>{s.mission.wave++};for(const t of s.world.targets)if(t.kind==='flak'||t.kind==='lightAA')t.alive=false;};
function flyEscort(s) {
  const p=s.player,b=s.mission.guardBomber||s.mission.leadBomber;
  if(!b)return;
  const tx=b.pos.x+b.right.x*550+b.fwd.x*250,tz=b.pos.z+b.right.z*550+b.fwd.z*250;
  const dx=tx-p.pos.x,dz=tz-p.pos.z;
  const heading=Math.atan2(b.vel.x+dx*.15,-(b.vel.z+dz*.15));
  const err=wrapPi(heading-p.compass),bank=clamp(err*1.2,-35*DEG,35*DEG);
  p.ctl.roll=clamp((bank-p.bankAngle)*1.8,-.7,.7);p.ctl.yaw=clamp(err*.5,-.3,.3);
  const targetY=b.pos.y+180;
  const trim=16*DEG*(p.type.vs/Math.max(p.speed,p.type.vs))**2/Math.max(.5,Math.cos(p.bankAngle));
  const pitch=trim+Math.atan2(clamp((targetY-p.pos.y)*.18,-10,14),Math.max(45,p.speed));
  p.ctl.pitch=clamp((pitch-p.pitchAngle)*4-p.w.x*.25,-.5,.6);
  const along=dx*b.fwd.x+dz*b.fwd.z;
  const speed=b.speed+clamp(along*.04,-18,30);
  p.ctl.throttle=clamp(.4+(speed-p.speed)*.035,.08,1);
}

for(const key of OPERATIONS) {
  const s=fresh(key),m=s.mission,p=s.player;
  assert.equal(p.type.key,SCENARIOS[key].type);assert.equal(p.team,key==='intercept'?1:0);
  assert.equal(s.pilots.has(p),false,'player stays under manual control');
  assert.equal(m.flight.length,4);assert.deepEqual(m.orderKeys,SCENARIOS[key].orders);
  for(const order of m.orderKeys)assert.equal(m.orderWingmen(order),true);
  assert.equal(m.orderWingmen('invalid'),false);m.orderWingmen(m.orderKeys[1]);
  const origin=p.pos.clone();tick(s,120);
  assert.ok(p.pos.dist(origin)>100,'airborne start moves through physics');assert.equal(m.playerDrops,0);
  const cam={pos:new V3(),q:new Quat(),vel:new V3()};m.camera(p,cam,s.time);
  assert.ok([cam.pos.x,cam.pos.y,cam.pos.z,cam.q.w,cam.fov,m.waypoint.x,m.waypoint.z].every(Number.isFinite));
  const full=fresh(key,'runway');assert.equal(full.mission.quickStart,false);
  assert.ok(full.player.pos.dist(origin)>500||key==='intercept','full sortie has its own lead-in');
}
console.log('PASS: selectable missions, manual aircraft, orders, cameras and fresh starts');

// Both entry points can fly a clean run and release from the shared impact cue.
function prisonRelease(s, wall) {
  const p = s.player, m = s.mission, altitude = p.pos.y, deadline = s.time + 180;
  const previousDamage = m.damagedBuildings.size;
  while (p.alive && p.pos.z < wall.z && s.time < deadline) {
    const trim = 16 * DEG * (p.type.vs / p.speed) ** 2;
    const climb = clamp((altitude - p.pos.y) * .16, -8, 8);
    p.ctl.pitch = clamp((trim + Math.atan2(climb, p.speed) - p.pitchAngle) * 4 - p.w.x * .25, -.5, .6);
    p.ctl.throttle = clamp(.50 + (120 - p.speed) * .035, .08, 1);
    if (p.pos.z > wall.z - 700) {
      const impact = s.predictBombImpact(p), cue = impact && m.assessBomb(impact);
      if (cue?.wall === wall && !cue.damage.length && Math.abs(impact.z - wall.z) < 4) {
        const previous = m.playerDrops;
        p.ctl.bomb = true;
        tick(s);
        p.ctl.bomb = false;
        assert.equal(m.playerDrops, previous + 1);
        for (let i = 0; s.bombs.length && i < 600; i++) tick(s);
        assert.equal(wall.alive, false);
        assert.equal(m.damagedBuildings.size, previousDamage);
        return;
      }
    }
    tick(s);
  }
  assert.fail(`No clear release at ${wall.name}`);
}

for (const start of ['coast', 'runway']) {
  const s = fresh('prison', start), m = s.mission, p = s.player;
  prisonRelease(s, m.target.halls[0]);
  assert.ok(m.flight.every(a => a.alive), `${start} formation clears the skyline`);
  assert.equal(m.hits, 1);
  assert.equal(s.result, null, 'one breach leaves time to circle');
  if (start === 'coast') {
    const south = m.target.halls[1];
    // Set up a separate pass and confirm the other approach using the flight controls.
    p.placeInAir(south.x, south.y + 85, south.z - 1000, Math.PI, 120);
    p.q.setHPR(Math.PI, 16 * DEG * (p.type.vs / 120) ** 2, 0);
    p.updateBasis();
    prisonRelease(s, south);
    assert.equal(m.hits, 2);
    assert.equal(s.result, null, 'two breaches still require withdrawal');
  }
  p.pos.x = m.escapeRoute[0].x - 20;
  m.step();
  assert.equal(m.escaped, true);
  assert.equal(s.result?.winner, start === 'coast' ? 0 : 1);
  assert.equal(m.resultTitle, start === 'coast' ? 'RAID COMPLETE' : 'PARTIAL SUCCESS');
  assert.equal(m.debrief.successPercent, start === 'coast' ? 100 : 60);
}
{
  const s = fresh('prison'), m = s.mission, p = s.player;
  const wall = m.target.halls[0];
  p.pos.set(wall.x, wall.y + wall.h + 2, wall.z);
  p.agl = wall.h + 2;
  s.collisions();
  assert.equal(p.alive, true, 'aircraft clears the wall above its coping');
  p.pos.y -= 4;
  p.agl -= 4;
  s.collisions();
  assert.equal(p.alive, false, 'the intact target wall is solid');
  const freshSim = fresh('prison');
  const player = freshSim.player, target = freshSim.mission.target.halls[0];
  const bomb = { x: target.x, y: target.y + target.h + 3, z: target.z, vy: -20, vx: 0, vz: 0,
    t: 0, owner: player, team: player.team, kind: 'bomb500' };
  freshSim.bombs.push(bomb);
  freshSim.stepBombs(.5);
  assert.equal(bomb.surface, target, 'swept bomb contacts the intact wall');
  assert.equal(target.alive, false);
  player.pos.set(target.x, target.y + 2, target.z);
  player.agl = 2;
  freshSim.collisions();
  assert.equal(player.alive, true, 'the gap removes the wall collider');
  freshSim.bombImpact({ ...bomb, surface: undefined }, target.y);
  assert.equal(freshSim.mission.hits, 1, 'another detonation cannot count the same breach twice');
  freshSim.world.resetTargets();
  assert.ok(freshSim.world.operationTarget.halls.every(t => t.alive), 'retry restores both wall sections');
}
{
  const s = fresh('prison'), m = s.mission, p = s.player;
  const cell = m.target.protected.find(t => t.protectedName === 'CELL BLOCK');
  p.placeInAir(cell.x, cell.y + 85, cell.z - 420, Math.PI, 120);
  const impact = s.predictBombImpact(p);
  assert.equal(impact.surface, cell, 'the cue stops at the roof before the ground');
  assert.equal(m.assessBomb(impact).text, 'PROTECTED BUILDING');
  p.ctl.bomb = true;
  s.weapons(p, SIM_DT);
  p.ctl.bomb = false;
  while (s.bombs.length) s.stepBombs(SIM_DT);
  assert.equal(m.hits, 0);
  assert.ok(m.damagedBuildings.has(cell));
  assert.match(m.lastStrike.text, /CELL BLOCK HIT/);
  m.step();
  assert.equal(s.result, null, 'collateral leaves the mission running');
  const damage = m.damagedBuildings.size;
  for (const wall of m.target.halls) {
    p.placeInAir(wall.x, wall.y + 85, wall.z - 1000, Math.PI, 120);
    p.q.setHPR(Math.PI, 16 * DEG * (p.type.vs / 120) ** 2, 0);
    p.updateBasis();
    prisonRelease(s, wall);
  }
  p.pos.x = m.escapeRoute[0].x - 20;
  m.step();
  assert.equal(s.result?.winner, 0, 'both breaches and withdrawal still complete the raid');
  assert.equal(m.debrief.successPercent, 100 - damage * 5);
  assert.equal(m.playerDrops, 3, 'the player can release both remaining strikes after collateral');
}
{
  const s = fresh('prison'), m = s.mission, p = s.player, [wall] = m.target.halls;
  const near = { x: wall.x, y: wall.y, z: wall.z - wall.halfDepth - 16, kind: 'bomb500', owner: p, team: p.team };
  assert.equal(m.assessBomb(near).wall, undefined, 'a bomb beyond the breach window misses');
  s.bombImpact(near, near.y);
  assert.match(m.lastStrike.text, /NEAR MISS/);
  s.bullets.add(wall.x, wall.y + 4, wall.z - 10, 0, 0, 900, 0, p.team, p);
  s.stepBullets(SIM_DT);
  assert.equal(s.bullets.n, 0, 'cannon shell stops at the wall');
  assert.equal(wall.alive, true, 'cannon cannot open a breach');
  const cell = m.target.protected.find(t => t.protectedName === 'CELL BLOCK');
  s.bullets.add(cell.x, cell.y + 4, cell.z - cell.halfDepth - 10, 0, 0, 900, 0, p.team, p);
  s.stepBullets(SIM_DT);
  assert.ok(m.damagedBuildings.has(cell), 'strafing a protected structure counts as collateral');
}
{
  const s = fresh('prison'), p = s.player;
  p.ctl.bomb = true;
  for (let i = 0; i < 60; i++) s.weapons(p, SIM_DT);
  assert.equal(p.bombs, 3, 'holding the release input drops one bomb');
  p.ctl.bomb = false;
  s.weapons(p, SIM_DT);
  p.ctl.bomb = true;
  s.weapons(p, SIM_DT);
  assert.equal(p.bombs, 2, 'a second press drops another bomb');
}
console.log('PASS: prison wall strikes from both starts, swept roofs and walls, collateral and withdrawal');

{
  const s = fresh('prison'), m = s.mission, p = s.player, [engine] = m.target.train;
  const initialZ = engine.z;
  let lightShots = 0, heavyShots = 0;
  for (let i = 0; i < 600; i++) {
    m.beforeStep(SIM_DT);
    s.time += SIM_DT;
    p.pos.set(engine.x + 105, engine.y + 125, engine.z + 550);
    s.airDefence(SIM_DT);
    lightShots += s.events.filter(e => e.t === 'gun' && e.kind === 'aa').length;
    heavyShots += s.events.filter(e => e.t === 'flakfire' && e.gun.wagon).length;
    s.events.length = 0;
  }
  assert.ok(lightShots > 0 && heavyShots > 0, 'the moving train fires both kinds of AA');
  assert.ok(engine.z < initialZ - 130);
  assert.ok(m.target.guns.every(g => g.z === g.wagon.z && g.vz < 0));
  m.beforeStep(110);
  assert.ok(m.target.guns.every(g => g.z === g.wagon.z && g.vz > 0), 'the whole train reverses in the yard');
  const gun = m.target.guns[0];
  m.bulletHitStructure(gun, p, 'cannon', .5);
  assert.ok(gun.alive && gun.suppressedUntil > s.time, 'a cannon hit temporarily suppresses a live mount');
  m.target.guns[1].alive = false;
  p.pos.set(gun.x + 120, gun.y + 125, gun.z + 400);
  gun.trackingId = p.id;
  gun.cool = 0;
  s.airDefence(SIM_DT);
  assert.ok(!s.events.some(e => e.t === 'gun' && e.kind === 'aa'), 'the suppressed mount cannot fire');
  s.time = gun.suppressedUntil + SIM_DT;
  s.airDefence(SIM_DT);
  assert.ok(s.events.some(e => e.t === 'gun' && e.kind === 'aa'), 'the mount resumes firing after suppression');
  s.damageStructure(gun.wagon, gun.wagon.hp, p);
  const stopZ = engine.z;
  m.beforeStep(10);
  assert.equal(engine.z, stopZ, 'a destroyed wagon stops the patrol');
  assert.equal(gun.alive, false, 'the destroyed wagon takes its mount out of action');
  const restarted = fresh('prison').mission;
  assert.equal(restarted.target.train[0].z, initialZ);
  assert.ok(restarted.target.guns.every(g => g.alive && !g.suppressedUntil));
}

{
  const s = fresh('prison'), m = s.mission, p = s.player, altitude = p.pos.y;
  m.orderWingmen('suppress');
  let suppressed = false;
  while (!suppressed && s.time < 42) {
    const trim = 16 * DEG * (p.type.vs / p.speed) ** 2;
    const climb = clamp((altitude - p.pos.y) * .16, -8, 8);
    p.ctl.pitch = clamp((trim + Math.atan2(climb, p.speed) - p.pitchAngle) * 4 - p.w.x * .25, -.5, .6);
    p.ctl.throttle = clamp(.50 + (120 - p.speed) * .035, .08, 1);
    tick(s);
    suppressed = m.target.guns.some(g => g.alive && g.suppressedUntil > s.time);
  }
  assert.ok(suppressed, 'a wingman physically strafes and temporarily suppresses the moving train');
  assert.equal(m.damagedBuildings.size, 0, 'the rail approach spares the occupied blocks');
  assert.ok(m.flight.every(a => a.alive), 'all wingmen can survive the suppression pass');
}

for (const [label, heightOffset, crossOffset] of [['BARRAGE BALLOON', 0, 0], ['BALLOON TETHER', -30, 5]]) {
  const s = fresh('prison'), m = s.mission, p = s.player;
  const balloon = m.target.balloons.reduce((highest, t) => t.y > highest.y ? t : highest);
  p.q.setHPR(Math.PI, 0, 0); p.updateBasis();
  p.pos.set(balloon.x + crossOffset, balloon.y + heightOffset, balloon.z + 30);
  m.checkAirObstacle(p, p.pos.x, p.pos.y, balloon.z - 30);
  assert.equal(m.balloonLoss, label, `the ${label.toLowerCase()} catches a swept airframe above 110 m AGL`);
  assert.equal(p.alive, false);
}
{
  const s = fresh('prison'), m = s.mission, p = s.player, balloon = m.target.balloons[0];
  p.pos.set(balloon.x, balloon.y + 35, balloon.z + 30);
  m.checkAirObstacle(p, p.pos.x, p.pos.y, balloon.z - 30);
  assert.ok(p.alive, 'the aircraft can pass above the envelope and the tether');
}
console.log('PASS: moving rail AA, wingman suppression, patrol reset, and swept balloon and tether collisions');

// Full bomber routes, releases and recovery use normal AI controls and flight physics.
for(const key of ['escort','rescue','fortress']) {
  const s=fresh(key);disableDefences(s);let released=0;
  while(!s.result&&s.time<440) {flyEscort(s);s.step(SIM_DT);released+=s.events.filter(e=>e.t==='bombdrop'&&e.ac.opRole==='bomber').length;s.events.length=0;}
  assert.equal(s.result?.winner,0,`${key} route recovers bombers: ${s.mission.reason}`);
  assert.equal(s.mission.recovered.size,s.mission.bombers.length);
  assert.ok(s.player.alive,'test escort survives the route');
  if(key!=='rescue') {assert.ok(released>=20,'bombers physically release loads');assert.ok(s.mission.stragglerAnnounced);assert.ok(s.mission.guardBomber===undefined);}
  assert.ok(s.mission.debrief.totalScore>1000);
  console.log(`PASS: ${key} physically flown and recovered in ${s.time.toFixed(1)}s (${released} bomb releases)`);
}

// Interception success counts only aircraft stopped before release, including damage-forced aborts.
{
  const s=fresh('intercept'),m=s.mission;
  for(const b of m.bombers.slice(0,3))b.hp=b.type.hp*.35;
  m.step(SIM_DT);assert.equal(m.aborted.size,3);assert.equal(s.result.winner,1,'German player victory uses their team');
  assert.ok(m.bombers.slice(0,3).every(b=>b.bombs===0&&b.routeIndex>=3));
  const f=fresh('intercept');for(const b of f.mission.bombers.slice(0,4))f.mission.bombDropped(b);
  f.mission.step(SIM_DT);assert.equal(f.result.winner,0,'four delivered loads defeat interception');
}

// Two finite fighter attacks; they use armed AI and break off rather than chase indefinitely.
{
  const s=fresh('escort'),m=s.mission;m.launchWave();m.launchWave();
  assert.equal(m.interceptors.length,4);
  for(const a of m.interceptors) {assert.ok(a.ammo.some(n=>n>0));assert.ok(a.pilot);s.time=a.attackUntil+1;m.thinkPilot(a.pilot);assert.equal(a.pilot.state,'rtb');}
  s.time=400;for(const b of m.bombers)b.routeIndex=4;m.step(SIM_DT);assert.equal(m.interceptors.length,4);
  const r=fresh('rescue');assert.ok(r.mission.bombers[0].hp<TYPES.boston.hp*.5);assert.ok(r.mission.bombers[0].engineDmg>.3);
}
console.log('PASS: interception abort/delivery outcomes, damaged bomber and finite enemy attacks');

// Torpedo release interlock, ballistic entry, running weapon, swept collision and moving hulls.
{
  const s=fresh('convoy'),m=s.mission,p=s.player,t=m.target.halls[0];
  p.pos.set(t.x-900,35,t.z);p.agl=35;
  assert.equal(s.gunCanSee(m.target.guns[0],p),true,'a ship does not block its own deck gun');
  let aaShots=0;for(let i=0;i<300;i++){s.time+=SIM_DT;s.airDefence(SIM_DT);aaShots+=s.events.filter(e=>e.t==='gun'&&e.kind==='aa').length;s.events.length=0;}
  assert.ok(aaShots>0,'shipboard AA fires real projectiles');
  const initial=t.x;m.beforeStep(10);assert.ok(t.x>initial+40);assert.equal(m.target.guns[0].x,t.x);
  p.pos.y=150;p.agl=150;p.ctl.bomb=true;s.weapons(p,SIM_DT);assert.equal(p.bombs,1);assert.equal(s.bombs.length,0);
  p.pos.y=30;p.agl=30;p.vel.set(95,0,0);p.speed=95;p.q.setHPR(Math.PI/2,0,0);p.updateBasis();
  assert.equal(m.torpedoReleaseStatus(p),'RELEASE READY · B / RMB');
  for (const [field,value,message] of [['agl',14,'CLIMB · AIM 100 FT'],['agl',46,'DESCEND · AIM 100 FT'],['speed',69,'SPEED UP · AIM 210 MPH'],['speed',116,'SLOW DOWN · AIM 210 MPH']]) {
    const previous=p[field];p[field]=value;
    assert.equal(m.torpedoEnvelope(p),false);
    assert.equal(m.torpedoReleaseStatus(p),message);p[field]=previous;
  }
  assert.equal(m.torpedoReleaseStatus({bombs:1,state:'air',pos:p.pos,agl:30,speed:95,bankAngle:13*Math.PI/180,vel:p.vel}),'LEVEL THE WINGS');
  p.vel.y=6;assert.equal(m.torpedoReleaseStatus(p),'STEADY THE HEIGHT');p.vel.y=0;
  s.weapons(p,SIM_DT);assert.equal(p.bombs,0);assert.equal(s.bombs[0].kind,'torpedo18');
  assert.equal(m.torpedoReleaseStatus(p),'TORPEDO EXPENDED');
  let n=0;while(!s.bombs[0]?.running&&n++<200)s.stepBombs(SIM_DT);
  assert.ok(s.bombs[0].running);assert.ok(Math.abs(Math.hypot(s.bombs[0].vx,s.bombs[0].vz)-45)<1e-6);
  const weapon=s.bombs[0];weapon.x=t.x-200;weapon.z=t.z;weapon.vx=1000;weapon.vz=0;
  assert.equal(m.stepTorpedo(weapon,.4),true,'sweep catches a hull crossed within one frame');
  assert.equal(t.alive,false);assert.equal(m.playerHits,1);m.beforeStep(5);assert.ok(t.sink>0);assert.equal(m.target.guns[0].alive,false);
  p.pos.x=m.target.x-4500;p.pos.z=800;m.step(SIM_DT);assert.equal(s.result.winner,0);
  const failed=fresh('convoy');failed.player.bombs=0;for(const a of failed.mission.flight)a.bombs=0;failed.mission.lastDrop=0;failed.time=20;failed.mission.step(SIM_DT);assert.equal(failed.result.winner,1);
}
// Wingmen fly the low torpedo approach and release their own weapons; time alone cannot sink a ship.
{
  const s=fresh('convoy'),p=s.player,m=s.mission;for(const g of m.target.guns)g.alive=false;
  m.orderWingmen('strike');let releases=0;
  while(s.time<65) {
    const trim=16*DEG*(p.type.vs/Math.max(p.speed,p.type.vs))**2;
    p.ctl.pitch=clamp((trim+Math.atan2((100-p.pos.y)*.15,p.speed)-p.pitchAngle)*4-p.w.x*.25,-.5,.6);
    p.ctl.throttle=clamp(.3+(100-p.speed)*.04,.1,.7);
    s.step(SIM_DT);releases+=s.events.filter(e=>e.t==='bombdrop'&&!e.ac.isPlayer).length;s.events.length=0;
  }
  assert.equal(releases,3);assert.ok(m.target.halls.some(t=>!t.alive&&!t.escort),'physical wing torpedoes hit a moving merchant');
  assert.equal(m.playerDrops,0);
}
console.log('PASS: torpedo envelope, moving ships, water run, swept impacts, sinking and escape');

// Precision bombing damages the actual objective and explicitly checks nearby protected housing.
{
  const s=fresh('precision'),m=s.mission,t=m.target.halls[0];
  s.bombImpact({x:t.x,y:t.y,z:t.z,kind:'bomb500',team:0,owner:s.player},t.y);
  assert.equal(t.alive,false);assert.equal(m.collateral,0);assert.equal(m.playerHits,1);
  s.player.pos.z=1000;m.step(SIM_DT);assert.equal(s.result.winner,0);
  const bad=fresh('precision'),h=bad.mission.target.protected[1];
  bad.bombImpact({x:h.x,y:h.y,z:h.z,kind:'bomb500',team:0,owner:bad.player},h.y);bad.mission.step(SIM_DT);
  assert.ok(bad.mission.collateral>0);assert.equal(bad.result.winner,1);
  const strafe=fresh('precision'),house=strafe.mission.target.protected[1];
  assert.equal(strafe.bulletStructures(house.x,house.z,0,'cannon',strafe.player,5),true);strafe.mission.step(SIM_DT);assert.equal(strafe.result.winner,1);
  const miss=fresh('precision');miss.mission.approached=true;miss.player.pos.z=7000;miss.mission.step(SIM_DT);assert.equal(miss.result.winner,1);
}
console.log('PASS: precise hit/escape, protected housing and single-pass failure');
console.log('ALL OPERATION TESTS PASSED');
