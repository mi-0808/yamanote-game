// 3Dの世界。拍と距離を結び付け、列車の先頭が拍ちょうどに次のゲートをくぐる。
// 線路は -z へ一直線。街は同じ区画を前へ前へと置き直して、無限に続かせる。
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const D = 21;              // 1拍で進む距離(m)
const TURN = D * 4;        // 1人の番
const TILE = TURN * 4;     // 街の1区画の長さ
const TILES = 4;
const DECK = 5;            // 高架の高さ
const CARS = 3, CAR = 10, PITCH = 10.9, W = 3.6, H = 3.7;
const SURGE = 0.55;        // 拍の瞬間に加速する強さ(0で等速)
const LIME = '#8fe000';
const FACE = '"M PLUS Rounded 1c","Hiragino Maru Gothic ProN","Yu Gothic",sans-serif';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = x => x * x * (3 - 2 * x);
const back = x => 1 + 2.1 * (x - 1) ** 3 + 1.1 * (x - 1) ** 2;              // 少し行き過ぎて戻る
const spring = t => (t <= 0 ? 0 : 1 - Math.exp(-6 * t) * Math.cos(15 * t)); // びよんと弾む
const rand = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const mod = (a, n) => ((a % n) + n) % n;
const still = matchMedia('(prefers-reduced-motion: reduce)');
// 線路上の距離s、右へx、線路面から上へy
const at = (s, x = 0, y = 0) => V(x, DECK + y, -s);

// ---- 素材: つやのあるソフビ ----
const vinyl = (color, extra) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.03, ...extra });
const shiny = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 0.3, ...extra });
const glow = (color, power = 1.5) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power) });
function mesh(geometry, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
}
const block = (w, h, d, r, material, x, y, z) => mesh(new RoundedBoxGeometry(w, h, d, 5, Math.min(r, w / 2.01, h / 2.01, d / 2.01)), material, x, y, z);
const ball = (r, material, x, y, z, sx = 1, sy = 1, sz = 1) => {
  const m = mesh(new THREE.SphereGeometry(r, 32, 24), material, x, y, z);
  m.scale.set(sx, sy, sz);
  return m;
};
function instances(geometry, material, count, set, shadow = false) {
  const m = new THREE.InstancedMesh(geometry, material, count);
  const o = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    o.rotation.set(0, 0, 0); o.scale.set(1, 1, 1);
    set(o, i, m);
    o.updateMatrix();
    m.setMatrixAt(i, o.matrix);
  }
  m.castShadow = shadow;
  m.receiveShadow = true;
  return m;
}
function starShape(r) {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = i * Math.PI / 5 + Math.PI / 2, k = i % 2 ? r * 0.5 : r;
    i ? s.lineTo(Math.cos(a) * k, Math.sin(a) * k) : s.moveTo(Math.cos(a) * k, Math.sin(a) * k);
  }
  return s;
}
const starGeo = (r, d) => new THREE.ExtrudeGeometry(starShape(r), { depth: d, bevelSize: r * 0.12, bevelThickness: r * 0.12, bevelSegments: 3 }).center();

// ---- 絵をテクスチャにする ----
// wordsを渡すと、丸文字フォントが届いた時点で描き直す
function paint(w, h, draw, words) {
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const g = c.getContext('2d');
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.redraw = (fn, s) => {
    const run = () => { g.clearRect(0, 0, w, h); fn(g, w, h); t.needsUpdate = true; };
    run();
    t.latest = fn;
    if (s) document.fonts.load(`900 20px "M PLUS Rounded 1c"`, s).then(() => { if (t.latest === fn) run(); }, () => {});
  };
  t.redraw(draw, words);
  return t;
}
const shade = (color, k) => `#${new THREE.Color(color).lerp(new THREE.Color(k > 0 ? '#fff' : '#000'), Math.abs(k)).getHexString()}`;
// 白フチ付きの斜体ステッカー文字
function sticker(g, s, x, y, maxWidth, size, color, slant = 'italic') {
  g.font = `${slant} 900 ${size}px ${FACE}`;
  const w = g.measureText(s).width + size * 0.4;
  if (w > maxWidth) { size *= maxWidth / w; g.font = `${slant} 900 ${size}px ${FACE}`; }
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  g.shadowColor = '#0a2a6e66'; g.shadowBlur = size * 0.1; g.shadowOffsetY = size * 0.07;
  g.strokeStyle = '#fff'; g.lineWidth = size * 0.34; g.strokeText(s, x, y);
  g.shadowColor = 'transparent';
  const k = g.createLinearGradient(0, y - size / 2, 0, y + size / 2);
  k.addColorStop(0, shade(color, 0.3)); k.addColorStop(0.48, color); k.addColorStop(0.52, shade(color, -0.12)); k.addColorStop(1, shade(color, -0.05));
  g.strokeStyle = k; g.lineWidth = size * 0.05; g.strokeText(s, x, y);
  g.fillStyle = k; g.fillText(s, x, y);
}
const decal = map => new THREE.MeshBasicMaterial({ map, transparent: true, alphaTest: 0.02, side: THREE.DoubleSide });

// ---- 映り込み用のスタジオ照明 ----
function studio(renderer) {
  const s = new THREE.Scene();
  s.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.MeshBasicMaterial({
    side: THREE.BackSide,
    map: paint(4, 256, (g, w, h) => {
      const k = g.createLinearGradient(0, 0, 0, h);
      [[0, '#5fb4ff'], [0.42, '#d9f2ff'], [0.5, '#ffffff'], [0.54, '#8fcf9a'], [1, '#4c8a63']].forEach(c => k.addColorStop(...c));
      g.fillStyle = k; g.fillRect(0, 0, w, h);
    }),
  })));
  for (const [x, y, z, w, h, p] of [[-18, 26, 8, 16, 9, 16], [22, 22, -10, 7, 18, 12], [4, 30, -26, 20, 6, 10], [30, 8, 20, 5, 14, 7]]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), glow('#fff', p));
    m.material.side = THREE.DoubleSide;
    m.position.set(x, y, z); m.lookAt(0, 0, 0);
    s.add(m);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  return pmrem.fromScene(s, 0.015).texture;
}

// ---- 街の1区画 ----
const CANDY = ['#ff7fa8', '#ffcf33', '#5cc8ff', '#a98bff', '#7edc6a', '#ffffff', '#ff9a4d', '#58e0c8'].map(c => new THREE.Color(c));
function buildTile() {
  const tile = new THREE.Group(), dance = [];
  const strip = (x0, x1, y, material) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, TILE), material);
    m.rotation.x = -Math.PI / 2;
    m.position.set((x0 + x1) / 2, y, -TILE / 2);
    m.receiveShadow = true;
    tile.add(m);
  };
  strip(-900, 900, 0, shiny('#74d95f', { roughness: 0.7 }));
  strip(13, 35, 0.08, shiny('#2fa8ff', { roughness: 0.08, metalness: 0.1 }));                    // 川
  strip(11.8, 13, 0.12, shiny('#fff6da')); strip(35, 36.2, 0.12, shiny('#fff6da'));
  const road = shiny('#7f8fb5', { roughness: 0.6 }), lane = shiny('#ffffff');

  // 42m四方の街区。道で区切り、線路から離れるほど高いビルを建てる
  const STEP = 42, pads = [], spots = [[], [], [], [], []];
  for (const side of [-1, 1]) for (let c = 0; c < 8; c++) {
    const x = side < 0 ? -32 - c * STEP : 82 + c * STEP;
    strip(x + side * 21 - 4, x + side * 21 + 4, 0.06, road);
    strip(x + side * 21 - 0.2, x + side * 21 + 0.2, 0.1, lane);
    for (let r = 0; r < TILE / STEP; r++) {
      const z = -(r + 0.5) * STEP;
      pads.push([x, z]);
      if (Math.random() < 0.1) continue; // たまに公園
      for (const dx of [-8.2, 8.2]) for (const dz of [-8.2, 8.2]) {
        const tall = clamp(c + (dx * side > 0 ? 0.6 : 0) + rand(-0.9, 1.3), 0, 6);
        spots[tall < 0.7 ? 0 : tall < 1.7 ? 1 : tall < 3 ? 2 : tall < 4.6 ? 3 : 4].push([x + dx, z + dz, c]);
      }
    }
  }
  for (let r = 0; r < TILE / STEP; r++) for (const [x, w] of [[-190, 350], [250, 420]]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, 7), road);
    m.rotation.x = -Math.PI / 2; m.position.set(x, 0.07, -r * STEP); m.receiveShadow = true;
    tile.add(m);
  }
  tile.add(instances(new RoundedBoxGeometry(34, 0.8, 34, 2, 0.35), shiny('#ffffff'), pads.length, (o, i, m) => {
    o.position.set(pads[i][0], 0.1, pads[i][1]);
    m.setColorAt(i, new THREE.Color(i % 3 ? '#d8f5c9' : '#fff1d6'));
  }));

  const windows = paint(128, 128, (g, w, h) => {
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
    const k = g.createLinearGradient(0, 24, 0, 108);
    k.addColorStop(0, '#6f9dff'); k.addColorStop(1, '#24459e');
    g.fillStyle = k; g.beginPath(); g.roundRect(26, 24, 76, 82, 20); g.fill();
    g.fillStyle = '#ffffffb0'; g.beginPath(); g.roundRect(38, 34, 16, 40, 8); g.fill();
  });
  windows.wrapS = windows.wrapT = THREE.RepeatWrapping;
  const wall = shiny('#fff', { map: windows });
  [8, 14, 23, 36, 56].forEach((h, k) => {
    const g = new RoundedBoxGeometry(14, h, 14, 3, 1.5).translate(0, h / 2, 0);
    const uv = g.attributes.uv, face = uv.count / 6;
    for (let i = 0; i < uv.count; i++) {
      const top = i >= face * 2 && i < face * 4; // 屋上と底には窓を出さない
      uv.setXY(i, top ? 0.02 : uv.getX(i) * 3, top ? 0.02 : uv.getY(i) * Math.round(h / 4.6));
    }
    const m = instances(g, wall, spots[k].length, (o, i, m) => {
      const [x, z] = spots[k][i];
      o.position.set(x, 0.4, z);
      o.scale.set(rand(0.82, 1.02), spots[k][i][3] = rand(0.8, 1.2), rand(0.82, 1.02));
      m.setColorAt(i, pick(CANDY));
    }, k < 2);
    dance.push(m);
    tile.add(m);
    tile.add(instances(new THREE.SphereGeometry(2.6, 20, 10, 0, 7, 0, Math.PI / 2), shiny('#fff'), Math.ceil(spots[k].length / 5), (o, i, m) => { // 屋上のドーム
      const [x, z, , tall] = spots[k][i * 5];
      o.position.set(x, 0.3 + h * tall, z);
      o.scale.setScalar(1.3);
      m.setColorAt(i, pick(CANDY));
    }));
  });

  // 線路ぎわで踊る、顔のある家
  const smile = paint(256, 256, (g) => {
    g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256);
    for (const x of [84, 172]) {
      g.fillStyle = '#1b2350'; g.beginPath(); g.ellipse(x, 112, 17, 24, 0, 0, 7); g.fill();
      g.fillStyle = '#fff'; g.beginPath(); g.arc(x + 6, 102, 7, 0, 7); g.fill();
    }
    g.fillStyle = '#ff7f9f'; for (const x of [50, 206]) { g.beginPath(); g.ellipse(x, 146, 16, 10, 0, 0, 7); g.fill(); }
    g.strokeStyle = '#1b2350'; g.lineWidth = 9; g.lineCap = 'round'; g.beginPath(); g.arc(128, 132, 24, 0.35, Math.PI - 0.35); g.stroke();
  });
  const homes = TILE / 14;
  const homeGeo = new RoundedBoxGeometry(6.4, 6, 6.4, 5, 1.6).translate(0, 3, 0);
  { const uv = homeGeo.attributes.uv, f = uv.count / 6; for (let i = f * 2; i < f * 4; i++) uv.setXY(i, 0.02, 0.02); }
  const home = instances(homeGeo, shiny('#fff', { map: smile }), homes, (o, i, m) => {
    o.position.set(-11.5 - (i % 2) * 1.5, 0, -(i + 0.5) * 14);
    o.scale.setScalar(0.8 + (i * 7 % 5) * 0.07);
    m.setColorAt(i, CANDY[(i * 3) % CANDY.length]);
  }, true);
  const roof = instances(new THREE.ConeGeometry(5, 3.2, 32), vinyl('#fff'), homes, (o, i, m) => {
    const k = 0.8 + (i * 7 % 5) * 0.07;
    o.position.set(-11.5 - (i % 2) * 1.5, 6.9 * k, -(i + 0.5) * 14);
    o.scale.setScalar(k);
    m.setColorAt(i, CANDY[(i * 3 + 2) % CANDY.length]);
  }, true);
  dance.push(home, roof);
  tile.add(home, roof);

  const leaves = ['#3fc95a', '#62dc58', '#ff8fb8', '#ffb3d0'].map(c => new THREE.Color(c));
  const trees = Array.from({ length: 96 }, (_, i) => [i % 3 ? rand(37.5, 44) : rand(9, 11), -i * TILE / 96, i % 3 ? rand(1, 1.6) : rand(0.5, 0.75)]);
  const crown = instances(new THREE.SphereGeometry(2, 20, 14), shiny('#fff'), trees.length, (o, i, m) => {
    const [x, z, k] = trees[i];
    o.position.set(x, 3 * k, z); o.scale.set(k, k * 1.1, k);
    m.setColorAt(i, pick(leaves));
  }, true);
  dance.push(crown);
  tile.add(crown, instances(new THREE.CylinderGeometry(0.35, 0.45, 2, 12), shiny('#a8673f'), trees.length, (o, i) => {
    const [x, z, k] = trees[i];
    o.position.set(x, 0.8 * k, z); o.scale.setScalar(k);
  }));

  // もこもこの雲
  const puffs = [];
  for (let i = 0; i < 13; i++) {
    const far = i % 3, x = (i % 4 === 3 ? 1 : -1) * (far ? rand(130, 330) : rand(48, 80)), y = far ? rand(75, 125) : rand(38, 50), z = -rand(0, TILE), k = far ? rand(8, 13) : rand(3, 4.5);
    for (const [px, py, s] of [[0, 0, 1], [1.05, -0.15, 0.75], [-1.1, -0.2, 0.7], [0.5, 0.5, 0.7], [-0.5, 0.35, 0.66], [1.8, -0.35, 0.45], [-1.8, -0.35, 0.45]])
      puffs.push([x + py * 0.6 * k, y + py * k, z + px * k, s * k]);
  }
  tile.add(instances(new THREE.SphereGeometry(1, 24, 16), shiny('#ffffff', { roughness: 0.55, emissive: '#cfe6ff', emissiveIntensity: 0.25, fog: false }), puffs.length, (o, i) => {
    const [x, y, z, s] = puffs[i];
    o.position.set(x, y, z); o.scale.setScalar(s);
  }));

  // 高架と線路。おもちゃのレールのように太く丸く
  const n = TILE / 10.5, line = [-1, 1];
  tile.add(instances(new RoundedBoxGeometry(7.4, 1.3, 10.35, 3, 0.45), vinyl('#ffffff'), n, (o, i) => o.position.set(0, DECK - 0.65, -(i + 0.5) * 10.5), true));
  tile.add(instances(new RoundedBoxGeometry(0.62, 0.95, 10.3, 3, 0.3), vinyl('#fff'), n * 2, (o, i, m) => {
    o.position.set(line[i % 2] * 3.55, DECK + 0.1, -((i >> 1) + 0.5) * 10.5);
    m.setColorAt(i, new THREE.Color((i >> 1) % 2 ? '#1f7bff' : '#ffcf1f'));
  }, true));
  tile.add(instances(new THREE.CylinderGeometry(1.1, 1.5, DECK, 28), vinyl('#ff6f91'), TILE / 21, (o, i) => o.position.set(0, DECK / 2 - 0.6, -(i + 0.25) * 21), true));
  tile.add(instances(new RoundedBoxGeometry(3.9, 0.26, 0.75, 2, 0.12), shiny('#ff9d3f'), TILE / 1.75, (o, i) => o.position.set(0, DECK + 0.1, -(i + 0.5) * 1.75)));
  const steel = shiny('#eef4ff', { metalness: 0.9, roughness: 0.12 });
  for (const x of line) tile.add(block(0.24, 0.24, TILE, 0.08, steel, x * 1.25, DECK + 0.33, -TILE / 2));
  tile.traverse(o => { o.frustumCulled = false; });
  return { tile, dance };
}

// ---- 列車 ----
const PEOPLE = ['#ffd9b8', '#f5bd92', '#c98a5e', '#ffe3cb'];
function passenger(i) {
  return paint(128, 128, g => {
    g.lineWidth = 12; g.strokeStyle = '#fff'; g.lineJoin = 'round';
    const head = new Path2D(), body = new Path2D();
    body.ellipse(64, 122, 42, 34, 0, 0, 7); head.arc(64, 62, 34, 0, 7);
    g.stroke(body); g.stroke(head);
    g.fillStyle = ['#ff5a7a', '#2f8cff', '#ffc41f', '#8a5cff', '#1fc48a', '#ff8a2a'][i % 6]; g.fill(body);
    g.fillStyle = PEOPLE[i % 4]; g.fill(head);
    g.save(); g.clip(head);
    g.fillStyle = ['#3a2a2a', '#7a4a2a', '#1b2350', '#ffcf4a', '#d94a6a', '#222'][i % 6];
    g.beginPath(); g.ellipse(64 + (i % 3 - 1) * 8, 30, 42, 24, (i % 3 - 1) * 0.3, 0, 7); g.fill(); g.restore();
    g.fillStyle = '#1b2350'; for (const x of [52, 76]) { g.beginPath(); g.ellipse(x, 66, 4.5, 6.5, 0, 0, 7); g.fill(); }
    g.strokeStyle = '#1b2350'; g.lineWidth = 4; g.lineCap = 'round'; g.beginPath(); g.arc(64, 72, 9, 0.3, 2.8); g.stroke();
  });
}
function buildTrain(scene) {
  const body = vinyl(LIME), white = vinyl('#ffffff'), glass = vinyl('#101a3d', { roughness: 0.05 });
  const dark = vinyl('#252d52'), gold = shiny('#ffc42e', { metalness: 0.6, roughness: 0.18 }), tyre = vinyl('#2b3152');
  const rim = new THREE.MeshBasicMaterial({ color: '#fff', side: THREE.BackSide });
  const people = Array.from({ length: 6 }, (_, i) => decal(passenger(i)));
  const hub = new THREE.CylinderGeometry(0.4, 0.4, 0.46, 28).rotateZ(Math.PI / 2);
  const wheelGeo = new THREE.TorusGeometry(0.44, 0.19, 18, 36).rotateY(Math.PI / 2);
  const badge = starGeo(0.26, 0.05).rotateY(Math.PI / 2);
  const wheels = [], cars = [], riders = [];
  for (let i = 0; i < CARS; i++) {
    const car = new THREE.Group(), shell = new THREE.Group();
    shell.add(
      block(W, H, CAR, 1.1, body, 0, H / 2, 0),
      block(W - 0.7, 0.8, CAR - 1.6, 0.4, white, 0, H - 0.18, 0),
      block(W + 0.14, 0.42, CAR - 2, 0.07, white, 0, 0.82, 0),
      block(W + 0.16, 1.4, CAR - 1.9, 0.08, glass, 0, 2.2, 0),
      block(2.7, 0.8, CAR - 1.6, 0.35, dark, 0, -0.05, 0),
    );
    for (const z of [-2.3, 2.3]) shell.add(block(1.7, 0.6, 2.3, 0.28, i ? white : body, 0, H + 0.32, i ? z : 2.3));
    const outline = new THREE.Mesh(new RoundedBoxGeometry(W + 0.3, H + 0.3, CAR + 0.3, 5, 1.2), rim); // ステッカーの白フチ
    outline.position.y = H / 2;
    shell.add(outline);
    for (const k of [-1, 1]) {
      for (const z of [-1.55, 1.55]) shell.add(
        block(0.2, 2.6, 1.35, 0.1, white, k * (W / 2 + 0.06), 1.8, z),
        block(0.2, 1.15, 0.9, 0.1, glass, k * (W / 2 + 0.1), 2.25, z),
      );
      for (const z of [-3, 0, 3]) {
        const p = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.15), pick(people));
        p.position.set(k * (W / 2 + 0.11), 2.12, z);
        p.rotation.y = k * Math.PI / 2;
        shell.add(p);
        riders.push(p);
      }
    }
    if (i < CARS - 1) shell.add(block(2.5, 2.7, 1.3, 0.3, dark, 0, 1.8, CAR / 2 + 0.45));
    shell.position.y = 1.15;
    car.add(shell);
    car.userData.shell = shell;
    for (const z of [-3.4, -1.95, 1.95, 3.4]) for (const x of [-1, 1]) {
      const wheel = new THREE.Group();
      wheel.position.set(x * 1.38, 1.05, z);
      wheel.add(mesh(wheelGeo, tyre), mesh(hub, gold), mesh(badge, white, x * 0.27));
      wheels.push(wheel);
      car.add(wheel);
    }
    scene.add(car);
    cars.push(car);
  }

  // 先頭の顔
  const front = cars[0].userData.shell, Z = -CAR / 2;
  front.add(block(3.02, 2.05, 0.6, 0.3, glass, 0, 2.05, Z + 0.12));
  const ink = vinyl('#0c1230'), eyeWhite = vinyl('#ffffff'), red = vinyl('#ff3b4e', { emissive: '#ff1a30', emissiveIntensity: 0.35 });
  const open = new THREE.Group(), cross = new THREE.Group(), pupils = [];
  for (const x of [-0.72, 0.72]) {
    open.add(ball(0.56, eyeWhite, x, 2.35, Z - 0.16, 1, 1.12, 0.4));
    const pupil = new THREE.Group();
    pupil.position.set(x, 2.35, Z - 0.35);
    pupil.add(ball(0.3, ink, 0, 0, 0, 1, 1.12, 0.4), ball(0.1, glow('#fff', 1.4), -0.1, 0.13, -0.11, 1, 1, 0.5));
    pupils.push(pupil);
    open.add(pupil);
    for (const a of [-1, 1]) { const bar = block(0.24, 1.05, 0.24, 0.12, red, x, 2.35, Z - 0.28); bar.rotation.z = a * Math.PI / 4; cross.add(bar); }
    front.add(ball(0.24, vinyl('#ff8fb0'), x * 1.62, 1.58, Z - 0.16, 1.2, 0.8, 0.4));
  }
  const lip = vinyl('#ff6f8f');
  const smile = mesh(new THREE.TorusGeometry(0.36, 0.09, 14, 28, Math.PI), lip, 0, 1.72, Z - 0.24);
  smile.rotation.z = Math.PI;
  const mouth = ball(0.34, lip, 0, 1.5, Z - 0.2, 1, 1, 0.4);
  front.add(open, cross, smile, mouth);
  for (const x of [-1.15, 1.15]) {
    const ring = mesh(new THREE.TorusGeometry(0.3, 0.09, 14, 28), gold, x, 0.72, Z - 0.02);
    front.add(ring, ball(0.27, glow('#fff3c4', 1.9), x, 0.72, Z - 0.02, 1, 1, 0.5));
  }
  front.add(block(3.1, 0.42, 0.7, 0.2, white, 0, 0.12, Z - 0.05));
  // 車掌の帽子
  const navy = vinyl('#1c3fd6'), hat = new THREE.Group();
  const brim = ball(1, ink, 0, 0.12, -0.72, 0.92, 0.13, 0.72);
  hat.add(mesh(new THREE.CylinderGeometry(1.3, 0.98, 0.62, 40), navy, 0, 0.62), ball(1.3, navy, 0, 0.92, 0, 1, 0.26, 1),
    mesh(new THREE.CylinderGeometry(1.01, 1.01, 0.34, 40), gold, 0, 0.24), brim, mesh(starGeo(0.34, 0.1), gold, 0, 0.66, -1.2));
  hat.position.set(0, H + 0.02, -2.75);
  hat.rotation.set(-0.08, 0, 0.1);
  front.add(hat);
  // 行き先表示
  const plate = paint(640, 160, () => {});
  const board = new THREE.Mesh(new THREE.PlaneGeometry(2.36, 0.59), decal(plate));
  board.rotation.y = Math.PI;
  board.position.set(0, 3.4, Z - 0.2);
  front.add(block(2.5, 0.72, 0.4, 0.2, white, 0, 3.4, Z + 0.03), board);

  // 目を回したときの星
  const halo = new THREE.Group();
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    halo.add(mesh(starGeo(0.42, 0.16), vinyl(i % 2 ? '#ffd21f' : '#ffffff', { emissive: '#ffb400', emissiveIntensity: 0.3 }), Math.cos(a) * 2.5, 0, Math.sin(a) * 2.5));
  }
  halo.position.set(0, H + 1, -2.8);
  front.add(halo);

  let key = '';
  return {
    cars, wheels, riders, body, pupils, halo, hat,
    face(mood, voice, now) {
      const dead = mood === 'out';
      open.visible = !dead; cross.visible = halo.visible = dead;
      const blink = mod(now, 3.1) < 0.12 ? 0.1 : 1;
      open.scale.y = blink; open.position.y = 2.35 * (1 - blink);
      const sing = mood === 'sing' || mood === 'happy';
      mouth.visible = sing; smile.visible = !sing;
      mouth.scale.set(mood === 'happy' ? 1.35 : 1, mood === 'happy' ? 1.1 : 0.5 + voice, 0.4);
      const frown = dead || mood === 'doubt';
      smile.rotation.z = frown ? 0 : Math.PI;
      smile.position.y = frown ? 1.36 : 1.72;
    },
    label(s, color) {
      if (key === s + color) return;
      key = s + color;
      plate.redraw((g, w, h) => {
        g.fillStyle = color; g.beginPath(); g.roundRect(4, 4, w - 8, h - 8, 60); g.fill();
        g.font = `900 104px ${FACE}`;
        const tw = g.measureText(s).width;
        if (tw > w - 70) g.font = `900 ${104 * (w - 70) / tw}px ${FACE}`;
        g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s, w / 2, h / 2 + 4);
      }, s);
    },
  };
}

// ---- 紙吹雪・星・煙 ----
function buildBits(scene) {
  const N = 420, bits = Array.from({ length: N }, () => ({ life: 0 }));
  const m = new THREE.InstancedMesh(starGeo(0.5, 0.16), shiny('#fff', { roughness: 0.2, emissive: '#fff', emissiveIntensity: 0.12 }), N);
  m.frustumCulled = false;
  bits.forEach((_, i) => m.setColorAt(i, new THREE.Color(1, 1, 1)));
  scene.add(m);
  const o = new THREE.Object3D(), c = new THREE.Color();
  let next = 0;
  return {
    burst(p, colors, count, { speed = 10, size = 0.8, life = 1.8, push = V() } = {}) {
      for (let i = 0; i < count; i++, next = (next + 1) % N) {
        bits[next] = { p: p.clone(), v: V(rand(-1, 1), rand(0.1, 1.6), rand(-1, 1)).multiplyScalar(speed).add(push), life: life * rand(0.5, 1), size: size * rand(0.5, 1.2), spin: rand(3, 10) };
        m.setColorAt(next, c.set(colors[i % colors.length]));
      }
      m.instanceColor.needsUpdate = true;
    },
    update(dt) {
      bits.forEach((b, i) => {
        b.life -= dt;
        o.scale.setScalar(b.life > 0 ? b.size * Math.min(1, b.life * 3) : 0);
        if (b.life > 0) {
          b.v.y -= 15 * dt;
          b.p.addScaledVector(b.v, dt);
          o.position.copy(b.p);
          o.rotation.set(b.life * b.spin, b.life * b.spin * 0.7, 0);
        }
        o.updateMatrix();
        m.setMatrixAt(i, o.matrix);
      });
      m.instanceMatrix.needsUpdate = true;
    },
  };
}

// ---- 虹の軌跡 ----
function buildRainbow(scene) {
  const map = paint(256, 128, (g, w, h) => {
    ['#ff3b5c', '#ff9a1f', '#ffe11f', '#3fe06a', '#2fa8ff', '#a45cff'].forEach((c, i) => { g.fillStyle = c; g.fillRect(0, i * h / 6, w, h / 6 + 1); });
    const k = g.createLinearGradient(0, 0, w, 0);
    k.addColorStop(0, '#000'); k.addColorStop(0.45, '#000c'); k.addColorStop(1, '#0000');
    g.globalCompositeOperation = 'destination-in'; g.fillStyle = k; g.fillRect(0, 0, w, h); g.globalCompositeOperation = 'source-over';
  });
  const material = new THREE.MeshBasicMaterial({ map, transparent: true, side: THREE.DoubleSide, depthWrite: false });
  const N = 48;
  const ribbons = [0, 1].map(() => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, N, 1), material);
    m.frustumCulled = false;
    scene.add(m);
    return m;
  });
  return (tail, length, now) => ribbons.forEach((m, flat) => {
    m.visible = length > 0.5;
    const p = m.geometry.attributes.position;
    for (let i = 0; i <= N; i++) for (const row of [0, 1]) {
      const u = i / N, half = (row ? -1 : 1) * (1.25 + u * 0.7), wave = Math.sin(u * 9 - now * 13) * u * 1.3;
      p.setXYZ(row * (N + 1) + i, flat ? half : 0, DECK + 3 + wave + (flat ? 0 : half), -(tail - u * length));
    }
    p.needsUpdate = true;
  });
}

export function createScene(canvas, clock) {
  const renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  const scene = new THREE.Scene();
  scene.environment = studio(renderer);
  scene.environmentIntensity = 0.62;
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 4000);
  const HAZE = new THREE.Color('#b9e6ff'), ALARM = new THREE.Color('#ff4a5c');
  scene.fog = new THREE.Fog(HAZE.clone(), 130, 600);

  const sky = new THREE.Mesh(new THREE.SphereGeometry(2500, 32, 24), new THREE.MeshBasicMaterial({
    side: THREE.BackSide, fog: false, depthWrite: false,
    map: paint(4, 512, (g, w, h) => {
      const k = g.createLinearGradient(0, 0, 0, h);
      [[0, '#0b4fe0'], [0.28, '#1f86ff'], [0.42, '#5cbcff'], [0.5, '#b9e6ff'], [1, '#b9e6ff']].forEach(s => k.addColorStop(...s));
      g.fillStyle = k; g.fillRect(0, 0, w, h);
    }),
  }));
  scene.add(sky);
  const hemi = new THREE.HemisphereLight('#cfe8ff', '#7fc070', 0.45);
  const sun = new THREE.DirectionalLight('#fff3dc', 2.9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -65, right: 65, top: 55, bottom: -55, near: 1, far: 260 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.06;
  scene.add(hemi, sun, sun.target);

  const first_ = buildTile();
  const tiles = Array.from({ length: TILES }, (_, i) => {
    if (!i) return first_;
    const tile = first_.tile.clone(); // 形状と素材は共有される
    return { tile, dance: first_.dance.map(d => tile.children[first_.tile.children.indexOf(d)]) };
  });
  tiles.forEach(t => scene.add(t.tile));
  const train = buildTrain(scene);
  const bits = buildBits(scene);
  const rainbow = buildRainbow(scene);

  // ---- 拍のゲート ----
  const word = (s, color, w = 1024) => decal(paint(w, 320, (g, w, h) => sticker(g, s, w / 2, h / 2, w - 40, 210, color), s));
  const panPaint = [vinyl('#ff3f7f'), vinyl('#ffb800')];
  const panLabel = [word('パン！', '#ff2f74'), word('パン！', '#ff9500')];
  const arrowShape = new THREE.Shape();
  [[0, 1], [1.5, -0.3], [1.5, -1.1], [0, 0.2], [-1.5, -1.1], [-1.5, -0.3]].forEach(([x, y], i) => i ? arrowShape.lineTo(x, y) : arrowShape.moveTo(x, y));
  const arrowGeo = new THREE.ShapeGeometry(arrowShape).rotateX(-Math.PI / 2);
  const labelGeo = new THREE.PlaneGeometry(10.6, 3.3);
  let teams = [];
  function setTeams(players) {
    teams.forEach(t => { t.label.map.dispose(); t.label.dispose(); t.paint.dispose(); t.glow.dispose(); });
    teams = players.map(p => ({ ...p, label: word(`${p.name}！`, p.color), paint: vinyl(p.color), glow: glow(p.color, 1.25) }));
    gates.forEach(g => { g.k = null; });
  }
  const gates = Array.from({ length: 16 }, () => {
    const g = new THREE.Group(), arch = new THREE.Group();
    const parts = [
      ...[-3.6, 3.6].map(x => block(0.7, 8.4, 0.7, 0.34, panPaint[0], x, 4.2, 0)),
      block(8.1, 0.8, 0.8, 0.39, panPaint[0], 0, 8.4, 0),
    ];
    const label = new THREE.Mesh(labelGeo, panLabel[0]);
    label.position.y = 10.7;
    arch.add(...parts);
    g.add(arch, label);
    const arrows = Array.from({ length: 9 }, () => new THREE.Mesh(arrowGeo, panPaint[0]));
    scene.add(g, ...arrows);
    return { g, arch, parts, label, arrows, k: null, hit: -9 };
  });

  // 何駅つながったかを列車の上に出す
  const tallyMap = paint(640, 256, () => {});
  const tally = new THREE.Sprite(new THREE.SpriteMaterial({ map: tallyMap, transparent: true, fog: false }));
  scene.add(tally);

  // ---- 状態 ----
  let mode = 'idle', dist = 0, speed = 16, prevDist = 0;
  let S0 = 0, t0 = 0, beat = 1, from = null, first = 0;
  let alarm = 0, haltAt = 0, mood = 'idle', happyAt = -9, voice = 0, lost = null, out = false, combo = 0, trail = 0, lift = 0;
  const signs = new Map();
  const teamAt = absCycle => teams[mod(first + absCycle - S0 / TURN, teams.length)];
  const faceCamera = (o, p) => { o.rotation.y = Math.atan2(camera.position.x - p.x, camera.position.z - p.z); };

  function updateGates(now, pulse) {
    const kNow = dist / D;
    for (let k = Math.floor(kNow) - 3; k < Math.floor(kNow) + 13; k++) {
      const gate = gates[mod(k, 16)], step = mod(k, 4);
      if (gate.k !== k) {
        gate.k = k;
        gate.hit = k <= kNow ? -9 : null;
        const visible = step < 3 && k >= S0 / D, team = teamAt(Math.floor(k / 4));
        gate.g.position.copy(at(k * D));
        gate.g.visible = visible;
        gate.parts.forEach(m => { m.material = step === 2 ? team.paint : panPaint[step % 2]; });
        gate.label.material = step === 2 ? team.label : panLabel[step % 2];
        gate.arrows.forEach((a, i) => {
          a.visible = visible && step === 2; // 答える区間の床を光らせる
          a.position.copy(at((k + 0.2 + i * 0.2) * D, 0, 0.5));
          a.material = team.glow;
        });
      }
      if (gate.hit === null && kNow >= k) { // くぐった瞬間に弾む
        gate.hit = now;
        if (gate.g.visible && mode === 'run') bits.burst(at(k * D, 0, 9), step === 2 ? [teamAt(Math.floor(k / 4)).color, '#ffffff'] : ['#ffe11f', '#ffffff', '#ff5a8a'], 14, { speed: 9, size: 0.7, life: 1, push: V(0, 2, -speed * 0.6) });
      }
      const age = now - (gate.hit ?? -9), kick = age < 3 ? Math.exp(-age * 5) * Math.cos(age * 17) : 0;
      gate.arch.scale.set(1 + kick * 0.22, 1 - kick * 0.2, 1 + kick * 0.5);
      const ahead = clamp(1 - Math.abs(k - kNow) / 2.5);
      gate.label.scale.setScalar(0.82 + ahead * 0.28 + kick * 0.45 + pulse * 0.04);
      gate.label.position.y = 10.5 + kick * 1.6;
      gate.label.rotation.z = kick * 0.12 + 0.05;
      faceCamera(gate.label, gate.g.position);
      gate.arrows.forEach((a, i) => a.scale.setScalar(0.8 + 0.25 * Math.sin(kNow * 9 - i) + voice * 0.8));
    }
  }

  // ---- カメラ ---- uは切り替えからの秒数、sは切り替え時の列車位置
  const shots = {
    // 主役: 一直線の線路を真横から
    line: u => [at(dist - 11 + u * 0.8, 46, 8.5), at(dist - 14, 0, 6), 36],
    zoom: u => [at(dist + 1 - u, 21, 4.5), at(dist - 6, 0, 3.8), 42],
    cab: () => [at(dist + 1.4, 0, 3.8), at(dist + 38, 0, 6.6), 80],
    wheel: u => [at(dist - 8 + u * 1.2, 7.2, 1.7), at(dist - 12, 0, 1.8), 46],
    face: u => [at(dist + 17 - u * 2.2, -4.5 + u * 2, 3), at(dist - 1.5, 0, 4), 44],
    pass: (u, s) => [at(s + 38, 5.6, 1.4), at(dist - 3, 0, 3), 66],
    chase: u => [at(dist - 27 + u * 3, 5.4, 9.5), at(dist + 24, 0, 5), 66],
    orbit: u => { const a = 1.9 - u * 0.65; return [at(dist - 8).add(V(Math.sin(a) * 30, 12 - u, -Math.cos(a) * 30)), at(dist - 9, 0, 3), 48]; },
    map: u => [at(dist - 58 + u * 7, 50, 74 - u * 5), at(dist + 34, -6, 0), 52],
    hero: u => [at(dist + 15 + u, 10.5 - u, 1.5), at(dist - 5, 0, 4), 50],
    loser: u => [at(dist + 11.5 + Math.cos(u * 0.7) * 1.5, 3 + Math.sin(u * 0.7) * 5, 3.6), at(dist - 2, 0, 1.9), 52],
  };
  // 真横の画を軸に、運転席や車輪へ飛び込んではまた戻る
  const PAN = ['line', 'cab', 'line', 'wheel', 'line', 'pass'], ANSWER = ['zoom', 'chase', 'hero', 'line', 'orbit', 'map', 'face'];
  const TOUR = ['line', 'hero', 'map', 'cab', 'orbit', 'wheel', 'face', 'pass'];
  let shot = { name: 'line', t: performance.now() / 1000, s: 0 }, before = null, blend = 1;
  function cut(name, now, duration) {
    if (still.matches) { name = mode === 'verdict' ? 'loser' : 'line'; duration = 0.01; }
    if (name === shot.name) return;
    before = shot;
    shot = { name, t: now, s: dist };
    blend = duration;
  }
  function moveCamera(now, pulse) {
    const pose = q => shots[q.name](Math.min(8, now - q.t), q.s);
    let [p, l, fov] = pose(shot);
    const k = clamp((now - shot.t) / blend);
    if (before && k < 1) {
      const [p2, l2, f2] = pose(before), e = smooth(k) * 0.4 + back(k) * 0.6;
      p = p2.lerp(p, e); l = l2.lerp(l, smooth(k)); fov = f2 + (fov - f2) * smooth(k);
      p.y = Math.max(p.y, DECK + 1.1);
    } else before = null;
    const shake = still.matches ? 0 : pulse * 0.04 + alarm * Math.exp(-(now - haltAt) * 3) * 0.8;
    camera.position.copy(p).add(V(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(shake));
    camera.lookAt(l);
    if (!still.matches) camera.rotateZ(Math.sin(now * 0.9) * 0.025);
    // 縦長画面では広角にして列車を収める。拍ごとに軽く寄る
    const wide = Math.max(1, Math.min(1.8, 1 / Math.sqrt(camera.aspect)));
    camera.fov = 2 * Math.atan(Math.tan(fov * Math.PI / 360) * wide) * 180 / Math.PI - (still.matches ? 0 : pulse * 2.2);
    // 画面下の入力欄や敗者の帯に隠れないよう、列車を上へずらす
    lift += ((mode === 'idle' ? 0.17 : mode === 'verdict' ? 0.06 : 0) - lift) * 0.08;
    camera.setViewOffset(innerWidth, innerHeight, 0, innerHeight * lift, innerWidth, innerHeight);
  }

  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.12, 0.4, 1.35));
  composer.addPass(new OutputPass());
  let ratio = Math.min(devicePixelRatio, 1.5), pace = 1 / 60, tuned = performance.now() / 1000 + 3;
  function resize() {
    const w = innerWidth, h = innerHeight;
    renderer.setPixelRatio(ratio); renderer.setSize(w, h, false);
    composer.setPixelRatio(ratio); composer.setSize(w, h);
    camera.aspect = w / h;
  }
  addEventListener('resize', resize);
  resize();

  const tint = new THREE.Color();
  let last = performance.now(), lastBeat = null, turnKey = null, turnAt = -9;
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
      const half = Math.floor(b / 2), n = Math.floor(half / 2);
      cut(b < -3 ? 'map' : b < -1.2 ? 'face' : b < 0 ? 'line' : half % 2 ? ANSWER[mod(n, ANSWER.length)] : PAN[mod(n, PAN.length)], now, b < 0 ? beat * 1.2 : beat * 0.8);
    } else if (mode === 'idle') {
      speed += (17 - speed) * dt;
      dist += speed * dt;
      if (dist > TILE * 50) { dist -= TILE * 50; prevDist -= TILE * 50; } // 桁が大きくなると位置が震えるため戻す
      cut(TOUR[Math.floor(now / 5) % TOUR.length], now, 1.3);
    } else {
      speed *= Math.exp(-dt * 2.4);
      dist += speed * dt;
      cut(out ? 'loser' : 'zoom', now, 0.6);
    }
    if (mode === 'run' && dt) speed = clamp((dist - prevDist) / dt, 0, 60);
    const moved = dist - prevDist;
    prevDist = dist;

    const phase = b ?? dist / D;
    const pulse = mode === 'verdict' ? 0 : Math.exp(-mod(phase, 1) * 5) * (mode === 'run' ? 1 : 0.45);
    const step = mod(Math.floor(phase), 4), whole = Math.floor(phase);
    if (mode === 'run' && whole !== lastBeat && b >= 0) {
      lastBeat = whole;
      if (step < 2) for (const x of [-1, 1]) bits.burst(at(dist - 6, x * 2, 0.8), ['#ffe11f', '#ffffff'], 7, { speed: 5, size: 0.35, life: 0.6, push: V(0, 0, -speed * 0.7) });
    }

    const base = Math.floor(dist / TILE);
    for (let t = base - 1; t < base - 1 + TILES; t++) {
      const { tile, dance } = tiles[mod(t, TILES)];
      tile.position.z = -t * TILE;
      dance.forEach((d, i) => { d.scale.y = still.matches ? 1 : 1 + pulse * (i > 4 ? 0.13 : 0.05); }); // 街ごと拍に乗る
    }

    // 番が変わると、列車がその人の色に染まる
    const cycle = Math.floor(dist / TURN);
    const team = mode === 'verdict' && lost ? lost : teamAt(cycle);
    const paintColor = mode === 'idle' ? LIME : team.color;
    if (turnKey !== paintColor) { turnKey = paintColor; turnAt = now; }
    train.body.color.lerp(tint.set(paintColor), 1 - Math.exp(-dt * 9));
    train.label(mode === 'idle' ? '山手線ゲーム' : team.name, mode === 'idle' ? '#1c3fd6' : team.color);

    const since = now - haltAt, joy = now - happyAt;
    train.cars.forEach((car, i) => {
      car.position.copy(at(dist - CAR / 2 - i * PITCH));
      const shell = car.userData.shell;
      const lag = Math.exp(-mod(phase - i * 0.07, 1) * 5) * (mode === 'verdict' ? 0 : pulse > 0 ? (mode === 'run' ? 1 : 0.4) : 0);
      const swap = now - turnAt - i * 0.07, pop = swap > 0 && swap < 1 ? Math.exp(-swap * 5) * Math.sin(swap * 16) : 0;
      let y = lag * 0.1 + Math.max(0, Math.sin(clamp((joy - i * 0.06) / 0.5) * Math.PI)) * 1.3, roll = Math.sin(phase * Math.PI - i * 0.7) * 0.025;
      if (alarm && !still.matches) { // アウト: 1両ずつ宙返りして着地
        const f = clamp((since - 0.05 - i * 0.11) / 0.75);
        y = 4 * f * (1 - f) * 3.6;
        roll = smooth(f) * Math.PI * 2 * (i % 2 ? 1 : -1);
        const land = since - 0.8 - i * 0.11;
        if (land > 0) shell.userData.squash = Math.exp(-land * 5) * Math.cos(land * 18) * 0.28;
      } else shell.userData.squash = 0;
      const squash = lag * 0.1 + pop * 0.14 + (shell.userData.squash || 0);
      shell.position.y = 1.15 + y;
      shell.rotation.z = roll;
      shell.scale.set(1 + squash * 0.7, 1 - squash, 1 + squash * 0.12);
    });
    train.wheels.forEach(w => w.rotateX(-moved / 0.63));
    train.riders.forEach((r, i) => { r.position.y = 2.12 + Math.abs(Math.sin(phase * Math.PI + i)) * 0.13; r.rotation.z = Math.sin(phase * Math.PI + i * 2) * 0.12; });
    train.hat.position.y = H + 0.02 + pulse * 0.35 + (alarm ? Math.abs(Math.sin(since * 3)) * Math.exp(-since) * 1.5 : 0);
    train.halo.rotation.y = now * 3;
    const nose = train.cars[0].position, dx = camera.position.x - nose.x, dz = nose.z - 5 - camera.position.z; // 瞳がカメラを追う
    const away = Math.hypot(dx, dz) || 1;
    train.pupils.forEach(p => { p.position.x = Math.sign(p.position.x) * 0.72 + clamp(dx / away * 0.3, -0.2, 0.2); p.position.y = 2.35 + clamp((camera.position.y - nose.y - 3.4) / 40, -0.14, 0.2); });
    train.face(joy < 1.1 ? 'happy' : mode === 'verdict' ? mood : voice > 0.15 ? 'sing' : 'idle', voice, now);

    trail += ((mode === 'verdict' ? 0 : mode === 'idle' ? 16 : Math.min(48, 14 + combo * 4)) - trail) * Math.min(1, dt * 4);
    rainbow(dist - CARS * PITCH + 1.2, trail, now);
    tally.visible = combo > 0 && mode !== 'idle';
    const bump = 1 + (joy < 2 ? Math.exp(-joy * 5) * Math.cos(joy * 16) * 0.6 : 0) + pulse * 0.05;
    tally.scale.set(6 * bump, 2.4 * bump, 1);
    tally.position.copy(at(dist - PITCH * 2, 0, 7.2));

    alarm = mode === 'verdict' && out ? 1 : Math.max(0, alarm - dt * 3);
    if (alarm && mode !== 'verdict') alarm = 0;
    const flash = alarm * (still.matches ? 0.6 : 0.7 + 0.2 * Math.sin(now * 5));
    scene.fog.color.copy(HAZE).lerp(ALARM, flash);
    sky.material.color.setRGB(1, 1 - flash * 0.72, 1 - flash * 0.7);
    if (flash) sky.material.color.r = 1.5;
    sun.target.position.copy(at(dist - 6, 0, -DECK));
    sun.position.copy(sun.target.position).add(V(62, 80, -34));
    moveCamera(now, pulse);
    updateGates(now, pulse);
    signs.forEach((s, slot) => {
      if (s.s < dist - TILE) { drop(s); signs.delete(slot); return; }
      const k = Math.max(0.001, spring((now - s.t) * 1.1));
      s.group.scale.set(k, k, k);
      faceCamera(s.board, s.group.position);
    });
    bits.update(dt);
    sky.position.copy(camera.position);
    voice *= Math.exp(-dt * 8);
    composer.render(dt);
  }
  function drop(s) { scene.remove(s.group); s.board.material.map.dispose(); s.board.material.dispose(); }

  const post = vinyl('#1f7bff'), platform = vinyl('#ffffff'), edge = vinyl('#ffcf1f');
  const boardGeo = new THREE.PlaneGeometry(10, 5.2);
  const platformGeo = new RoundedBoxGeometry(4.2, 1.1, 15, 4, 0.45), edgeGeo = new RoundedBoxGeometry(0.5, 0.3, 14.6, 3, 0.14), postGeo = new THREE.CapsuleGeometry(0.22, 7, 6, 14);

  setTeams([{ name: 'きみ', color: '#ff3b4e' }, { name: 'あなた', color: '#1f7bff' }]);
  renderer.setAnimationLoop(render);

  return {
    setTeams,
    clear() { signs.forEach(drop); signs.clear(); combo = 0; },
    depart(start, startBeat, firstPlayer) {
      from = { t: clock(), d: dist, v: speed };
      t0 = start; beat = startBeat; first = firstPlayer; lost = null; out = false; lastBeat = null;
      S0 = Math.ceil((dist + 3 * D) / TURN) * TURN;
      gates.forEach(g => { g.k = null; });
      mode = 'run';
    },
    // n番目の番の正解。次に通る場所に駅を建てる
    ok(name, color, n) {
      let slot = (S0 / TURN + n + 1) * 2;
      while (signs.has(slot)) slot++;
      const s = slot * TURN / 2 + 1.5 * D;
      const map = paint(1000, 520, (g, w, h) => {
        g.shadowColor = '#0a2a6e55'; g.shadowBlur = 18; g.shadowOffsetY = 10;
        g.fillStyle = '#fff'; g.beginPath(); g.roundRect(24, 20, w - 48, h - 56, 80); g.fill();
        g.shadowColor = 'transparent';
        g.fillStyle = color; g.beginPath(); g.roundRect(50, h - 176, w - 100, 92, 46); g.fill();
        g.fillStyle = '#ffffff66'; g.beginPath(); g.roundRect(76, h - 166, w - 152, 22, 11); g.fill();
        g.fillStyle = '#fff'; g.beginPath(); g.arc(w / 2, h - 130, 62, 0, 7); g.fill();
        g.fillStyle = color; g.beginPath(); g.arc(w / 2, h - 130, 42, 0, 7); g.fill();
        sticker(g, name, w / 2, 180, w - 110, 210, '#14214f', 'normal');
      }, name);
      const group = new THREE.Group();
      group.position.copy(at(s, -6.6, 0));
      const board = new THREE.Mesh(boardGeo, decal(map));
      board.position.y = 9;
      group.add(board, mesh(platformGeo, platform, 0, 0.7, 0), mesh(edgeGeo, edge, 1.8, 1.25, 0), mesh(postGeo, post, 0, 4, -0.3));
      scene.add(group);
      const now = performance.now() / 1000;
      signs.set(slot, { group, board, s, t: now });
      combo++;
      const total = combo;
      tallyMap.redraw((g, w, h) => sticker(g, `${total}駅!`, w / 2, h / 2, w - 30, 170, '#1f6bff'), `${total}駅!`);
      happyAt = now;
      bits.burst(at(dist - 3, 0, 6), [color, '#ffffff', LIME, '#ffe11f', '#ff6fb5'], 60 + Math.min(60, combo * 5), { speed: 12, push: V(0, 3, -speed) });
    },
    halt(player, isOut) {
      mode = 'verdict';
      lost = player;
      out = isOut;
      mood = isOut ? 'out' : 'doubt';
      happyAt = -9;
      haltAt = performance.now() / 1000;
      if (isOut) for (let i = 0; i < CARS; i++)
        bits.burst(at(dist - 4 - i * PITCH, 0, 1), ['#ffffff', '#ffe11f', '#ff3b4e'], 26, { speed: 11, size: 0.9, life: 1.5, push: V(0, 2, -speed * 0.6) });
    },
    idle() { mode = 'idle'; lost = null; out = false; S0 = 0; first = 0; gates.forEach(g => { g.k = null; }); },
    cheer() { for (let i = 0; i < 4; i++) bits.burst(at(dist + 6 - i * 10, 0, 6), ['#ffffff', LIME, '#ffe11f', '#ff6fb5', '#1f7bff'], 100, { speed: 17, life: 4, push: V(0, 4, -17) }); },
    voice(v) { voice = Math.max(voice, clamp(v)); },
  };
}
