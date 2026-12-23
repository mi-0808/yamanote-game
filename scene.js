// 3Dの世界。拍と距離を結び付け、列車の先頭が拍ちょうどに次のゲートをくぐる。
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const D = 21;              // 1拍で進む距離(m)
const TURN = D * 4;        // 1人の番 = 1駅
const LEN = TURN * 20;     // 1周の長さ
const SLOTS = 40;          // 1周に建てられる駅数(1人の番に2か所)
const CARS = 4, CAR = 13, PITCH = CAR + 0.7;
const DECK = 10;
const SURGE = 0.55;        // 拍の瞬間に加速する強さ(0で等速)
const LIME = '#9bd32a';
const FONT = '"Hiragino Sans","Yu Gothic","Noto Sans JP",sans-serif';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const clamp = x => Math.min(1, Math.max(0, x));
const smooth = x => x * x * (3 - 2 * x);
const rand = (a, b) => a + Math.random() * (b - a);
const mod = (a, n) => ((a % n) + n) % n;
const still = matchMedia('(prefers-reduced-motion: reduce)');

// ---- 線路の形 ----
const curve = new THREE.CatmullRomCurve3([
  [0, 330], [110, 290], [165, 190], [150, 70], [175, -60], [150, -190], [70, -300],
  [-30, -330], [-115, -260], [-135, -130], [-185, -10], [-170, 130], [-105, 260],
].map(([x, z], i) => V(x, 4 * Math.sin(i * 1.45), z)), true);
{
  const k = LEN / curve.getLength();
  curve.points.forEach(p => { p.x *= k; p.z *= k; p.y += DECK; });
  curve.arcLengthDivisions = 1600;
  curve.updateArcLengths();
}
function frame(s) {
  const u = mod(s, LEN) / LEN;
  const p = curve.getPointAt(u), t = curve.getTangentAt(u);
  const r = t.clone().cross(UP).normalize();
  return { p, t, r, up: r.clone().cross(t) };
}
// 線路上の距離s、右へx、上へyの点
const at = (s, x = 0, y = 0) => { const f = frame(s); return f.p.addScaledVector(f.r, x).addScaledVector(f.up, y); };
const basis = new THREE.Matrix4();
function place(o, s, x = 0, y = 0) { // 進行方向が -z
  const f = frame(s);
  o.position.copy(f.p).addScaledVector(f.r, x).addScaledVector(f.up, y);
  o.quaternion.setFromRotationMatrix(basis.makeBasis(f.r, f.up, f.t.negate()));
  return o;
}
// 断面の線分を線路に沿って1周ぶん引き伸ばす
function sweep(edges, material) {
  const N = 560, pos = [], idx = [];
  const frames = Array.from({ length: N + 1 }, (_, i) => frame(i / N * LEN));
  for (const edge of edges) {
    const base = pos.length / 3;
    frames.forEach(f => edge.forEach(([x, y]) =>
      pos.push(...f.p.clone().addScaledVector(f.r, x).addScaledVector(f.up, y))));
    for (let i = 0; i < N; i++) {
      const a = base + i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, material);
  m.receiveShadow = true;
  return m;
}
const box = (x0, x1, y0, y1) => [[[x0, y0], [x0, y1]], [[x0, y1], [x1, y1]], [[x1, y1], [x1, y0]]];

// ---- 絵をテクスチャにする ----
function paint(w, h, draw) {
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const g = c.getContext('2d');
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.redraw = fn => { fn(g, w, h); t.needsUpdate = true; };
  return t;
}
function text(g, s, x, y, maxWidth, size, color) {
  g.font = `800 ${size}px ${FONT}`;
  const w = g.measureText(s).width;
  if (w > maxWidth) g.font = `800 ${size * maxWidth / w}px ${FONT}`;
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(s, x, y);
}
const plate = (s, bg, fg) => paint(768, 224, (g, w, h) => {
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.strokeStyle = fg; g.lineWidth = 10; g.strokeRect(14, 14, w - 28, h - 28);
  text(g, s, w / 2, h / 2 + 6, w - 90, 150, fg);
});

const std = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, ...extra });
const glow = (color, power = 1.6) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power) });
const BOX = new THREE.BoxGeometry(1, 1, 1);
function cube(w, h, d, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(BOX, material);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}
function instances(geometry, material, count, set) {
  const m = new THREE.InstancedMesh(geometry, material, count);
  const o = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    o.rotation.set(0, 0, 0); o.scale.set(1, 1, 1);
    set(o, i, m);
    o.updateMatrix();
    m.setMatrixAt(i, o.matrix);
  }
  m.frustumCulled = false;
  return m;
}

// ---- 街 ----
function buildCity(scene) {
  const ground = new THREE.Mesh(new THREE.CircleGeometry(1800, 48), std('#39405f'));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -1;
  ground.receiveShadow = true;
  scene.add(ground);

  const rail = Array.from({ length: 400 }, (_, i) => at(i / 400 * LEN));
  const clear = p => Math.min(...rail.map(q => Math.hypot(q.x - p.x, q.z - p.z)));
  const spots = [];
  for (let s = 0; s < LEN; s += 13)
    for (const side of [-1, 1])
      for (const x of [rand(24, 29), rand(44, 56)]) {
        const p = at(s, side * x);
        if (clear(p) > 21) spots.push({ p, s, near: x < 30 });
      }
  for (let i = 0; i < 900; i++) {
    const p = V(rand(-560, 560), 0, rand(-720, 720));
    if (clear(p) > 66 && p.length() > 45) spots.push({ p, s: null });
  }
  const windows = paint(128, 128, (g, w, h) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      g.fillStyle = Math.random() < 0.5 ? ['#ffd28a', '#ffbe6b', '#ffe9c4'][x % 3] : '#141a30';
      g.fillRect(x * 32 + 8, y * 32 + 7, 17, 17);
    }
  });
  windows.wrapS = windows.wrapT = THREE.RepeatWrapping;
  const wall = std('#fff', { emissive: '#fff', emissiveMap: windows, emissiveIntensity: 0.85 });
  const tints = ['#7d86b2', '#9b86ad', '#6f7fa8', '#b58d9d', '#5f6b96', '#a7a2bd'].map(c => new THREE.Color(c));
  const heights = [11, 18, 30, 52];
  const groups = heights.map(() => []);
  spots.forEach(p => groups[p.near ? (Math.random() < 0.6 ? 0 : 1) : Math.floor(Math.random() ** 1.6 * 4)].push(p));
  groups.forEach((list, k) => {
    const h = heights[k];
    const g = new THREE.BoxGeometry(11, h, 11).translate(0, h / 2 - 1, 0);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++)
      i >= 8 && i < 16 ? uv.setXY(i, 0.01, 0.01) : uv.setXY(i, uv.getX(i), uv.getY(i) * Math.round(h / 11)); // 屋上に窓を出さない
    scene.add(instances(g, wall, list.length, (o, i, m) => {
      const { p, s } = list[i];
      if (s !== null) place(o, s);
      else o.rotation.y = Math.floor(rand(0, 4)) * 0.4;
      o.position.set(p.x, 0, p.z);
      o.scale.set(rand(0.75, 1.1), rand(0.8, 1.25), rand(0.75, 1.1));
      m.setColorAt(i, tints[i % tints.length]);
    }));
  });

  const leaf = ['#ff9fbd', '#ffc0d0', '#5fae7b', '#3f8f74'].map(c => new THREE.Color(c));
  scene.add(instances(new THREE.IcosahedronGeometry(2.6, 1), std('#fff', { flatShading: true }), 420, (o, i, m) => {
    const p = at(i * 4, (i % 2 ? 1 : -1) * rand(9, 14));
    o.position.set(p.x, rand(2, 6), p.z);
    o.scale.setScalar(rand(0.7, 1.7));
    m.setColorAt(i, leaf[Math.floor(i / 35) % 2 * 2 + i % 2]);
  }));

  const tower = new THREE.Group(); // 街の中心の目印
  const red = std('#ff5a36', { emissive: '#ff3a10', emissiveIntensity: 0.5 });
  [[26, 13, 40], [13, 6, 45], [6, 1, 50]].reduce((y, [a, b, h]) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(b * 0.7, a * 0.7, h, 4, 5, true), red.clone());
    m.material.wireframe = true;
    m.position.y = y + h / 2;
    tower.add(m, cube(b * 1.5, 3, b * 1.5, glow('#ffe2b0', 1.3), 0, y + h, 0));
    return y + h;
  }, 0);
  scene.add(tower);
}

// ---- 線路 ----
function buildTrack(scene) {
  const concrete = std('#aeb2c4', { side: THREE.DoubleSide });
  const steel = std('#e8ecf5', { side: THREE.DoubleSide, metalness: 0.7, roughness: 0.25 });
  scene.add(sweep([[[-4.6, 0], [4.6, 0]], [[-4.6, -1.6], [4.6, -1.6]]], concrete));
  scene.add(sweep([...box(-4.8, -4.5, -1.6, 0.8), ...box(4.5, 4.8, -1.6, 0.8)], concrete));
  const line = new THREE.MeshBasicMaterial({ color: new THREE.Color(LIME).multiplyScalar(1.25), side: THREE.DoubleSide });
  scene.add(sweep([...box(-5, -4.4, 0.8, 1.0), ...box(4.4, 5, 0.8, 1.0)], line)); // 上空から見える路線の輪
  scene.add(sweep([...box(-0.82, -0.68, 0.15, 0.4), ...box(0.68, 0.82, 0.15, 0.4)], steel));
  scene.add(sweep(box(-0.03, 0.03, 6.2, 6.26), std('#20253a', { side: THREE.DoubleSide })));
  const sleepers = instances(BOX, std('#6b5650'), 1120, (o, i) => { place(o, i * 1.5, 0, 0.1); o.scale.set(2.5, 0.2, 0.5); });
  sleepers.receiveShadow = true;
  scene.add(sleepers);
  const dark = std('#555d7c');
  const n = LEN / 28;
  scene.add(instances(BOX, dark, n * 2, (o, i) => { place(o, Math.floor(i / 2) * 28 + 7, i % 2 ? 4.2 : -4.2, 3.7); o.scale.set(0.25, 7.4, 0.25); }));
  scene.add(instances(BOX, dark, n, (o, i) => { place(o, i * 28 + 7, 0, 7.3); o.scale.set(8.6, 0.25, 0.25); }));
  scene.add(instances(BOX, concrete, n, (o, i) => { place(o, i * 28, 0, -9); o.scale.set(4, 15, 2.4); }));
}

// ---- 列車 ----
const FACES = { idle: ['・', '‿', '・'], happy: ['＾', '▽', '＾'], sing: ['●', 'o', '●'], out: ['×', '﹏', '×'], doubt: ['・', '～', '¬'] };
function buildTrain(scene) {
  const W = 3, H = 3.2;
  const silver = std('#e9edf2', { metalness: 0.35, roughness: 0.35 });
  const dark = std('#2a2f45');
  const metal = std('#8b93ab', { metalness: 0.8, roughness: 0.3 });
  const shape = new THREE.Shape();
  const r = 0.5, w = W / 2;
  shape.moveTo(-w, 0).lineTo(w, 0).lineTo(w, H - r).quadraticCurveTo(w, H, w - r, H)
    .lineTo(-w + r, H).quadraticCurveTo(-w, H, -w, H - r);
  const body = new THREE.ExtrudeGeometry(shape, { depth: CAR, bevelEnabled: false }).translate(0, 0, -CAR / 2);
  const side = paint(2048, 512, (g, W, H) => {
    g.fillStyle = '#e9edf2'; g.fillRect(0, 0, W, H);
    g.fillStyle = LIME; g.fillRect(0, 0, W, 34); g.fillRect(0, H - 50, W, 22);
    for (let i = 0; i < 4; i++) {
      const x = 150 + i * 512;
      for (const [wx, ww] of [[x - 130, 90], [x + 190, 150]]) {
        g.fillStyle = '#ffe3a6'; g.beginPath(); g.roundRect(wx, 120, ww, 160, 16); g.fill();
      }
      g.save(); g.beginPath(); g.rect(0, 120, W, 160); g.clip(); // 乗客の影
      for (const px of [x + 225, x + 295]) {
        if (Math.random() < 0.25) continue;
        g.fillStyle = '#7a5a63';
        g.beginPath(); g.arc(px, 205, 22, 0, 7); g.fill();
        g.beginPath(); g.ellipse(px, 285, 38, 56, 0, 0, 7); g.fill();
      }
      g.restore();
      for (let y = 0; y < 14; y++) for (let k = 0; k < 6; k++) { // ドアの緑の粒
        const size = 24 * (1 - y / 15);
        g.fillStyle = LIME; g.fillRect(x + k * 26 + (26 - size) / 2, 78 + y * 26 + (26 - size) / 2, size, size);
      }
      for (const dx of [12, 86]) { g.fillStyle = '#ffe3a6'; g.beginPath(); g.roundRect(x + dx, 110, 60, 165, 12); g.fill(); }
      g.fillStyle = '#6d768c'; g.fillRect(x - 3, 70, 4, 390); g.fillRect(x + 77, 70, 4, 390); g.fillRect(x + 157, 70, 4, 390);
    }
  });
  const sideMat = new THREE.MeshStandardMaterial({ map: side, emissiveMap: side, emissive: '#fff', emissiveIntensity: 0.32, roughness: 0.4 });
  const wheelGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.16, 28).rotateZ(Math.PI / 2);
  const paintY = std('#ffcf3f', { emissive: '#ffb400', emissiveIntensity: 0.5 });
  const wheels = [], cars = [];
  for (let i = 0; i < CARS; i++) {
    const car = new THREE.Group(), shell = new THREE.Group();
    const hull = new THREE.Mesh(body, silver);
    hull.castShadow = hull.receiveShadow = true;
    shell.add(hull);
    for (const k of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(CAR - 0.1, H - r - 0.05), sideMat);
      p.position.set(k * (w + 0.01), (H - r) / 2, 0);
      p.rotation.y = k * Math.PI / 2;
      shell.add(p);
      shell.add(cube(1.9, 0.4, 3.4, metal, 0, H + 0.1, k * 3.2));
    }
    shell.add(cube(2.5, 0.6, 4.6, dark, 0, -0.3, 0));
    if (i < CARS - 1) shell.add(cube(2, 2.5, 0.9, dark, 0, 1.5, CAR / 2 + 0.35));
    if (i % 2) { // パンタグラフ
      for (const k of [-1, 1]) { const arm = cube(1.2, 0.07, 1.7, metal, 0, H + 0.85, k * 0.62); arm.rotation.x = k * 0.75; shell.add(arm); }
      shell.add(cube(1.9, 0.08, 0.3, metal, 0, H + 1.45, 0));
    }
    shell.position.y = 1.25;
    car.add(shell);
    car.userData.shell = shell;
    for (const z of [-4, 4]) {
      car.add(cube(0.2, 0.35, 2.7, metal, -1.05, 0.95, z), cube(0.2, 0.35, 2.7, metal, 1.05, 0.95, z), cube(1.9, 0.3, 0.7, dark, 0, 0.95, z));
      for (const dz of [-0.9, 0.9]) for (const x of [-0.8, 0.8]) {
        const wheel = new THREE.Mesh(wheelGeo, metal);
        wheel.position.set(x, 0.86, z + dz);
        wheel.castShadow = true;
        // 回転が見えるように輻(や)を付ける
        for (const a of [0, Math.PI / 2]) { const spoke = cube(0.2, 0.78, 0.12, paintY); spoke.rotation.x = a; wheel.add(spoke); }
        wheels.push(wheel);
        car.add(wheel);
      }
    }
    scene.add(car);
    cars.push(car);
  }
  // 先頭: 表情が変わるLEDの顔
  const face = paint(512, 448, () => {});
  const front = cars[0].userData.shell;
  const mask = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 2.36), new THREE.MeshBasicMaterial({ map: face, color: new THREE.Color(1.5, 1.5, 1.5) }));
  mask.rotation.y = Math.PI;
  mask.position.set(0, 1.85, -CAR / 2 - 0.03);
  front.add(mask, cube(3.02, 0.26, 0.12, glow(LIME, 1.1), 0, 0.5, -CAR / 2 - 0.02));
  for (const x of [-1.05, 1.05]) {
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), glow('#fff2cf', 3));
    lamp.position.set(x, 0.24, -CAR / 2 - 0.05);
    front.add(lamp);
  }
  const beam = new THREE.SpotLight('#ffe9bd', 260, 60, 0.5, 0.7);
  beam.position.set(0, 1, -CAR / 2 - 0.3);
  beam.target.position.set(0, -1, -CAR / 2 - 20);
  front.add(beam, beam.target);

  let key = '';
  return {
    cars, wheels,
    face(mood, label, color) {
      const k = mood + label + color;
      if (k === key) return;
      key = k;
      face.redraw((g, W, H) => {
        g.fillStyle = '#0b0f1c'; g.fillRect(0, 0, W, H);
        g.fillStyle = color; g.fillRect(0, 0, W, 96);
        text(g, label, W / 2, 50, W - 40, 62, '#fff');
        const [l, m, r] = FACES[mood];
        const c = mood === 'out' ? '#ff6a5c' : mood === 'doubt' ? '#ffd75e' : '#c9ff5e';
        text(g, l, 125, 235, 180, 170, c);
        text(g, r, W - 125, 235, 180, 170, c);
        text(g, m, W / 2, 320, 170, 130, c);
      });
    },
  };
}

// ---- 紙吹雪と火花 ----
function buildBits(scene) {
  const N = 360, bits = Array.from({ length: N }, () => ({ life: 0 }));
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), N);
  mesh.frustumCulled = false;
  bits.forEach((_, i) => mesh.setColorAt(i, new THREE.Color(1, 1, 1)));
  scene.add(mesh);
  const o = new THREE.Object3D(), c = new THREE.Color();
  let next = 0;
  return {
    burst(p, colors, count, { speed = 9, size = 0.35, life = 1.8, power = 1, push = V() } = {}) {
      for (let i = 0; i < count; i++, next = (next + 1) % N) {
        bits[next] = { p: p.clone(), v: V(rand(-1, 1), rand(0.1, 1.5), rand(-1, 1)).multiplyScalar(speed).add(push), life: life * rand(0.5, 1), size: size * rand(0.5, 1.2), spin: rand(3, 12) };
        mesh.setColorAt(next, c.set(colors[i % colors.length]).multiplyScalar(power));
      }
      mesh.instanceColor.needsUpdate = true;
    },
    update(dt) {
      bits.forEach((b, i) => {
        b.life -= dt;
        o.scale.setScalar(b.life > 0 ? b.size * Math.min(1, b.life * 3) : 0);
        if (b.life > 0) {
          b.v.y -= 14 * dt;
          b.p.addScaledVector(b.v, dt);
          o.position.copy(b.p);
          o.rotation.set(b.life * b.spin, b.life * b.spin * 0.7, 0);
        }
        o.updateMatrix();
        mesh.setMatrixAt(i, o.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

export function createScene(canvas, clock) {
  const renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = true;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 4000);
  const DUSK = new THREE.Color('#e8927c'), ALARM = new THREE.Color('#ff2a1a');
  scene.fog = new THREE.Fog(DUSK.clone(), 90, 620);

  const sky = new THREE.Mesh(new THREE.SphereGeometry(2500, 32, 24), new THREE.MeshBasicMaterial({
    side: THREE.BackSide, fog: false, depthWrite: false,
    map: paint(4, 512, (g, w, h) => {
      const k = g.createLinearGradient(0, 0, 0, h);
      [[0, '#1d2154'], [0.25, '#3f3a7d'], [0.38, '#8b558f'], [0.46, '#e07a7c'], [0.5, '#ffb27a'], [0.53, '#e8927c'], [1, '#e8927c']].forEach(s => k.addColorStop(...s));
      g.fillStyle = k; g.fillRect(0, 0, w, h);
    }),
  }));
  scene.add(sky);
  const hemi = new THREE.HemisphereLight('#a9b4ff', '#ff9b7a', 1.5);
  const sun = new THREE.DirectionalLight('#ffc08a', 3.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 1, far: 260 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.05;
  scene.add(hemi, sun, sun.target);

  buildCity(scene);
  buildTrack(scene);
  // 上空へ引いたときだけ、線路を路線図の太い線に見せる
  const route = sweep([[[-5, 1.1], [5, 1.1]]], new THREE.MeshBasicMaterial({ color: LIME, side: THREE.DoubleSide, transparent: true, fog: false }));
  scene.add(route);
  // 駅名ラベルの描画準備を先に済ませ、最初の正解で画面が止まるのを防ぐ
  const warm = new THREE.Sprite(new THREE.SpriteMaterial({ map: plate('駅', '#fff', '#000'), transparent: true, depthTest: false, fog: false }));
  warm.scale.setScalar(1e-4);
  warm.frustumCulled = false;
  scene.add(warm);
  const train = buildTrain(scene);
  const bits = buildBits(scene);

  // ---- 拍のゲート ----
  const gateParts = { pole: [-4, 4], pan: glow('#fff3d6', 1.02) };
  const panMat = new THREE.MeshBasicMaterial({ map: plate('パン', '#fff8e6', '#1b2340') });
  const arrowShape = new THREE.Shape();
  [[0, 1], [1.7, -0.3], [1.7, -1.1], [0, 0.2], [-1.7, -1.1], [-1.7, -0.3]].forEach(([x, y], i) => i ? arrowShape.lineTo(x, y) : arrowShape.moveTo(x, y));
  const arrowGeo = new THREE.ShapeGeometry(arrowShape).rotateX(-Math.PI / 2);
  const plane = new THREE.PlaneGeometry(8.6, 2.5);
  let teams = [];
  function setTeams(players) {
    teams.forEach(t => { t.label.map.dispose(); t.label.dispose(); t.glow.dispose(); });
    teams = players.map(p => ({ ...p, label: new THREE.MeshBasicMaterial({ map: plate(`${p.name} 答えて`, p.color, '#fff') }), glow: glow(p.color, 1.7) }));
    gates.forEach(g => { g.k = null; });
  }
  const gates = Array.from({ length: 16 }, () => {
    const g = new THREE.Group(), arch = new THREE.Group();
    const frameMeshes = [...gateParts.pole.map(x => cube(0.24, 9, 0.4, gateParts.pan, x, 4.5, 0)), cube(8.6, 0.35, 0.5, gateParts.pan, 0, 9, 0)];
    const labels = [0, Math.PI].map(a => { const m = new THREE.Mesh(plane, panMat); m.position.set(0, 10.5, a ? -0.05 : 0.05); m.rotation.y = a; return m; });
    arch.add(...frameMeshes, ...labels);
    g.add(arch);
    const arrows = Array.from({ length: 9 }, () => new THREE.Mesh(arrowGeo, gateParts.pan));
    scene.add(g, ...arrows);
    return { g, arch, frameMeshes, labels, arrows, k: null };
  });

  // ---- 状態 ----
  let mode = 'idle', dist = 0, speed = 16, prevDist = 0;
  let S0 = 0, t0 = 0, beat = 0.6, from = null, first = 0;
  let alarm = 0, haltAt = 0, mood = 'idle', moodUntil = 0, voice = 0, lost = null, out = false;
  const signs = new Map();
  const teamAt = absCycle => teams[mod(first + absCycle - S0 / TURN, teams.length)];

  function updateGates(pulse) {
    const kNow = dist / D;
    for (let k = Math.floor(kNow) - 3; k < Math.floor(kNow) + 13; k++) {
      const gate = gates[mod(k, 16)];
      const step = mod(k, 4);
      if (gate.k !== k) {
        gate.k = k;
        const visible = step < 3 && k >= S0 / D;
        const team = teamAt(Math.floor(k / 4));
        place(gate.g, k * D);
        gate.g.visible = visible;
        gate.frameMeshes.forEach(m => { m.material = step === 2 ? team.glow : gateParts.pan; });
        gate.labels.forEach(m => { m.material = step === 2 ? team.label : panMat; });
        gate.arrows.forEach((a, i) => {
          a.visible = visible && step === 2; // 答える区間の床を光らせる
          if (a.visible) { place(a, (k + 0.2 + i * 0.2) * D, 0, 0.45); a.material = team.glow; }
        });
      }
      const near = Math.exp(-((k - kNow) ** 2) * 9);
      gate.arch.scale.set(1 + near * 0.12, 1 + near * 0.12 + pulse * 0.03, 1 + near * 2);
      gate.arrows.forEach((a, i) => a.scale.setScalar(0.8 + 0.25 * Math.sin(kNow * 9 - i) + voice * 0.8));
    }
  }

  // ---- カメラ ---- uは切り替えからの秒数、sは切り替え時の列車位置
  const mid = V(...['x', 'y', 'z'].map(a => curve.points.reduce((s, p) => s + p[a], 0) / curve.points.length));
  const shots = {
    cab: () => [at(dist + 1.2, 0, 3.9), at(dist + 38, 0, 5.4), 82],
    wheel: u => [at(dist - PITCH + 0.4 - Math.min(u, 2), 4.1, 1.3), at(dist - PITCH - 3.2, 0.6, 1.2), 60],
    side: u => [at(dist - 30 + u * 9, 12, 3.5), at(dist - 14 + u * 4, 0, 2.6), 58],
    face: u => [at(dist + 17 - u * 2.5, -2.6 + u, 2.2), at(dist - 2, 0, 3), 42],
    pass: (u, s) => [at(s + 34, -3.9, 1.7), at(dist - 3, 0, 2.6), 62],
    chase: u => [at(dist - 25 + u * 3, 2.6, 7.2), at(dist + 24, 0, 5), 70],
    orbit: u => { const a = 0.9 + u * 0.75; return [at(dist - 12).add(V(Math.sin(a) * 27, 13 - u * 1.5, Math.cos(a) * 27)), at(dist - 10, 0, 2), 52]; },
    aerial: u => [mid.clone().add(V(u * 12, 900 - u * 25, 90)), mid, 56],
    crane: u => [at(dist + 22, -11, 3 + u * 9), at(dist - 8, 0, 3), 60],
    loser: u => [at(dist + 8.5 + Math.cos(u * 0.6) * 2, Math.sin(u * 0.6) * 5, 2.6), at(dist, 0, 2.9), 48],
  };
  const PAN = ['cab', 'side', 'wheel', 'face', 'pass'], ANSWER = ['chase', 'aerial', 'orbit', 'cab', 'crane', 'chase'];
  const TOUR = ['side', 'aerial', 'cab', 'wheel', 'crane', 'face', 'orbit', 'pass'];
  let shot = { name: 'aerial', t: 0, s: 0 }, before = null, blend = 1;
  function cut(name, now, duration) {
    if (still.matches) { name = mode === 'verdict' ? 'loser' : 'chase'; duration = 0.01; }
    if (name === shot.name) return;
    before = shot;
    shot = { name, t: now, s: dist };
    blend = duration;
  }
  const look = V();
  function moveCamera(now, pulse) {
    const pose = q => shots[q.name](Math.min(8, now - q.t), q.s);
    let [p, l, fov] = pose(shot);
    const k = clamp((now - shot.t) / blend);
    if (before && k < 1) {
      const [p2, l2, f2] = pose(before), e = smooth(k);
      p = p2.lerp(p, e); l = l2.lerp(l, e); fov = f2 + (fov - f2) * e;
    } else before = null;
    const shake = still.matches ? 0 : pulse * 0.05 + alarm * Math.exp(-(now - haltAt) * 2) * 0.7;
    camera.position.copy(p).add(V(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(shake));
    camera.up.copy(UP);
    camera.lookAt(look.copy(l));
    if (!still.matches) camera.rotateZ(Math.sin(now * 0.9) * 0.035);
    // 縦長画面では広角にして列車を収める。拍ごとに軽く寄る
    const wide = Math.max(1, Math.min(1.7, 1 / Math.sqrt(camera.aspect)));
    camera.fov = 2 * Math.atan(Math.tan(fov * Math.PI / 360) * wide) * 180 / Math.PI - (still.matches ? 0 : pulse * 3.5);
    camera.updateProjectionMatrix();
    const high = Math.max(0, camera.position.y - 40);
    scene.fog.near = 90 + high * 1.6;
    scene.fog.far = 620 + high * 3;
    route.material.opacity = clamp((high - 100) / 250) * 0.8;
    for (const { label } of signs.values()) { // 上空では路線図のように駅名を大きく見せる
      label.material.opacity = clamp((high - 60) / 150);
      label.visible = high > 60;
      const size = camera.position.distanceTo(label.position) * 0.07;
      label.scale.set(size * 2, size, 1);
    }
  }

  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.35, 0.5, 1));
  composer.addPass(new OutputPass());
  let ratio = Math.min(devicePixelRatio, 1.5), pace = 1 / 60, tuned = 0;
  function resize() {
    const w = innerWidth, h = innerHeight;
    renderer.setPixelRatio(ratio); renderer.setSize(w, h, false);
    composer.setPixelRatio(ratio); composer.setSize(w, h);
    camera.aspect = w / h;
  }
  addEventListener('resize', resize);
  resize();

  let last = performance.now(), lastBeat = null;
  function render() {
    const wall = performance.now(), dt = Math.min(0.1, (wall - last) / 1000);
    last = wall;
    const now = wall / 1000;
    pace += (dt - pace) * 0.03;
    if (pace > 0.025 && ratio > 0.6 && now - tuned > 2) { // 遅いPCでは画質を下げて動きを優先
      ratio *= 0.8; tuned = now; pace = 1 / 60;
      resize();
    }
    let b = null;
    if (mode === 'run') {
      const t = clock();
      b = (t - t0) / beat;
      if (b >= 0) dist = S0 + D * (b + SURGE * Math.sin(2 * Math.PI * b) / (2 * Math.PI));
      else { // 助走: 今の速さから、最初の拍の速さへ滑らかにつなぐ
        const T = t0 - from.t, u = clamp((t - from.t) / T), u2 = u * u, u3 = u2 * u;
        dist = (2 * u3 - 3 * u2 + 1) * from.d + (u3 - 2 * u2 + u) * from.v * T
          + (3 * u2 - 2 * u3) * S0 + (u3 - u2) * D * (1 + SURGE) / beat * T;
      }
      const half = Math.floor(b / 2);
      const n = Math.floor(half / 2);
      cut(b < -3 ? 'aerial' : b < 0 ? 'cab' : half % 2 ? ANSWER[mod(n, ANSWER.length)] : PAN[mod(n, PAN.length)], now, b < 0 ? beat * 2.4 : beat * 0.9);
    } else if (mode === 'idle') {
      speed += (17 - speed) * dt;
      dist += speed * dt;
      cut(TOUR[Math.floor(now / 5) % TOUR.length], now, 1.4);
    } else {
      speed *= Math.exp(-dt * 2.4);
      dist += speed * dt;
      cut(out ? 'loser' : 'orbit', now, 0.7);
    }
    if (mode === 'run' && dt) speed = clamp((dist - prevDist) / dt / 60) * 60;
    const moved = dist - prevDist;
    prevDist = dist;

    const phase = b ?? dist / D;
    const pulse = mode === 'verdict' ? 0 : Math.exp(-mod(phase, 1) * 5) * (mode === 'run' ? 1 : 0.4);
    const whole = Math.floor(phase);
    if (mode === 'run' && whole !== lastBeat && b >= 0) {
      lastBeat = whole;
      if (whole % 4 < 2) for (const x of [-1, 1]) // 手拍子と同時に車輪から火花
        bits.burst(at(dist - PITCH - 3, x, 0.6), ['#ffd76a', '#ff9d3c'], 12, { speed: 4, size: 0.1, life: 0.6, power: 3, push: frame(dist).t.multiplyScalar(speed * 0.7) });
    }

    const since = now - haltAt;
    train.cars.forEach((car, i) => {
      const c = dist - CAR / 2 - i * PITCH;
      place(car, c);
      const a = at(c + 4), z = at(c - 4);
      car.lookAt(car.position.clone().add(z.sub(a))); // Object3Dは+zを向くので後ろを見させる
      const shell = car.userData.shell, hop = alarm * Math.exp(-since * 1.6) * Math.abs(Math.sin(since * 9 - i * 0.9));
      shell.position.y = 1.25 + hop * 1.5;
      shell.rotation.z = Math.sin(phase * Math.PI - i * 0.7) * 0.02 + hop * 0.22 * (i % 2 ? 1 : -1);
      shell.scale.set(1 + pulse * 0.02, 1 - pulse * 0.045, 1);
    });
    train.wheels.forEach(w => w.rotateX(-moved / 0.46));

    const team = mode === 'verdict' && lost ? lost : teamAt(Math.floor(dist / TURN));
    const face = now < moodUntil ? 'happy' : mode === 'verdict' ? mood : voice > 0.15 ? 'sing' : 'idle';
    train.face(face, mode === 'idle' ? '山手線ゲーム' : team.name, mode === 'idle' ? '#4c7a12' : team.color);

    updateGates(pulse);
    signs.forEach(s => {
      const age = clamp((now - s.t) / 0.7);
      s.group.scale.setScalar(Math.max(0.001, 1 + Math.exp(-age * 6) * -Math.cos(age * 14) * (1 - age)));
    });
    bits.update(dt);
    alarm = mode === 'verdict' && out ? 1 : Math.max(0, alarm - dt * 2);
    const flash = alarm * (still.matches ? 0.5 : 0.55 + 0.25 * Math.sin(now * 4));
    scene.fog.color.copy(DUSK).lerp(ALARM, flash * 0.7);
    sky.material.color.setRGB(1, 1 - flash * 0.65, 1 - flash * 0.65);
    hemi.intensity = 1.5 - flash * 0.6;
    sun.color.set('#ffc08a').lerp(ALARM, flash);
    sun.target.position.copy(at(dist - 18));
    sun.position.copy(sun.target.position).add(V(-75, 62, 55));
    moveCamera(now, pulse);
    sky.position.copy(camera.position);
    voice *= Math.exp(-dt * 8);
    composer.render(dt);
  }

  setTeams([{ name: 'きみ', color: '#e4572e' }, { name: 'あなた', color: '#2e86de' }]);
  renderer.setAnimationLoop(render);

  return {
    setTeams,
    clear() {
      signs.forEach(({ group, label, tex }) => { scene.remove(group, label); label.material.dispose(); tex.dispose(); });
      signs.clear();
    },
    depart(start, startBeat, firstPlayer) {
      from = { t: clock(), d: dist, v: speed };
      t0 = start; beat = startBeat; first = firstPlayer; lost = null; lastBeat = null;
      S0 = Math.ceil((dist + 3 * D) / TURN) * TURN;
      gates.forEach(g => { g.k = null; });
      mode = 'run';
    },
    // n番目の番の正解。次に通る場所に駅を建てる
    ok(name, color, n) {
      let slot = (S0 / TURN + n + 1) * 2;
      const old = signs.get(mod(slot, SLOTS));
      if (old && signs.size >= SLOTS) scene.remove(old.group, old.label); // 満杯なら古い駅を建て替える
      else while (signs.has(mod(slot, SLOTS))) slot++;
      const s = slot * TURN / 2 + 1.5 * D;
      const tex = paint(768, 400, (g, w, h) => {
        g.fillStyle = '#fbfcf8'; g.fillRect(0, 0, w, h);
        text(g, name, w / 2, 135, w - 70, 170, '#16211c');
        g.fillStyle = LIME; g.fillRect(0, 270, w, 60);
        g.fillStyle = color; g.fillRect(w / 2 - 30, 270, 60, 60);
      });
      const group = place(new THREE.Group(), s, 6.6, 0);
      const board = new THREE.Mesh(new THREE.PlaneGeometry(6, 3.1), new THREE.MeshBasicMaterial({ map: tex }));
      board.position.set(0, 4.6, 0.12);
      const post = std('#e9edf2');
      group.add(board, cube(6.2, 3.3, 0.2, post, 0, 4.6, 0), cube(0.25, 6, 0.25, post, -2.4, 0.5, 0), cube(0.25, 6, 0.25, post, 2.4, 0.5, 0), cube(8, 0.4, 5, post, 0, -0.4, 0));
      group.rotateY(-0.25);
      const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, fog: false }));
      label.position.copy(at(s, 0, 14));
      scene.add(group, label);
      signs.set(mod(slot, SLOTS), { group, label, tex, t: performance.now() / 1000 });
      moodUntil = performance.now() / 1000 + 1;
      bits.burst(at(dist - 1, 0, 6), [color, '#ffffff', LIME, '#ffd34d'], 60, { push: frame(dist).t.multiplyScalar(speed) });
    },
    halt(player, isOut) {
      mode = 'verdict';
      lost = player;
      out = isOut;
      mood = isOut ? 'out' : 'doubt';
      moodUntil = 0;
      haltAt = performance.now() / 1000;
      if (isOut) for (let i = 0; i < CARS; i++)
        bits.burst(at(dist - 4 - i * PITCH, 0, 0.8), ['#ffd76a', '#ff7a2c'], 26, { speed: 8, size: 0.16, life: 1.2, power: 3, push: frame(dist).t.multiplyScalar(speed * 0.6) });
    },
    idle() { mode = 'idle'; lost = null; S0 = 0; first = 0; gates.forEach(g => { g.k = null; }); },
    cheer() { bits.burst(at(dist, 0, 6), ['#ffffff', LIME, '#ffd34d', '#ff70a6'], 300, { speed: 15, life: 4, push: frame(dist).t.multiplyScalar(17) }); },
    voice(v) { voice = Math.max(voice, clamp(v)); },
  };
}
