import assert from 'node:assert/strict';
import { FoosballSimulation } from '../src/game/physics.js';
import { TABLE } from '../src/game/constants.js';

function makeSeededRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// 1. Goal geometry clearance invariant (gateWidth >= ballDiameter * 2.2)
const ballDiameter = TABLE.ballRadius * 2;
assert.ok(
  TABLE.goalWidth >= ballDiameter * 2.2,
  `Goal width ${TABLE.goalWidth} too tight for ball diameter ${ballDiameter}`
);
console.log(`PASS: Goal clearance ratio = ${(TABLE.goalWidth / ballDiameter).toFixed(2)}× ball diameter`);

// 2. Zero tunneling & finite bounds across 1,800 ticks (30 simulated seconds) at turbo speed
const events = [];
const sim = new FoosballSimulation({
  mode: 'ai',
  aiDifficulty: 'turbo',
  rng: makeSeededRng(1337),
  onEvent: (ev) => events.push(ev),
});
sim.phase = 'playing';
sim.launchKickoffBall(1);

for (let i = 0; i < 1800; i++) {
  // Drive P1 dynamically too
  sim.setPlayerInput(1, {
    slide: Math.sin(i * 0.08),
    kickPressed: i % 25 === 0,
  });
  sim.step(TABLE.fixedDt);

  for (const rod of sim.rods) {
    assert.ok(Number.isFinite(rod.x), 'Rod X must be finite');
    assert.ok(Math.abs(rod.x) <= rod.maxSlide + 0.001, `Rod ${rod.id} exceeded slide bounds: ${rod.x}`);
  }
  for (const b of sim.balls) {
    assert.ok(Number.isFinite(b.x) && Number.isFinite(b.z), 'Ball coords must be finite');
    assert.ok(
      Math.abs(b.x) <= TABLE.halfW + 0.2,
      `Ball tunneled through side wall: x=${b.x}`
    );
    assert.ok(
      Math.abs(b.z) <= TABLE.halfL + TABLE.goalDepth + 0.5,
      `Ball tunneled past end wall/goal: z=${b.z}`
    );
    assert.ok(b.y >= TABLE.ballRadius - 0.01, `Ball fell below floor: y=${b.y}`);
  }
}
console.log(`PASS: 30s turbo simulation (max speed ${sim.stats.maxBallSpeed.toFixed(1)}, events=${events.length}) — zero tunneling`);

// 3. Verify powerup pickup mechanics (Thunder + Freeze + Twinball)
const sim2 = new FoosballSimulation({ mode: 'local2p', rng: makeSeededRng(99) });
sim2.phase = 'playing';
const orb = sim2.spawnPowerup('twinball');
sim2.balls[0].x = orb.x;
sim2.balls[0].z = orb.z;
sim2.balls[0].lastTeam = 1;
sim2.step(TABLE.fixedDt);
assert.ok(sim2.balls.length >= 2, 'Twinball powerup must spawn a second ball');
assert.equal(sim2.balls[1].kind, 'gold', 'Twinball bonus ball must be gold');

sim2.applyPowerup(1, 'freeze');
assert.ok(sim2.effects[2].freeze > 0, 'Freeze must apply to rival team');
assert.ok(sim2.rods.some((r) => r.team === 2 && r.frozenTimer > 0), 'Rival non-GK rods must freeze');
console.log('PASS: Powerup pickup, gold ball spawn, and freeze effect verified');

// 4. Verify Arena Twists (wide goals & multiball)
sim2.triggerTwist('wide_goals');
assert.equal(sim2.targetGoalWidth, TABLE.wideGoalWidth, 'Wide goals twist must expand targetGoalWidth');
sim2.clearEffects();
assert.equal(sim2.targetGoalWidth, TABLE.goalWidth, 'Clearing effects must restore goal width');
console.log('PASS: Arena Twist expansion & cleanup verified');

// 5. Verify Goal scoring & Gold ball 2-point bonus
const sim3 = new FoosballSimulation({ mode: 'local2p', targetScore: 7 });
sim3.phase = 'playing';
sim3.balls[0].x = 0;
sim3.balls[0].z = -TABLE.halfL - 0.35;
sim3.balls[0].vz = -10;
sim3.step(TABLE.fixedDt);
assert.equal(sim3.score[1], 1, 'Blue must score 1 point on standard ball crossing -Z goal');

sim3.phase = 'playing';
sim3.hitStopTimer = 0;
sim3.balls[0].x = 0;
sim3.balls[0].z = 0;
sim3.balls[0].vz = 0;
sim3.spawnBall({ kind: 'gold', x: 0, z: TABLE.halfL + 0.35, vz: 10 });
sim3.step(TABLE.fixedDt);
assert.equal(sim3.score[2], 2, 'Red must score 2 points on gold ball crossing +Z goal');
console.log('PASS: Standard (1 pt) and Gold ball (2 pt) scoring verified');

// 6. Snapshot round-trip for Wi-Fi LAN multiplayer
const snap = sim3.getSnapshot();
const clientSim = new FoosballSimulation({ mode: 'lan_client' });
clientSim.applySnapshot(snap, 1.0);
assert.equal(clientSim.score[1], sim3.score[1]);
assert.equal(clientSim.score[2], sim3.score[2]);
assert.equal(clientSim.balls.length, sim3.balls.length);
console.log('PASS: LAN snapshot serialization & client sync verified');

// 7. Directional kick sign invariants (Right-Hand Rule around +X matching Three.js!)
// Blue (team=1) attacks -Z => +rotation.x swings hanging boot (0,-L,0) toward -Z.
// Red  (team=2) attacks +Z => -rotation.x swings hanging boot (0,-L,0) toward +Z.
function testKick({ team, kickDir, expectAngleSign, expectBallVzSign, label }) {
  const s = new FoosballSimulation({ mode: 'local2p', rng: makeSeededRng(7) });
  s.phase = 'playing';
  const rod = s.rods.find((r) => r.team === team && r.role === 'fwd');
  assert.ok(rod, `Missing fwd rod for team ${team}`);
  // Place ball right under striker center player
  s.balls[0].x = rod.x + rod.offsets[1];
  s.balls[0].z = rod.z;
  s.balls[0].vx = 0;
  s.balls[0].vz = 0;
  s.balls[0].y = TABLE.ballRadius;

  s.triggerKick(team, 0.85, kickDir);
  // Step 4 frames (~66ms) into peak strike
  for (let i = 0; i < 4; i++) s.step(TABLE.fixedDt);

  assert.ok(
    Math.sign(rod.angle) === expectAngleSign,
    `${label}: expected rod.angle sign ${expectAngleSign}, got ${rod.angle.toFixed(3)}`
  );
  assert.ok(
    Math.sign(s.balls[0].vz) === expectBallVzSign && Math.abs(s.balls[0].vz) > 10,
    `${label}: expected ball.vz sign ${expectBallVzSign} and |vz|>10, got ${s.balls[0].vz.toFixed(2)}`
  );

  // After swing completes (~0.35s), rod should smoothly return close to neutral vertical (0 rad)
  for (let i = 0; i < 25; i++) s.step(TABLE.fixedDt);
  assert.ok(Math.abs(rod.angle) < 0.15, `${label}: rod must return to neutral after kick, got ${rod.angle.toFixed(3)}`);
}

testKick({ team: 1, kickDir: 1, expectAngleSign: 1, expectBallVzSign: -1, label: 'Blue Forward Kick (-Z)' });
testKick({ team: 1, kickDir: -1, expectAngleSign: -1, expectBallVzSign: 1, label: 'Blue Back Kick (+Z)' });
testKick({ team: 2, kickDir: 1, expectAngleSign: -1, expectBallVzSign: 1, label: 'Red Forward Kick (+Z)' });
testKick({ team: 2, kickDir: -1, expectAngleSign: 1, expectBallVzSign: -1, label: 'Red Back Kick (-Z)' });
console.log('PASS: Both teams kick cleanly in BOTH directions matching 3D Three.js right-hand rule');

// 8. Hold-to-charge produces stronger kick than quick tap
function measureReleaseSpeed(holdFrames) {
  const s = new FoosballSimulation({ mode: 'local2p', rng: makeSeededRng(11) });
  s.phase = 'playing';
  const rod = s.rods.find((r) => r.team === 1 && r.role === 'fwd');
  s.balls[0].x = rod.x + rod.offsets[1];
  s.balls[0].z = rod.z;
  s.balls[0].vx = 0;
  s.balls[0].vz = 0;
  s.setPlayerInput(1, { slide: 0, kickPressed: true });
  for (let i = 0; i < holdFrames; i++) {
    s.balls[0].x = rod.x + rod.offsets[1];
    s.balls[0].z = rod.z;
    s.balls[0].vx = 0;
    s.balls[0].vz = 0;
    s.step(TABLE.fixedDt);
  }
  // Verify Blue windup pulls feet back (negative rotation.x) before snap
  if (holdFrames >= 10) {
    assert.ok(rod.angle < -0.1, `Blue windup must pull feet backward (negative angle), got ${rod.angle.toFixed(3)}`);
  }
  s.setPlayerInput(1, { slide: 0, kickPressed: false });
  for (let i = 0; i < 3; i++) s.step(TABLE.fixedDt);
  return Math.abs(s.balls[0].vz);
}

const tapSpd = measureReleaseSpeed(3);
const chargeSpd = measureReleaseSpeed(28);
assert.ok(
  chargeSpd > tapSpd + 3.0,
  `Charged kick (${chargeSpd.toFixed(1)}) must be noticeably faster than tap (${tapSpd.toFixed(1)})`
);
console.log(`PASS: Hold-to-charge shot (${chargeSpd.toFixed(1)}) > quick tap (${tapSpd.toFixed(1)})`);

