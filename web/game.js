import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.169.0/build/three.module.js";
import * as CANNON from "https://cdn.jsdelivr.net/npm/cannon-es@0.20.0/dist/cannon-es.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

const FIXED_STEP = 1 / 60;
const ARENA = { halfX: 18, halfZ: 13, goalHalf: 3.5, goalBack: 22.5 };
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const lerp = (a, b, amount) => a + (b - a) * amount;
const wrapAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

class AudioEngine {
  constructor() {
    this.context = null;
    this.master = null;
    this.engineOsc = null;
    this.engineGain = null;
    this.crowdGain = null;
    this.boostSource = null;
    this.boostGain = null;
    this.noiseBuffer = null;
  }

  async unlock() {
    if (this.context) {
      if (this.context.state === "suspended") await this.context.resume();
      return;
    }

    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    this.context = new AudioContext();
    this.master = this.context.createGain();
    this.master.gain.value = 0.22;
    this.master.connect(this.context.destination);
    this.noiseBuffer = this.createNoiseBuffer();

    this.engineOsc = this.context.createOscillator();
    this.engineOsc.type = "sawtooth";
    this.engineGain = this.context.createGain();
    this.engineGain.gain.value = 0.018;
    this.engineOsc.connect(this.engineGain).connect(this.master);
    this.engineOsc.start();

    const crowd = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    this.crowdGain = this.context.createGain();
    crowd.buffer = this.noiseBuffer;
    crowd.loop = true;
    filter.type = "lowpass";
    filter.frequency.value = 240;
    this.crowdGain.gain.value = 0.008;
    crowd.connect(filter).connect(this.crowdGain).connect(this.master);
    crowd.start();
  }

  createNoiseBuffer() {
    const length = this.context.sampleRate;
    const buffer = this.context.createBuffer(1, length, this.context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  tone(frequency, duration, type = "sine", volume = 0.18, slide = 0) {
    if (!this.context) return;
    const now = this.context.currentTime;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, now);
    if (slide) oscillator.frequency.exponentialRampToValueAtTime(Math.max(30, frequency + slide), now + duration);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    oscillator.connect(gain).connect(this.master);
    oscillator.start(now);
    oscillator.stop(now + duration);
  }

  noise(duration, volume, cutoff, type = "lowpass") {
    if (!this.context || !this.noiseBuffer) return;
    const now = this.context.currentTime;
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const gain = this.context.createGain();
    source.buffer = this.noiseBuffer;
    filter.type = type;
    filter.frequency.value = cutoff;
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(now);
    source.stop(now + duration);
  }

  setEngine(speed, nearGoal) {
    if (!this.context) return;
    const now = this.context.currentTime;
    this.engineOsc.frequency.setTargetAtTime(58 + speed * 7.5, now, 0.08);
    this.crowdGain.gain.setTargetAtTime(0.006 + nearGoal * 0.04, now, 0.3);
  }

  setBoost(active) {
    if (!this.context) return;
    if (active && !this.boostSource) {
      this.boostSource = this.context.createBufferSource();
      const filter = this.context.createBiquadFilter();
      this.boostGain = this.context.createGain();
      this.boostSource.buffer = this.noiseBuffer;
      this.boostSource.loop = true;
      filter.type = "bandpass";
      filter.frequency.value = 900;
      this.boostGain.gain.value = 0.06;
      this.boostSource.connect(filter).connect(this.boostGain).connect(this.master);
      this.boostSource.start();
    } else if (!active && this.boostSource) {
      this.boostSource.stop();
      this.boostSource.disconnect();
      this.boostSource = null;
      this.boostGain = null;
    }
  }

  jump() {
    this.tone(150, 0.28, "sine", 0.16, 460);
    this.noise(0.18, 0.07, 1300, "highpass");
  }

  impact(speed) {
    this.tone(105 + Math.min(speed, 40) * 4, 0.24, "triangle", 0.25, -55);
    this.noise(0.11, 0.12, 700, "lowpass");
  }

  goal() {
    this.tone(420, 0.85, "sawtooth", 0.3, 620);
    this.tone(280, 1.1, "sine", 0.24, 550);
    this.noise(1.4, 0.22, 1100, "lowpass");
  }
}

class Arena {
  constructor(scene, world, groundMaterial) {
    this.scene = scene;
    this.world = world;
    this.groundMaterial = groundMaterial;
    const turfTexture = this.createTurfTexture();
    this.materials = {
      floor: new THREE.MeshStandardMaterial({ color: 0x123928, roughness: 0.82, metalness: 0.12 }),
      turfA: new THREE.MeshStandardMaterial({ color: 0x164b35, map: turfTexture, bumpMap: turfTexture, bumpScale: 0.018, roughness: 0.88 }),
      turfB: new THREE.MeshStandardMaterial({ color: 0x1b593c, map: turfTexture, bumpMap: turfTexture, bumpScale: 0.018, roughness: 0.88 }),
      white: new THREE.MeshStandardMaterial({ color: 0xc5f5e1, emissive: 0x16362a, roughness: 0.55 }),
      wall: new THREE.MeshStandardMaterial({ color: 0x20384f, emissive: 0x10233a, emissiveIntensity: 0.52, metalness: 0.45, roughness: 0.32 }),
      blue: new THREE.MeshStandardMaterial({ color: 0x167cff, emissive: 0x087dff, emissiveIntensity: 2.2, metalness: 0.25, roughness: 0.26 }),
      orange: new THREE.MeshStandardMaterial({ color: 0xff712e, emissive: 0xff591e, emissiveIntensity: 2.2, metalness: 0.25, roughness: 0.26 }),
      neon: new THREE.MeshBasicMaterial({ color: 0x46d5ff }),
      glass: new THREE.MeshBasicMaterial({ color: 0x48aaff, transparent: true, opacity: 0.055, side: THREE.BackSide, depthWrite: false })
    };
    this.buildPitch();
    this.buildWalls();
    this.buildGoals();
    this.buildStadium();
  }

  createTurfTexture() {
    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    const image = context.createImageData(size, size);
    let seed = 8113;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let pixel = 0; pixel < image.data.length; pixel += 4) {
      const shade = 214 + Math.floor(random() * 35) - (random() < 0.035 ? 34 : 0);
      image.data[pixel] = shade;
      image.data[pixel + 1] = shade;
      image.data[pixel + 2] = shade;
      image.data[pixel + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(2, 8);
    return texture;
  }

  staticBox(position, halfExtents, material, options = {}) {
    const body = new CANNON.Body({ mass: 0, material: options.physicsMaterial || null });
    body.addShape(new CANNON.Box(new CANNON.Vec3(...halfExtents)));
    body.position.set(...position);
    body.collisionFilterGroup = 1;
    this.world.addBody(body);
    if (material) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(...halfExtents.map(v => v * 2)), material);
      mesh.position.set(...position);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (options.rotation) {
        mesh.rotation.set(...options.rotation);
        body.quaternion.setFromEuler(...options.rotation);
      }
      this.scene.add(mesh);
      return { body, mesh };
    }
    return { body, mesh: null };
  }

  buildPitch() {
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(44, 34), this.materials.floor);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.035;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.staticBox([0, -0.55, 0], [22, 0.55, 17], null, { physicsMaterial: this.groundMaterial });

    const grid = new THREE.GridHelper(40, 40, 0x42caff, 0x246e73);
    grid.position.y = 0.018;
    grid.material.transparent = true;
    grid.material.opacity = 0.18;
    this.scene.add(grid);

    for (let i = -8; i <= 8; i++) {
      const stripe = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 25.2), i % 2 ? this.materials.turfA : this.materials.turfB);
      stripe.rotation.x = -Math.PI / 2;
      stripe.position.set(i * 2.15, 0.003, 0);
      this.scene.add(stripe);
    }
    this.line([[0, 0.03, -12], [0, 0.03, 12]], 0xc5f5e1, 0.58);
    this.line([[0, 0.04, -3.2], [0, 0.04, 3.2]], 0xb9f9e3, 0.46);
    const centerCircle = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.045, 8, 64), this.materials.white);
    centerCircle.rotation.x = Math.PI / 2;
    centerCircle.position.y = 0.05;
    this.scene.add(centerCircle);

    const outline = this.roundedRectangle(ARENA.halfX, ARENA.halfZ, 1.4);
    const boundary = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(outline), new THREE.LineBasicMaterial({ color: 0x5de9ff, transparent: true, opacity: 0.8 }));
    boundary.position.y = 0.06;
    this.scene.add(boundary);

    for (const zSign of [-1, 1]) {
      this.buildSideRamp(zSign);
      this.staticBox([0, 9.7, zSign * 13.1], [18, 7.3, 0.48], this.materials.wall);
      for (let row = 0; row < 3; row++) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(35.5, 0.08, 0.08), row === 1 ? this.materials.neon : this.materials.blue);
        rail.position.set(0, 3.2 + row * 1.25, zSign * 12.62);
        this.scene.add(rail);
      }
      for (let x = -14; x <= 14; x += 7) {
        const board = new THREE.Mesh(
          new THREE.BoxGeometry(5.1, 0.72, 0.12),
          new THREE.MeshStandardMaterial({ color: 0x102642, emissive: zSign < 0 ? 0x0b3155 : 0x542713, emissiveIntensity: 0.72, metalness: 0.5, roughness: 0.35 })
        );
        board.position.set(x, 6.1, zSign * 12.52);
        this.scene.add(board);
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(4.7, 0.045, 0.03), zSign < 0 ? this.materials.blue : this.materials.orange);
        stripe.position.set(x, 6.1, zSign * 12.43);
        this.scene.add(stripe);
      }
    }
    for (const xSign of [-1, 1]) {
      const segment = (ARENA.halfZ - ARENA.goalHalf) / 2;
      for (const zSign of [-1, 1]) {
        this.staticBox([xSign * 18, 9.7, zSign * (ARENA.goalHalf + segment / 2)], [0.48, 7.3, segment], this.materials.wall);
      }
    }
  }

  buildSideRamp(zSign) {
    const radius = 2.4;
    const startZ = 10.4;
    const segments = 10;
    const step = Math.PI / (2 * segments);
    for (let i = 0; i < segments; i++) {
      const angle = (i + 0.5) * step;
      const z = zSign * (startZ + radius * Math.sin(angle));
      const y = 0.18 + radius * (1 - Math.cos(angle));
      const halfLength = radius * step * 0.58;
      this.staticBox([0, y, z], [18, 0.3, halfLength], this.materials.wall, { rotation: [-zSign * angle, 0, 0] });
    }
  }

  buildWalls() {
    for (const xSign of [-1, 1]) {
      for (const zSign of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 16, 12), this.materials.wall);
        post.position.set(xSign * 18, 8.5, zSign * 13);
        this.scene.add(post);
        this.staticBox([xSign * 18, 8.5, zSign * 13], [0.5, 8, 0.5], null);
      }
    }
    this.staticBox([0, 17.25, 0], [18, 0.35, 13], null);
  }

  buildGoals() {
    for (const side of [-1, 1]) {
      const color = side < 0 ? this.materials.blue : this.materials.orange;
      const x = side * ARENA.halfX;
      for (const z of [-ARENA.goalHalf, ARENA.goalHalf]) {
        this.staticBox([x, 2.1, z], [0.22, 2.1, 0.22], color);
      }
      this.staticBox([x, 4.25, 0], [0.22, 0.18, ARENA.goalHalf], color);
      this.staticBox([side * ARENA.goalBack, 2.2, 0], [0.2, 2.2, ARENA.goalHalf], null);

      const points = [];
      const innerX = side * 18.18, backX = side * (ARENA.goalBack - 0.22);
      for (let y = 0.5; y <= 4.1; y += 0.8) {
        for (let z = -ARENA.goalHalf; z <= ARENA.goalHalf + 0.01; z += 0.8) {
          points.push(new THREE.Vector3(innerX, y, z), new THREE.Vector3(backX, y, z));
        }
      }
      for (let xPos = 18.3; xPos <= ARENA.goalBack; xPos += 0.85) {
        for (let y = 0.5; y <= 4.1; y += 0.9) {
          points.push(new THREE.Vector3(side * xPos, y, -ARENA.goalHalf), new THREE.Vector3(side * xPos, y, ARENA.goalHalf));
        }
      }
      const netGeometry = new THREE.BufferGeometry().setFromPoints(points);
      const net = new THREE.LineSegments(netGeometry, new THREE.LineBasicMaterial({ color: side < 0 ? 0x59baff : 0xffa260, transparent: true, opacity: 0.28 }));
      this.scene.add(net);

      const glow = new THREE.PointLight(side < 0 ? 0x168cff : 0xff7629, 58, 18, 2);
      glow.position.set(side * 18.5, 3, 0);
      this.scene.add(glow);
      const goalPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.08, ARENA.goalHalf * 2), new THREE.MeshBasicMaterial({ color: side < 0 ? 0x178aff : 0xff742a, transparent: true, opacity: 0.1, side: THREE.DoubleSide }));
      goalPlane.position.set(side * 18.05, 2.05, 0);
      goalPlane.rotation.y = Math.PI / 2;
      this.scene.add(goalPlane);
    }
  }

  buildStadium() {
    const dome = new THREE.Mesh(new THREE.SphereGeometry(66, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), this.materials.glass);
    dome.position.y = -7;
    this.scene.add(dome);
    const standMaterial = new THREE.MeshStandardMaterial({ color: 0x122747, emissive: 0x07172c, roughness: 0.7, side: THREE.DoubleSide });
    for (let row = 0; row < 5; row++) {
      const stand = new THREE.Mesh(new THREE.TorusGeometry(24 + row * 1.05, 0.48, 6, 96), standMaterial);
      stand.rotation.x = Math.PI / 2;
      stand.position.y = 1.7 + row * 0.72;
      this.scene.add(stand);
      const lightLine = new THREE.Mesh(new THREE.TorusGeometry(24 + row * 1.05, 0.025, 4, 96), row % 2 ? this.materials.blue : this.materials.orange);
      lightLine.rotation.x = Math.PI / 2;
      lightLine.position.y = 1.4 + row * 0.72;
      this.scene.add(lightLine);
    }
    const crowdMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.76, emissive: 0x111827, emissiveIntensity: 0.22 });
    const skinMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86 });
    const crowd = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.15, 0.2, 0.36, 6), crowdMaterial, 840);
    const heads = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.115, 0), skinMaterial, 840);
    const arms = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.055, 0.065, 0.3, 5), crowdMaterial, 1680);
    const person = new THREE.Object3D();
    const crowdColors = [0x62baff, 0x4295e5, 0xf3a76f, 0xffc15c, 0xe7f4ff, 0x8c73e6, 0x64d9b8];
    const skinColors = [0xf3c8a2, 0xd79c73, 0x9b694e, 0xe7b18b];
    let spectator = 0;
    for (let row = 0; row < 6; row++) {
      for (let seat = 0; seat < 140; seat++) {
        const angle = seat / 140 * Math.PI * 2 + (row % 2) * 0.018;
        const cosine = Math.cos(angle), sine = Math.sin(angle);
        const x = Math.abs(cosine) > Math.abs(sine)
          ? Math.sign(cosine) * 17.35
          : cosine * 17.35 / Math.abs(sine);
        const z = Math.abs(sine) > Math.abs(cosine)
          ? Math.sign(sine) * 12.38
          : sine * 12.38 / Math.abs(cosine);
        const seatY = 7.1 + row * 0.62;
        person.position.set(x, seatY + 0.18, z);
        person.scale.set(1, 1, 1);
        person.rotation.y = -angle;
        person.updateMatrix();
        crowd.setMatrixAt(spectator, person.matrix);
        crowd.setColorAt(spectator, new THREE.Color(crowdColors[Math.floor(Math.random() * crowdColors.length)]));
        person.position.y = seatY + 0.43;
        person.updateMatrix();
        heads.setMatrixAt(spectator, person.matrix);
        heads.setColorAt(spectator, new THREE.Color(skinColors[Math.floor(Math.random() * skinColors.length)]));
        for (const side of [-1, 1]) {
          const armIndex = spectator * 2 + (side + 1) / 2;
          const offset = new THREE.Vector3(side * 0.17, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), -angle);
          person.position.set(x + offset.x, seatY + 0.18, z + offset.z);
          person.rotation.set(0, -angle, side * 0.28);
          person.updateMatrix();
          arms.setMatrixAt(armIndex, person.matrix);
          arms.setColorAt(armIndex, new THREE.Color(crowdColors[Math.floor(Math.random() * crowdColors.length)]));
        }
        spectator++;
      }
    }
    for (const mesh of [crowd, heads, arms]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    this.scene.add(crowd, heads, arms);
    for (let i = 0; i < 10; i++) {
      const angle = i * Math.PI * 2 / 10;
      const spotlight = new THREE.SpotLight(0xbdeaff, 130, 48, 0.62, 0.45, 1.4);
      spotlight.position.set(Math.cos(angle) * 27, 16, Math.sin(angle) * 20);
      spotlight.target.position.set(0, 0, 0);
      this.scene.add(spotlight, spotlight.target);
    }
  }

  roundedRectangle(halfX, halfZ, radius) {
    const points = [];
    const corners = [
      [halfX - radius, halfZ - radius, 0, Math.PI / 2],
      [-halfX + radius, halfZ - radius, Math.PI / 2, Math.PI],
      [-halfX + radius, -halfZ + radius, Math.PI, Math.PI * 1.5],
      [halfX - radius, -halfZ + radius, Math.PI * 1.5, Math.PI * 2]
    ];
    for (const [cx, cz, start, end] of corners) {
      for (let step = 0; step <= 12; step++) {
        const angle = start + (end - start) * step / 12;
        points.push(new THREE.Vector3(cx + Math.cos(angle) * radius, 0, cz + Math.sin(angle) * radius));
      }
    }
    return points;
  }

  line(points, color, opacity = 1) {
    const geometry = new THREE.BufferGeometry().setFromPoints(points.map(point => new THREE.Vector3(...point)));
    const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }));
    this.scene.add(line);
    return line;
  }
}

class Car {
  constructor(game, team, startPosition, startYaw) {
    this.game = game;
    this.team = team;
    this.boost = 100;
    this.jumpCount = 0;
    this.jumpCooldown = 0;
    this.dodgeTime = 0;
    this.dodgeAxis = new THREE.Vector3(0, 0, 1);
    this.grounded = false;
    this.boosting = false;
    this.speed = 0;
    this.lastBallTouch = -10;
    this.surfaceRayResult = new CANNON.RaycastResult();
    this.surfaceFrom = new CANNON.Vec3();
    this.surfaceTo = new CANNON.Vec3();
    this.surfaceNormal = new CANNON.Vec3(0, 1, 0);
    this.material = new THREE.MeshStandardMaterial({
      color: team === "orange" ? 0xf68132 : 0x1688ec,
      metalness: 0.62,
      roughness: 0.26,
      emissive: team === "orange" ? 0x4a1706 : 0x061d4b,
      emissiveIntensity: 0.42
    });
    this.body = new CANNON.Body({
      mass: 10,
      material: game.carMaterial,
      linearDamping: 0.1,
      angularDamping: 0.76,
      allowSleep: false
    });
    this.body.addShape(new CANNON.Box(new CANNON.Vec3(0.98, 0.43, 1.62)));
    this.body.ccdSpeedThreshold = 10;
    this.body.ccdIterations = 8;
    this.body.ccdSweptSphereRadius = 0.42;
    this.body.position.set(...startPosition);
    this.body.quaternion.setFromEuler(0, startYaw, 0);
    this.body.collisionFilterGroup = 2;
    game.world.addBody(this.body);
    this.buildVisual();
    this.body.addEventListener("collide", event => {
      if (event.body === game.ball.body) game.onCarHitsBall(this);
    });
  }

  buildVisual() {
    this.mesh = new THREE.Group();
    const bodyColor = this.team === "orange" ? 0xf68132 : 0x1688ec;
    const shellMaterial = new THREE.MeshStandardMaterial({
      color: bodyColor,
      metalness: 0.62,
      roughness: 0.26,
      emissive: this.team === "orange" ? 0x4a1706 : 0x061d4b,
      emissiveIntensity: 0.42
    });
    const trimMaterial = new THREE.MeshStandardMaterial({
      color: this.team === "orange" ? 0xffc15c : 0x8feaff,
      metalness: 0.72,
      roughness: 0.2,
      emissive: this.team === "orange" ? 0xff742a : 0x2aafff,
      emissiveIntensity: 1.1
    });
    const glassMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x11283f,
      metalness: 0.58,
      roughness: 0.14,
      clearcoat: 1,
      clearcoatRoughness: 0.12,
      emissive: this.team === "orange" ? 0x180c08 : 0x07172c
    });
    const addBox = (size, position, material, rotation = [0, 0, 0]) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
      mesh.position.set(...position);
      mesh.rotation.set(...rotation);
      mesh.castShadow = true;
      this.mesh.add(mesh);
      return mesh;
    };

    addBox([1.78, 0.3, 2.82], [0, -0.28, 0], new THREE.MeshStandardMaterial({ color: 0x131c28, metalness: 0.74, roughness: 0.3 }));
    const bodySections = [
      { z: -1.57, width: 0.6, bottom: -0.12, top: 0.2 },
      { z: -1.13, width: 0.82, bottom: -0.26, top: 0.34 },
      { z: -0.38, width: 0.94, bottom: -0.31, top: 0.5 },
      { z: 0.68, width: 0.88, bottom: -0.3, top: 0.45 },
      { z: 1.5, width: 0.68, bottom: -0.2, top: 0.32 }
    ];
    const bodyVertices = [];
    const bodyIndices = [];
    for (const section of bodySections) {
      const { z, width, bottom, top } = section;
      const ring = [
        [-width, bottom], [width, bottom], [width, top - 0.13],
        [width * 0.72, top], [-width * 0.72, top], [-width, top - 0.13]
      ];
      for (const [x, y] of ring) bodyVertices.push(x, y, z);
    }
    const ringSize = 6;
    for (let section = 0; section < bodySections.length - 1; section++) {
      for (let point = 0; point < ringSize; point++) {
        const next = (point + 1) % ringSize;
        const a = section * ringSize + point;
        const b = section * ringSize + next;
        const c = (section + 1) * ringSize + point;
        const d = (section + 1) * ringSize + next;
        bodyIndices.push(a, b, c, b, d, c);
      }
    }
    for (let point = 1; point < ringSize - 1; point++) {
      bodyIndices.push(0, point + 1, point);
      const last = (bodySections.length - 1) * ringSize;
      bodyIndices.push(last, last + point, last + point + 1);
    }
    const bodyGeometry = new THREE.BufferGeometry();
    bodyGeometry.setAttribute("position", new THREE.Float32BufferAttribute(bodyVertices, 3));
    bodyGeometry.setIndex(bodyIndices);
    bodyGeometry.computeVertexNormals();
    const body = new THREE.Mesh(bodyGeometry, this.material);
    body.castShadow = true;
    this.mesh.add(body);

    addBox([1.68, 0.22, 1.18], [0, 0.35, -0.73], shellMaterial, [-0.08, 0, 0]);
    const cabinShape = new THREE.Shape();
    cabinShape.moveTo(-0.59, 0.34);
    cabinShape.lineTo(-0.52, 0.62);
    cabinShape.lineTo(-0.31, 0.87);
    cabinShape.lineTo(0.31, 0.87);
    cabinShape.lineTo(0.55, 0.62);
    cabinShape.lineTo(0.62, 0.34);
    cabinShape.closePath();
    const glass = new THREE.Mesh(new THREE.ExtrudeGeometry(cabinShape, {
      depth: 1.16,
      bevelEnabled: true,
      bevelSegments: 2,
      bevelSize: 0.045,
      bevelThickness: 0.05,
      steps: 1
    }), glassMaterial);
    glass.position.z = -0.81;
    glass.castShadow = true;
    this.mesh.add(glass);

    const nose = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.24, 0.66), shellMaterial);
    nose.position.set(0, 0.19, -1.12);
    nose.rotation.x = -0.06;
    this.mesh.add(nose);
    const ventMaterial = new THREE.MeshStandardMaterial({ color: 0x101b28, metalness: 0.7, roughness: 0.3 });
    for (const x of [-0.38, 0.38]) {
      addBox([0.17, 0.045, 0.48], [x, 0.52, -0.83], ventMaterial, [-0.08, 0, 0]);
    }

    addBox([0.11, 0.16, 0.78], [0, 0.02, 1.34], new THREE.MeshStandardMaterial({ color: 0x111923, metalness: 0.8, roughness: 0.25 }));
    const spoiler = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.14, 0.42), shellMaterial);
    spoiler.position.set(0, 0.68, 1.38);
    spoiler.castShadow = true;
    this.mesh.add(spoiler);
    for (const x of [-0.66, 0.66]) {
      const support = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.42, 0.12), trimMaterial);
      support.position.set(x, 0.48, 1.33);
      this.mesh.add(support);
    }

    const wheelGeometry = new THREE.CylinderGeometry(0.42, 0.42, 0.34, 12);
    const tireMaterial = new THREE.MeshStandardMaterial({ color: 0x10141b, roughness: 0.88, metalness: 0.12 });
    const rimMaterial = new THREE.MeshStandardMaterial({ color: 0xc4e4f7, metalness: 0.78, roughness: 0.2, emissive: this.team === "orange" ? 0x35150a : 0x0b2540 });
    const rimEdgeMaterial = new THREE.MeshBasicMaterial({ color: this.team === "orange" ? 0xffa442 : 0x58c9ff });
    this.wheels = [];
    for (const x of [-0.98, 0.98]) {
      for (const z of [-1.02, 1.03]) {
        const wheel = new THREE.Mesh(wheelGeometry, tireMaterial);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(x, -0.2, z);
        wheel.castShadow = true;
        this.mesh.add(wheel);
        const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.36, 10), rimMaterial);
        rim.rotation.z = Math.PI / 2;
        rim.position.copy(wheel.position);
        this.mesh.add(rim);
        const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.39, 10), rimEdgeMaterial);
        hub.rotation.z = Math.PI / 2;
        hub.position.copy(wheel.position);
        this.mesh.add(hub);
        this.wheels.push(wheel);
      }
    }
    const headlightMaterial = new THREE.MeshBasicMaterial({ color: 0xdff8ff, toneMapped: false });
    const taillightMaterial = new THREE.MeshBasicMaterial({ color: this.team === "orange" ? 0xff512d : 0x4abaff, toneMapped: false });
    for (const x of [-0.62, 0.62]) {
      const headlight = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.08), headlightMaterial);
      headlight.position.set(x, 0.19, -1.55);
      this.mesh.add(headlight);
      const tailLight = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.11, 0.08), taillightMaterial);
      tailLight.position.set(x, 0.16, 1.55);
      this.mesh.add(tailLight);
      addBox([0.06, 0.08, 2.1], [x * 1.2, 0.17, 0.02], trimMaterial);
    }

    const nozzleMaterial = new THREE.MeshStandardMaterial({ color: 0x333d4b, metalness: 0.9, roughness: 0.26 });
    const nozzleGlow = new THREE.MeshBasicMaterial({ color: 0xffa03a, toneMapped: false });
    for (const x of [-0.42, 0.42]) {
      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.27, 0.38, 10), nozzleMaterial);
      nozzle.rotation.x = Math.PI / 2;
      nozzle.position.set(x, 0.03, 1.64);
      this.mesh.add(nozzle);
      const core = new THREE.Mesh(new THREE.CircleGeometry(0.15, 12), nozzleGlow);
      core.position.set(x, 0.03, 1.84);
      this.mesh.add(core);
    }

    const flameMaterial = new THREE.MeshBasicMaterial({ color: 0xffab35, transparent: true, opacity: 0.9, toneMapped: false });
    this.flames = [];
    for (const x of [-0.42, 0.42]) {
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.21, 0.8, 8), flameMaterial.clone());
      flame.rotation.x = Math.PI / 2;
      flame.position.set(x, 0.03, 2.12);
      flame.visible = false;
      this.mesh.add(flame);
      this.flames.push(flame);
    }
    const trailMaterial = new THREE.MeshBasicMaterial({ color: this.team === "orange" ? 0xff893d : 0x49b8ff, transparent: true, opacity: 0.25, depthWrite: false });
    this.speedTrail = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.5, 4.4, 8, 1, true), trailMaterial);
    this.speedTrail.rotation.x = Math.PI / 2;
    this.speedTrail.position.set(0, 0.3, 3.1);
    this.speedTrail.visible = false;
    this.mesh.add(this.speedTrail);
    this.game.scene.add(this.mesh);
  }

  getPosition() {
    return this.body.position;
  }

  getForward() {
    return this.body.quaternion.vmult(new CANNON.Vec3(0, 0, -1));
  }

  jump() {
    if (this.grounded) {
      if (this.jumpCooldown > 0) return;
      this.body.applyImpulse(this.surfaceNormal.scale(76));
      this.jumpCount = 1;
      this.jumpCooldown = 0.2;
      this.game.audio.jump();
      return;
    }
    if (this.jumpCount >= 2) return;

    this.jumpCount = 2;
    this.dodgeTime = 0.62;
    const input = this.game.getDirectionalInput();
    const local = new CANNON.Vec3(input.x, 0, input.z);
    if (local.lengthSquared() < 0.1) local.set(0, 0, -1);
    local.normalize();
    const direction = this.body.quaternion.vmult(local);
    this.body.applyImpulse(new CANNON.Vec3(direction.x * 64, 34, direction.z * 64));
    const rollAxis = this.body.quaternion.vmult(new CANNON.Vec3(-local.z, 0, local.x));
    this.body.angularVelocity.set(rollAxis.x * 16, this.body.angularVelocity.y, rollAxis.z * 16);
    this.game.audio.jump();
  }

  control(input, dt, allowAirControl = true) {
    const body = this.body;
    const velocity = body.velocity;
    const surfaceDistance = this.findTrackSurface();
    this.grounded = body.position.y < 1.12 && velocity.y < 3.4 || surfaceDistance < 1.35;
    if (this.grounded) {
      this.jumpCount = 0;
      this.dodgeTime = 0;
      this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);
    }

    if (surfaceDistance < 1.35 && this.surfaceNormal.y < 0.92) {
      this.stickToTrack(dt);
    }
    const forward = this.getForward();
    const speed = Math.hypot(velocity.x, velocity.z);
    this.speed = speed;
    const engineAcceleration = this.grounded ? 32 : 6;
    body.velocity.x += forward.x * input.throttle * engineAcceleration * dt;
    body.velocity.y += forward.y * input.throttle * engineAcceleration * dt;
    body.velocity.z += forward.z * input.throttle * engineAcceleration * dt;
    this.boosting = input.boost && this.boost > 0.05;
    if (this.boosting) {
      const boostAcceleration = this.grounded ? 46 : 54;
      body.velocity.x += forward.x * boostAcceleration * dt;
      body.velocity.y += forward.y * boostAcceleration * dt;
      body.velocity.z += forward.z * boostAcceleration * dt;
      this.boost = Math.max(0, this.boost - 29 * dt);
    } else {
      this.boost = Math.min(100, this.boost + 8.5 * dt);
    }

    if (this.grounded) {
      body.torque.y += -input.steer * (48 + Math.min(speed, 18) * 2.5);
      const localVelocity = body.quaternion.conjugate().vmult(velocity);
      localVelocity.x *= input.handbrake ? 0.94 : 0.77;
      localVelocity.z *= 0.992;
      body.velocity.copy(body.quaternion.vmult(localVelocity));
      body.angularVelocity.x *= 0.82;
      body.angularVelocity.z *= 0.82;
    } else if (allowAirControl) {
      body.torque.x += input.pitch * 19;
      body.torque.y += -input.steer * 12;
      body.torque.z += -input.roll * 17;
    }

    const cap = this.boosting ? 35 : this.grounded ? 25 : 31;
    if (speed > cap) {
      const scale = cap / speed;
      body.velocity.x *= scale;
      body.velocity.z *= scale;
    }
    this.dodgeTime = Math.max(0, this.dodgeTime - dt);
    const intensity = this.boosting ? 0.7 + Math.random() * 0.45 : 0;
    for (const flame of this.flames) {
      flame.visible = this.boosting;
      flame.scale.setScalar(intensity || 0.01);
    }
    this.speedTrail.visible = speed > 29;
    this.speedTrail.material.opacity = clamp((speed - 27) / 16, 0, 0.65);
  }

  findTrackSurface() {
    const origin = this.body.position;
    const directions = [
      [0, -1, 0], [0, 1, 0], [-1, 0, 0], [1, 0, 0], [0, 0, -1], [0, 0, 1]
    ];
    let nearest = Infinity;
    for (const [x, y, z] of directions) {
      this.surfaceFrom.set(origin.x, origin.y, origin.z);
      this.surfaceTo.set(origin.x + x * 1.5, origin.y + y * 1.5, origin.z + z * 1.5);
      this.surfaceRayResult.reset();
      this.game.world.raycastClosest(this.surfaceFrom, this.surfaceTo, { collisionFilterMask: 1, skipBackfaces: true }, this.surfaceRayResult);
      if (this.surfaceRayResult.hasHit && this.surfaceRayResult.distance < nearest) {
        nearest = this.surfaceRayResult.distance;
        this.surfaceNormal.copy(this.surfaceRayResult.hitNormalWorld);
      }
    }
    if (!Number.isFinite(nearest)) {
      this.surfaceNormal.set(0, 1, 0);
      return Infinity;
    }
    return nearest;
  }

  stickToTrack(dt) {
    const n = this.surfaceNormal;
    const gravityDot = -19.2 * n.y;
    const tangentX = -n.x * gravityDot;
    const tangentY = -19.2 - n.y * gravityDot;
    const tangentZ = -n.z * gravityDot;
    const mass = this.body.mass;
    const force = new CANNON.Vec3(
      -tangentX * mass - n.x * mass * 24,
      -tangentY * mass - n.y * mass * 24,
      -tangentZ * mass - n.z * mass * 24
    );
    this.body.applyForce(force);

    const rotation = new THREE.Quaternion(this.body.quaternion.x, this.body.quaternion.y, this.body.quaternion.z, this.body.quaternion.w);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(rotation);
    const normal = new THREE.Vector3(n.x, n.y, n.z);
    const alignment = new THREE.Quaternion().setFromUnitVectors(up, normal).multiply(rotation);
    rotation.slerp(alignment, clamp(dt * 7, 0, 0.2));
    this.body.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
  }

  syncMesh() {
    this.mesh.position.set(this.body.position.x, this.body.position.y, this.body.position.z);
    this.mesh.quaternion.set(this.body.quaternion.x, this.body.quaternion.y, this.body.quaternion.z, this.body.quaternion.w);
    for (const wheel of this.wheels) wheel.rotation.x += this.speed * 0.0012;
  }

  reset(position, yaw) {
    this.body.position.set(...position);
    this.body.quaternion.setFromEuler(0, yaw, 0);
    this.body.velocity.set(0, 0, 0);
    this.body.angularVelocity.set(0, 0, 0);
    this.body.force.set(0, 0, 0);
    this.body.torque.set(0, 0, 0);
    this.boost = 100;
    this.jumpCount = 0;
    this.jumpCooldown = 0;
    this.boosting = false;
    this.grounded = false;
  }
}

class Ball {
  constructor(game) {
    this.game = game;
    this.body = new CANNON.Body({
      mass: 1.2,
      material: game.ballMaterial,
      linearDamping: 0.035,
      angularDamping: 0.1,
      allowSleep: false
    });
    this.body.addShape(new CANNON.Sphere(0.92));
    this.body.ccdSpeedThreshold = 8;
    this.body.ccdIterations = 12;
    this.body.ccdSweptSphereRadius = 0.82;
    this.body.position.set(0, 1.1, 0);
    this.incomingVelocity = new CANNON.Vec3();
    this.body.collisionFilterGroup = 4;
    game.world.addBody(this.body);
    this.buildVisual();
    this.history = [];
    this.body.addEventListener("collide", () => {
      const speed = this.body.velocity.length();
      if (speed > 5) this.game.audio.impact(speed);
    });
  }

  buildVisual() {
    this.mesh = new THREE.Group();
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.92, 24, 16),
      new THREE.MeshStandardMaterial({ color: 0x283544, roughness: 0.28, metalness: 0.62, emissive: 0x101e2b, emissiveIntensity: 0.45 })
    );
    sphere.castShadow = true;
    this.mesh.add(sphere);
    const seam = new THREE.MeshBasicMaterial({ color: 0x9feaff, toneMapped: false });
    const panelEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(0.932, 1)),
      new THREE.LineBasicMaterial({ color: 0xffb34d, transparent: true, opacity: 0.9 })
    );
    this.mesh.add(panelEdges);
    for (const rotation of [[0, 0, 0], [Math.PI / 2, 0, 0], [0, 0, Math.PI / 2]]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.932, 0.018, 6, 48), seam);
      ring.rotation.set(...rotation);
      this.mesh.add(ring);
    }
    this.game.scene.add(this.mesh);

    this.shadow = new THREE.Mesh(
      new THREE.RingGeometry(0.6, 0.9, 32),
      new THREE.MeshBasicMaterial({ color: 0x06121c, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false })
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.035;
    this.game.scene.add(this.shadow);

    const positions = new Float32Array(72 * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setDrawRange(0, 0);
    this.trail = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: 0x80eaff, transparent: true, opacity: 0.75 }));
    this.game.scene.add(this.trail);
  }

  update(dt) {
    const position = this.body.position;
    this.mesh.position.set(position.x, position.y, position.z);
    this.mesh.quaternion.set(this.body.quaternion.x, this.body.quaternion.y, this.body.quaternion.z, this.body.quaternion.w);

    const height = Math.max(0, position.y - 0.9);
    const shadowScale = 1 + height * 0.055;
    this.shadow.scale.set(shadowScale, shadowScale, 1);
    this.shadow.material.opacity = clamp(0.43 - height * 0.036, 0.035, 0.43);
    this.shadow.position.set(position.x, 0.035, position.z);

    if (this.history.length === 0 || this.history[this.history.length - 1].distanceToSquared(this.mesh.position) > 0.16) {
      this.history.push(this.mesh.position.clone());
      if (this.history.length > 24) this.history.shift();
    }
    const attribute = this.trail.geometry.attributes.position;
    const count = this.history.length;
    for (let i = 0; i < count; i++) {
      const point = this.history[i];
      attribute.setXYZ(i, point.x, point.y, point.z);
    }
    attribute.needsUpdate = true;
    this.trail.geometry.setDrawRange(0, count);
    this.trail.material.opacity = clamp(this.body.velocity.length() / 42, 0.08, 0.82);
  }

  reset(position) {
    this.body.position.set(...position);
    this.body.quaternion.set(0, 0, 0, 1);
    this.body.velocity.set(0, 0, 0);
    this.body.angularVelocity.set(0, 0, 0);
    this.body.force.set(0, 0, 0);
    this.history.length = 0;
  }
}

class AIController {
  constructor(game, car) {
    this.game = game;
    this.car = car;
    this.jumpTimer = 0;
  }

  update(dt) {
    const ball = this.game.ball.body;
    const carPosition = this.car.body.position;
    const predictedX = ball.position.x + ball.velocity.x * 0.45;
    const predictedZ = ball.position.z + ball.velocity.z * 0.45;
    let target;
    const danger = predictedX > 3 && ball.velocity.x > 1.8;
    if (this.car.boost < 30) {
      const pad = this.game.nearestActivePad(carPosition);
      if (pad) target = pad.mesh.position.clone();
    }
    if (!target && danger) {
      target = new THREE.Vector3(Math.min(predictedX + 3.4, 15.8), 0, predictedZ * 0.76);
    } else if (!target) {
      target = new THREE.Vector3(predictedX + 2.7, 0, predictedZ * 0.72);
    }

    const dx = target.x - carPosition.x;
    const dz = target.z - carPosition.z;
    const distance = Math.hypot(dx, dz);
    const desiredYaw = Math.atan2(-dx, -dz);
    const forward = this.car.getForward();
    const currentYaw = Math.atan2(-forward.x, -forward.z);
    const error = wrapAngle(desiredYaw - currentYaw);
    const steering = clamp(-error * 1.65, -1, 1);
    const facing = Math.cos(error);
    let throttle = distance > 1.8 ? clamp(facing + 0.25, 0.15, 1) : 0;
    if (danger) throttle = Math.max(throttle, 0.68);

    const difficulty = this.game.difficulty === "rookie" ? 0.68 : this.game.difficulty === "allstar" ? 1.22 : 0.92;
    const boost = distance > 9 && this.car.boost > 18 && Math.abs(error) < 1.1 && difficulty > 0.7;
    this.jumpTimer -= dt;
    const jump = ball.position.y > 2.7 && Math.hypot(ball.position.x - carPosition.x, ball.position.z - carPosition.z) < 6 && this.jumpTimer <= 0;
    if (jump && this.car.grounded) {
      this.car.jump();
      this.jumpTimer = 2.3 / difficulty;
    }
    return { throttle: throttle * difficulty, steer: steering * difficulty, boost, handbrake: false, pitch: 0, roll: 0 };
  }
}

class CameraRig {
  constructor(game) {
    this.game = game;
    this.ballCam = true;
    this.position = new THREE.Vector3(0, 8, 14);
    this.target = new THREE.Vector3();
    this.rayResult = new CANNON.RaycastResult();
  }

  toggle() {
    this.ballCam = !this.ballCam;
    this.game.toast(this.ballCam ? "BALL CAM" : "CAR CAM");
  }

  update(dt) {
    const car = this.game.player.body;
    const carPosition = new THREE.Vector3(car.position.x, car.position.y, car.position.z);
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(car.quaternion.x, car.quaternion.y, car.quaternion.z, car.quaternion.w));
    const ballPosition = new THREE.Vector3(this.game.ball.body.position.x, this.game.ball.body.position.y, this.game.ball.body.position.z);
    const separation = carPosition.distanceTo(ballPosition);
    const focus = this.ballCam
      ? carPosition.clone().lerp(ballPosition, clamp(0.34 + (separation - 5) * 0.012, 0.34, 0.5))
      : carPosition.clone().add(forward.clone().multiplyScalar(5));
    focus.y += this.ballCam ? 0.6 : 0.5;
    const portrait = this.game.camera.aspect < 1.05;
    const targetFov = this.game.camera.aspect < 0.55 ? 82 : portrait ? 72 : 63;
    if (this.game.camera.fov !== targetFov) {
      this.game.camera.fov = targetFov;
      this.game.camera.updateProjectionMatrix();
    }
    const followDistance = (portrait ? 13.2 : 10.2) + clamp((separation - 5) * 0.42, 0, 8);
    const cameraHeight = portrait ? 7.5 : 5.2;
    const desired = carPosition.clone().add(forward.clone().multiplyScalar(-followDistance)).add(new THREE.Vector3(0, cameraHeight, 0));
    if (this.ballCam) {
      const ballOffset = ballPosition.clone().sub(carPosition);
      desired.add(new THREE.Vector3(-ballOffset.x * 0.08, clamp(ballOffset.y * 0.1, 0, 2.4), -ballOffset.z * 0.08));
    }
    desired.x = clamp(desired.x, -16.5, 16.5);
    desired.z = clamp(desired.z, -11.5, 11.5);
    desired.y = clamp(desired.y, 3.1, 16);

    const from = new CANNON.Vec3(car.position.x, car.position.y + 1.15, car.position.z);
    const to = new CANNON.Vec3(desired.x, desired.y, desired.z);
    this.rayResult.reset();
    this.game.world.raycastClosest(from, to, { collisionFilterMask: 1, skipBackfaces: true }, this.rayResult);
    if (this.rayResult.hasHit) {
      const hit = this.rayResult.hitPointWorld;
      desired.set(hit.x + this.rayResult.hitNormalWorld.x * 0.7, hit.y + this.rayResult.hitNormalWorld.y * 0.7, hit.z + this.rayResult.hitNormalWorld.z * 0.7);
    }

    const smooth = 1 - Math.exp(-dt * 4.8);
    this.game.camera.position.lerp(desired, smooth);
    this.game.camera.lookAt(focus);
    if (this.game.cameraShake > 0) {
      const shake = this.game.cameraShake * 0.3;
      this.game.camera.position.x += (Math.random() - 0.5) * shake;
      this.game.camera.position.y += (Math.random() - 0.5) * shake;
      this.game.cameraShake = Math.max(0, this.game.cameraShake - dt * 2.8);
    }
  }
}

class ParticlePool {
  constructor(scene, count = 280) {
    this.items = [];
    this.materials = [0xff4b54, 0xffad39, 0x42caff, 0xb866ff, 0xffe965, 0x69ffd5, 0xffffff]
      .map(color => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 }));
    const geometry = new THREE.IcosahedronGeometry(0.09, 0);
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(geometry, this.materials[i % this.materials.length].clone());
      mesh.visible = false;
      scene.add(mesh);
      this.items.push({ mesh, velocity: new THREE.Vector3(), life: 0, maxLife: 1 });
    }
    const waveGeometry = new THREE.TorusGeometry(1, 0.06, 8, 48);
    this.wave = new THREE.Mesh(waveGeometry, new THREE.MeshBasicMaterial({ color: 0xffc15e, transparent: true, opacity: 0.9 }));
    this.wave.rotation.x = Math.PI / 2;
    this.wave.visible = false;
    scene.add(this.wave);
    this.waveLife = 0;
  }

  burst(position, impulse = new THREE.Vector3()) {
    let used = 0;
    for (const particle of this.items) {
      if (particle.life > 0) continue;
      const direction = new THREE.Vector3(Math.random() * 2 - 1, Math.random() * 1.6 + 0.3, Math.random() * 2 - 1).normalize();
      particle.mesh.position.copy(position);
      particle.mesh.scale.setScalar(0.55 + Math.random() * 2.5);
      particle.mesh.material = this.materials[Math.floor(Math.random() * this.materials.length)];
      particle.velocity.copy(direction.multiplyScalar(5 + Math.random() * 16)).add(impulse.clone().multiplyScalar(0.08));
      particle.life = 0.7 + Math.random() * 1.8;
      particle.maxLife = particle.life;
      particle.mesh.visible = true;
      if (++used >= 260) break;
    }
    this.wave.position.copy(position);
    this.wave.scale.setScalar(0.1);
    this.wave.material.opacity = 0.9;
    this.wave.visible = true;
    this.waveLife = 0.65;
  }

  update(dt) {
    for (const particle of this.items) {
      if (particle.life <= 0) continue;
      particle.life -= dt;
      particle.velocity.y -= 9 * dt;
      particle.mesh.position.addScaledVector(particle.velocity, dt);
      particle.mesh.material.opacity = clamp(particle.life / particle.maxLife, 0, 1);
      if (particle.life <= 0) particle.mesh.visible = false;
    }
    if (this.waveLife > 0) {
      this.waveLife -= dt;
      const progress = 1 - this.waveLife / 0.65;
      this.wave.scale.setScalar(lerp(0.2, 16, progress));
      this.wave.material.opacity = 1 - progress;
      if (this.waveLife <= 0) this.wave.visible = false;
    }
  }
}

class GameManager {
  constructor() {
    this.canvas = document.querySelector("#game");
    this.minimap = document.querySelector("#minimap");
    this.minimapContext = this.minimap.getContext("2d");
    this.scene = new THREE.Scene();
    this.scene.background = this.createSkyTexture();
    this.scene.environment = this.scene.background;
    this.scene.environmentIntensity = 0.45;
    this.scene.fog = new THREE.Fog(0x6a8ca5, 65, 145);
    this.camera = new THREE.PerspectiveCamera(63, innerWidth / innerHeight, 0.1, 180);
    this.camera.position.set(0, 8, 15);
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.6));
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.22;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.2, 0.32, 0.92));
    this.composer.addPass(new OutputPass());

    this.world = new CANNON.World({ gravity: new CANNON.Vec3(0, -19.2, 0) });
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    this.world.allowSleep = true;
    this.world.solver.iterations = 12;
    this.world.defaultContactMaterial.friction = 0.42;
    this.world.defaultContactMaterial.restitution = 0.16;
    this.groundMaterial = new CANNON.Material("ground");
    this.carMaterial = new CANNON.Material("car");
    this.ballMaterial = new CANNON.Material("ball");
    this.world.addContactMaterial(new CANNON.ContactMaterial(this.carMaterial, this.groundMaterial, { friction: 0, restitution: 0.08 }));
    this.world.addContactMaterial(new CANNON.ContactMaterial(this.ballMaterial, this.groundMaterial, { friction: 0.28, restitution: 0.76 }));
    this.world.addContactMaterial(new CANNON.ContactMaterial(this.carMaterial, this.ballMaterial, { friction: 0.52, restitution: 0.38 }));

    this.audio = new AudioEngine();
    this.arena = new Arena(this.scene, this.world, this.groundMaterial);
    this.addLighting();
    this.pads = this.createPads();
    this.player = new Car(this, "orange", [-8.2, 1.15, 0], -Math.PI / 2);
    this.opponent = new Car(this, "blue", [8.2, 1.15, 0], Math.PI / 2);
    this.ball = new Ball(this);
    this.ai = new AIController(this, this.opponent);
    this.cameraRig = new CameraRig(this);
    this.particles = new ParticlePool(this.scene);

    this.keys = new Set();
    this.phase = "menu";
    this.pausedFrom = "playing";
    this.difficulty = "pro";
    this.scores = { blue: 0, orange: 0 };
    this.stats = { goals: 0, shots: 0, saves: 0, firstTouch: false };
    this.duration = 300;
    this.remaining = this.duration;
    this.overtime = 0;
    this.pendingTimeEnd = false;
    this.countdown = 0;
    this.goalPause = 0;
    this.cameraShake = 0;
    this.accumulator = 0;
    this.lastFrame = performance.now();
    this.lastCountdownLabel = "";
    this.goalWasOvertime = false;
    this.toastTimer = 0;
    this.goalBannerTimer = 0;
    this.bindEvents();
    this.resize();
    requestAnimationFrame(time => this.frame(time));
  }

  createSkyTexture() {
    const canvas = document.createElement("canvas");
    canvas.width = 1536;
    canvas.height = 768;
    const context = canvas.getContext("2d");
    const sky = context.createLinearGradient(0, 0, 0, canvas.height);
    sky.addColorStop(0, "#10244d");
    sky.addColorStop(0.44, "#487ca2");
    sky.addColorStop(0.78, "#c8dfd9");
    sky.addColorStop(1, "#f2c99d");
    context.fillStyle = sky;
    context.fillRect(0, 0, canvas.width, canvas.height);

    for (let cloud = 0; cloud < 62; cloud++) {
      const x = (cloud * 271 + 133) % canvas.width;
      const y = 110 + (cloud * 97) % 390;
      const width = 90 + (cloud * 43) % 210;
      const height = 10 + (cloud * 17) % 26;
      const haze = context.createRadialGradient(x, y, 2, x, y, width);
      haze.addColorStop(0, "rgba(255,255,255,0.22)");
      haze.addColorStop(1, "rgba(255,255,255,0)");
      context.fillStyle = haze;
      context.beginPath();
      context.ellipse(x, y, width, height, 0, 0, Math.PI * 2);
      context.fill();
    }

    const sun = context.createRadialGradient(1120, 220, 8, 1120, 220, 220);
    sun.addColorStop(0, "rgba(255,238,188,0.65)");
    sun.addColorStop(1, "rgba(255,238,188,0)");
    context.fillStyle = sun;
    context.fillRect(900, 0, 440, 500);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.mapping = THREE.EquirectangularReflectionMapping;
    return texture;
  }

  addLighting() {
    this.scene.add(new THREE.HemisphereLight(0xc0e8ff, 0x15222e, 1.7));
    const ambient = new THREE.AmbientLight(0x9bb7cc, 0.5);
    this.scene.add(ambient);
    const sun = new THREE.DirectionalLight(0xd8efff, 2.15);
    sun.position.set(-11, 24, -14);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -26;
    sun.shadow.camera.right = 26;
    sun.shadow.camera.top = 24;
    sun.shadow.camera.bottom = -24;
    sun.shadow.bias = -0.0004;
    this.scene.add(sun);
  }

  createPads() {
    const pads = [];
    const positions = [
      [-15.5, 0, -10.6, true], [-15.5, 0, 10.6, true], [15.5, 0, -10.6, true],
      [15.5, 0, 10.6, true], [0, 0, -11.1, true], [0, 0, 11.1, true],
      [-11, 0, 0, false], [-6, 0, -7, false], [-6, 0, 7, false], [0, 0, 0, false],
      [6, 0, -7, false], [6, 0, 7, false], [11, 0, 0, false], [-12, 0, -5, false],
      [12, 0, 5, false], [0, 0, -5.3, false], [0, 0, 5.3, false]
    ];
    for (const [x, y, z, large] of positions) {
      const group = new THREE.Group();
      group.position.set(x, y + (large ? 0.55 : 0.28), z);
      const radius = large ? 0.58 : 0.29;
      const material = new THREE.MeshStandardMaterial({
        color: large ? 0xffae36 : 0x81edff,
        emissive: large ? 0xff8616 : 0x16b8d5,
        emissiveIntensity: large ? 2.1 : 1.35,
        metalness: 0.42,
        roughness: 0.22,
        transparent: true,
        opacity: 1
      });
      const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(radius, 1), material);
      group.add(orb);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.45, large ? 0.045 : 0.025, 6, 28), new THREE.MeshBasicMaterial({ color: large ? 0xffb747 : 0x64eaff, transparent: true, opacity: 0.8 }));
      ring.rotation.x = Math.PI / 2;
      group.add(ring);
      this.scene.add(group);
      pads.push({ mesh: group, orb, large, radius, active: true, respawn: 0, phase: Math.random() * Math.PI * 2 });
    }
    return pads;
  }

  bindEvents() {
    window.addEventListener("resize", () => this.resize());
    window.addEventListener("keydown", event => {
      const aliases = { w: "KeyW", a: "KeyA", s: "KeyS", d: "KeyD", " ": "Space" };
      const code = event.code || aliases[event.key?.toLowerCase()];
      if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab"].includes(code)) event.preventDefault();
      if (code) this.keys.add(code);
      if (event.repeat) return;
      if (code === "Escape") this.togglePause();
      if (code === "KeyC" || code === "Tab") this.cameraRig.toggle();
      if (code === "KeyR" && ["playing", "overtime"].includes(this.phase)) this.restartMatch();
      if (code === "Space" && ["playing", "overtime"].includes(this.phase)) this.player.jump();
    });
    window.addEventListener("keyup", event => this.keys.delete(event.code));
    window.addEventListener("blur", () => this.keys.clear());
    this.canvas.addEventListener("contextmenu", event => event.preventDefault());
    this.canvas.addEventListener("pointerdown", () => this.canvas.focus({ preventScroll: true }));
    this.canvas.addEventListener("pointerdown", event => {
      if (event.button === 2) this.keys.add("MouseRight");
    });
    window.addEventListener("pointerup", event => {
      if (event.button === 2) this.keys.delete("MouseRight");
    });
    for (const button of document.querySelectorAll(".touch-button")) {
      const action = button.dataset.action;
      const key = button.dataset.key || (action === "boost" ? "ShiftLeft" : action === "jump" ? "Space" : null);
      const release = event => {
        if (event && event.pointerId !== undefined && button.hasPointerCapture(event.pointerId)) {
          button.releasePointerCapture(event.pointerId);
        }
        if (key) this.keys.delete(key);
        button.classList.remove("active");
      };
      button.addEventListener("pointerdown", event => {
        event.preventDefault();
        if (button.setPointerCapture) button.setPointerCapture(event.pointerId);
        button.classList.add("active");
        if (key) this.keys.add(key);
        if (action === "jump" && ["playing", "overtime"].includes(this.phase)) this.player.jump();
        if (action === "camera") this.cameraRig.toggle();
      });
      button.addEventListener("pointerup", release);
      button.addEventListener("pointercancel", release);
      button.addEventListener("lostpointercapture", release);
    }

    document.querySelector("#start-button").addEventListener("click", async () => {
      await this.audio.unlock();
      this.startMatch();
    });
    document.querySelector("#resume-button").addEventListener("click", () => this.togglePause());
    document.querySelector("#restart-button").addEventListener("click", () => this.restartMatch());
    document.querySelector("#menu-button").addEventListener("click", () => this.returnToMenu());
    document.querySelector("#play-again-button").addEventListener("click", () => this.restartMatch());
    document.querySelector("#final-menu-button").addEventListener("click", () => this.returnToMenu());
  }

  resize() {
    const width = Math.max(1, innerWidth);
    const height = Math.max(1, innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.6));
    this.renderer.setSize(width, height, false);
    this.composer.setSize(width, height);
  }

  getDirectionalInput() {
    const x = (this.keys.has("KeyD") || this.keys.has("ArrowRight") ? 1 : 0) - (this.keys.has("KeyA") || this.keys.has("ArrowLeft") ? 1 : 0);
    const z = (this.keys.has("KeyW") || this.keys.has("ArrowUp") ? -1 : 0) + (this.keys.has("KeyS") || this.keys.has("ArrowDown") ? 1 : 0);
    return { x, z };
  }

  playerControls() {
    const grounded = this.player.grounded;
    const throttle = (this.keys.has("KeyW") || this.keys.has("ArrowUp") ? 1 : 0) - (this.keys.has("KeyS") || this.keys.has("ArrowDown") ? 1 : 0);
    const steer = (this.keys.has("KeyD") || this.keys.has("ArrowRight") ? 1 : 0) - (this.keys.has("KeyA") || this.keys.has("ArrowLeft") ? 1 : 0);
    return {
      throttle,
      steer,
      boost: this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") || this.keys.has("MouseRight"),
      handbrake: this.keys.has("Space") && grounded,
      pitch: (this.keys.has("KeyW") ? 1 : 0) - (this.keys.has("KeyS") ? 1 : 0),
      roll: (this.keys.has("KeyQ") ? 1 : 0) - (this.keys.has("KeyE") ? 1 : 0)
    };
  }

  startMatch() {
    this.canvas.focus({ preventScroll: true });
    this.duration = Number(document.querySelector("#duration").value);
    this.difficulty = document.querySelector("#difficulty").value;
    this.scores.blue = 0;
    this.scores.orange = 0;
    this.stats = { goals: 0, shots: 0, saves: 0, firstTouch: false };
    this.remaining = this.duration;
    this.overtime = 0;
    this.pendingTimeEnd = false;
    this.phase = "countdown";
    this.countdown = 3.4;
    this.lastCountdownLabel = "";
    this.accumulator = 0;
    this.resetKickoff();
    document.querySelector("#menu").hidden = true;
    document.querySelector("#pause-menu").hidden = true;
    document.querySelector("#final-menu").hidden = true;
    this.syncScore();
  }

  restartMatch() {
    this.startMatch();
  }

  returnToMenu() {
    this.phase = "menu";
    this.keys.clear();
    document.querySelector("#menu").hidden = false;
    document.querySelector("#pause-menu").hidden = true;
    document.querySelector("#final-menu").hidden = true;
    document.querySelector("#countdown").textContent = "";
    document.querySelector("#goal-banner").classList.remove("visible");
    this.audio.setBoost(false);
  }

  togglePause() {
    if (this.phase === "playing" || this.phase === "overtime" || this.phase === "countdown") {
      this.pausedFrom = this.phase;
      this.phase = "paused";
      document.querySelector("#pause-menu").hidden = false;
      this.audio.setBoost(false);
    } else if (this.phase === "paused") {
      this.phase = this.pausedFrom;
      document.querySelector("#pause-menu").hidden = true;
      this.lastFrame = performance.now();
    }
  }

  resetKickoff() {
    this.player.reset([-8.1 + (Math.random() - 0.5) * 1.2, 1.2, (Math.random() - 0.5) * 2.8], -Math.PI / 2);
    this.opponent.reset([8.1 + (Math.random() - 0.5) * 1.2, 1.2, (Math.random() - 0.5) * 2.8], Math.PI / 2);
    this.ball.reset([(Math.random() - 0.5) * 0.6, 1.12, (Math.random() - 0.5) * 0.6]);
    this.ai.jumpTimer = 0;
    for (const body of [this.player.body, this.opponent.body, this.ball.body]) this.world.removeBody(body);
    for (const body of [this.player.body, this.opponent.body, this.ball.body]) this.world.addBody(body);
    this.phase = "countdown";
    this.countdown = 3.4;
  }

  frame(time) {
    requestAnimationFrame(next => this.frame(next));
    const dt = Math.min((time - this.lastFrame) / 1000, 0.05);
    this.lastFrame = time;
    this.update(dt);
    this.composer.render();
  }

  update(dt) {
    this.particles.update(dt);
    this.updatePads(dt);
    if (this.phase === "countdown") {
      this.countdown -= dt;
      this.updateCountdown();
      if (this.countdown <= 0) {
        this.phase = "playing";
        document.querySelector("#countdown").textContent = "";
        this.toast("KICKOFF!");
      }
    } else if (this.phase === "playing" || this.phase === "overtime") {
      this.stepPhysics(dt);
      this.updateTimer(dt);
    } else if (this.phase === "goal") {
      this.goalPause -= dt;
      if (this.goalPause <= 0) {
        document.querySelector("#goal-banner").classList.remove("visible");
        if (this.goalWasOvertime) this.endMatch();
        else if (this.pendingTimeEnd) this.finishRegulation();
        else this.resetKickoff();
      }
    }

    this.player.syncMesh();
    this.opponent.syncMesh();
    this.ball.update(dt);
    this.cameraRig.update(dt);
    this.updateHud();
    this.updateToast(dt);
    const nearGoal = clamp((Math.abs(this.ball.body.position.x) - 11) / 8, 0, 1);
    this.audio.setEngine(this.player.speed, nearGoal);
  }

  stepPhysics(dt) {
    this.accumulator += dt;
    const maxSteps = 4;
    let steps = 0;
    while (this.accumulator >= FIXED_STEP && steps < maxSteps) {
      const playerControls = this.playerControls();
      const aiControls = this.ai.update(FIXED_STEP);
      this.player.control(playerControls, FIXED_STEP);
      this.opponent.control(aiControls, FIXED_STEP);
      this.ball.incomingVelocity.copy(this.ball.body.velocity);
      this.world.step(FIXED_STEP);
      const ballSpeed = this.ball.body.velocity.length();
      if (ballSpeed > 42) this.ball.body.velocity.scale(42 / ballSpeed, this.ball.body.velocity);
      this.checkGoals();
      this.checkPads();
      this.accumulator -= FIXED_STEP;
      steps++;
      if (this.phase === "goal" || this.phase === "gameover") break;
    }
    this.audio.setBoost(this.player.boosting && ["playing", "overtime"].includes(this.phase));
  }

  updateTimer(dt) {
    if (this.phase === "playing") {
      this.remaining = Math.max(0, this.remaining - dt);
      if (this.remaining <= 0 && !this.pendingTimeEnd) {
        this.pendingTimeEnd = true;
        if (this.ball.body.position.y <= 1.16) this.finishRegulation();
      } else if (this.pendingTimeEnd && this.ball.body.position.y <= 1.16) {
        this.finishRegulation();
      }
    } else if (this.phase === "overtime") {
      this.overtime += dt;
    }
  }

  finishRegulation() {
    if (this.scores.blue === this.scores.orange) {
      this.phase = "overtime";
      this.pendingTimeEnd = false;
      this.overtime = 0;
      document.querySelector("#countdown").textContent = "OVERTIME";
      setTimeout(() => {
        if (this.phase === "overtime") document.querySelector("#countdown").textContent = "";
      }, 1700);
    } else {
      this.endMatch();
    }
  }

  checkGoals() {
    if (this.phase !== "playing" && this.phase !== "overtime") return;
    const p = this.ball.body.position;
    const inOpening = Math.abs(p.z) < ARENA.goalHalf - 0.35 && p.y < 4.7;
    if (inOpening && p.x < -ARENA.halfX - 0.8) this.scoreGoal("blue");
    else if (inOpening && p.x > ARENA.halfX + 0.8) this.scoreGoal("orange");
  }

  scoreGoal(team) {
    if (this.phase !== "playing" && this.phase !== "overtime") return;
    this.goalWasOvertime = this.phase === "overtime";
    this.scores[team]++;
    this.stats.goals++;
    const speed = this.ball.body.velocity.length() * 3.6;
    const scorer = team === "orange" ? "ORANGE · YOU" : "BLUE · AI";
    const banner = document.querySelector("#goal-banner");
    document.querySelector("#goal-detail").textContent = `${scorer}  •  ${Math.round(speed)} KM/H`;
    banner.classList.add("visible");
    this.syncScore();
    this.audio.goal();
    const point = new THREE.Vector3(this.ball.body.position.x, this.ball.body.position.y, this.ball.body.position.z);
    this.particles.burst(point, new THREE.Vector3(team === "orange" ? -1 : 1, 0.3, 0));
    this.cameraShake = 1.5;
    for (const car of [this.player, this.opponent]) {
      const direction = new CANNON.Vec3(car.body.position.x - point.x, 0.5, car.body.position.z - point.z);
      const distance = direction.length();
      if (distance > 18) continue;
      if (distance < 0.01) direction.set(team === "orange" ? -1 : 1, 0.5, 0);
      direction.normalize();
      car.body.applyImpulse(direction.scale(180 * (1 - distance / 20)));
    }
    this.goalPause = 3;
    this.phase = "goal";
  }

  onCarHitsBall(car) {
    const now = performance.now() / 1000;
    if (now - car.lastBallTouch < 0.25) return;
    car.lastBallTouch = now;
    if (!this.stats.firstTouch) {
      this.stats.firstTouch = true;
      this.callout("FIRST TOUCH");
    }
    const velocity = this.ball.body.velocity;
    const ballPosition = this.ball.body.position;
    const playerTeam = car.team;
    const goalX = playerTeam === "orange" ? ARENA.goalBack : -ARENA.goalBack;
    const towardGoal = playerTeam === "orange" ? velocity.x > 5 : velocity.x < -5;
    const shotTime = towardGoal ? (goalX - ballPosition.x) / velocity.x : -1;
    const projectedShotZ = ballPosition.z + velocity.z * shotTime;
    if (shotTime > 0 && Math.abs(projectedShotZ) < ARENA.goalHalf && Math.abs(ballPosition.x) < ARENA.halfX - 1) {
      this.stats.shots++;
      if (playerTeam === "orange") this.callout("SHOT ON GOAL");
    }
    const ownGoalX = playerTeam === "orange" ? ARENA.goalBack : -ARENA.goalBack;
    const incoming = this.ball.incomingVelocity;
    const incomingTowardGoal = playerTeam === "orange" ? incoming.x > 3 : incoming.x < -3;
    const threatTime = incomingTowardGoal ? (ownGoalX - ballPosition.x) / incoming.x : -1;
    const projectedThreatZ = ballPosition.z + incoming.z * threatTime;
    const wasThreatened = playerTeam === "orange"
      ? ballPosition.x > 9 && incomingTowardGoal
      : ballPosition.x < -9 && incomingTowardGoal;
    const cleared = playerTeam === "orange" ? velocity.x < -2 : velocity.x > 2;
    if (wasThreatened && Math.abs(projectedThreatZ) < ARENA.goalHalf && cleared) {
      this.stats.saves++;
      if (playerTeam === "orange") this.callout("EPIC SAVE");
    }
  }

  checkPads() {
    for (const pad of this.pads) {
      if (!pad.active) continue;
      const dx = this.player.body.position.x - pad.mesh.position.x;
      const dz = this.player.body.position.z - pad.mesh.position.z;
      if (dx * dx + dz * dz > (pad.large ? 1.9 : 1.15) ** 2) continue;
      this.player.boost = Math.min(100, this.player.boost + (pad.large ? 100 : 12));
      pad.active = false;
      pad.respawn = pad.large ? 10 : 4;
      pad.mesh.visible = false;
      this.audio.tone(pad.large ? 720 : 540, 0.16, "sine", 0.12, 300);
      this.toast(pad.large ? "FULL BOOST" : "+12 BOOST");
    }
  }

  updatePads(dt) {
    const elapsed = performance.now() / 1000;
    for (const pad of this.pads) {
      if (pad.active) {
        pad.mesh.rotation.y += dt * (pad.large ? 1.1 : 1.8);
        pad.orb.position.y = Math.sin(elapsed * 2 + pad.phase) * 0.12;
        pad.mesh.scale.setScalar(1 + Math.sin(elapsed * 3 + pad.phase) * 0.045);
      } else {
        pad.respawn -= dt;
        if (pad.respawn < 0.55) {
          pad.mesh.visible = true;
          pad.mesh.scale.setScalar(clamp(1 - pad.respawn / 0.55, 0.08, 1));
        }
        if (pad.respawn <= 0) {
          pad.active = true;
          pad.mesh.visible = true;
          pad.mesh.scale.setScalar(1);
        }
      }
    }
  }

  nearestActivePad(position) {
    let nearest = null, nearestDistance = Infinity;
    for (const pad of this.pads) {
      if (!pad.active) continue;
      const dx = position.x - pad.mesh.position.x, dz = position.z - pad.mesh.position.z;
      const distance = dx * dx + dz * dz;
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = pad;
      }
    }
    return nearestDistance < 300 ? nearest : null;
  }

  endMatch() {
    this.phase = "gameover";
    this.audio.setBoost(false);
    const result = this.scores.orange > this.scores.blue ? "YOU WIN!" : "BLUE TEAM WINS";
    document.querySelector("#final-title").textContent = result;
    document.querySelector("#final-subtitle").textContent = `Final score  ${this.scores.blue} — ${this.scores.orange}${this.overtime > 0 ? " · decided in overtime" : ""}`;
    document.querySelector("#stat-goals").textContent = this.stats.goals;
    document.querySelector("#stat-shots").textContent = this.stats.shots;
    document.querySelector("#stat-saves").textContent = this.stats.saves;
    document.querySelector("#final-menu").hidden = false;
  }

  drawMinimap() {
    if (this.minimap.offsetParent === null) return;
    const context = this.minimapContext;
    const left = 19, top = 19, width = 122, height = 82;
    const mapX = x => left + (x + ARENA.halfX) / (ARENA.halfX * 2) * width;
    const mapY = z => top + (z + ARENA.halfZ) / (ARENA.halfZ * 2) * height;

    context.clearRect(0, 0, this.minimap.width, this.minimap.height);
    context.fillStyle = "#123c32";
    context.fillRect(left, top, width, height);
    context.fillStyle = "#ffffff0b";
    context.fillRect(left, top, width / 2, height);
    context.strokeStyle = "#c5f5e1b8";
    context.lineWidth = 1;
    context.strokeRect(left, top, width, height);
    context.beginPath();
    context.moveTo(left + width / 2, top);
    context.lineTo(left + width / 2, top + height);
    context.stroke();
    context.beginPath();
    context.arc(left + width / 2, top + height / 2, 8, 0, Math.PI * 2);
    context.stroke();
    context.fillStyle = "#168cff";
    context.fillRect(left - 5, top + height / 2 - 10, 5, 20);
    context.fillStyle = "#ff853b";
    context.fillRect(left + width, top + height / 2 - 10, 5, 20);

    for (const pad of this.pads) {
      if (!pad.active) continue;
      const locationX = mapX(pad.mesh.position.x);
      const locationY = mapY(pad.mesh.position.z);
      context.beginPath();
      context.arc(locationX, locationY, pad.large ? 2.5 : 1.5, 0, Math.PI * 2);
      context.fillStyle = pad.large ? "#ffb747" : "#7ceaff";
      context.fill();
    }

    const drawCar = (car, color) => {
      const locationX = mapX(car.body.position.x);
      const locationY = mapY(car.body.position.z);
      const forward = car.getForward();
      context.save();
      context.translate(locationX, locationY);
      context.rotate(Math.atan2(forward.z, forward.x));
      context.beginPath();
      context.moveTo(6, 0);
      context.lineTo(-4, -3.6);
      context.lineTo(-2.2, 0);
      context.lineTo(-4, 3.6);
      context.closePath();
      context.fillStyle = color;
      context.fill();
      context.strokeStyle = "#ffffff";
      context.lineWidth = 0.8;
      context.stroke();
      context.restore();
    };
    drawCar(this.opponent, "#42aaff");
    drawCar(this.player, "#ff8e42");

    const ball = this.ball.body.position;
    const ballX = mapX(ball.x);
    const ballY = mapY(ball.z);
    context.beginPath();
    context.arc(ballX, ballY, 2.2 + clamp(ball.y - 1, 0, 5) * 0.36, 0, Math.PI * 2);
    context.fillStyle = "#ffffff";
    context.shadowColor = "#8eeeff";
    context.shadowBlur = 7;
    context.fill();
    context.shadowBlur = 0;
  }

  syncScore() {
    document.querySelector("#blue-score").textContent = this.scores.blue;
    document.querySelector("#orange-score").textContent = this.scores.orange;
  }

  updateHud() {
    const boost = Math.round(this.player.boost);
    document.querySelector("#boost-value").textContent = boost;
    document.querySelector("#boost-ring").style.setProperty("--boost", boost);
    document.querySelector("#boost-panel").classList.toggle("low", boost < 20);
    document.querySelector("#speed-lines").classList.toggle("active", this.player.speed > 29);
    const clock = document.querySelector("#match-time");
    if (this.phase === "overtime") {
      clock.textContent = `OT ${this.formatTime(this.overtime)}`;
      clock.classList.add("overtime");
    } else {
      clock.textContent = this.formatTime(this.remaining);
      clock.classList.remove("overtime");
    }
    this.drawMinimap();
  }

  formatTime(seconds) {
    const total = Math.max(0, Math.ceil(seconds));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  }

  updateCountdown() {
    const label = this.countdown > 0.5 ? String(Math.ceil(this.countdown - 0.5)) : "GO!";
    document.querySelector("#countdown").textContent = label;
    if (label !== this.lastCountdownLabel) {
      if (label === "GO!") this.audio.tone(570, 0.28, "triangle", 0.16, 360);
      this.lastCountdownLabel = label;
    }
  }

  callout(text) {
    const badge = document.createElement("div");
    badge.className = "callout";
    badge.textContent = text;
    document.querySelector("#callouts").append(badge);
    setTimeout(() => badge.remove(), 2700);
  }

  toast(text) {
    const element = document.querySelector("#toast");
    element.textContent = text;
    element.classList.add("visible");
    this.toastTimer = 1.5;
  }

  updateToast(dt) {
    if (this.toastTimer <= 0) return;
    this.toastTimer -= dt;
    if (this.toastTimer <= 0) document.querySelector("#toast").classList.remove("visible");
  }
}

try {
  window.game = new GameManager();
} catch (error) {
  console.error(error);
  window.gameError = error.stack || error.message;
  document.querySelector("#module-error").classList.add("visible");
  document.querySelector("#module-error-text").textContent = error.stack || error.message || "An unexpected error prevented the game from starting.";
}
