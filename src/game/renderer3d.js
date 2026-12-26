import * as THREE from 'three';
import { TABLE, ROD_LAYOUT, POWERUP_DEFS } from './constants.js';

function createPitchTexture(theme) {
  const c = document.createElement('canvas');
  c.width = 768;
  c.height = 1280;
  const ctx = c.getContext('2d');

  // Alternating turf stripes
  const stripes = 12;
  const sh = c.height / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? theme.pitch : theme.stripe;
    ctx.fillRect(0, i * sh, c.width, sh + 1);
  }

  // Subtle vignette along edges for depth
  const grad = ctx.createRadialGradient(c.width / 2, c.height / 2, 180, c.width / 2, c.height / 2, 760);
  grad.addColorStop(0, 'rgba(255,255,255,0.06)');
  grad.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, c.width, c.height);

  // Crisp field markings
  ctx.strokeStyle = theme.line;
  ctx.lineWidth = 8;
  ctx.globalAlpha = 0.88;
  const pad = 28;
  ctx.strokeRect(pad, pad, c.width - pad * 2, c.height - pad * 2);

  // Halfway line
  ctx.beginPath();
  ctx.moveTo(pad, c.height / 2);
  ctx.lineTo(c.width - pad, c.height / 2);
  ctx.stroke();

  // Center circle & spot
  ctx.beginPath();
  ctx.arc(c.width / 2, c.height / 2, 118, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(c.width / 2, c.height / 2, 14, 0, Math.PI * 2);
  ctx.fillStyle = theme.line;
  ctx.fill();

  // Penalty boxes
  const boxW = 390;
  const boxH = 195;
  ctx.strokeRect((c.width - boxW) / 2, pad, boxW, boxH);
  ctx.strokeRect((c.width - boxW) / 2, c.height - pad - boxH, boxW, boxH);

  // Goal areas
  const gBoxW = 240;
  const gBoxH = 82;
  ctx.strokeRect((c.width - gBoxW) / 2, pad, gBoxW, gBoxH);
  ctx.strokeRect((c.width - gBoxW) / 2, c.height - pad - gBoxH, gBoxW, gBoxH);

  // Corner arcs
  const r = 48;
  const corners = [
    [pad, pad, 0, Math.PI / 2],
    [c.width - pad, pad, Math.PI / 2, Math.PI],
    [c.width - pad, c.height - pad, Math.PI, Math.PI * 1.5],
    [pad, c.height - pad, Math.PI * 1.5, Math.PI * 2],
  ];
  for (const [cx, cy, a0, a1] of corners) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a1);
    ctx.stroke();
  }

  // Subtle center watermark rings
  ctx.globalAlpha = 0.25;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(c.width / 2, c.height / 2, 152, 0, Math.PI * 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createBallTexture(baseColor, patternColor) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, c.width, c.height);

  ctx.fillStyle = patternColor;
  const drawPoly = (cx, cy, rad, sides = 5) => {
    ctx.beginPath();
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2 - Math.PI / 2;
      const x = cx + Math.cos(a) * rad;
      const y = cy + Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  };

  for (let row = 0; row < 3; row++) {
    const count = row === 1 ? 6 : 5;
    const y = (row + 0.5) * (c.height / 3);
    for (let i = 0; i < count; i++) {
      const x = ((i + (row % 2) * 0.5) / count) * c.width;
      drawPoly(x, y, row === 1 ? 26 : 22, 5);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createEmojiSpriteTexture(icon, bgColor) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);
  ctx.fillStyle = bgColor;
  ctx.beginPath();
  ctx.arc(64, 64, 52, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.stroke();
  ctx.font = 'bold 58px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(icon, 64, 68);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class FoosballRenderer3D {
  constructor(canvas, theme, ballSkin) {
    this.canvas = canvas;
    this.theme = theme;
    this.ballSkin = ballSkin;
    this.cameraPreset = 'broadcast'; // 'broadcast' | 'topdown' | 'side'
    this.particles = [];
    this.shockwaves = [];
    this.rodMeshes = [];
    this.ballMeshes = new Map();
    this.orbMeshes = new Map();
    this.goalShutters = [];
    this.shieldMeshes = {};
    this.ledStrips = [];
    this.vortexRing = null;
    this.clock = 0;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(theme.bg);
    this.scene.fog = new THREE.Fog(theme.bg, 38, 72);

    this.camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 120);
    this.cameraPosTarget = new THREE.Vector3(0, 21, 17);
    this.cameraLookTarget = new THREE.Vector3(0, 0, 0.4);
    this.camera.position.copy(this.cameraPosTarget);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    this.setupLights();
    this.buildArena();
    this.buildRods();
    this.buildVortexRing();
    this.buildGoalShields();
    this.resize();
  }

  setupLights() {
    this.hemiLight = new THREE.HemisphereLight(this.theme.ambient, 0x162429, 1.05);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfff8ec, 1.45);
    this.keyLight.position.set(10, 24, 12);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 6;
    this.keyLight.shadow.camera.far = 48;
    const d = 15;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.001;
    this.scene.add(this.keyLight);

    this.rimLight1 = new THREE.DirectionalLight(new THREE.Color(this.theme.p1), 0.55);
    this.rimLight1.position.set(-14, 10, 14);
    this.scene.add(this.rimLight1);

    this.rimLight2 = new THREE.DirectionalLight(new THREE.Color(this.theme.p2), 0.55);
    this.rimLight2.position.set(14, 10, -14);
    this.scene.add(this.rimLight2);
  }

  buildArena() {
    this.arenaGroup = new THREE.Group();
    this.scene.add(this.arenaGroup);

    // Subtle stadium floor under the table
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0b161b,
      roughness: 0.9,
      metalness: 0.1,
    });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(36, 48), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -4.2;
    floor.receiveShadow = true;
    this.arenaGroup.add(floor);

    // Pitch surface
    this.pitchMat = new THREE.MeshStandardMaterial({
      map: createPitchTexture(this.theme),
      roughness: 0.72,
      metalness: 0.04,
    });
    const pitch = new THREE.Mesh(
      new THREE.PlaneGeometry(TABLE.width, TABLE.length),
      this.pitchMat
    );
    pitch.rotation.x = -Math.PI / 2;
    pitch.receiveShadow = true;
    this.arenaGroup.add(pitch);

    // Under-pitch base
    this.cabinetMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(this.theme.cabinet),
      roughness: 0.42,
      metalness: 0.18,
    });
    this.trimMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(this.theme.trim),
      roughness: 0.28,
      metalness: 0.72,
    });

    const base = new THREE.Mesh(
      new THREE.BoxGeometry(TABLE.width + 1.6, 1.5, TABLE.length + 3.8),
      this.cabinetMat
    );
    base.position.y = -0.82;
    base.castShadow = true;
    base.receiveShadow = true;
    this.arenaGroup.add(base);

    // Table legs
    const legGeo = new THREE.BoxGeometry(1.1, 3.2, 1.1);
    const legPositions = [
      [-TABLE.halfW - 0.1, -2.6, -TABLE.halfL - 0.6],
      [TABLE.halfW + 0.1, -2.6, -TABLE.halfL - 0.6],
      [-TABLE.halfW - 0.1, -2.6, TABLE.halfL + 0.6],
      [TABLE.halfW + 0.1, -2.6, TABLE.halfL + 0.6],
    ];
    for (const [lx, ly, lz] of legPositions) {
      const leg = new THREE.Mesh(legGeo, this.cabinetMat);
      leg.position.set(lx, ly, lz);
      leg.castShadow = true;
      this.arenaGroup.add(leg);
    }

    // Side rails (X = ±halfW)
    const wallH = TABLE.wallHeight;
    const wallThick = 0.85;
    for (const sign of [-1, 1]) {
      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(wallThick, wallH, TABLE.length + wallThick * 2),
        this.cabinetMat
      );
      rail.position.set(sign * (TABLE.halfW + wallThick * 0.5), wallH * 0.5 - 0.05, 0);
      rail.castShadow = true;
      rail.receiveShadow = true;
      this.arenaGroup.add(rail);

      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(wallThick + 0.14, 0.18, TABLE.length + wallThick * 2 + 0.1),
        this.trimMat
      );
      cap.position.set(sign * (TABLE.halfW + wallThick * 0.5), wallH - 0.02, 0);
      this.arenaGroup.add(cap);

      // Glowing inner LED accent strip
      const ledMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(this.theme.accent),
        emissive: new THREE.Color(this.theme.accent),
        emissiveIntensity: 1.0,
        roughness: 0.2,
      });
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.18, TABLE.length - 0.6), ledMat);
      led.position.set(sign * (TABLE.halfW - 0.02), wallH * 0.72, 0);
      this.arenaGroup.add(led);
      this.ledStrips.push(ledMat);
    }

    // End walls (fixed outer segments + sliding mechanical goal shutters!)
    for (const zSign of [-1, 1]) {
      const outerZ = zSign * (TABLE.halfL + 0.42);
      const sideWidth = (TABLE.width - TABLE.wideGoalWidth) / 2 + 0.9;
      for (const xSign of [-1, 1]) {
        const seg = new THREE.Mesh(
          new THREE.BoxGeometry(sideWidth, wallH, 0.85),
          this.cabinetMat
        );
        seg.position.set(
          xSign * (TABLE.wideGoalWidth * 0.5 + sideWidth * 0.5),
          wallH * 0.5 - 0.05,
          outerZ
        );
        seg.castShadow = true;
        this.arenaGroup.add(seg);

        // Animated mechanical shutter that narrows/expands the goal opening
        const shutter = new THREE.Mesh(
          new THREE.BoxGeometry(1.0, wallH - 0.06, 0.55),
          this.trimMat
        );
        shutter.position.set(xSign * (TABLE.goalWidth * 0.5 + 0.5), wallH * 0.5 - 0.05, outerZ);
        shutter.castShadow = true;
        this.arenaGroup.add(shutter);
        this.goalShutters.push({ mesh: shutter, xSign, zSign });
      }

      // Goal pocket frame & glowing crossbar
      const teamColor = zSign === 1 ? this.theme.p1 : this.theme.p2;
      const goalFloor = new THREE.Mesh(
        new THREE.PlaneGeometry(TABLE.wideGoalWidth + 0.4, TABLE.goalDepth),
        new THREE.MeshStandardMaterial({ color: 0x0b171b, roughness: 0.9 })
      );
      goalFloor.rotation.x = -Math.PI / 2;
      goalFloor.position.set(0, 0.01, zSign * (TABLE.halfL + TABLE.goalDepth * 0.5));
      this.arenaGroup.add(goalFloor);

      const backNet = new THREE.Mesh(
        new THREE.BoxGeometry(TABLE.wideGoalWidth + 0.4, wallH * 0.95, 0.16),
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(teamColor),
          transparent: true,
          opacity: 0.32,
          roughness: 0.4,
          emissive: new THREE.Color(teamColor),
          emissiveIntensity: 0.45,
        })
      );
      backNet.position.set(0, wallH * 0.48, zSign * (TABLE.halfL + TABLE.goalDepth));
      this.arenaGroup.add(backNet);

      const crossbar = new THREE.Mesh(
        new THREE.BoxGeometry(TABLE.wideGoalWidth + 0.8, 0.24, 0.34),
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(teamColor),
          emissive: new THREE.Color(teamColor),
          emissiveIntensity: 0.8,
          roughness: 0.25,
          metalness: 0.5,
        })
      );
      crossbar.position.set(0, wallH + 0.06, outerZ);
      this.arenaGroup.add(crossbar);
    }

    // 4 Corner bevel ramps
    const bevelGeo = new THREE.BoxGeometry(TABLE.cornerBevel * 1.45, wallH * 0.62, 0.38);
    const bevelMat = new THREE.MeshStandardMaterial({ color: 0xd9c3a1, roughness: 0.55 });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const ramp = new THREE.Mesh(bevelGeo, bevelMat);
        ramp.position.set(
          sx * (TABLE.halfW - TABLE.cornerBevel * 0.46),
          wallH * 0.3,
          sz * (TABLE.halfL - TABLE.cornerBevel * 0.46)
        );
        ramp.rotation.y = (sx * sz > 0 ? -1 : 1) * (Math.PI / 4);
        ramp.castShadow = true;
        this.arenaGroup.add(ramp);
      }
    }
  }

  buildRods() {
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xe6edf2,
      metalness: 0.92,
      roughness: 0.16,
    });
    const skinMat = new THREE.MeshStandardMaterial({
      color: 0xf4cfb0,
      roughness: 0.6,
    });
    const bootMat = new THREE.MeshStandardMaterial({
      color: 0x1d252b,
      roughness: 0.4,
      metalness: 0.3,
    });

    this.p1JerseyMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(this.theme.p1),
      roughness: 0.32,
      metalness: 0.22,
    });
    this.p2JerseyMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(this.theme.p2),
      roughness: 0.32,
      metalness: 0.22,
    });
    this.frozenMat = new THREE.MeshStandardMaterial({
      color: 0xa2f2ff,
      emissive: 0x29c7ff,
      emissiveIntensity: 0.65,
      roughness: 0.15,
      metalness: 0.2,
    });

    const gripGeo = new THREE.CylinderGeometry(0.32, 0.32, 1.9, 14);
    gripGeo.rotateZ(Math.PI / 2);

    const rodGeo = new THREE.CylinderGeometry(0.11, 0.11, TABLE.width + 6.4, 12);
    rodGeo.rotateZ(Math.PI / 2);

    for (const def of ROD_LAYOUT) {
      const rodGroup = new THREE.Group();
      rodGroup.position.set(0, TABLE.rodHeight, def.z);
      this.scene.add(rodGroup);

      const bar = new THREE.Mesh(rodGeo, chromeMat);
      bar.castShadow = true;
      rodGroup.add(bar);

      // Team handle grip on alternating sides for unmistakable readability
      const handleSide = def.team === 1 ? -1 : 1;
      const grip = new THREE.Mesh(
        gripGeo,
        def.team === 1 ? this.p1JerseyMat : this.p2JerseyMat
      );
      grip.position.set(handleSide * (TABLE.halfW + 3.15), 0, 0);
      rodGroup.add(grip);

      // End cap on opposite side
      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(0.18, 12, 12),
        def.team === 1 ? this.p1JerseyMat : this.p2JerseyMat
      );
      cap.position.set(-handleSide * (TABLE.halfW + 3.1), 0, 0);
      rodGroup.add(cap);

      const figures = [];
      for (const off of def.offsets) {
        const fig = new THREE.Group();
        fig.position.set(off, 0, 0);

        const bodyMat = def.team === 1 ? this.p1JerseyMat : this.p2JerseyMat;

        // Collar mount around rod
        const collar = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.42, 0.42), bodyMat);
        collar.castShadow = true;
        fig.add(collar);

        // Torso
        const torso = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.56, 0.34), bodyMat);
        torso.position.y = -0.34;
        torso.castShadow = true;
        fig.add(torso);

        // Head / helmet
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 12), skinMat);
        head.position.y = 0.36;
        head.castShadow = true;
        fig.add(head);

        const helmet = new THREE.Mesh(
          new THREE.SphereGeometry(0.26, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
          bodyMat
        );
        helmet.position.y = 0.4;
        fig.add(helmet);

        // Tapered kicking blade/boot
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.46, 0.32), bodyMat);
        leg.position.y = -0.66;
        leg.castShadow = true;
        fig.add(leg);

        const boot = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.2, 0.48), bootMat);
        boot.position.set(0, -0.84, def.team === 1 ? -0.06 : 0.06);
        boot.castShadow = true;
        fig.add(boot);

        rodGroup.add(fig);
        figures.push({ group: fig, meshParts: [collar, torso, helmet, leg], baseMat: bodyMat });
      }

      this.rodMeshes.push({ def, group: rodGroup, grip, cap, figures });
    }
  }

  buildVortexRing() {
    const geo = new THREE.RingGeometry(1.1, 4.7, 48);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xe175ff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
    });
    this.vortexRing = new THREE.Mesh(geo, mat);
    this.vortexRing.rotation.x = -Math.PI / 2;
    this.vortexRing.position.y = 0.04;
    this.scene.add(this.vortexRing);
  }

  buildGoalShields() {
    for (const team of [1, 2]) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x45f59e,
        emissive: 0x20e38c,
        emissiveIntensity: 1.0,
        transparent: true,
        opacity: 0.55,
        roughness: 0.15,
      });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(2.15, 1.35, 0.18), mat);
      mesh.position.set(0, 0.7, team === 1 ? TABLE.halfL - 0.35 : -(TABLE.halfL - 0.35));
      mesh.visible = false;
      this.scene.add(mesh);
      this.shieldMeshes[team] = mesh;
    }
  }

  applyTheme(theme, ballSkin) {
    this.theme = theme;
    this.ballSkin = ballSkin;
    this.scene.background = new THREE.Color(theme.bg);
    this.scene.fog.color = new THREE.Color(theme.bg);
    this.pitchMat.map?.dispose();
    this.pitchMat.map = createPitchTexture(theme);
    this.pitchMat.needsUpdate = true;
    this.cabinetMat.color.set(theme.cabinet);
    this.trimMat.color.set(theme.trim);
    this.p1JerseyMat.color.set(theme.p1);
    this.p2JerseyMat.color.set(theme.p2);
    this.rimLight1.color.set(theme.p1);
    this.rimLight2.color.set(theme.p2);
    for (const led of this.ledStrips) {
      led.color.set(theme.accent);
      led.emissive.set(theme.accent);
    }
    // Refresh existing standard ball textures
    for (const [, entry] of this.ballMeshes) {
      if (entry.kind === 'standard') {
        entry.mesh.material.map?.dispose();
        entry.mesh.material.map = createBallTexture(ballSkin.color, ballSkin.pattern);
        entry.mesh.material.emissive.set(ballSkin.emissive);
        entry.mesh.material.emissiveIntensity = ballSkin.emissive === '#000000' ? 0 : 0.38;
        entry.mesh.material.needsUpdate = true;
      }
    }
  }

  setCameraPreset(preset) {
    this.cameraPreset = preset;
  }

  spawnBurst(x, z, colorHex = '#ffffff', count = 14, speed = 8) {
    const geo = new THREE.SphereGeometry(0.11, 6, 6);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(colorHex),
        transparent: true,
        opacity: 1,
      });
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, 0.7, z);
      const a = Math.random() * Math.PI * 2;
      const spd = speed * (0.35 + Math.random() * 0.85);
      this.scene.add(m);
      this.particles.push({
        mesh: m,
        vx: Math.cos(a) * spd,
        vy: 3.0 + Math.random() * 6.5,
        vz: Math.sin(a) * spd,
        life: 0.45 + Math.random() * 0.35,
        maxLife: 0.8,
      });
    }
  }

  spawnGoalConfetti(team) {
    const z = team === 1 ? -TABLE.halfL : TABLE.halfL;
    const colors = team === 1 ? ['#2196f3', '#38e8ff', '#ffffff', '#ffd54f'] : ['#ff5252', '#ffab40', '#ffffff', '#ffd54f'];
    for (let i = 0; i < 42; i++) {
      const c = colors[i % colors.length];
      this.spawnBurst((Math.random() - 0.5) * 3.5, z + (Math.random() - 0.5) * 1.2, c, 1, 11);
    }
    this.spawnShockwave(0, z, team === 1 ? this.theme.p1 : this.theme.p2, 5.5);
  }

  spawnShockwave(x, z, colorHex = '#38e8ff', maxScale = 4.2) {
    const geo = new THREE.RingGeometry(0.35, 0.55, 32);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex),
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(geo, mat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, 0.08, z);
    this.scene.add(ring);
    this.shockwaves.push({ mesh: ring, life: 0.55, maxLife: 0.55, maxScale });
  }

  ensureBallMesh(ball) {
    if (this.ballMeshes.has(ball.id)) return this.ballMeshes.get(ball.id);
    let mat;
    if (ball.kind === 'gold') {
      mat = new THREE.MeshStandardMaterial({
        map: createBallTexture('#ffe37d', '#a66500'),
        emissive: 0xffb300,
        emissiveIntensity: 0.48,
        metalness: 0.65,
        roughness: 0.2,
      });
    } else if (ball.kind === 'chrome') {
      mat = new THREE.MeshStandardMaterial({
        map: createBallTexture('#d8e6f5', '#2a3d54'),
        emissive: 0x389bff,
        emissiveIntensity: 0.25,
        metalness: 0.85,
        roughness: 0.14,
      });
    } else {
      mat = new THREE.MeshStandardMaterial({
        map: createBallTexture(this.ballSkin.color, this.ballSkin.pattern),
        emissive: new THREE.Color(this.ballSkin.emissive),
        emissiveIntensity: this.ballSkin.emissive === '#000000' ? 0 : 0.35,
        roughness: 0.24,
        metalness: 0.12,
      });
    }
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(TABLE.ballRadius, 24, 18), mat);
    mesh.castShadow = true;

    const halo = new THREE.Mesh(
      new THREE.RingGeometry(TABLE.ballRadius * 1.12, TABLE.ballRadius * 1.55, 24),
      new THREE.MeshBasicMaterial({
        color: 0x38e8ff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
      })
    );
    halo.rotation.x = -Math.PI / 2;
    this.scene.add(halo);
    this.scene.add(mesh);

    const entry = { kind: ball.kind, mesh, halo };
    this.ballMeshes.set(ball.id, entry);
    return entry;
  }

  ensureOrbMesh(orb) {
    if (this.orbMeshes.has(orb.id)) return this.orbMeshes.get(orb.id);
    const def = POWERUP_DEFS.find((p) => p.id === orb.defId) || POWERUP_DEFS[0];
    const g = new THREE.Group();

    const core = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.42, 1),
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(def.color),
        emissive: new THREE.Color(def.color),
        emissiveIntensity: 0.72,
        transparent: true,
        opacity: 0.85,
        roughness: 0.15,
      })
    );
    g.add(core);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.56, 0.055, 10, 28),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(def.color) })
    );
    ring.rotation.x = Math.PI / 2;
    g.add(ring);

    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: createEmojiSpriteTexture(def.icon, def.color),
        transparent: true,
      })
    );
    sprite.scale.set(0.92, 0.92, 1);
    sprite.position.y = 0.92;
    g.add(sprite);

    this.scene.add(g);
    const entry = { group: g, core, ring };
    this.orbMeshes.set(orb.id, entry);
    return entry;
  }

  updateCamera(sim, dt) {
    const aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
    const portrait = aspect < 0.92;

    if (sim.phase === 'menu') {
      const a = this.clock * 0.22;
      this.cameraPosTarget.set(Math.sin(a) * 16, 15.5, Math.cos(a) * 18);
      this.cameraLookTarget.set(0, 0.4, 0);
    } else if (this.cameraPreset === 'topdown' || (sim.mode === 'local2p' && portrait)) {
      const distY = portrait ? 38.5 : 34.5;
      this.cameraPosTarget.set(0, distY, portrait ? 0.6 : 0.9);
      this.cameraLookTarget.set(0, 0, 0);
    } else if (this.cameraPreset === 'side') {
      this.cameraPosTarget.set(portrait ? 26 : 21.5, 14.5, 0.5);
      this.cameraLookTarget.set(0, 0.2, 0);
    } else {
      // Broadcast 3D hero view (slight dynamic ball follow!)
      const b0 = sim.balls[0];
      const followX = b0 ? b0.x * 0.22 : 0;
      const distZ = portrait ? 24.5 : 19.2;
      const distY = portrait ? 24.0 : 17.5;
      this.cameraPosTarget.set(followX, distY, distZ);
      this.cameraLookTarget.set(followX * 0.35, 0.2, -0.4);
    }

    const damp = Math.min(1, dt * 4.5);
    this.camera.position.lerp(this.cameraPosTarget, damp);
    if (sim.shakeIntensity > 0.01) {
      const s = sim.shakeIntensity * 0.42;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
    }
    this.camera.lookAt(this.cameraLookTarget);
  }

  render(sim, dt) {
    this.clock += dt;

    // Update rods & figures
    for (let i = 0; i < sim.rods.length; i++) {
      const rState = sim.rods[i];
      const rMesh = this.rodMeshes[i];
      rMesh.group.position.x = rState.x;
      rMesh.group.rotation.x = rState.angle;

      const frozen = rState.frozenTimer > 0;
      const giantScale = sim.effects[rState.team].giant > 0 ? 1.5 : 1.0;
      for (const f of rMesh.figures) {
        f.group.scale.x += (giantScale - f.group.scale.x) * Math.min(1, dt * 10);
        const targetMat = frozen ? this.frozenMat : f.baseMat;
        for (const mp of f.meshParts) {
          if (mp.material !== targetMat) mp.material = targetMat;
        }
      }
    }

    // Dynamic goal shutters match sim.goalWidth
    for (const sh of this.goalShutters) {
      sh.mesh.position.x = sh.xSign * (sim.goalWidth * 0.5 + 0.5);
    }

    // Energy goal shields
    for (const team of [1, 2]) {
      const m = this.shieldMeshes[team];
      const active = sim.effects[team].shield > 0;
      m.visible = active;
      if (active) {
        const halfGoal = sim.goalWidth * 0.5;
        m.position.x = Math.sin(sim.elapsed * 2.4) * (halfGoal * 0.42);
        m.scale.x = (sim.goalWidth / TABLE.goalWidth);
      }
    }

    // LED strip color mirrors active Twist or theme accent
    const ledColor = sim.activeTwist ? sim.activeTwist.color : this.theme.accent;
    for (const led of this.ledStrips) {
      led.color.set(ledColor);
      led.emissive.set(ledColor);
      led.emissiveIntensity = sim.activeTwist ? 1.15 + Math.sin(this.clock * 8) * 0.45 : 0.8;
    }

    // Vortex ring visual for Mag-Curve twist
    if (this.vortexRing) {
      const vortexOn = sim.activeTwist?.id === 'mag_vortex';
      this.vortexRing.material.opacity += ((vortexOn ? 0.36 : 0) - this.vortexRing.material.opacity) * Math.min(1, dt * 6);
      this.vortexRing.rotation.z += dt * 1.4;
    }

    // Sync balls
    const liveIds = new Set();
    for (const ball of sim.balls) {
      liveIds.add(ball.id);
      const entry = this.ensureBallMesh(ball);
      entry.mesh.position.set(ball.x, ball.y, ball.z);
      entry.mesh.rotation.x += ball.vz * dt * 2.0;
      entry.mesh.rotation.z -= ball.vx * dt * 2.0;

      const glowOn = ball.thunderArmed || ball.magnetTeam > 0;
      entry.halo.position.set(ball.x, 0.06, ball.z);
      entry.halo.material.opacity = glowOn ? 0.72 + Math.sin(this.clock * 14) * 0.2 : 0;
      entry.halo.material.color.set(ball.thunderArmed ? '#38e8ff' : '#ff66d9');
    }
    for (const [id, entry] of this.ballMeshes) {
      if (!liveIds.has(id)) {
        this.scene.remove(entry.mesh);
        this.scene.remove(entry.halo);
        this.ballMeshes.delete(id);
      }
    }

    // Sync powerup orbs
    const liveOrbs = new Set();
    for (const orb of sim.powerupOrbs) {
      liveOrbs.add(orb.id);
      const entry = this.ensureOrbMesh(orb);
      entry.group.position.set(orb.x, 0.85 + Math.sin(this.clock * 4 + orb.id) * 0.16, orb.z);
      entry.core.rotation.y += dt * 2.2;
      entry.core.rotation.x += dt * 1.4;
      entry.ring.rotation.z -= dt * 2.6;
    }
    for (const [id, entry] of this.orbMeshes) {
      if (!liveOrbs.has(id)) {
        this.scene.remove(entry.group);
        this.orbMeshes.delete(id);
      }
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        p.mesh.material.dispose();
        this.particles.splice(i, 1);
        continue;
      }
      p.vy -= 18 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y = Math.max(0.08, p.mesh.position.y + p.vy * dt);
      p.mesh.position.z += p.vz * dt;
      p.mesh.material.opacity = Math.max(0, p.life / p.maxLife);
      p.mesh.scale.setScalar(0.5 + (p.life / p.maxLife) * 0.9);
    }

    // Update shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.life -= dt;
      if (sw.life <= 0) {
        this.scene.remove(sw.mesh);
        sw.mesh.geometry.dispose();
        sw.mesh.material.dispose();
        this.shockwaves.splice(i, 1);
        continue;
      }
      const t = 1 - sw.life / sw.maxLife;
      sw.mesh.scale.setScalar(1 + t * sw.maxScale);
      sw.mesh.material.opacity = (1 - t) * 0.85;
    }

    this.updateCamera(sim, dt);
    this.renderer.render(this.scene, this.camera);
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  dispose() {
    this.renderer.dispose();
  }
}
