// 3Dの世界。拍と距離を結び付け、列車の先頭が拍ちょうどに次のゲートをくぐる。
// 線路は -z へ一直線。街は同じ区画を前へ前へと置き直して、無限に続かせる。
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const D = 21;              // 1拍で進む距離(m)
const TURN = D * 4;        // 1人の番
const TILE = TURN * 4;     // 街の1区画の長さ
const TILES = 4;
const DECK = 5;            // 高架の高さ
const CARS = 4, CAR = 12, PITCH = 12.6, W = 3, H = 3.15;
const SURGE = 0.55;        // 拍の瞬間に加速する強さ(0で等速)
const LIME = '#8fe000';
const FACE = '"Hiragino Sans","Yu Gothic","Noto Sans JP",sans-serif';
const PINK = '#ff2f86', VIOLET = '#9a5cff', AMBER = '#ffb347', CYAN = '#38d6ff', WARM = '#ffd9a0';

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

// ---- 素材: 濡れたようなつや ----
const vinyl = (color, extra) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.3, clearcoat: 0.7, clearcoatRoughness: 0.08, ...extra });
const shiny = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 0.3, ...extra });
const glow = (color, power = 1.5) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power) });
function mesh(geometry, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
}
const block = (w, h, d, r, material, x, y, z) => mesh(new RoundedBoxGeometry(w, h, d, 5, Math.min(r, w / 2.01, h / 2.01, d / 2.01)), material, x, y, z);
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
const roundRect = (path, w, h, r, x = 0, y = 0) => {
  const l = x - w / 2, b = y - h / 2, R = l + w, t = b + h;
  path.moveTo(l + r, b).lineTo(R - r, b).quadraticCurveTo(R, b, R, b + r).lineTo(R, t - r).quadraticCurveTo(R, t, R - r, t)
    .lineTo(l + r, t).quadraticCurveTo(l, t, l, t - r).lineTo(l, b + r).quadraticCurveTo(l, b, l + r, b);
  return path;
};
const extrude = (shape, depth, bevel = 0) => new THREE.ExtrudeGeometry(shape, { depth, curveSegments: 6, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3 });
// 部品を素材ごとに1つの形へまとめる。細かく作り込んでも描画の回数は素材の数で済む
function kit() {
  const bins = new Map();
  const add = (material, geometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z));
    if (!bins.has(material)) bins.set(material, []);
    bins.get(material).push(g);
  };
  return {
    add,
    box: (material, w, h, d, x, y, z, r = 0.03, ...turn) => add(material, new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.01, h / 2.01, d / 2.01)), x, y, z, ...turn),
    build() { const g = new THREE.Group(); for (const [m, list] of bins) g.add(mesh(mergeGeometries(list), m)); return g; },
  };
}

// ---- 絵をテクスチャにする ----
function paint(w, h, draw) {
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const g = c.getContext('2d');
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.redraw = fn => { g.clearRect(0, 0, w, h); fn(g, w, h); t.needsUpdate = true; };
  t.redraw(draw);
  return t;
}
// ネオン管の文字。芯は白く、まわりに色がにじむ
function neon(g, s, x, y, maxWidth, size, color, vertical = false) {
  g.font = `900 ${size}px ${FACE}`;
  const w = vertical ? 0 : g.measureText(s).width + size * 0.4;
  if (w > maxWidth) { size *= maxWidth / w; g.font = `900 ${size}px ${FACE}`; }
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  const at = vertical ? [...s].map((c, i, a) => [c, x, y + (i - (a.length - 1) / 2) * size * 1.06]) : [[s, x, y]];
  g.shadowColor = color;
  for (const blur of [0.5, 0.22]) { g.shadowBlur = size * blur; g.strokeStyle = color; g.lineWidth = size * 0.13; at.forEach(a => g.strokeText(...a)); }
  g.shadowBlur = 0;
  g.fillStyle = '#fff'; at.forEach(a => g.fillText(...a));
}
function fit(g, s, x, y, maxWidth, size, color) {
  g.font = `900 ${size}px ${FACE}`;
  const w = g.measureText(s).width;
  if (w > maxWidth) g.font = `900 ${size * maxWidth / w}px ${FACE}`;
  g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(s, x, y);
}
const decal = map => new THREE.MeshBasicMaterial({ map, transparent: true, alphaTest: 0.02, side: THREE.DoubleSide });

// ---- 映り込み用のスタジオ照明 ----
function studio(renderer) {
  const s = new THREE.Scene();
  s.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.MeshBasicMaterial({
    side: THREE.BackSide,
    map: paint(4, 256, (g, w, h) => {
      const k = g.createLinearGradient(0, 0, 0, h);
      [[0, '#0f0c2c'], [0.36, '#34225c'], [0.48, '#c0608e'], [0.52, '#3e2648'], [1, '#0c0814']].forEach(c => k.addColorStop(...c));
      g.fillStyle = k; g.fillRect(0, 0, w, h);
    }),
  })));
  for (const [x, y, z, w, h, p] of [[-18, 26, 8, 14, 4, 9], [24, 12, -14, 3, 16, 9], [28, 9, 12, 14, 2, 9], [-26, 8, -14, 3, 14, 8], [6, 9, -30, 12, 2, 7]]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), glow({ '-18': '#c9d2ff', 24: '#ffc48f', 28: '#ffd2a0', '-26': '#a9b8ff', 6: '#e8f0ff' }[x], p));
    m.material.side = THREE.DoubleSide;
    m.position.set(x, y, z); m.lookAt(0, 0, 0);
    s.add(m);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  return pmrem.fromScene(s, 0.015).texture;
}

// ---- 街の1区画: 夜のホテル街 ----
const neonPaints = []; // 拍に合わせて明滅させる看板とネオン管
const tube = color => { const m = glow(color, 1.7); m.userData.base = m.color.clone(); neonPaints.push(m); return m; };
function signPaint(s, color, vertical) {
  const map = paint(vertical ? 160 : 768, vertical ? 768 : 224, (g, w, h) => {
    g.fillStyle = '#0d0920'; g.fillRect(0, 0, w, h);
    g.strokeStyle = color; g.shadowColor = color; g.shadowBlur = 24; g.lineWidth = 8;
    g.beginPath(); g.roundRect(18, 18, w - 36, h - 36, 14); g.stroke(); g.stroke();
    g.shadowBlur = 0;
    neon(g, s, w / 2, h / 2, w - 80, vertical ? Math.min(118, 660 / [...s].length) : 120, color, vertical);
  });
  const m = new THREE.MeshBasicMaterial({ map, color: new THREE.Color(0.95, 0.95, 0.95) });
  m.userData.base = m.color.clone();
  neonPaints.push(m);
  return m;
}
function buildTile() {
  const tile = new THREE.Group();
  const strip = (x0, x1, y, material) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, TILE), material);
    m.rotation.x = -Math.PI / 2;
    m.position.set((x0 + x1) / 2, y, -TILE / 2);
    m.receiveShadow = true;
    tile.add(m);
  };
  const wet = shiny('#1c1d44', { roughness: 0.36, metalness: 0.3 });
  strip(-900, 900, 0, wet);
  // 川面に街の灯りが縦に伸びて映る
  const water = paint(256, 1024, (g, w, h) => {
    g.fillStyle = '#0a0c26'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      const y = rand(0, h), x = rand(0, w * 0.4), l = rand(60, 200), k = g.createLinearGradient(x, 0, x + l, 0);
      const c = pick([PINK, '#ff9cc0', VIOLET, WARM, AMBER, PINK]);
      k.addColorStop(0, `${c}00`); k.addColorStop(0.3, `${c}b0`); k.addColorStop(1, `${c}00`);
      g.fillStyle = k; g.fillRect(x, y, l, rand(3, 11));
    }
  });
  strip(13, 35, 0.08, shiny('#fff', { map: water, emissive: '#fff', emissiveMap: water, emissiveIntensity: 0.55, roughness: 0.15 }));
  const curb = shiny('#4a4870');
  strip(11.8, 13, 0.12, curb); strip(35, 36.2, 0.12, curb);
  const road = shiny('#0f0e20', { roughness: 0.22, metalness: 0.5 }), lane = glow('#ffcf8a', 0.7);

  const STEP = 42, pads = [], spots = [[], [], [], [], []], lamps = [];
  for (const side of [-1, 1]) for (let c = 0; c < 8; c++) {
    const x = side < 0 ? -48 - c * STEP : 82 + c * STEP;
    strip(x + side * 21 - 4, x + side * 21 + 4, 0.06, road);
    strip(x + side * 21 - 0.12, x + side * 21 + 0.12, 0.1, lane);
    for (let r = 0; r < TILE / STEP; r++) {
      const z = -(r + 0.5) * STEP;
      pads.push([x, z]);
      for (const dx of [-8.2, 8.2]) for (const dz of [-8.2, 8.2]) {
        const tall = clamp(c + (dx * side > 0 ? 0.6 : 0) + rand(-0.6, 1.8), 0, 6);
        spots[tall < 0.7 ? 0 : tall < 1.7 ? 1 : tall < 3 ? 2 : tall < 4.6 ? 3 : 4].push([x + dx, z + dz]);
      }
    }
  }
  for (let r = 0; r < TILE / STEP; r++) for (const [x, w] of [[-198, 366], [250, 420]]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, 7), road);
    m.rotation.x = -Math.PI / 2; m.position.set(x, 0.07, -r * STEP); m.receiveShadow = true;
    tile.add(m);
  }
  tile.add(instances(new THREE.BoxGeometry(34, 0.6, 34), shiny('#262a52'), pads.length, (o, i) => o.position.set(pads[i][0], 0.1, pads[i][1])));

  // 窓明かり。壁の絵と光る絵を分け、壁だけを建物ごとの色に染める
  const lights = Array.from({ length: 32 }, () => (Math.random() < 0.42 ? pick(['#ffc67a', '#ffb060', '#ffd9a0', '#ffc67a', '#ff9a6a', '#ff7fae']) : null));
  const facade = lit => paint(256, 512, (g, w, h) => {
    g.fillStyle = lit ? '#000' : '#fff'; g.fillRect(0, 0, w, h);
    lights.forEach((c, i) => {
      const x = (i % 4) * 64 + 13, y = (i >> 2) * 64 + 12;
      g.fillStyle = lit ? c ?? '#000' : '#20223f'; g.fillRect(x, y, 38, 40);
      if (lit && c) { g.fillStyle = '#0005'; g.fillRect(x + 18, y, 2, 40); g.fillRect(x, y + (i % 3) * 9, 38, 3); }
      if (!lit) { g.fillStyle = '#dfe2ff'; g.fillRect(x - 3, y + 42, 44, 4); }
    });
  });
  const map = facade(false), lit = facade(true);
  for (const t of [map, lit]) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  const wall = shiny('#fff', { map, emissive: '#fff', emissiveMap: lit, emissiveIntensity: 1.05, roughness: 0.55 });
  const TINT = ['#3f5596', '#5a55a6', '#34467e', '#a0567e', '#6c4f98', '#4a72a0'].map(c => new THREE.Color(c));
  const tower = (w, h, d, floors = Math.max(1, Math.round(h / 3.2))) => {
    const g = new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) i >= 8 && i < 16 ? uv.setXY(i, 0.01, 0.01) : uv.setXY(i, uv.getX(i), uv.getY(i) * floors / 8);
    return g;
  };
  const roofs = [];
  [9, 16, 26, 40, 62].forEach((h, k) => {
    tile.add(instances(tower(14, h, 14), wall, spots[k].length, (o, i, m) => {
      const [x, z] = spots[k][i], y = rand(0.8, 1.2);
      o.position.set(x, 0.3, z);
      o.scale.set(rand(0.8, 1), y, rand(0.8, 1));
      m.setColorAt(i, pick(TINT));
      roofs.push([x, 0.3 + h * y, z, k]);
    }));
  });
  tile.add(instances(new THREE.BoxGeometry(4, 2.2, 3).translate(0, 1.1, 0), shiny('#3b3a63'), roofs.length, (o, i) => o.position.set(roofs[i][0] + 2, roofs[i][1], roofs[i][2] - 2)));
  const high = roofs.filter(r => r[3] > 2);
  tile.add(instances(new THREE.SphereGeometry(0.55, 8, 6), tube('#ff2a3c'), high.length, (o, i) => o.position.set(high[i][0], high[i][1] + 2.8, high[i][2]))); // 航空障害灯

  // 線路ぎわの街並み。看板は飲食店や喫茶店が中心で、ホテルは数軒だけ
  const COLORS = [PINK, '#ff7a5c', VIOLET, '#ff5a9f', AMBER];
  const tubes = COLORS.map(() => []), houses = [];
  const TALL = ['バー', 'スナック', '喫茶', 'カラオケ', 'ラウンジ', '居酒屋', '深夜営業', 'HOTEL'], WIDE = ['BAR 終電', 'スナック 薔薇', '大衆酒場', '純喫茶', 'HOTEL 夜汽車'];
  const tallSpots = TALL.map(() => []), wideSpots = WIDE.map(() => []);
  const n = TILE / 14;
  for (let i = 0; i < n; i++) for (const row of [0, 1]) {
    const x = row ? -30.5 : -16.5, z = -(i + 0.5) * 14 + (row ? 4 : 0), c = (i * 2 + row * 3) % 5;
    const h = (row ? 17 : 9) + (i * 7 % 5) * (row ? 2.4 : 1.5), w = 10.5, fx = x + w / 2 + 0.08; // fxは線路側の壁
    houses.push([x, z, h]);
    if ((i + row * 2) % 5 === 0) tubes[c].push([fx, h, z, 0.14, 0.14, w], [x, h, z + w / 2 + 0.08, w, 0.14, 0.14]);
    if ((i + row) % 2) tallSpots[(i + row * 3 >> 1) % TALL.length].push([fx + 0.9, Math.max(4.5, h * 0.6), z + w / 2 - 0.8]);
    if ((i * 2 + row) % 5 === 1) wideSpots[(i + row) % WIDE.length].push([fx - 1, h + 1.3, z]);
    lamps.push([x + 9.2, z + 7, c]);
  }
  tile.add(instances(tower(10.5, 1, 10.5, 4), wall, houses.length, (o, i, m) => {
    o.position.set(houses[i][0], 0, houses[i][1]); o.scale.y = houses[i][2];
    m.setColorAt(i, TINT[i * 5 % 6]);
  }, true));
  const unit = new THREE.BoxGeometry(1, 1, 1);
  tubes.forEach((list, c) => tile.add(instances(unit, tube(COLORS[c]), list.length, (o, i) => { o.position.set(...list[i].slice(0, 3)); o.scale.set(...list[i].slice(3)); })));
  const board = shiny('#1a1c30');
  TALL.forEach((s, k) => { // 進行方向から読める袖看板(両面)
    const m = signPaint(s, COLORS[k % 5], true), front = [0, 1, 2, 3, 4, 5].map(f => (f > 3 ? m : board));
    tile.add(instances(new THREE.BoxGeometry(1.25, 6, 0.3), front, tallSpots[k].length, (o, i) => o.position.set(...tallSpots[k][i])));
  });
  WIDE.forEach((s, k) => {
    const m = signPaint(s, COLORS[k % 5]);
    tile.add(instances(new THREE.BoxGeometry(0.35, 2.2, 7.4), [m, board, board, board, board, board], wideSpots[k].length, (o, i) => o.position.set(...wideSpots[k][i])));
  });
  // 線路と川のあいだの並木
  const leaf = ['#d987a6', '#c9a0b8', '#3f7f68', '#336a5c'].map(c => new THREE.Color(c));
  const trees = Array.from({ length: 96 }, (_, i) => [rand(7.6, 10.4), rand(2, 3), -(i + 0.5) * TILE / 96]);
  tile.add(instances(new THREE.CylinderGeometry(0.12, 0.18, 2.4, 6), shiny('#5a4540', { roughness: 0.9 }), 96, (o, i) => o.position.set(trees[i][0], 1, trees[i][2])));
  tile.add(instances(new THREE.IcosahedronGeometry(1.25, 1), shiny('#fff', { flatShading: true, roughness: 0.8 }), 96, (o, i, m) => {
    o.position.set(...trees[i]);
    o.scale.setScalar(rand(0.7, 1.25));
    m.setColorAt(i, leaf[(i >> 4) % 2 * 2 + i % 2]);
  }));

  // 路面ににじむ灯りと街灯
  const pool = paint(128, 128, (g) => { const k = g.createRadialGradient(64, 64, 0, 64, 64, 64); k.addColorStop(0, '#ffffffb0'); k.addColorStop(0.5, '#ffffff38'); k.addColorStop(1, '#fff0'); g.fillStyle = k; g.fillRect(0, 0, 128, 128); });
  const spill = instances(new THREE.PlaneGeometry(17, 17).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: pool, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.6 }), lamps.length, (o, i, m) => {
    o.position.set(lamps[i][0], 0.45, lamps[i][1]);
    m.setColorAt(i, new THREE.Color(COLORS[lamps[i][2]]));
  });
  tile.add(spill);
  const posts = Array.from({ length: TILE / 21 }, (_, i) => -(i + 0.2) * 21);
  tile.add(instances(new THREE.CylinderGeometry(0.09, 0.12, 5, 8), shiny('#3a3860'), posts.length, (o, i) => o.position.set(37.2, 2.5, posts[i])));
  tile.add(instances(new THREE.SphereGeometry(0.36, 12, 8), glow('#ffd9a0', 2), posts.length, (o, i) => o.position.set(37.2, 5.1, posts[i])));

  // 高架と線路
  const line = [-1, 1], concrete = shiny('#8f95b0', { roughness: 0.65 }), dark = shiny('#34335a', { metalness: 0.4 });
  tile.add(block(7.2, 1.2, TILE, 0.06, shiny('#666c8c', { roughness: 0.65 }), 0, DECK - 0.6, -TILE / 2));
  for (const x of line) {
    tile.add(block(0.28, 1.05, TILE, 0.04, concrete, x * 3.6, DECK + 0.1, -TILE / 2));
    tile.add(block(0.12, 0.12, TILE, 0.03, tube(LIME), x * 3.78, DECK + 0.42, -TILE / 2));
    tile.add(block(0.2, 0.26, TILE, 0.04, shiny('#dfe6ff', { metalness: 1, roughness: 0.18 }), x * 0.95, DECK + 0.34, -TILE / 2));
  }
  tile.add(instances(new THREE.BoxGeometry(2.4, DECK, 1.8), concrete, TILE / 21, (o, i) => o.position.set(0, DECK / 2 - 0.6, -(i + 0.25) * 21), true));
  tile.add(instances(new THREE.BoxGeometry(2.9, 0.22, 0.6), shiny('#7d6f70', { roughness: 0.8 }), TILE / 1.5, (o, i) => o.position.set(0, DECK + 0.1, -(i + 0.5) * 1.5)));
  const masts = TILE / 42;
  tile.add(instances(new THREE.BoxGeometry(0.22, 7.6, 0.22), dark, masts * 2, (o, i) => o.position.set(line[i % 2] * 3.3, DECK + 3.8, -((i >> 1) + 0.25) * 42)));
  tile.add(instances(new THREE.BoxGeometry(6.8, 0.22, 0.22), dark, masts, (o, i) => o.position.set(0, DECK + 7.5, -(i + 0.25) * 42)));
  tile.add(block(0.045, 0.045, TILE, 0.01, dark, 0, DECK + 6.35, -TILE / 2));
  tile.traverse(o => { o.frustumCulled = false; });
  return { tile, wall, tower, TINT };
}

// ---- 列車の顔 ---- smile(にこにこ) open(目を開けた笑顔) happy(大喜び) sing(声を出している) doubt(審議) out(×)
function drawFace(g, w, h, mood) {
  g.fillStyle = '#0a0610'; g.fillRect(0, 0, w, h);
  g.lineCap = g.lineJoin = 'round';
  const out = mood === 'out', x = w / 2, y = 318;
  const line = (color, path) => { g.strokeStyle = color; g.lineWidth = 34; g.beginPath(); path(); g.stroke(); };
  for (const k of [-1, 1]) {
    const e = x + k * 230, t = 185;
    g.fillStyle = out ? '#5a4a8a' : '#ff6fa5';
    g.beginPath(); g.ellipse(x + k * 370, 300, 62, 40, 0, 0, 7); g.fill();
    if (out) line('#ff3355', () => { g.moveTo(e - 62, t - 62); g.lineTo(e + 62, t + 62); g.moveTo(e + 62, t - 62); g.lineTo(e - 62, t + 62); });
    else if (mood === 'smile' || mood === 'happy') line('#fff', () => { g.moveTo(e - 72, t + 34); g.quadraticCurveTo(e, t - 84, e + 72, t + 34); });
    else { g.fillStyle = '#fff'; g.beginPath(); g.ellipse(e, t, 48, 62, 0, 0, 7); g.fill(); }
  }
  if (out) line('#ff3355', () => { g.moveTo(x - 80, y + 44); g.quadraticCurveTo(x, y - 44, x + 80, y + 44); });
  else if (mood === 'doubt') line('#fff', () => { g.moveTo(x - 50, y + 16); g.lineTo(x + 50, y + 16); });
  else if (mood === 'smile' || mood === 'open') line('#fff', () => { g.moveTo(x - 90, y - 16); g.quadraticCurveTo(x, y + 88, x + 90, y - 16); });
  else { g.fillStyle = '#fff'; g.beginPath(); g.moveTo(x - 100, y - 24); g.lineTo(x + 100, y - 24); g.bezierCurveTo(x + 90, y + 122, x - 90, y + 122, x - 100, y - 24); g.fill(); }
}

// ---- 列車 ----
// 側面は窓と扉をくり抜いた板で作り、ガラスの奥に座席と吊り革のある車内を置く。
// 帯、扉の粒、前面の色が、答える人の色に変わる
function buildTrain(scene) {
  const steel = vinyl('#7a1f52', { metalness: 0.35, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.04, emissive: '#7a1048', emissiveIntensity: 0.22 });
  const satin = shiny('#b4bac8', { metalness: 0.7, roughness: 0.38 }), chrome = shiny('#d5dae6', { metalness: 1, roughness: 0.16 });
  const dark = shiny('#33384a', { metalness: 0.4, roughness: 0.55 }), rubber = shiny('#15171f', { roughness: 0.75 });
  const gloss = vinyl('#07090f', { roughness: 0.06, clearcoat: 1 });
  const body = vinyl(LIME, { emissive: LIME, emissiveIntensity: 0.45 });
  const glass = new THREE.MeshPhysicalMaterial({ color: '#a8c4d8', transparent: true, opacity: 0.2, roughness: 0.03, metalness: 0.1, depthWrite: false });
  const inner = shiny('#efdcd6', { emissive: '#ffc4a8', emissiveIntensity: 0.5, roughness: 0.8 });
  const floor = shiny('#6d5f58', { emissive: '#6a4a34', emissiveIntensity: 0.35, roughness: 0.8 });
  const seat = shiny('#a02c58', { emissive: '#7a1c44', emissiveIntensity: 0.4, roughness: 0.9 });
  const tubeLight = glow('#fff2d8', 1.15), lampWhite = glow('#fff6e2', 2.6), lampRed = glow('#ff2038', 1.3);
  const dots = new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, map: paint(224, 288, g => { // 上ほど細かくなる粒
    g.fillStyle = '#fff';
    for (let y = 0; y < 9; y++) for (let x = 0; x < 7; x++) { const k = 5 + 22 * y / 8; g.beginPath(); g.roundRect(x * 32 + (32 - k) / 2, y * 32 + (32 - k) / 2, k, k, 3); g.fill(); }
  }) });
  const led = paint(768, 188, (g, w, h) => { g.fillStyle = '#05060d'; g.fillRect(0, 0, w, h); neon(g, '夜の山手線', w / 2, h / 2 + 5, w + 10, 150, PINK); });
  const look = paint(1024, 460, () => {}), lookMat = new THREE.MeshBasicMaterial({ map: look, color: new THREE.Color(1.05, 1.05, 1.05) });
  const drape = shiny('#c21c58', { emissive: '#8a0f3c', emissiveIntensity: 0.5, roughness: 0.7 });
  const ledMat = new THREE.MeshBasicMaterial({ map: led, color: new THREE.Color(1.15, 1.15, 1.15) });

  const T = 0.07, TOP = 2.62, DOORS = [-4, 0, 4], WINDOWS = [[-2, 1.95], [2, 1.95], [-5.3, 0.62], [5.3, 0.62]];
  const side = depth => { // 側板
    const p = new THREE.Shape([[-CAR / 2, 0], [CAR / 2, 0], [CAR / 2, TOP], [-CAR / 2, TOP]].map(q => new THREE.Vector2(...q)));
    for (const [z, w] of WINDOWS) p.holes.push(roundRect(new THREE.Path(), w, 0.98, 0.12, z, 1.66));
    for (const z of DOORS) p.holes.push(roundRect(new THREE.Path(), 1.42, 2.1, 0.07, z, 1.15));
    return extrude(p, depth).rotateY(Math.PI / 2);
  };
  const ring = (w, h, r, t, depth) => { const p = roundRect(new THREE.Shape(), w + t * 2, h + t * 2, r + t); p.holes.push(roundRect(new THREE.Path(), w, h, r)); return extrude(p, depth).rotateY(Math.PI / 2); };
  const leaf = roundRect(new THREE.Shape(), 0.69, 2.06, 0.03); // 扉1枚
  leaf.holes.push(roundRect(new THREE.Path(), 0.44, 1, 0.1, 0, 0.5));
  const leafGeo = extrude(leaf, 0.04).rotateY(Math.PI / 2);
  const roofLine = (p, w, y0, top) => p.moveTo(-w, y0).lineTo(-w, y0 + 0.06).quadraticCurveTo(-w, top - 0.06, -w * 0.6, top - 0.02).quadraticCurveTo(0, top + 0.05, w * 0.6, top - 0.02).quadraticCurveTo(w, top - 0.06, w, y0 + 0.06).lineTo(w, y0);
  const roofGeo = extrude(roofLine(new THREE.Shape(), W / 2, TOP, H), CAR).translate(0, 0, -CAR / 2);
  const wallGeo = side(T), linerGeo = side(0.02);

  function shellOf(i) {
    const k = kit(), lead = i === 0, tail = i === CARS - 1;
    k.add(steel, roofGeo);
    k.box(floor, W - 0.14, 0.12, CAR - 0.1, 0, 0.06, 0);
    k.box(dark, W - 0.3, 0.16, CAR - 0.2, 0, -0.06, 0);
    k.box(inner, W - 0.2, 0.04, CAR - 0.2, 0, TOP - 0.03, 0);
    for (const x of [-0.55, 0.55]) k.box(tubeLight, 0.16, 0.04, CAR - 0.8, x, TOP - 0.07, 0);
    for (const e of [-1, 1]) k.box(steel, W - 0.02, TOP, 0.1, 0, TOP / 2, e * (CAR / 2 - 0.05));
    for (const x of [-1, 1]) {
      const out = x * W / 2, skin = x > 0 ? out - T : out; // 板の内側の端
      k.add(steel, wallGeo, skin);
      k.add(inner, linerGeo, x > 0 ? out - T - 0.03 : out + T + 0.01);
      k.box(body, 0.03, 0.17, CAR - 0.04, out, 2.42, 0, 0.01);           // 幕板の帯
      k.box(satin, 0.05, 0.05, CAR, out, TOP + 0.02, 0, 0.01);           // 雨どい
      k.box(body, 0.03, 0.08, CAR - 0.04, out, 0.05, 0, 0.01);           // 裾の光
      for (const [z, w] of WINDOWS) {
        k.add(rubber, ring(w, 0.98, 0.12, 0.045, 0.03), x > 0 ? out - 0.005 : out - 0.025, 1.66, z);
        k.add(glass, new THREE.PlaneGeometry(w, 0.98), out - x * 0.03, 1.66, z, 0, x * Math.PI / 2);
        if (w > 1) {
          k.box(rubber, 0.03, 0.98, 0.04, out - x * 0.03, 1.66, z);
          k.box(satin, 0.025, 0.03, w, out - x * 0.05, 1.98, z);
          for (const e of [-1, 1]) for (let q = 0; q < 3; q++) k.add(drape, new THREE.CylinderGeometry(0.035, 0.055, 0.98, 8), out - x * 0.13, 1.66, z + e * (w / 2 - 0.05 - q * 0.085)); // カーテン
          // 座席、網棚、吊り革
          k.box(seat, 0.5, 0.16, 2.3, x * 1.1, 0.52, z, 0.06); k.box(seat, 0.14, 0.62, 2.3, x * 1.32, 0.86, z, 0.05);
          k.box(satin, 0.34, 0.03, 2.3, x * 1.18, 2.12, z);
          k.box(chrome, 0.03, 0.03, 2.5, x * 0.72, 2.2, z);
          for (let q = -1; q <= 1; q += 0.4) { k.box(rubber, 0.02, 0.24, 0.035, x * 0.72, 2.07, z + q); k.add(chrome, new THREE.TorusGeometry(0.075, 0.014, 5, 12), x * 0.72, 1.88, z + q, 0, Math.PI / 2); }
        }
      }
      for (const z of DOORS) {
        const at = out - x * 0.09;
        for (const d of [-1, 1]) {
          const cz = z + d * 0.352;
          k.add(steel, leafGeo, x > 0 ? at - 0.02 : at - 0.02, 1.15, cz);
          k.add(rubber, ring(0.44, 1, 0.1, 0.03, 0.05), at - 0.025, 1.65, cz);
          k.add(glass, new THREE.PlaneGeometry(0.44, 1), at, 1.65, cz, 0, x * Math.PI / 2);
          k.box(chrome, 0.03, 1.5, 0.03, x * 1.18, 1.3, z + d * 0.86);   // 戸袋の手すり
        }
        k.add(dots, new THREE.PlaneGeometry(1.36, 0.92), at + x * 0.035, 0.6, z, 0, x * Math.PI / 2);
        k.box(rubber, 0.05, 2.06, 0.025, at, 1.15, z);                    // 戸当たり
        k.box(satin, 0.12, 0.04, 1.5, out - x * 0.02, 0.1, z);            // くつずり
        k.box(satin, 0.05, 0.06, 1.5, out, 2.24, z);
        k.box(lampRed, 0.03, 0.05, 0.12, out + x * 0.01, 2.56, z, 0.01);  // 車側灯
      }
    }
    // 床下機器
    for (const [z, l, h, x] of [[-1.55, 1.5, 0.62, 0.7], [0.1, 1.2, 0.5, 0.7], [1.6, 1.3, 0.66, 0.7], [-1.3, 1.9, 0.56, -0.7], [0.9, 2, 0.62, -0.7]]) {
      k.box(dark, 1.15, h, l, x, -0.14 - h / 2, z, 0.05);
      for (const q of [-0.3, 0, 0.3]) k.box(satin, 0.03, h * 0.7, 0.04, x + Math.sign(x) * 0.58, -0.14 - h / 2, z + q * l);
    }
    for (const x of [-0.12, 0.12]) k.add(satin, new THREE.CylinderGeometry(0.05, 0.05, 5, 8), x, -0.25, 0, Math.PI / 2);
    // 屋根: 冷房装置と配管
    for (const z of i % 2 ? [3.6] : [-2.7, 2.7]) {
      k.box(satin, 1.9, 0.34, 3, 0, H + 0.16, z, 0.1);
      for (let q = -1.2; q <= 1.2; q += 0.2) for (const x of [-1, 1]) k.box(dark, 0.03, 0.16, 0.1, x * 0.95, H + 0.16, z + q, 0.01);
      for (const q of [-0.75, 0.75]) { k.add(dark, new THREE.CylinderGeometry(0.5, 0.5, 0.03, 24), 0, H + 0.335, z + q); k.add(satin, new THREE.TorusGeometry(0.5, 0.03, 6, 24), 0, H + 0.35, z + q, Math.PI / 2); for (const a of [0, 1, 2]) k.box(satin, 1, 0.02, 0.03, 0, H + 0.36, z + q, 0.01, 0, a * Math.PI / 3); }
    }
    for (const x of [-1.02, 1.02]) k.box(satin, 0.07, 0.06, CAR - 0.6, x, H - 0.02, 0);
    if (i % 2) { // シングルアームのパンタグラフ。上端が架線に触れる
      const z = -2.2;
      for (const x of [-0.6, 0.6]) for (const q of [-0.6, 0.6]) { k.add(shiny('#8a4b3a'), new THREE.CylinderGeometry(0.06, 0.09, 0.22, 10), x, H + 0.12, z + q); }
      k.box(satin, 1.4, 0.07, 0.09, 0, H + 0.26, z - 0.6); k.box(satin, 1.4, 0.07, 0.09, 0, H + 0.26, z + 0.6);
      for (const x of [-0.6, 0.6]) k.box(satin, 0.07, 0.07, 1.3, x, H + 0.26, z);
      const arm = (y0, z0, y1, z1, t) => k.box(satin, t, t, Math.hypot(y1 - y0, z1 - z0), 0, (y0 + y1) / 2, (z0 + z1) / 2, 0.03, -Math.atan2(y1 - y0, z1 - z0));
      arm(H + 0.28, z + 0.5, H + 0.95, z - 0.85, 0.11); arm(H + 0.95, z - 0.85, H + 1.72, z + 0.3, 0.075);
      for (const q of [-0.13, 0.13]) { k.box(dark, 1.15, 0.05, 0.06, 0, H + 1.78, z + 0.3 + q); for (const x of [-1, 1]) k.box(satin, 0.42, 0.04, 0.05, x * 0.74, H + 1.71, z + 0.3 + q, 0.01, 0, 0, -x * 0.4); }
    } else if (lead) for (const z of [-4.9]) { k.box(dark, 0.3, 0.05, 0.5, 0, H + 0.05, z); k.box(dark, 0.05, 0.4, 0.16, 0, H + 0.24, z); }
    if (!tail) for (let q = 0; q < 5; q++) { const o = q % 2 ? 0.08 : 0; k.box(rubber, 2 - o, 2.35 - o, 0.11, 0, 1.3, CAR / 2 + 0.06 + q * 0.12, 0.12); } // 貫通幌
    else for (const x of [-1.15, 1.15]) k.box(lampRed, 0.34, 0.12, 0.05, x, 2.3, CAR / 2 + 0.01);
    if (lead) frontOf(k);
    return k.build();
  }

  function frontOf(k) {
    const Z = -CAR / 2;
    // 車体の断面をそのまま丸く絞った前面
    const nose = roofLine(new THREE.Shape(), W / 2 - 0.12, 0.12, H - 0.12);
    nose.lineTo(-W / 2 + 0.12, 0.12);
    k.add(steel, extrude(nose, 0.3, 0.12), 0, 0, Z - 0.34);
    k.add(gloss, extrude(roundRect(new THREE.Shape(), 2.42, 1.86, 0.24), 0.05, 0.05), 0, 1.98, Z - 0.55);
    const F = Z - 0.612;
    k.add(lookMat, new THREE.PlaneGeometry(2.3, 1.03), 0, 1.74, F, 0, Math.PI);
    k.add(ledMat, new THREE.PlaneGeometry(2.34, 0.573), 0, 2.56, F, 0, Math.PI);
    // 前面の色帯と粒
    k.box(body, 2.62, 0.2, 0.06, 0, 0.42, Z - 0.46, 0.03);
    k.add(dots, new THREE.PlaneGeometry(2.5, 0.42), 0, 0.76, Z - 0.468, 0, Math.PI);
    for (const x of [-1, 1]) {
      k.box(gloss, 0.62, 0.2, 0.1, x * 0.98, 0.78, Z - 0.45, 0.09);
      for (const q of [0.84, 1.12]) k.add(lampWhite, new THREE.CylinderGeometry(0.075, 0.075, 0.03, 20), x * q, 0.78, Z - 0.505, Math.PI / 2);
      k.box(chrome, 0.035, 1.1, 0.035, x * 1.36, 1.7, Z - 0.42);
    }
    // 排障器と連結器
    const skirt = new THREE.Shape([[-1.32, 0.02], [1.32, 0.02], [1.12, -0.66], [0.5, -0.66], [0.42, -0.3], [-0.42, -0.3], [-0.5, -0.66], [-1.12, -0.66]].map(q => new THREE.Vector2(...q)));
    k.add(satin, extrude(skirt, 0.1, 0.03), 0, 0, Z - 0.38);
    k.box(dark, 0.36, 0.34, 0.5, 0, -0.42, Z - 0.5, 0.05); k.box(satin, 0.42, 0.26, 0.12, 0, -0.42, Z - 0.76, 0.04);
  }

  // 台車: 側枠、軸箱、空気ばね
  const bogieKit = kit();
  for (const x of [-1, 1]) {
    const frame = new THREE.Shape([[-1.5, -0.1], [-1.5, 0.1], [-0.75, 0.16], [-0.4, -0.04], [0.4, -0.04], [0.75, 0.16], [1.5, 0.1], [1.5, -0.1], [0.85, -0.1], [0.45, -0.24], [-0.45, -0.24], [-0.85, -0.1]].map(q => new THREE.Vector2(...q)));
    bogieKit.add(satin, extrude(frame, 0.14, 0.02).rotateY(Math.PI / 2), x * 1.2 - 0.07, 0.08, 0);
    bogieKit.add(rubber, new THREE.CylinderGeometry(0.27, 0.3, 0.24, 20), x * 0.95, 0.26, 0);
    for (const z of [-0.98, 0.98]) {
      bogieKit.box(dark, 0.18, 0.34, 0.36, x * 1.24, -0.02, z, 0.06);
      bogieKit.add(chrome, new THREE.CylinderGeometry(0.1, 0.1, 0.05, 16), x * 1.35, 0, z, 0, 0, Math.PI / 2);
      for (const q of [-0.26, 0.26]) bogieKit.add(rubber, new THREE.CylinderGeometry(0.07, 0.07, 0.22, 12), x * 1.22, 0.05, z + q);
    }
  }
  bogieKit.box(dark, 2.1, 0.22, 0.6, 0, 0.06, 0, 0.05);
  const bogie = bogieKit.build();
  // 車輪: 踏面とフランジ、回転が分かる穴
  const wheelKit = kit();
  for (const x of [-1, 1]) {
    const lying = (m, r, w, dx) => wheelKit.add(m, new THREE.CylinderGeometry(r, r, w, 36), x * dx, 0, 0, 0, 0, Math.PI / 2);
    lying(chrome, 0.43, 0.13, 0.96); lying(satin, 0.48, 0.03, 0.88); lying(dark, 0.33, 0.14, 0.965); lying(satin, 0.15, 0.2, 0.97);
    for (let a = 0; a < 6; a++) wheelKit.add(satin, new THREE.CylinderGeometry(0.05, 0.05, 0.16, 10), x * 0.967, Math.cos(a * Math.PI / 3) * 0.24, Math.sin(a * Math.PI / 3) * 0.24, 0, 0, Math.PI / 2);
  }
  wheelKit.add(dark, new THREE.CylinderGeometry(0.09, 0.09, 1.9, 12), 0, 0, 0, 0, 0, Math.PI / 2);
  const axle = wheelKit.build();

  const wheels = [], cars = Array.from({ length: CARS }, (_, i) => {
    const car = new THREE.Group(), shell = shellOf(i);
    shell.position.y = 1.3;
    car.add(shell);
    car.userData.shell = shell;
    for (const z of [-4, 4]) {
      const b = bogie.clone();
      b.position.set(0, 0.92, z);
      car.add(b);
      for (const dz of [-0.98, 0.98]) { const w = axle.clone(); w.position.set(0, 0.92, z + dz); wheels.push(w); car.add(w); }
    }
    scene.add(car);
    return car;
  });
  const beam = new THREE.SpotLight('#ffe6b8', 420, 70, 0.42, 0.8);
  beam.position.set(0, 0.8, -CAR / 2 - 0.7); beam.target.position.set(0, -1.6, -CAR / 2 - 24);
  cars[0].userData.shell.add(beam, beam.target);

  let key = '';
  return {
    cars, wheels, body, dots,
    face(mood) {
      if (key === mood) return;
      key = mood;
      look.redraw((g, w, h) => drawFace(g, w, h, mood));
    },
  };
}

// ---- 一周の俯瞰 ---- 山手線の輪と、答えた駅を一望する別の街
const STOPS = 30;
const loopCurve = new THREE.CatmullRomCurve3([
  [0, 330], [110, 290], [165, 190], [150, 70], [175, -60], [150, -190], [70, -300],
  [-30, -330], [-115, -260], [-135, -130], [-185, -10], [-170, 130], [-105, 260],
].map(([x, z]) => V(x * 1.45, 24, z)), true);
const stopAt = i => mod(6 - i, STOPS) / STOPS; // お題の並び(東京から南回り)を、南端が品川になるよう置く
function buildLoop(environment, { wall, tower, TINT }, body) {
  const scene = new THREE.Scene();
  scene.environment = environment;
  scene.environmentIntensity = 0.7;
  scene.background = new THREE.Color('#3a2456');
  scene.fog = new THREE.Fog('#3a2456', 900, 2100);
  const key = new THREE.DirectionalLight('#c9d0ff', 1.8);
  key.position.set(-300, 600, 250);
  scene.add(new THREE.HemisphereLight('#a08cf0', '#8a4a66', 1.4), key);

  // 1区画110m。区画の境が大通り、中は路地
  const BLOCK = 110, SPAN = BLOCK * 70;
  const streets = paint(512, 512, (g, w, h) => {
    g.fillStyle = '#2b2348'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#3a2c58'; g.fillRect(34, 34, w - 68, h - 68);
    g.strokeStyle = '#1f1a38'; g.lineWidth = 12; g.beginPath();
    for (const k of [w * 0.36, w * 0.64]) { g.moveTo(k, 34); g.lineTo(k, h - 34); g.moveTo(34, k); g.lineTo(w - 34, k); }
    g.stroke();
    g.fillStyle = '#ffb56b';
    for (let k = 20; k < w; k += 40) for (const [x, y] of [[k, 14], [k, h - 14], [14, k], [w - 14, k]]) { g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); }
  });
  streets.wrapS = streets.wrapT = THREE.RepeatWrapping;
  streets.repeat.set(70, 70);
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(SPAN, SPAN).rotateX(-Math.PI / 2), shiny('#fff', { map: streets, emissive: '#fff', emissiveMap: streets, emissiveIntensity: 0.45, roughness: 0.9 })));

  // 川と湾。水面には街の灯りが揺れる
  const ripple = paint(512, 512, (g, w, h) => {
    g.fillStyle = '#141a44'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) { g.globalAlpha = rand(0.15, 0.6); g.fillStyle = pick([PINK, VIOLET, '#ff9cc0', WARM, '#5a78ff']); g.fillRect(rand(0, w), rand(0, h), rand(10, 60), rand(1, 3)); }
  });
  ripple.wrapS = ripple.wrapT = THREE.RepeatWrapping;
  const sea = shiny('#fff', { map: ripple, emissive: '#fff', emissiveMap: ripple, emissiveIntensity: 0.55, roughness: 0.15, metalness: 0.3 });
  const curveOf = list => new THREE.CatmullRomCurve3(list.map(([x, z]) => V(x, 0, z)));
  const ribbon = (curve, half, y, material, n = 120, uv = 1) => { // 平らな帯
    const g = new THREE.PlaneGeometry(1, 1, n, 1), p = g.attributes.position;
    for (let i = 0; i <= n; i++) {
      const c = curve.getPointAt(i / n), t = curve.getTangentAt(i / n);
      for (const row of [0, 1]) { const k = row ? half : -half; p.setXYZ(row * (n + 1) + i, c.x - t.z * k, y, c.z + t.x * k); g.attributes.uv.setXY(row * (n + 1) + i, i / n * uv, row * 0.25); }
    }
    g.computeVertexNormals();
    material.side = THREE.DoubleSide;
    const m = new THREE.Mesh(g, material);
    scene.add(m);
    return m;
  };
  const river = curveOf([[560, -2700], [470, -1500], [420, -900], [350, -420], [400, -100], [350, 180], [430, 460]]);
  ribbon(river, 27, 1, sea, 160, 8);
  const COAST = [[330, 411], [700, 245], [1300, 40], [2100, -160], [3850, -420]];
  const shape = new THREE.Shape([...COAST, [3850, 3850], [-530, 3850]].map(([x, z]) => new THREE.Vector2(x, -z)));
  const bayGeo = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2), uv = bayGeo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 320, uv.getY(i) / 320);
  const bay = new THREE.Mesh(bayGeo, sea);
  bay.position.y = 1.2;
  scene.add(bay);
  const inBay = (x, z) => { // 海岸線より沖か
    if (z > 411 && x > 330 - (z - 411) * 0.25 - 16) return true;
    for (let i = 1; i < COAST.length; i++) {
      const [a, b] = COAST[i - 1], [c, d] = COAST[i];
      if (x >= a && x <= c) return z > b + (d - b) * (x - a) / (c - a) - 18;
    }
    return false;
  };
  const isle = (x, z, m = 0) => Math.hypot((x - 700) / (170 - m), (z - 540) / (95 - m)) < 1; // 埋立地
  const land = mesh(new THREE.CylinderGeometry(1, 1, 4, 48), shiny('#3a2c58', { roughness: 0.9 }), 700, 2, 540);
  land.scale.set(170, 1, 95);
  scene.add(land);

  // 幹線道路。環状に2本、副都心から外へ放射状に伸びる
  const HUBS = [14, 11, 18, 0, 6, 28].map(i => loopCurve.getPointAt(stopAt(i))); // 新宿、渋谷、池袋、東京、品川、秋葉原
  const ringRoad = (k, dz) => new THREE.CatmullRomCurve3(loopCurve.points.map(p => V(p.x * k, 0, p.z * k + dz)), true);
  const roads = [ringRoad(0.62, 0), ringRoad(1.75, -60),
    curveOf([[-120, -60], [-420, -110], [-1100, -60], [-3300, -260]]), curveOf([[-150, 90], [-430, 200], [-1100, 520], [-3300, 1500]]),
    curveOf([[-90, -190], [-300, -480], [-800, -1200], [-1700, -3300]]), curveOf([[60, -200], [90, -560], [40, -1300], [200, -3300]]),
    curveOf([[160, -60], [360, -190], [900, -420], [3300, -1300]]), curveOf([[-40, 210], [-120, 520], [-420, 1100], [-1200, 3300]])];
  const asphalt = shiny('#5a3a5e', { emissive: '#ff9a5c', emissiveIntensity: 0.42, roughness: 0.8 });
  const paths = roads.map(c => { ribbon(c, 6.5, 2, asphalt, 160); return c.getSpacedPoints(160); });
  // 行きは白、帰りは赤の車列
  const CARS_ON_ROAD = 360, traffic = [1, -1].map(k => instances(new THREE.BoxGeometry(2.6, 2.2, 8), glow(k > 0 ? '#fff0d0' : '#ff3355', 1.5), CARS_ON_ROAD, () => {}));
  traffic.forEach(m => { m.frustumCulled = false; scene.add(m); });
  const spin = new THREE.Object3D();
  const drive = now => traffic.forEach((m, side) => {
    for (let i = 0; i < CARS_ON_ROAD; i++) {
      const path = paths[i % paths.length], n = path.length - 1, q = mod(i * 0.618 + (side ? -1 : 1) * now * 0.012, 1) * n;
      const a = path[Math.floor(q)], b = path[Math.min(n, Math.floor(q) + 1)], dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1, f = q % 1, o = side ? -3 : 3;
      spin.position.set(a.x + dx * f - dz / l * o, 4, a.z + dz * f + dx / l * o);
      spin.rotation.y = Math.atan2(dx, dz);
      spin.updateMatrix();
      m.setMatrixAt(i, spin.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  });

  drive(0);

  // 公園と、線路ぎわの並木
  const PARKS = [[70, 10, 62], [-345, 55, 44], [-140, 20, 32], [150, -215, 26], [-560, -420, 60], [620, -620, 55], [-700, 420, 70], [230, -900, 60]];
  const lawn = shiny('#28503f', { roughness: 0.95 });
  const greens = [], leaves = ['#3f7f68', '#2f6a58', '#c97a9e'].map(c => new THREE.Color(c));
  for (const [x, z, q] of PARKS) {
    scene.add(mesh(new THREE.CylinderGeometry(q, q, 3, 40), lawn, x, 1.5, z));
    for (let i = 0; i < q * 1.1; i++) { const a = rand(0, 7), d = Math.sqrt(Math.random()) * (q - 6); greens.push([x + Math.cos(a) * d, z + Math.sin(a) * d, rand(0.6, 1.2)]); }
  }
  const pond = mesh(new THREE.TorusGeometry(48, 5, 8, 48).rotateX(Math.PI / 2), sea, 70, 1, 10); // お堀
  pond.scale.y = 0.6;
  scene.add(pond);
  for (let i = 0; i < 210; i++) for (const k of [-1, 1]) {
    const p = loopCurve.getPointAt(i / 210), t = loopCurve.getTangentAt(i / 210);
    greens.push([p.x - t.z * 17 * k, p.z + t.x * 17 * k, rand(0.45, 0.8), Math.floor(i / 21) % 2 ? 2 : i % 2]);
  }
  scene.add(instances(new THREE.IcosahedronGeometry(7, 1), shiny('#fff', { flatShading: true, roughness: 0.9 }), greens.length, (o, i, m) => {
    const [x, z, k, c = i % 2] = greens[i];
    o.position.set(x, 4 + k * 4, z); o.scale.setScalar(k);
    m.setColorAt(i, leaves[c]);
  }));

  // 建物は霧に溶ける先まで敷き詰める。副都心ほど高い
  const near = (list, x, z) => { let d = Infinity; for (const q of list) d = Math.min(d, (q.x - x) ** 2 + (q.z - z) ** 2); return Math.sqrt(d); };
  const rail = loopCurve.getSpacedPoints(240), wet = river.getSpacedPoints(160), groups = [[], [], [], [], []];
  for (let bx = -26; bx < 26; bx++) for (let bz = -30; bz < 16; bz++) for (let k = 0; k < 9; k++) {
    if (Math.random() < 0.05) continue;
    const x = (bx + 0.5) * BLOCK + (k % 3 - 1) * 30 + rand(-1.5, 1.5), z = (bz + 0.5) * BLOCK + (Math.floor(k / 3) - 1) * 30 + rand(-1.5, 1.5);
    if (Math.hypot(x, z) > 2350 || (inBay(x, z) && !isle(x, z, 22))) continue; // 霧の先は省く
    if (Math.abs(x) < 460 && Math.abs(z) < 420 && near(rail, x, z) < 33) continue;
    if (near(wet, x, z) < 44 || paths.some(p => near(p, x, z) < 22) || PARKS.some(([px, pz, q]) => Math.hypot(x - px, z - pz) < q + 14) || Math.hypot(x - 40, z - 180) < 28) continue;
    const hub = Math.exp(-((near(HUBS, x, z) / 95) ** 2)), sub = Math.hypot(x, z) > 700 && Math.sin(bx * 1.7) * Math.cos(bz * 2.3) > 0.82 ? 1.6 : 0;
    groups[clamp(Math.floor(Math.random() ** 2 * 2.4 + hub * 2.7 + sub), 0, 4)].push([x, z]);
  }
  const quiet = wall.clone(); // 札と路線が主役なので、街は少し沈ませる
  quiet.emissiveIntensity = 0.6;
  const night = new THREE.Color('#23285a'), tops = [];
  [11, 19, 32, 52, 78].forEach((h, k) => scene.add(instances(tower(23, h, 23, Math.round(h / 7)), quiet, groups[k].length, (o, i, m) => {
    const [x, z] = groups[k][i], y = rand(0.8, 1.2), w = rand(0.75, 1);
    o.position.set(x, 0, z);
    o.scale.set(w, y, rand(0.75, 1));
    m.setColorAt(i, pick(TINT).clone().lerp(night, 0.5));
    if (k > 1) tops.push([x, h * y, z, k, w]);
  })));
  // 高い建物の屋上: 段になった塔屋、赤い灯、色のついた縁取り
  scene.add(instances(new THREE.BoxGeometry(12, 7, 12), shiny('#4a3a66'), tops.length, (o, i) => o.position.set(tops[i][0], tops[i][1] + 3.5, tops[i][2])));
  const spires = tops.filter(t => t[3] > 2), beacon = glow('#ff2a4c', 1.6);
  scene.add(instances(new THREE.SphereGeometry(1.8, 8, 6), beacon, spires.length, (o, i) => o.position.set(spires[i][0], spires[i][1] + 9, spires[i][2])));
  [PINK, VIOLET, '#ff8a5c'].forEach((c, k) => {
    const list = tops.filter((_, i) => i % 9 === k);
    scene.add(instances(new THREE.BoxGeometry(24, 1.4, 24), glow(c, 1.1), list.length, (o, i) => { o.position.set(list[i][0], list[i][1] - 3, list[i][2]); o.scale.set(list[i][4] * 1.02, 1, 1.02); }));
  });
  // 繁華街から立ちのぼる灯り
  const haze = paint(128, 128, g => { const k = g.createRadialGradient(64, 64, 0, 64, 64, 64); k.addColorStop(0, '#ffffffa0'); k.addColorStop(0.5, '#ffffff30'); k.addColorStop(1, '#fff0'); g.fillStyle = k; g.fillRect(0, 0, 128, 128); });
  const mists = HUBS.map((p, i) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(330, 330).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: haze, color: [PINK, '#ff5a7a', VIOLET, '#ff9a5c', PINK, VIOLET][i], transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.4 }));
    m.position.set(p.x, 22, p.z);
    scene.add(m);
    return m;
  });

  // 湾をまたぐ吊り橋と、埋立地の観覧車
  const from = V(318, 14, 452), to = V(560, 14, 520), span = from.distanceTo(to), bridge = new THREE.Group(), cable = glow('#ffd0e0', 1.2);
  bridge.position.copy(from).lerp(to, 0.5);
  bridge.rotation.y = -Math.atan2(to.z - from.z, to.x - from.x);
  bridge.add(block(span, 2, 11, 0.5, shiny('#d9cfe6'), 0, 0, 0));
  for (const e of [-1, 1]) for (const z of [-5, 5]) bridge.add(block(3, 62, 2.4, 0.5, shiny('#efe6f5', { emissive: '#ff9cc0', emissiveIntensity: 0.35 }), e * span * 0.27, 17, z));
  bridge.add(instances(new THREE.SphereGeometry(0.9, 6, 5), cable, 122, (o, i) => {
    const u = (i >> 1) / 60 * 2 - 1, q = Math.abs(u) / 0.54; // 塔の間は垂れ、外側は橋桁へ下りる
    o.position.set(u * span / 2, q < 1 ? 8 + 38 * q * q : 46 - 42 * (q - 1) / (1 / 0.54 - 1), i % 2 ? 5 : -5);
  }));
  scene.add(bridge);
  const wheel = new THREE.Group();
  wheel.add(new THREE.Mesh(new THREE.TorusGeometry(34, 1.1, 8, 60), glow(PINK, 1.4)), new THREE.Mesh(new THREE.TorusGeometry(22, 0.6, 8, 48), glow(VIOLET, 1.4)));
  for (let i = 0; i < 8; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(68, 0.6, 0.6), glow('#ffb0cc', 0.9)); m.rotation.z = i * Math.PI / 8; wheel.add(m); }
  wheel.position.set(610, 46, 575);
  wheel.rotation.x = -0.8;
  scene.add(wheel);

  // 目印の塔
  const red = glow('#ff6a3c', 1.1); red.wireframe = true;
  [[18, 9, 45], [9, 4, 45], [4, 0.6, 50]].reduce((y, [a, b, h]) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(b, a, h, 4, 5, true), red);
    m.position.set(40, y + h / 2, 180);
    scene.add(m);
    return y + h;
  }, 0);

  scene.add(new THREE.Mesh(new THREE.TubeGeometry(loopCurve, 400, 6.5, 8, true), glow(LIME, 0.95)));
  ribbon(loopCurve, 10, 22, shiny('#d9d2e6', { roughness: 0.7 }), 300); // 高架の床
  const blank = new THREE.Color('#f4f6ee');
  const stops = instances(new THREE.CylinderGeometry(8.5, 8.5, 5, 28), new THREE.MeshBasicMaterial(), STOPS, (o, i, m) => { o.position.copy(loopCurve.getPointAt(stopAt(i))).setY(31); m.setColorAt(i, blank); });
  scene.add(stops);
  // 走る列車
  const white = shiny('#eef1f6', { metalness: 0.3 });
  const cars = Array.from({ length: CARS }, (_, i) => {
    const g = new THREE.Group();
    g.add(block(9, 9, 25, 2, white, 0, 0, 0), block(9.3, 2, 25.2, 0.6, body, 0, -2, 0), block(9.25, 2.6, 22, 0.4, glow('#ffd9b0', 1), 0, 1.2, 0));
    if (!i) g.add(block(7, 3, 1, 0.5, glow('#fff1cf', 2.4), 0, 0, 12.8));
    scene.add(g);
    return g;
  });

  const labels = new Map(), color = new THREE.Color(), mid = V(0, 0, -20);
  let latest = null;
  const paintStop = (i, c) => { stops.setColorAt(i, c); stops.instanceColor.needsUpdate = true; };
  const remove = (l, i) => { scene.remove(l.sprite, l.stem); l.sprite.material.map.dispose(); l.sprite.material.dispose(); l.stem.geometry.dispose(); paintStop(i, blank); };
  const stemMat = new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7, depthTest: false });
  return {
    scene,
    clear() { labels.forEach(remove); labels.clear(); latest = null; },
    add(name, player, i, now) {
      if (labels.has(i)) remove(labels.get(i), i);
      const map = paint(640, 300, (g, w, h) => {
        g.fillStyle = '#fbfcf8'; g.fillRect(0, 0, w, h);
        fit(g, name, w / 2, 98, w - 50, 132, '#16211c');
        g.fillStyle = player.color; g.fillRect(0, 196, w, 104);
        fit(g, player.name, w / 2, 250, w - 60, 66, '#fff');
      });
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthTest: false, fog: false, color: '#ececec' }));
      const p = loopCurve.getPointAt(stopAt(i)), way = p.clone().sub(mid).setY(0).normalize().multiplyScalar(i % 2 ? -1 : 1).multiply(V(88, 0, 50));
      sprite.position.copy(p).add(way).setY(60);
      sprite.renderOrder = 2;
      const stem = new THREE.Line(new THREE.BufferGeometry().setFromPoints([p.setY(33), sprite.position]), stemMat);
      scene.add(sprite, stem);
      paintStop(i, color.set(player.color));
      latest = { sprite, stem, t: now };
      labels.set(i, latest);
    },
    // uは俯瞰に入ってからの秒数。列車のそばから一気に上空へ抜ける
    view(camera, u, dist, now, room) {
      const beat = still.matches ? 0.5 : 0.5 + 0.5 * Math.cos(dist / D * Math.PI * 2);
      if (!still.matches) { drive(now); ripple.offset.set(now * 0.012, now * 0.006); wheel.rotation.z = now * 0.2; }
      mists.forEach((m, i) => { m.material.opacity = 0.3 + 0.2 * (i % 2 ? beat : 1 - beat); });
      beacon.color.set('#ff2a4c').multiplyScalar(0.6 + 1.6 * beat);
      const f = dist / 1680; // 一周の長さに合わせた目安
      cars.forEach((g, i) => { const q = mod(f - i * 0.0137, 1); g.position.copy(loopCurve.getPointAt(q)).setY(36); g.lookAt(g.position.clone().add(loopCurve.getTangentAt(q))); });
      const e = still.matches ? 1 : 1 - (1 - clamp(u / 1.1)) ** 4, half = Math.tan(24 * Math.PI / 180), tall = camera.aspect < 1;
      const d = Math.max(410 / half, 345 / (half * camera.aspect)) * room, a = Math.sin(now * 0.25) * 0.12;
      const near = cars[0].position;
      camera.position.copy(near).add(V(0, 70, 90)).lerp(mid.clone().add(V(Math.sin(a) * d * 0.5, d * 0.86, Math.cos(a) * d * 0.5)), e);
      camera.lookAt(near.clone().lerp(mid, e));
      camera.fov = 48;
      scene.fog.near = d * 1.05; scene.fog.far = d * 2.3;
      for (const l of labels.values()) {
        const size = Math.min(tall ? 150 : 116, camera.position.distanceTo(l.sprite.position) * 0.14);
        const k = size * Math.max(0.001, spring((now - l.t) * 1.1)) * (l === latest ? 1.25 : 1);
        l.sprite.scale.set(k, k * 0.47, 1);
      }
    },
  };
}

// ---- 紙吹雪 ----
function buildBits(scene) {
  const N = 420, bits = Array.from({ length: N }, () => ({ life: 0 }));
  const m = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.5, 0.5), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), N);
  m.frustumCulled = false;
  bits.forEach((_, i) => m.setColorAt(i, new THREE.Color(1, 1, 1)));
  scene.add(m);
  const o = new THREE.Object3D(), c = new THREE.Color();
  let next = 0;
  return {
    burst(p, colors, count, { speed = 10, size = 0.8, life = 1.8, push = V() } = {}) {
      for (let i = 0; i < count; i++, next = (next + 1) % N) {
        bits[next] = { p: p.clone(), v: V(rand(-1, 1), rand(0.1, 1.6), rand(-1, 1)).multiplyScalar(speed).add(push), life: life * rand(0.5, 1), size: size * rand(0.5, 1.2), spin: rand(3, 10) };
        m.setColorAt(next, c.set(colors[i % colors.length]).multiplyScalar(1.15));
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

// ---- 尾灯の残光 ----
function buildRainbow(scene) {
  const map = paint(256, 128, (g, w, h) => {
    [AMBER, '#ff8a5c', '#ff4b4b', PINK, VIOLET, CYAN].forEach((c, i) => { g.fillStyle = c; g.fillRect(0, i * h / 6 + 4, w, h / 6 - 9); });
    const k = g.createLinearGradient(0, 0, w, 0);
    k.addColorStop(0, '#000'); k.addColorStop(0.45, '#000c'); k.addColorStop(1, '#0000');
    g.globalCompositeOperation = 'destination-in'; g.fillStyle = k; g.fillRect(0, 0, w, h); g.globalCompositeOperation = 'source-over';
  });
  const material = new THREE.MeshBasicMaterial({ map, transparent: true, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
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
      const u = i / N, half = (row ? -1 : 1) * (1.2 - u * 0.25), wave = Math.sin(u * 7 - now * 11) * u * 0.55;
      p.setXYZ(row * (N + 1) + i, flat ? half : 0, DECK + 2.9 + wave + (flat ? 0 : half), -(tail - u * length));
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
  scene.environmentIntensity = 0.85;
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 4000);
  const HAZE = new THREE.Color('#4a2a62'), ALARM = new THREE.Color('#c0102e');
  scene.fog = new THREE.Fog(HAZE.clone(), 130, 600);

  const sky = new THREE.Mesh(new THREE.SphereGeometry(2500, 32, 24), new THREE.MeshBasicMaterial({
    side: THREE.BackSide, fog: false, depthWrite: false,
    map: paint(4, 512, (g, w, h) => {
      const k = g.createLinearGradient(0, 0, 0, h);
      [[0, '#0c0a28'], [0.25, '#221648'], [0.4, '#54296e'], [0.48, '#c04f86'], [0.51, '#86406f'], [0.54, '#4a2a62'], [1, '#4a2a62']].forEach(s => k.addColorStop(...s));
      g.fillStyle = k; g.fillRect(0, 0, w, h);
    }),
  }));
  scene.add(sky);
  const moon = new THREE.Sprite(new THREE.SpriteMaterial({ fog: false, transparent: true, depthWrite: false, map: paint(512, 512, g => {
    const k = g.createRadialGradient(256, 256, 90, 256, 256, 256);
    k.addColorStop(0, '#ffdce6b0'); k.addColorStop(0.35, '#ff9cc040'); k.addColorStop(1, '#ff9cc000');
    g.fillStyle = k; g.fillRect(0, 0, 512, 512);
    g.fillStyle = '#fff0e2'; g.beginPath(); g.arc(256, 256, 96, 0, 7); g.fill();
    g.fillStyle = '#f0c9c480'; for (const [x, y, r] of [[226, 230, 22], [290, 262, 30], [240, 300, 16], [282, 206, 12]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
  }) }));
  moon.scale.setScalar(620);
  const stars = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: 700 }, () => {
    const a = rand(0, 7), e = rand(0.12, 1.4); return [Math.cos(a) * Math.cos(e) * 2000, Math.sin(e) * 2000, Math.sin(a) * Math.cos(e) * 2000];
  }).flat(), 3)), new THREE.PointsMaterial({ color: '#dcd6ff', size: 2.2, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.8 }));
  scene.add(stars, moon);
  const hemi = new THREE.HemisphereLight('#94a0ff', '#9a4a74', 1.5);
  const sun = new THREE.DirectionalLight('#d3daff', 2.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -65, right: 65, top: 55, bottom: -55, near: 1, far: 260 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.06;
  const rim = new THREE.DirectionalLight('#ff6f98', 1.2); // ネオンの照り返し
  rim.position.set(60, 14, 40);
  scene.add(hemi, sun, sun.target, rim, rim.target);

  const first_ = buildTile();
  const tiles = Array.from({ length: TILES }, (_, i) => {
    if (!i) return first_;
    const tile = first_.tile.clone(); // 形状と素材は共有される
    return { tile };
  });
  tiles.forEach(t => scene.add(t.tile));
  const train = buildTrain(scene);
  const loop = buildLoop(scene.environment, first_, train.body);
  const bits = buildBits(scene);
  const rainbow = buildRainbow(scene);

  // ---- 拍のゲート ----
  const word = (s, color, w = 1024) => decal(paint(w, 320, (g, w, h) => neon(g, s, w / 2, h / 2, w - 90, 200, color)));
  const panPaint = [glow('#ffe9d2', 0.85), glow('#ffe9d2', 0.85)];
  const panLabel = [word('パン', PINK), word('パン', '#ff7a5c')];
  const arrowShape = new THREE.Shape();
  [[0, 1], [1.5, -0.3], [1.5, -1.1], [0, 0.2], [-1.5, -1.1], [-1.5, -0.3]].forEach(([x, y], i) => i ? arrowShape.lineTo(x, y) : arrowShape.moveTo(x, y));
  const arrowGeo = new THREE.ShapeGeometry(arrowShape).rotateX(-Math.PI / 2);
  const labelGeo = new THREE.PlaneGeometry(10.6, 3.3);
  let teams = [];
  function setTeams(players) {
    teams.forEach(t => { t.label.map.dispose(); t.label.dispose(); t.paint.dispose(); t.glow.dispose(); });
    teams = players.map(p => ({ ...p, label: word(p.name, p.color), paint: glow(p.color, 1.6), glow: glow(p.color, 1.25) }));
    gates.forEach(g => { g.k = null; });
  }
  const gates = Array.from({ length: 16 }, () => {
    const g = new THREE.Group(), arch = new THREE.Group();
    const parts = [
      ...[-3.6, 3.6].map(x => block(0.24, 8.4, 0.24, 0.05, panPaint[0], x, 4.2, 0)),
      block(7.44, 0.24, 0.24, 0.05, panPaint[0], 0, 8.4, 0),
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
  let alarm = 0, haltAt = 0, happyAt = -9, voice = 0, lost = null, out = false, combo = 0, trail = 0, lift = 0;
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
        if (gate.g.visible && mode === 'run') bits.burst(at(k * D, 0, 9), step === 2 ? [teamAt(Math.floor(k / 4)).color, '#ffffff'] : [PINK, '#ffe9d2', AMBER], 12, { speed: 9, size: 0.7, life: 1, push: V(0, 2, -speed * 0.6) });
      }
      const age = now - (gate.hit ?? -9), kick = age < 3 ? Math.exp(-age * 5) * Math.cos(age * 17) : 0;
      gate.arch.scale.set(1 + kick * 0.22, 1 - kick * 0.2, 1 + kick * 0.5);
      const ahead = clamp(1 - Math.abs(k - kNow) / 2.5);
      gate.label.scale.setScalar(0.82 + ahead * 0.28 + kick * 0.45 + pulse * 0.04);
      gate.label.position.y = 10.5 + kick * 1.6;
      gate.label.rotation.z = kick * 0.1;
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
    orbit: u => { const a = 1.9 - u * 0.2; return [at(dist - 8).add(V(Math.sin(a) * 30, 12 - u, -Math.cos(a) * 30)), at(dist - 9, 0, 3), 48]; },
    map: u => [at(dist - 58 + u * 7, 50, 74 - u * 5), at(dist + 34, -6, 0), 52],
    hero: u => [at(dist + 15 + u, 10.5 - u, 1.5), at(dist - 5, 0, 4), 50],
    loser: u => [at(dist + 11.5 + Math.cos(u * 0.7) * 1.5, 3 + Math.sin(u * 0.7) * 5, 3.6), at(dist - 2, 0, 1.9), 52],
  };
  // 真横の画を軸に、運転席や車輪へ飛び込んではまた戻る
  // 'loop'は一周の俯瞰。3人ごとに、答えて次の人へ移るまでの4拍で見せる
  const PAN = ['line', 'cab', 'line', 'wheel', 'line', 'pass'], ANSWER = ['zoom', 'chase', 'hero', 'line', 'orbit', 'map', 'face'];
  const TOUR = ['line', 'loop', 'hero', 'cab', 'orbit', 'wheel', 'face', 'map'];
  let shot = { name: 'line', t: performance.now() / 1000, s: 0 }, before = null, blend = 1;
  let blinkAt = -9;
  function cut(name, now, duration) {
    if (still.matches && name !== 'loop') { name = mode === 'verdict' ? 'loser' : 'line'; duration = 0.01; }
    if (name === shot.name) return;
    before = name === 'loop' || shot.name === 'loop' ? null : shot; // 別の街との行き来はつながず、暗転で切り替える
    if (!before) blinkAt = now;
    shot = { name, t: now, s: dist };
    blend = duration;
  }
  function moveCamera(now, pulse) {
    const over = shot.name === 'loop', panel = mode !== 'run';
    view.scene = over ? loop.scene : scene;
    renderer.toneMappingExposure = still.matches ? 1 : smooth(clamp((now - blinkAt) / 0.3));
    lift += ((over ? (panel ? 0.08 : 0.03) : mode === 'idle' ? 0.17 : mode === 'verdict' ? 0.06 : 0) - lift) * (over ? 1 : 0.08);
    if (over) loop.view(camera, now - shot.t, dist, now, panel ? 1.65 : 1.24);
    else follow(now, pulse);
    // 画面下の入力欄や敗者の帯に隠れないよう、列車を上へずらす
    camera.setViewOffset(innerWidth, innerHeight, 0, innerHeight * lift, innerWidth, innerHeight);
  }
  function follow(now, pulse) {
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
  }

  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
  const view = new RenderPass(scene, camera);
  composer.addPass(view);
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.36, 0.6, 0.98));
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
    if (pace > 0.025 && ratio > 0.8 && now - tuned > 2) { // 遅いPCでは画質を下げて動きを優先
      ratio = Math.max(0.8, ratio * 0.8); tuned = now; pace = 1 / 60;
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
      cut(b < -2.2 ? 'loop' : b < -1.2 ? 'face' : b < 0 ? 'line' : half > 0 && mod(half + 1, 6) < 2 ? 'loop' : half % 2 ? ANSWER[mod(n, ANSWER.length)] : PAN[mod(n, PAN.length)], now, b < 0 ? beat * 1.2 : beat * 0.8);
    } else if (mode === 'idle') {
      speed += (17 - speed) * dt;
      dist += speed * dt;
      if (dist > TILE * 50) { dist -= TILE * 50; prevDist -= TILE * 50; } // 桁が大きくなると位置が震えるため戻す
      cut(TOUR[Math.floor(now / 5) % TOUR.length], now, 1.3);
    } else {
      speed *= Math.exp(-dt * 2.4);
      dist += speed * dt;
      cut(!out ? 'zoom' : now - haltAt > 4 && mod(now - haltAt - 4, 12) < 6 ? 'loop' : 'loser', now, 0.6); // 決着後は、答えた駅も振り返る
    }
    if (mode === 'run' && dt) speed = clamp((dist - prevDist) / dt, 0, 60);
    const moved = dist - prevDist;
    prevDist = dist;

    const phase = b ?? dist / D;
    const pulse = mode === 'verdict' ? 0 : Math.exp(-mod(phase, 1) * 5) * (mode === 'run' ? 1 : 0.45);
    const step = mod(Math.floor(phase), 4), whole = Math.floor(phase);
    if (mode === 'run' && whole !== lastBeat && b >= 0) {
      lastBeat = whole;
      if (step < 2) for (const x of [-1, 1]) bits.burst(at(dist - 6, x * 2, 0.8), [AMBER, '#fff1d0'], 7, { speed: 5, size: 0.35, life: 0.6, push: V(0, 0, -speed * 0.7) });
    }

    const base = Math.floor(dist / TILE);
    for (let t = base - 1; t < base - 1 + TILES; t++) {
      tiles[mod(t, TILES)].tile.position.z = -t * TILE;
    }
    const flicker = still.matches ? 1 : 0.82 + pulse * 0.75; // ネオンが拍に合わせて脈打つ
    neonPaints.forEach(m => m.color.copy(m.userData.base).multiplyScalar(flicker));

    const since = now - haltAt, joy = now - happyAt;
    // 番が変わると、列車がその人の色に染まる
    const cycle = Math.floor(dist / TURN);
    const team = mode === 'verdict' && lost ? lost : teamAt(cycle);
    const paintColor = mode === 'idle' ? LIME : team.color;
    if (turnKey !== paintColor) { turnKey = paintColor; turnAt = now; }
    train.body.color.lerp(tint.set(paintColor), 1 - Math.exp(-dt * 9));
    for (const c of [train.body.emissive, train.dots.color]) c.copy(train.body.color);
    train.face(mode === 'verdict' ? (out ? 'out' : 'doubt') : joy < 1.2 ? 'happy' : mode === 'idle' ? 'smile' : voice > 0.15 ? 'sing' : mod(now, 3.4) < 0.14 ? 'smile' : 'open');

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
      const squash = lag * 0.045 + pop * 0.08 + (shell.userData.squash || 0);
      shell.position.y = 1.3 + y;
      shell.rotation.z = roll;
      shell.scale.set(1 + squash * 0.7, 1 - squash, 1 + squash * 0.12);
    });
    train.wheels.forEach(w => w.rotateX(-moved / 0.45));
    trail += ((mode === 'verdict' ? 0 : mode === 'idle' ? 16 : Math.min(48, 14 + combo * 4)) - trail) * Math.min(1, dt * 4);
    rainbow(dist - CARS * PITCH + 0.6, trail, now);
    tally.visible = combo > 0 && mode !== 'idle';
    const bump = 1 + (joy < 2 ? Math.exp(-joy * 5) * Math.cos(joy * 16) * 0.6 : 0) + pulse * 0.05;
    tally.scale.set(6 * bump, 2.4 * bump, 1);
    tally.position.copy(at(dist - PITCH * 2, 0, 7.2));

    alarm = mode === 'verdict' && out ? 1 : Math.max(0, alarm - dt * 3);
    if (alarm && mode !== 'verdict') alarm = 0;
    const flash = alarm * (still.matches ? 0.6 : 0.7 + 0.2 * Math.sin(now * 5));
    scene.fog.color.copy(HAZE).lerp(ALARM, flash);
    sky.material.color.setRGB(1 + flash * 2.4, 1 - flash * 0.6, 1 - flash * 0.6);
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
    stars.position.copy(camera.position);
    moon.position.copy(camera.position).add(V(-1500, 760, -1100));
    rim.target.position.copy(sun.target.position);
    rim.position.copy(sun.target.position).add(V(60, 16, 34));
    voice *= Math.exp(-dt * 8);
    composer.render(dt);
  }
  function drop(s) { scene.remove(s.group); s.board.material.map.dispose(); s.board.material.dispose(); }

  const post = shiny('#8a8fb0', { metalness: 0.7 }), platform = shiny('#56547c'), edge = glow(AMBER, 1.3);
  const boardGeo = new THREE.PlaneGeometry(10, 5.2);
  const platformGeo = new THREE.BoxGeometry(4.2, 0.6, 15), edgeGeo = new THREE.BoxGeometry(0.2, 0.08, 14.8), postGeo = new THREE.CapsuleGeometry(0.22, 7, 6, 14);

  for (const world of [loop.scene, scene]) { view.scene = world; camera.position.set(0, 40, 60); camera.updateProjectionMatrix(); composer.render(0); }
  setTeams([{ name: 'きみ', color: '#ff3b4e' }, { name: 'あなた', color: '#2f9dff' }]);
  renderer.setAnimationLoop(render);

  return {
    setTeams,
    clear() { signs.forEach(drop); signs.clear(); loop.clear(); combo = 0; },
    depart(start, startBeat, firstPlayer) {
      from = { t: clock(), d: dist, v: speed };
      t0 = start; beat = startBeat; first = firstPlayer; lost = null; out = false; lastBeat = null;
      S0 = Math.ceil((dist + 3 * D) / TURN) * TURN;
      const lead = (start - from.t) / startBeat;
      if (lead < 2) Object.assign(from, { d: S0 - lead * D, v: D / startBeat }); // すぐ再開するときは、場面の切り替わりで手前まで進める
      gates.forEach(g => { g.k = null; });
      mode = 'run';
    },
    // n番目の番の正解。次に通る場所に駅を建てる。placeは一周の中での決まった位置(なければ順に並べる)
    ok(name, player, n, place = combo) {
      const { color } = player;
      loop.add(name, player, mod(place, STOPS), performance.now() / 1000);
      let slot = (S0 / TURN + n + 1) * 2;
      while (signs.has(slot)) slot++;
      const s = slot * TURN / 2 + 1.5 * D;
      const map = paint(1000, 520, (g, w, h) => {
        g.fillStyle = '#fbfaf4'; g.fillRect(0, 0, w, h);
        fit(g, name, w / 2, 180, w - 90, 210, '#16211c');
        g.fillStyle = LIME; g.fillRect(0, h - 160, w, 84);
        g.fillStyle = color; g.fillRect(w / 2 - 42, h - 160, 84, 84);
      });
      const group = new THREE.Group();
      group.position.copy(at(s, -6.6, 0));
      const board = new THREE.Mesh(boardGeo, decal(map));
      board.material.color.setScalar(0.9);
      board.position.y = 9;
      group.add(board, mesh(platformGeo, platform, 0, 0.7, 0), mesh(edgeGeo, edge, 1.8, 1.04, 0), mesh(postGeo, post, 0, 4, -0.3));
      scene.add(group);
      const now = performance.now() / 1000;
      signs.set(slot, { group, board, s, t: now });
      combo++;
      const total = combo;
      tallyMap.redraw((g, w, h) => neon(g, `${total}駅目`, w / 2, h / 2, w - 60, 140, VIOLET));
      happyAt = now;
      bits.burst(at(dist - 3, 0, 6), [color, AMBER, LIME, '#ffffff'], 50 + Math.min(50, combo * 5), { speed: 12, push: V(0, 3, -speed) });
    },
    halt(player, isOut) {
      mode = 'verdict';
      lost = player;
      out = isOut;
      happyAt = -9;
      haltAt = performance.now() / 1000;
      if (isOut) for (let i = 0; i < CARS; i++)
        bits.burst(at(dist - 4 - i * PITCH, 0, 1), [PINK, '#ff2038', '#ffffff'], 22, { speed: 11, size: 0.9, life: 1.5, push: V(0, 2, -speed * 0.6) });
    },
    idle() { mode = 'idle'; lost = null; out = false; S0 = 0; first = 0; gates.forEach(g => { g.k = null; }); },
    cheer() { for (let i = 0; i < 4; i++) bits.burst(at(dist + 6 - i * 10, 0, 6), ['#ffffff', LIME, AMBER, CYAN, PINK], 100, { speed: 17, life: 4, push: V(0, 4, -17) }); },
    voice(v) { voice = Math.max(voice, clamp(v)); },
  };
}
