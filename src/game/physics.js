import {
  TABLE,
  ROD_LAYOUT,
  POWERUP_DEFS,
  TWIST_DEFS,
  DEFAULT_PHYSICS_TUNING,
} from './constants.js';

/**
 * Pure, deterministic, DOM-free fixed-timestep 3D foosball physics simulation.
 * Shared across local solo/AI, same-device 2P, host-authoritative Wi-Fi LAN, and Node invariant tests.
 */
export class FoosballSimulation {
  constructor(options = {}) {
    this.targetScore = options.targetScore ?? 7;
    this.matchTimeLimit = options.matchTimeLimit ?? 0; // 0 = untimed first-to-target
    this.mode = options.mode ?? 'ai'; // 'ai' | 'local2p' | 'lan_host' | 'lan_client'
    this.aiDifficulty = options.aiDifficulty ?? 'pro'; // 'rookie' | 'pro' | 'turbo'
    this.tuning = { ...DEFAULT_PHYSICS_TUNING, ...(options.tuning || {}) };
    this.onEvent = options.onEvent ?? (() => {});
    this.rng = options.rng ?? Math.random;

    this.rods = ROD_LAYOUT.map((def) => ({
      ...def,
      x: 0,
      targetX: 0,
      vx: 0,
      angle: 0, // Right-hand rule around +X: +angle swings feet (0,-L,0) toward -Z (Blue attack!)
      angVel: 0,
      kickTimer: 0,
      kickDir: 0, // +1 forward (toward rival goal), -1 back-kick (toward own goal)
      kickDuration: 0.24,
      charge: 0,
      frozenTimer: 0,
    }));

    this.inputs = {
      1: { slide: 0, kickPressed: false, kickHeldTime: 0, charge: 0, backKickQueued: false, bias: 0 },
      2: { slide: 0, kickPressed: false, kickHeldTime: 0, charge: 0, backKickQueued: false, bias: 0 },
    };
    this.hitCooldowns = new Map(); // `${ballId}:${rodId}` -> remaining seconds

    this.resetMatch(false);
  }

  resetMatch(emitEvent = true) {
    this.score = { 1: 0, 2: 0 };
    this.phase = 'kickoff'; // 'menu' | 'kickoff' | 'playing' | 'goal' | 'gameover'
    this.phaseTimer = 1.1;
    this.elapsed = 0;
    this.timeLeft = this.matchTimeLimit;
    this.winner = 0;
    this.lastScorer = 0;
    this.hitStopTimer = 0;
    this.shakeIntensity = 0;
    this.twistClock = this.tuning.twistIntervalSec;
    this.powerupClock = 5.5;
    this.stallTimer = 0;
    this.activeTwist = null; // { id, label, icon, color, timeLeft, duration }
    this.powerupOrbs = []; // [{ id, defId, x, z, radius, age }]
    this.orbSeq = 1;
    this.ballSeq = 1;
    this.surge = { 1: 0, 2: 0 }; // 0..100 super meter per team
    this.effects = {
      1: { thunder: 0, magnet: 0, shield: 0, giant: 0, freeze: 0 },
      2: { thunder: 0, magnet: 0, shield: 0, giant: 0, freeze: 0 },
    };
    this.goalWidth = TABLE.goalWidth;
    this.targetGoalWidth = TABLE.goalWidth;
    this.balls = [];
    this.hitCooldowns.clear();
    this.lastKickoffTeam = 2;
    this.stats = {
      shots: { 1: 0, 2: 0 },
      powerups: { 1: 0, 2: 0 },
      maxBallSpeed: 0,
    };

    for (const rod of this.rods) {
      rod.x = 0;
      rod.targetX = 0;
      rod.vx = 0;
      rod.angle = 0;
      rod.angVel = 0;
      rod.kickTimer = 0;
      rod.kickDir = 0;
      rod.charge = 0;
      rod.frozenTimer = 0;
    }

    this.spawnBall({ kind: 'standard', x: 0, z: 0, vx: 0, vz: 0 });
    if (emitEvent) this.onEvent({ type: 'match_reset' });
  }

  setMode(mode, aiDifficulty) {
    this.mode = mode;
    if (aiDifficulty) this.aiDifficulty = aiDifficulty;
  }

  setPlayerInput(team, { slide, kickPressed, bias = 0 }) {
    const inp = this.inputs[team];
    if (!inp) return;
    if (typeof slide === 'number' && Number.isFinite(slide)) {
      inp.slide = Math.max(-1, Math.min(1, slide));
    }
    if (typeof bias === 'number' && Number.isFinite(bias)) {
      inp.bias = Math.max(-1, Math.min(1, bias));
    }
    const pressed = Boolean(kickPressed);
    // True hold-to-charge, snap-on-release! Quick tap fires crisp quick kick.
    if (!pressed && inp.kickPressed) {
      const chargePower = inp.kickHeldTime < 0.14 ? 0.55 : Math.min(1.0, 0.45 + inp.charge * 0.55);
      this.triggerKick(team, chargePower, 1);
      inp.kickHeldTime = 0;
      inp.charge = 0;
    } else if (pressed && !inp.kickPressed) {
      inp.kickHeldTime = 0;
    }
    inp.kickPressed = pressed;
  }

  /**
   * Direct crisp kick trigger (supports BOTH directions: forward=+1 toward rival goal, back=-1 toward own goal).
   * Right-hand rule around +X: a hanging foot (0, -L, 0) rotated by +angle swings toward -Z (Blue attack direction!).
   */
  triggerKick(team, chargeOverride = null, kickDir = 1) {
    const inp = this.inputs[team];
    if (!inp) return;
    const eff = this.effects[team];
    if (eff.freeze > 0) return;

    const dirSign = kickDir < 0 ? -1 : 1; // +1 = forward toward opponent goal, -1 = reverse/back-heel kick
    const powerCharge =
      chargeOverride !== null
        ? Math.max(0.28, Math.min(1.0, chargeOverride))
        : Math.max(0.45, inp.charge);

    // Three.js rotation.x sign so feet swing toward the intended goal:
    // Team 1 (Blue) attacks -Z => +rotation.x swings feet toward -Z.
    // Team 2 (Red)  attacks +Z => -rotation.x swings feet toward +Z.
    const attackRotSign = team === 1 ? 1 : -1;
    const rotSign = attackRotSign * dirSign;
    let kickedAny = false;

    for (const rod of this.rods) {
      if (rod.team !== team || rod.frozenTimer > 0) continue;
      if (rod.kickTimer > 0.16) continue;
      rod.kickDuration = 0.28;
      rod.kickTimer = rod.kickDuration;
      rod.kickDir = dirSign;
      rod.angVel = rotSign * (19.0 + 10.0 * powerCharge) * this.tuning.kickPowerMult;
      rod.charge = powerCharge;
      kickedAny = true;
    }

    if (kickedAny) {
      inp.charge = 0;
      this.stats.shots[team] += 1;
      this.onEvent({ type: 'kick', team, power: powerCharge, dir: dirSign });
    }
  }

  spawnBall({ kind = 'standard', x = 0, z = 0, vx = 0, vz = 0, y = 1.6, vy = 0 } = {}) {
    const ball = {
      id: this.ballSeq++,
      kind, // 'standard' | 'gold' | 'chrome'
      x,
      y,
      z,
      vx,
      vy,
      vz,
      spin: 0,
      lastTeam: 0,
      thunderArmed: false,
      magnetTeam: 0,
      age: 0,
    };
    this.balls.push(ball);
    return ball;
  }

  launchKickoffBall(servingTeam) {
    const b = this.balls[0];
    if (!b) {
      this.spawnBall({ kind: 'standard', x: 0, z: 0 });
    }
    const ball = this.balls[0];
    ball.x = 0;
    ball.z = 0;
    ball.y = TABLE.ballRadius + 0.95;
    ball.vy = 0;
    const angle = (this.rng() - 0.5) * 0.65;
    const speed = 7.6 * this.tuning.speedMult;
    const dirZ = servingTeam === 1 ? 1 : -1;
    ball.vx = Math.sin(angle) * speed * 0.85;
    ball.vz = Math.cos(angle) * speed * dirZ * 0.68;
    ball.spin = (this.rng() - 0.5) * 3.0;
    ball.thunderArmed = false;
    ball.magnetTeam = 0;
    ball.lastTeam = 0;
    this.stallTimer = 0;
    this.onEvent({ type: 'kickoff', team: servingTeam });
  }

  spawnPowerup(defId = null) {
    if (this.powerupOrbs.length >= 2 && !defId) return null;
    const def = defId
      ? POWERUP_DEFS.find((p) => p.id === defId)
      : POWERUP_DEFS[Math.floor(this.rng() * POWERUP_DEFS.length)];
    if (!def) return null;

    // Place in playable midfield / attacking lanes away from rod axes
    const safeZones = [
      { x: -3.2 + this.rng() * 6.4, z: 0 },
      { x: -3.6 + this.rng() * 7.2, z: 2.5 },
      { x: -3.6 + this.rng() * 7.2, z: -2.5 },
    ];
    const spot = safeZones[Math.floor(this.rng() * safeZones.length)];
    const orb = {
      id: this.orbSeq++,
      defId: def.id,
      x: Math.max(-TABLE.halfW + 1.2, Math.min(TABLE.halfW - 1.2, spot.x)),
      z: spot.z,
      radius: 0.58,
      age: 0,
    };
    this.powerupOrbs.push(orb);
    this.onEvent({ type: 'powerup_spawn', orb, def });
    return orb;
  }

  applyPowerup(team, defId) {
    const def = POWERUP_DEFS.find((p) => p.id === defId);
    if (!def) return;
    const rival = team === 1 ? 2 : 1;
    this.stats.powerups[team] += 1;

    switch (defId) {
      case 'thunder':
        this.effects[team].thunder = def.duration;
        break;
      case 'freeze':
        this.effects[rival].freeze = def.duration;
        for (const r of this.rods) {
          if (r.team === rival && r.role !== 'gk') {
            r.frozenTimer = def.duration;
            r.vx = 0;
            r.angVel = 0;
          }
        }
        break;
      case 'shield':
        this.effects[team].shield = def.duration;
        break;
      case 'twinball':
        if (this.balls.length < 4) {
          const dir = team === 1 ? -1 : 1;
          this.spawnBall({
            kind: 'gold',
            x: (this.rng() - 0.5) * 3.0,
            z: 0,
            y: 2.2,
            vx: (this.rng() - 0.5) * 6,
            vz: dir * 7.5,
          });
        }
        break;
      case 'magnet':
        this.effects[team].magnet = def.duration;
        break;
      case 'giant':
        this.effects[team].giant = def.duration;
        break;
    }

    this.surge[team] = Math.min(100, this.surge[team] + 18);
    this.onEvent({ type: 'powerup_pickup', team, def });
  }

  triggerTwist(twistId = null) {
    const def = twistId
      ? TWIST_DEFS.find((t) => t.id === twistId)
      : TWIST_DEFS[Math.floor(this.rng() * TWIST_DEFS.length)];
    if (!def) return null;

    this.activeTwist = {
      id: def.id,
      label: def.label,
      icon: def.icon,
      color: def.color,
      duration: def.duration,
      timeLeft: def.duration,
    };

    if (def.id === 'wide_goals') {
      this.targetGoalWidth = TABLE.wideGoalWidth;
    } else if (def.id === 'multiball' && this.balls.length < 3) {
      this.spawnBall({
        kind: 'chrome',
        x: (this.rng() - 0.5) * 2.4,
        z: 0,
        y: 2.4,
        vx: (this.rng() - 0.5) * 7.5,
        vz: (this.rng() > 0.5 ? 1 : -1) * 8.0,
      });
    }

    this.twistClock = this.tuning.twistIntervalSec;
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.35);
    this.onEvent({ type: 'twist_start', twist: this.activeTwist });
    return this.activeTwist;
  }

  clearEffects() {
    this.activeTwist = null;
    this.targetGoalWidth = TABLE.goalWidth;
    this.powerupOrbs = [];
    for (const team of [1, 2]) {
      this.effects[team] = { thunder: 0, magnet: 0, shield: 0, giant: 0, freeze: 0 };
    }
    for (const r of this.rods) r.frozenTimer = 0;
    if (this.balls.length > 1) {
      this.balls = [this.balls[0]];
    }
    this.onEvent({ type: 'effects_cleared' });
  }

  awardGoal(scoringTeam, ballKind = 'standard', scoredBallId = null) {
    const pts = ballKind === 'gold' ? 2 : 1;
    this.score[scoringTeam] += pts;
    this.lastScorer = scoringTeam;
    this.surge[scoringTeam === 1 ? 2 : 1] = Math.min(100, this.surge[scoringTeam === 1 ? 2 : 1] + 25);
    this.hitStopTimer = 0.085;
    this.shakeIntensity = 0.65;
    this.lastKickoffTeam = scoringTeam === 1 ? 2 : 1;

    this.onEvent({
      type: 'goal',
      team: scoringTeam,
      points: pts,
      ballKind,
      score: { ...this.score },
    });

    // If bonus ball scored while other balls remain, keep frenzy rolling!
    if (scoredBallId !== null && this.balls.length > 1 && ballKind !== 'standard') {
      this.balls = this.balls.filter((b) => b.id !== scoredBallId);
      if (this.score[scoringTeam] >= this.targetScore) {
        this.phase = 'gameover';
        this.winner = scoringTeam;
        this.onEvent({ type: 'gameover', winner: scoringTeam, score: { ...this.score } });
      }
      return;
    }

    if (this.score[scoringTeam] >= this.targetScore) {
      this.phase = 'gameover';
      this.winner = scoringTeam;
      this.phaseTimer = 0;
      this.onEvent({ type: 'gameover', winner: scoringTeam, score: { ...this.score } });
      return;
    }

    this.phase = 'goal';
    this.phaseTimer = 1.65;
  }

  step(dt) {
    const clampedDt = Math.min(0.05, Math.max(0, dt));
    if (this.phase === 'menu' || this.phase === 'gameover') return;

    this.shakeIntensity = Math.max(0, this.shakeIntensity - clampedDt * 2.2);

    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - clampedDt);
      return;
    }

    // Smooth goal width transitions
    this.goalWidth += (this.targetGoalWidth - this.goalWidth) * Math.min(1, clampedDt * 5.0);

    // Update timers
    for (const team of [1, 2]) {
      const eff = this.effects[team];
      for (const k of Object.keys(eff)) {
        if (eff[k] > 0) eff[k] = Math.max(0, eff[k] - clampedDt);
      }
    }

    if (this.activeTwist) {
      this.activeTwist.timeLeft -= clampedDt;
      if (this.activeTwist.timeLeft <= 0) {
        const ended = this.activeTwist;
        this.activeTwist = null;
        if (ended.id === 'wide_goals') this.targetGoalWidth = TABLE.goalWidth;
        this.onEvent({ type: 'twist_end', twist: ended });
      }
    }

    // Match timer (when timed mode)
    if (this.phase === 'playing' && this.matchTimeLimit > 0) {
      this.timeLeft = Math.max(0, this.timeLeft - clampedDt);
      if (this.timeLeft === 0 && this.score[1] !== this.score[2]) {
        this.phase = 'gameover';
        this.winner = this.score[1] > this.score[2] ? 1 : 2;
        this.onEvent({ type: 'gameover', winner: this.winner, score: { ...this.score } });
        return;
      }
    }

    if (this.phase === 'kickoff') {
      this.phaseTimer -= clampedDt;
      this.updateRods(clampedDt);
      if (this.phaseTimer <= 0) {
        this.phase = 'playing';
        this.launchKickoffBall(this.lastKickoffTeam);
      }
      return;
    }

    if (this.phase === 'goal') {
      this.phaseTimer -= clampedDt;
      this.updateRods(clampedDt);
      // Let ball tumble gently inside the goal net box during celebration
      const maxNetZ = TABLE.halfL + TABLE.goalDepth - TABLE.ballRadius;
      const maxNetX = Math.max(0.5, this.goalWidth * 0.5 - TABLE.ballRadius);
      for (const b of this.balls) {
        b.vx *= 0.88;
        b.vz *= 0.88;
        b.x += b.vx * clampedDt;
        b.z += b.vz * clampedDt;
        if (Math.abs(b.z) > maxNetZ) {
          b.z = Math.sign(b.z) * maxNetZ;
          b.vz = -b.vz * 0.35;
        }
        if (Math.abs(b.z) > TABLE.halfL && Math.abs(b.x) > maxNetX) {
          b.x = Math.sign(b.x) * maxNetX;
          b.vx = -b.vx * 0.4;
        }
        b.y = Math.max(TABLE.ballRadius, b.y - 9.8 * clampedDt);
      }
      if (this.phaseTimer <= 0) {
        this.balls = [];
        this.spawnBall({ kind: 'standard', x: 0, z: 0, y: 1.5 });
        this.phase = 'kickoff';
        this.phaseTimer = 0.85;
      }
      return;
    }

    // Active play
    this.elapsed += clampedDt;

    // Decrement per-(ball, rod) kick hit cooldowns
    for (const [key, ttl] of this.hitCooldowns) {
      const next = ttl - clampedDt;
      if (next <= 0) this.hitCooldowns.delete(key);
      else this.hitCooldowns.set(key, next);
    }

    // Charge-and-release input handling (tap fires quick kick; hold charges power shot & fires on release)
    for (const team of [1, 2]) {
      const inp = this.inputs[team];
      if (inp.kickPressed && this.effects[team].freeze <= 0) {
        inp.kickHeldTime += clampedDt;
        inp.charge = Math.min(1, inp.kickHeldTime / 0.48);
      } else {
        inp.charge = Math.max(0, inp.charge - clampedDt * 4.5);
      }
    }

    // AI drives Team 2 when in solo AI mode
    if (this.mode === 'ai') {
      this.updateAI(clampedDt);
    }

    // Spawn powerups & trigger periodic Arena Twists
    this.powerupClock -= clampedDt;
    if (this.powerupClock <= 0) {
      this.spawnPowerup();
      this.powerupClock = this.tuning.powerupIntervalSec * (0.8 + this.rng() * 0.4);
    }

    this.twistClock -= clampedDt;
    if (this.twistClock <= 0 && !this.activeTwist) {
      this.triggerTwist();
    }

    for (const orb of this.powerupOrbs) orb.age += clampedDt;

    // Sub-stepped physics to prevent tunneling at high Thunder Shot speeds
    const subDt = clampedDt / TABLE.subSteps;
    for (let s = 0; s < TABLE.subSteps; s++) {
      if (this.phase !== 'playing') break;
      this.updateRods(subDt);
      this.updateBalls(subDt);
    }

    // Anti-stall rule: gently nudge a trapped stationary ball
    const mainBall = this.balls[0];
    if (mainBall) {
      const speed = Math.hypot(mainBall.vx, mainBall.vz);
      if (speed < 0.75) {
        this.stallTimer += clampedDt;
        if (this.stallTimer > 2.2) {
          this.stallTimer = 0;
          const pushX = (mainBall.x > 0 ? -1 : 1) * (2.6 + this.rng() * 2.2);
          const pushZ = (mainBall.z > 0 ? -1 : 1) * (3.2 + this.rng() * 2.4);
          mainBall.vx += pushX;
          mainBall.vz += pushZ;
          mainBall.vy = 2.8;
          this.onEvent({ type: 'unstall' });
        }
      } else {
        this.stallTimer = 0;
      }
    }
  }

  updateAI(dt) {
    const ball = this.balls.reduce((best, cur) => {
      if (!best) return cur;
      return cur.z < best.z ? cur : best; // prioritize closest threat to Red goal (-Z)
    }, null);
    if (!ball) return;

    const cfg =
      this.aiDifficulty === 'rookie'
        ? { react: 0.085, jitter: 1.05, kickProb: 0.08, maxSpeed: 0.62 }
        : this.aiDifficulty === 'turbo'
          ? { react: 0.28, jitter: 0.14, kickProb: 0.34, maxSpeed: 1.0 }
          : { react: 0.17, jitter: 0.42, kickProb: 0.2, maxSpeed: 0.85 };

    // Choose target offset relative to nearest Red rod figure
    const aimOffset = Math.sin(this.elapsed * 2.7) * cfg.jitter;
    const desired = Math.max(-1, Math.min(1, ((ball.x + aimOffset) / 2.25) * cfg.maxSpeed));
    const cur = this.inputs[2].slide;
    this.inputs[2].slide = cur + (desired - cur) * Math.min(1, dt * 60 * cfg.react);

    // Kick when ball comes within reach on the offensive side of a Red rod
    for (const rod of this.rods) {
      if (rod.team !== 2 || rod.frozenTimer > 0) continue;
      const dz = ball.z - rod.z;
      if (dz > -0.25 && dz < 1.15) {
        const hitClose = rod.offsets.some((off) => Math.abs(rod.x + off - ball.x) < 1.05);
        if (hitClose && this.rng() < cfg.kickProb) {
          this.triggerKick(2, this.aiDifficulty === 'turbo' ? 0.92 : 0.68);
          break;
        }
      }
    }
  }

  updateRods(dt) {
    for (const rod of this.rods) {
      if (rod.frozenTimer > 0) {
        rod.frozenTimer = Math.max(0, rod.frozenTimer - dt);
        rod.vx = 0;
        rod.angVel = 0;
        continue;
      }

      const inp = this.inputs[rod.team];
      // Tight, responsive rod sliding matching direct touch/drag feel
      const target = Math.max(-rod.maxSlide, Math.min(rod.maxSlide, inp.slide * rod.maxSlide));
      const stiffness = rod.role === 'gk' ? 30 : 26;
      const prevX = rod.x;
      rod.x += (target - rod.x) * Math.min(1, dt * stiffness);
      rod.x = Math.max(-rod.maxSlide, Math.min(rod.maxSlide, rod.x));
      rod.vx = dt > 0 ? (rod.x - prevX) / dt : 0;

      if (rod.kickTimer > 0) {
        rod.kickTimer = Math.max(0, rod.kickTimer - dt);
        const progress = 1 - rod.kickTimer / Math.max(0.01, rod.kickDuration);
        const attackRotSign = rod.team === 1 ? 1 : -1;
        const swingSign = attackRotSign * (rod.kickDir || 1);
        if (progress < 0.42) {
          // Fast whip forward/back strike
          const t = progress / 0.42;
          rod.angle = swingSign * (1.32 + rod.charge * 0.28) * Math.sin(t * Math.PI * 0.5);
        } else {
          // Crisp damped return straight back to vertical 0°
          const t = (progress - 0.42) / 0.58;
          const peak = swingSign * (1.32 + rod.charge * 0.28);
          rod.angle = peak * (1 - t) * (1 - t);
        }
        if (rod.kickTimer === 0) {
          rod.kickDir = 0;
          rod.angVel = 0;
        }
      } else {
        // Right-hand-rule backswing anticipation while charging:
        // Blue pulls feet toward +Z (negative rotation.x); Red pulls feet toward -Z (positive rotation.x).
        const windup = inp.charge * (rod.team === 1 ? -0.62 : 0.62);
        rod.angle += (windup - rod.angle) * Math.min(1, dt * 16);
        rod.angVel = 0;
      }

      // Keep angle visually bounded within realistic swing
      rod.angle = Math.max(-1.68, Math.min(1.68, rod.angle));
    }
  }

  updateBalls(dt) {
    const lowG = this.activeTwist?.id === 'low_g';
    const vortex = this.activeTwist?.id === 'mag_vortex';
    const gravity = lowG ? 13.5 : 28.0;
    const frictionBase = lowG ? 0.9965 : this.tuning.friction;
    const wallRestitution = lowG ? Math.min(0.96, this.tuning.restitution + 0.1) : this.tuning.restitution;
    const r = TABLE.ballRadius;
    const halfGoal = this.goalWidth / 2;

    const scored = [];

    for (const ball of this.balls) {
      ball.age += dt;

      // Vertical bounce physics for crisp ball drops & lofted Thunder shots
      ball.vy -= gravity * dt;
      ball.y += ball.vy * dt;
      if (ball.y <= r) {
        ball.y = r;
        if (Math.abs(ball.vy) > 1.5) {
          ball.vy = -ball.vy * (lowG ? 0.62 : 0.36);
        } else {
          ball.vy = 0;
        }
      }

      // Twist: Magnetic vortex bends trajectory around the center circle
      if (vortex) {
        const d = Math.hypot(ball.x, ball.z);
        if (d < 5.2 && d > 0.3) {
          const strength = (1 - d / 5.2) * 14.0;
          ball.vx += (-ball.z / d) * strength * dt;
          ball.vz += (ball.x / d) * strength * dt;
        }
      }

      // Powerup: Magnet Curve pulls ball toward opposing goal mouth
      if (ball.magnetTeam === 1 || ball.magnetTeam === 2) {
        const targetZ = ball.magnetTeam === 1 ? -TABLE.halfL : TABLE.halfL;
        const movingTowardTarget = (ball.magnetTeam === 1 && ball.vz < -1.0) || (ball.magnetTeam === 2 && ball.vz > 1.0);
        if (movingTowardTarget) {
          const dx = 0 - ball.x;
          const dz = targetZ - ball.z;
          const dist = Math.max(1.2, Math.hypot(dx, dz));
          ball.vx += (dx / dist) * 14.5 * dt;
          ball.vz += (dz / dist) * 6.5 * dt;
        }
      }

      // Spin curve (Magnus-lite)
      if (Math.abs(ball.spin) > 0.05) {
        ball.vx += ball.spin * ball.vz * 0.018 * dt;
        ball.spin *= Math.pow(0.45, dt);
      }

      // Friction
      const drag = Math.pow(frictionBase, dt * 60);
      ball.vx *= drag;
      ball.vz *= drag;

      // Clamp max speed so tunneling never happens
      const maxSpd = TABLE.maxBallSpeed * this.tuning.speedMult * (ball.thunderArmed ? 1.25 : 1.0);
      const spd = Math.hypot(ball.vx, ball.vz);
      if (spd > maxSpd) {
        const s = maxSpd / spd;
        ball.vx *= s;
        ball.vz *= s;
      }
      if (spd > this.stats.maxBallSpeed) this.stats.maxBallSpeed = spd;

      ball.x += ball.vx * dt;
      ball.z += ball.vz * dt;

      // Goal shield collision (covers half goal width dynamically sweeping or centered)
      for (const team of [1, 2]) {
        if (this.effects[team].shield <= 0) continue;
        const sz = team === 1 ? TABLE.halfL - 0.35 : -(TABLE.halfL - 0.35);
        const shieldCenter = Math.sin(this.elapsed * 2.4) * (halfGoal * 0.42);
        const shieldHalfW = halfGoal * 0.56;
        if (Math.abs(ball.z - sz) < r + 0.18 && Math.abs(ball.x - shieldCenter) < shieldHalfW) {
          ball.z = team === 1 ? sz - r - 0.18 : sz + r + 0.18;
          ball.vz = (team === 1 ? -1 : 1) * Math.max(8.5, Math.abs(ball.vz) * 0.98);
          this.onEvent({ type: 'shield_block', x: ball.x, z: sz, team });
        }
      }

      // Side walls (X)
      if (ball.x < -TABLE.halfW + r) {
        ball.x = -TABLE.halfW + r;
        ball.vx = Math.abs(ball.vx) * wallRestitution;
        this.onEvent({ type: 'wall', x: ball.x, z: ball.z, speed: Math.abs(ball.vx) });
      } else if (ball.x > TABLE.halfW - r) {
        ball.x = TABLE.halfW - r;
        ball.vx = -Math.abs(ball.vx) * wallRestitution;
        this.onEvent({ type: 'wall', x: ball.x, z: ball.z, speed: Math.abs(ball.vx) });
      }

      // Angled corner bevels keep ball out of unreachable corners
      const cornerLimit = TABLE.halfW + TABLE.halfL - TABLE.cornerBevel - r;
      const sx = ball.x >= 0 ? 1 : -1;
      const sz = ball.z >= 0 ? 1 : -1;
      const sum = Math.abs(ball.x) + Math.abs(ball.z);
      if (sum > cornerLimit) {
        const push = (sum - cornerLimit) * 0.5;
        ball.x -= sx * push;
        ball.z -= sz * push;
        const nx = sx * Math.SQRT1_2;
        const nz = sz * Math.SQRT1_2;
        const vn = ball.vx * nx + ball.vz * nz;
        if (vn > 0) {
          ball.vx -= (1 + wallRestitution) * vn * nx;
          ball.vz -= (1 + wallRestitution) * vn * nz;
        }
      }

      // End walls (Z) and goal openings
      const inGoalX = Math.abs(ball.x) < halfGoal - r * 0.18;
      if (ball.z < -TABLE.halfL + r) {
        if (inGoalX) {
          if (ball.z < -TABLE.halfL - r * 0.72) {
            scored.push({ team: 1, ball }); // Blue scores in Red goal (-Z)
            continue;
          }
          // Goal post inner side bounce
          if (Math.abs(ball.x) > halfGoal - r) {
            const pSign = ball.x >= 0 ? 1 : -1;
            ball.x = pSign * (halfGoal - r);
            ball.vx = -ball.vx * 0.85;
            this.onEvent({ type: 'post', x: ball.x, z: -TABLE.halfL });
          }
        } else {
          ball.z = -TABLE.halfL + r;
          ball.vz = Math.abs(ball.vz) * wallRestitution;
          this.onEvent({ type: 'wall', x: ball.x, z: ball.z, speed: Math.abs(ball.vz) });
        }
      } else if (ball.z > TABLE.halfL - r) {
        if (inGoalX) {
          if (ball.z > TABLE.halfL + r * 0.72) {
            scored.push({ team: 2, ball }); // Red scores in Blue goal (+Z)
            continue;
          }
          if (Math.abs(ball.x) > halfGoal - r) {
            const pSign = ball.x >= 0 ? 1 : -1;
            ball.x = pSign * (halfGoal - r);
            ball.vx = -ball.vx * 0.85;
            this.onEvent({ type: 'post', x: ball.x, z: TABLE.halfL });
          }
        } else {
          ball.z = TABLE.halfL - r;
          ball.vz = -Math.abs(ball.vz) * wallRestitution;
          this.onEvent({ type: 'wall', x: ball.x, z: ball.z, speed: Math.abs(ball.vz) });
        }
      }

      // Player figure collisions along every rod
      for (const rod of this.rods) {
        const giantScale = this.effects[rod.team].giant > 0 ? 1.5 : 1.0;
        const pHalfW = TABLE.playerHalfW * giantScale;
        const activelyKicking = rod.kickTimer > rod.kickDuration * 0.35; // strike + early follow-through
        // Right-hand rule: foot Z position matches rendered Three.js rotation.x exactly
        const footZ = rod.z - Math.sin(rod.angle) * 0.48;
        const dz = ball.z - footZ;
        const reachExtra = activelyKicking ? 0.38 : 0.08;
        if (Math.abs(dz) > r + TABLE.playerHalfL + reachExtra) continue;

        const cdKey = `${ball.id}:${rod.id}`;
        if (this.hitCooldowns.has(cdKey)) continue;

        for (const off of rod.offsets) {
          const px = rod.x + off;
          const dx = ball.x - px;
          const hitW = pHalfW + r + (activelyKicking ? 0.14 : 0);
          const hitL = TABLE.playerHalfL + r + (activelyKicking ? 0.24 : 0);
          if (Math.abs(dx) < hitW && Math.abs(dz) < hitL) {
            const penX = hitW - Math.abs(dx);
            const penZ = hitL - Math.abs(dz);
            const attackDirZ = rod.team === 1 ? -1 : 1; // Blue shoots -Z, Red shoots +Z
            const kickSign = rod.kickDir < 0 ? -1 : 1;
            const kickDirZ = attackDirZ * kickSign;

            if (activelyKicking) {
              // Place ball cleanly on the struck face to prevent double-hit boomerang
              ball.z = footZ + kickDirZ * (hitL + 0.05);
              this.hitCooldowns.set(cdKey, 0.11);

              const thunder = this.effects[rod.team].thunder > 0;
              const boost = thunder ? 1.8 : 1.0;
              const powerBase = kickSign < 0 ? 13.5 : 16.5;
              const kickSpeed =
                (powerBase + rod.charge * 10.5) *
                this.tuning.kickPowerMult *
                this.tuning.speedMult *
                boost;
              const angleOffset = Math.max(-0.52, Math.min(0.52, (dx / Math.max(0.1, hitW)) * 0.62));
              ball.vx = Math.sin(angleOffset) * kickSpeed + rod.vx * 0.3;
              ball.vz = kickDirZ * Math.cos(angleOffset) * kickSpeed;
              ball.vy = thunder ? 2.8 : 0.8 + rod.charge * 1.1;
              ball.spin = rod.vx * 0.72;
              ball.lastTeam = rod.team;
              ball.thunderArmed = thunder;
              if (thunder) {
                this.effects[rod.team].thunder = 0;
                this.hitStopTimer = 0.045;
                this.shakeIntensity = Math.max(this.shakeIntensity, 0.42);
              }
              if (this.effects[rod.team].magnet > 0 && kickSign > 0) {
                ball.magnetTeam = rod.team;
              } else {
                ball.magnetTeam = 0;
              }
              this.surge[rod.team] = Math.min(100, this.surge[rod.team] + 9);
              this.onEvent({
                type: thunder ? 'thunder_kick' : 'player_hit',
                x: ball.x,
                z: ball.z,
                team: rod.team,
                speed: kickSpeed,
              });
              break;
            } else if (penZ <= penX) {
              // Controllable passive block/trap — dampens chaos so players can line up shots
              const outZ = dz === 0 ? attackDirZ : Math.sign(dz);
              ball.z = footZ + outZ * hitL;
              const damped = Math.abs(ball.vz) * Math.min(0.72, this.tuning.restitution * 0.82);
              ball.vz = outZ * Math.max(3.2, damped);
              ball.vx = ball.vx * 0.88 + rod.vx * 0.36 + (dx / Math.max(0.1, hitW)) * 1.4;
              ball.lastTeam = rod.team;
              this.hitCooldowns.set(cdKey, 0.045);
              this.onEvent({
                type: 'player_hit',
                x: ball.x,
                z: ball.z,
                team: rod.team,
                speed: Math.hypot(ball.vx, ball.vz),
              });
              break;
            } else {
              const outX = dx === 0 ? 1 : Math.sign(dx);
              ball.x = px + outX * hitW;
              ball.vx = outX * Math.max(3.0, Math.abs(ball.vx) * 0.78) + rod.vx * 0.42;
              ball.lastTeam = rod.team;
              this.hitCooldowns.set(cdKey, 0.045);
              break;
            }
          }
        }
      }

      // Powerup orb pickups
      for (let i = this.powerupOrbs.length - 1; i >= 0; i--) {
        const orb = this.powerupOrbs[i];
        const dist = Math.hypot(ball.x - orb.x, ball.z - orb.z);
        if (dist < r + orb.radius) {
          this.powerupOrbs.splice(i, 1);
          const owner = ball.lastTeam || (ball.vz < 0 ? 1 : 2);
          this.applyPowerup(owner, orb.defId);
        }
      }
    }

    // Ball-to-ball collisions during multiball / gold ball
    for (let i = 0; i < this.balls.length; i++) {
      for (let j = i + 1; j < this.balls.length; j++) {
        const a = this.balls[i];
        const b = this.balls[j];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        const minDist = r * 2;
        if (d > 0.0001 && d < minDist) {
          const nx = dx / d;
          const nz = dz / d;
          const overlap = (minDist - d) * 0.5;
          a.x -= nx * overlap;
          a.z -= nz * overlap;
          b.x += nx * overlap;
          b.z += nz * overlap;

          const rvx = b.vx - a.vx;
          const rvz = b.vz - a.vz;
          const velAlong = rvx * nx + rvz * nz;
          if (velAlong < 0) {
            const imp = -(1 + 0.92) * velAlong * 0.5;
            a.vx -= imp * nx;
            a.vz -= imp * nz;
            b.vx += imp * nx;
            b.vz += imp * nz;
          }
        }
      }
    }

    for (const s of scored) {
      this.awardGoal(s.team, s.ball.kind, s.ball.id);
    }
  }

  /** Lightweight network snapshot for LAN/Wi-Fi host -> client sync (20–30 Hz). */
  getSnapshot() {
    return {
      t: Math.round(this.elapsed * 1000) / 1000,
      p: this.phase,
      pt: Math.round(this.phaseTimer * 100) / 100,
      tl: Math.round(this.timeLeft * 10) / 10,
      s1: this.score[1],
      s2: this.score[2],
      w: this.winner,
      gw: Math.round(this.goalWidth * 100) / 100,
      tw: this.activeTwist
        ? { id: this.activeTwist.id, tl: Math.round(this.activeTwist.timeLeft * 10) / 10, d: this.activeTwist.duration }
        : null,
      sg1: Math.round(this.surge[1]),
      sg2: Math.round(this.surge[2]),
      e1: { ...this.effects[1] },
      e2: { ...this.effects[2] },
      r: this.rods.map((rod) => [
        Math.round(rod.x * 100) / 100,
        Math.round(rod.angle * 100) / 100,
        rod.frozenTimer > 0 ? 1 : 0,
      ]),
      b: this.balls.map((ball) => ({
        id: ball.id,
        k: ball.kind,
        x: Math.round(ball.x * 100) / 100,
        y: Math.round(ball.y * 100) / 100,
        z: Math.round(ball.z * 100) / 100,
        vx: Math.round(ball.vx * 10) / 10,
        vz: Math.round(ball.vz * 10) / 10,
        th: ball.thunderArmed ? 1 : 0,
        mg: ball.magnetTeam,
      })),
      o: this.powerupOrbs.map((o) => ({ id: o.id, d: o.defId, x: o.x, z: o.z })),
    };
  }

  /** Apply host snapshot on Wi-Fi LAN client with gentle interpolation. */
  applySnapshot(snap, lerpAlpha = 0.55) {
    this.elapsed = snap.t;
    this.phase = snap.p;
    this.phaseTimer = snap.pt;
    this.timeLeft = snap.tl;
    this.score[1] = snap.s1;
    this.score[2] = snap.s2;
    this.winner = snap.w;
    this.goalWidth = snap.gw;
    this.surge[1] = snap.sg1;
    this.surge[2] = snap.sg2;
    this.effects[1] = { ...snap.e1 };
    this.effects[2] = { ...snap.e2 };

    if (snap.tw) {
      const def = TWIST_DEFS.find((d) => d.id === snap.tw.id);
      this.activeTwist = def ? { ...def, timeLeft: snap.tw.tl, duration: snap.tw.d } : null;
    } else {
      this.activeTwist = null;
    }

    if (Array.isArray(snap.r)) {
      snap.r.forEach((arr, i) => {
        const rod = this.rods[i];
        if (!rod) return;
        rod.x += (arr[0] - rod.x) * lerpAlpha;
        rod.angle += (arr[1] - rod.angle) * lerpAlpha;
        rod.frozenTimer = arr[2] ? 1 : 0;
      });
    }

    if (Array.isArray(snap.b)) {
      const byId = new Map(this.balls.map((b) => [b.id, b]));
      this.balls = snap.b.map((nb) => {
        const existing = byId.get(nb.id);
        if (existing) {
          existing.x += (nb.x - existing.x) * lerpAlpha;
          existing.y += (nb.y - existing.y) * lerpAlpha;
          existing.z += (nb.z - existing.z) * lerpAlpha;
          existing.vx = nb.vx;
          existing.vz = nb.vz;
          existing.thunderArmed = Boolean(nb.th);
          existing.magnetTeam = nb.mg;
          return existing;
        }
        return {
          id: nb.id,
          kind: nb.k,
          x: nb.x,
          y: nb.y,
          z: nb.z,
          vx: nb.vx,
          vy: 0,
          vz: nb.vz,
          spin: 0,
          lastTeam: 0,
          thunderArmed: Boolean(nb.th),
          magnetTeam: nb.mg,
          age: 0,
        };
      });
    }

    if (Array.isArray(snap.o)) {
      this.powerupOrbs = snap.o.map((o) => ({
        id: o.id,
        defId: o.d,
        x: o.x,
        z: o.z,
        radius: 0.58,
        age: 0,
      }));
    }
  }
}
