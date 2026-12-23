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
const CARS = 4, CAR = 11, PITCH = 11.5, W = 3.1, H = 3.3;
const SURGE = 0.55;        // 拍の瞬間に加速する強さ(0で等速)
const LIME = '#8fe000';
const FACE = '"Zen Kaku Gothic New","Hiragino Sans","Yu Gothic",sans-serif';
const PINK = '#ff2f86', VIOLET = '#9a5cff', AMBER = '#ffb347', CYAN = '#38d6ff', ROSE = '#ff6fae';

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
function heartGeo(r, depth) {
  const s = new THREE.Shape();
  s.moveTo(0, -r).bezierCurveTo(-r * 1.5, -r * 0.1, -r * 1.05, r, -r * 0.45, r * 0.9).bezierCurveTo(-r * 0.15, r * 0.85, 0, r * 0.6, 0, r * 0.45)
    .bezierCurveTo(0, r * 0.6, r * 0.15, r * 0.85, r * 0.45, r * 0.9).bezierCurveTo(r * 1.05, r, r * 1.5, -r * 0.1, 0, -r);
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }).center();
}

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
    if (s) document.fonts.load(`900 20px "Zen Kaku Gothic New"`, s).then(() => { if (t.latest === fn) run(); }, () => {});
  };
  t.redraw(draw, words);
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
const decal = map => new THREE.MeshBasicMaterial({ map, transparent: true, alphaTest: 0.02, side: THREE.DoubleSide });

// ---- 映り込み用のスタジオ照明 ----
function studio(renderer) {
  const s = new THREE.Scene();
  s.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.MeshBasicMaterial({
    side: THREE.BackSide,
    map: paint(4, 256, (g, w, h) => {
      const k = g.createLinearGradient(0, 0, 0, h);
      [[0, '#0b0a26'], [0.36, '#2a1758'], [0.48, '#a03a86'], [0.52, '#3a1c50'], [1, '#07060f']].forEach(c => k.addColorStop(...c));
      g.fillStyle = k; g.fillRect(0, 0, w, h);
    }),
  })));
  for (const [x, y, z, w, h, p] of [[-18, 26, 8, 14, 4, 9], [24, 12, -14, 3, 16, 9], [28, 9, 12, 14, 2, 9], [-26, 8, -14, 3, 14, 8], [6, 9, -30, 12, 2, 7]]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), glow({ '-18': '#c9d2ff', 24: PINK, 28: '#ffd2a0', '-26': VIOLET, 6: CYAN }[x], p));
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
  }, s);
  const m = new THREE.MeshBasicMaterial({ map, color: new THREE.Color(1.35, 1.35, 1.35) });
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
  const wet = shiny('#1a1833', { roughness: 0.38, metalness: 0.35 });
  strip(-900, 900, 0, wet);
  // 川面に街の灯りが縦に伸びて映る
  const water = paint(256, 1024, (g, w, h) => {
    g.fillStyle = '#0a0c26'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      const y = rand(0, h), x = rand(0, w * 0.4), l = rand(60, 200), k = g.createLinearGradient(x, 0, x + l, 0);
      const c = pick([PINK, VIOLET, AMBER, CYAN, ROSE, '#ffe2b0']);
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
  tile.add(instances(new THREE.BoxGeometry(34, 0.6, 34), shiny('#2b2947'), pads.length, (o, i) => o.position.set(pads[i][0], 0.1, pads[i][1])));

  // 窓明かり。壁の絵と光る絵を分け、壁だけを建物ごとの色に染める
  const lights = Array.from({ length: 32 }, () => (Math.random() < 0.42 ? pick(['#ffd28a', '#ffbe6b', '#ffe9c4', '#ff9ccb', '#c9a4ff']) : null));
  const facade = lit => paint(256, 512, (g, w, h) => {
    g.fillStyle = lit ? '#000' : '#fff'; g.fillRect(0, 0, w, h);
    lights.forEach((c, i) => {
      const x = (i % 4) * 64 + 13, y = (i >> 2) * 64 + 12;
      g.fillStyle = lit ? c ?? '#000' : '#20223f'; g.fillRect(x, y, 38, 40);
      if (lit && c) { g.fillStyle = '#0005'; g.fillRect(x + 18, y, 2, 40); g.fillRect(x, y + (i % 3) * 9, 38, 3); }
      if (!lit) { g.fillStyle = '#c9cbe0'; g.fillRect(x - 3, y + 42, 44, 4); }
    });
  });
  const map = facade(false), lit = facade(true);
  for (const t of [map, lit]) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  const wall = shiny('#fff', { map, emissive: '#fff', emissiveMap: lit, emissiveIntensity: 1.05, roughness: 0.55 });
  const TINT = ['#4b4a7d', '#5d4878', '#3e4a78', '#6b4a6e', '#38406b', '#574f86'].map(c => new THREE.Color(c));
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

  // 線路ぎわのホテル。縁取りのネオン管と袖看板、屋上の看板、お城もある
  const COLORS = [PINK, VIOLET, AMBER, CYAN, ROSE];
  const tubes = COLORS.map(() => []), hotels = [], keeps = [], cones = [], hearts = [];
  const TALL = ['HOTEL', 'ホテル', 'ご休憩', '空室', 'バー', 'スナック', '深夜営業', 'サウナ'], WIDE = ['HOTEL 夜汽車', 'ご休憩・ご宿泊', 'HOTEL Luna', '空室あり', 'BAR 終電'];
  const tallSpots = TALL.map(() => []), wideSpots = WIDE.map(() => []);
  const n = TILE / 14;
  for (let i = 0; i < n; i++) for (const row of [0, 1]) {
    const x = row ? -30.5 : -16.5, z = -(i + 0.5) * 14 + (row ? 4 : 0), c = (i * 2 + row * 3) % 5, castle = (i + row * 3) % 6 === 2;
    const h = castle ? 9 : (row ? 17 : 9) + (i * 7 % 5) * (row ? 2.4 : 1.5), w = 10.5, edge = tubes[c];
    hotels.push([x, z, h, c]);
    const fx = x + w / 2 + 0.08; // 線路側の壁
    for (const k of [-1, 1]) edge.push([fx, h / 2, z + k * w / 2, 0.16, h, 0.16]);
    edge.push([fx, h, z, 0.16, 0.16, w], [x, h, z + w / 2 + 0.08, w, 0.16, 0.16]);
    if (i % 2) for (let y = 3.4; y < h - 1; y += 3.4) edge.push([fx, y, z, 0.1, 0.1, w - 0.6]);
    tallSpots[(i * 3 + row) % TALL.length].push([fx + 1.1, Math.max(5, h * 0.62), z + w / 2 - 0.8]);
    if (castle) {
      for (const [dx, dz, up] of [[4.4, -4.4, 5], [4.4, 4.4, 5], [0, 0, 9]]) { keeps.push([x + dx, h - 1 + up / 2, z + dz, up + 2]); cones.push([x + dx, h + up + 1.8, z + dz]); edge.push([x + dx + 1.75, h + up - 0.2, z + dz, 0.14, 0.2, 3.2]); }
    } else if ((i + row) % 3 === 0) hearts.push([x + 2, h + 2.9, z]);
    else wideSpots[(i + row * 2) % WIDE.length].push([fx - 1, h + 1.7, z]);
    lamps.push([x + 9.2, z + 7, c]);
  }
  tile.add(instances(tower(10.5, 1, 10.5, 4), wall, hotels.length, (o, i, m) => {
    o.position.set(hotels[i][0], 0, hotels[i][1]); o.scale.y = hotels[i][2];
    m.setColorAt(i, new THREE.Color(COLORS[hotels[i][3]]).lerp(new THREE.Color('#2b2850'), 0.72));
  }, true));
  const stone = shiny('#a98cc4', { emissive: '#6a2a78', emissiveIntensity: 0.55 });
  tile.add(instances(new THREE.CylinderGeometry(1.7, 1.7, 1, 12), stone, keeps.length, (o, i) => { o.position.set(...keeps[i].slice(0, 3)); o.scale.y = keeps[i][3]; }));
  tile.add(instances(new THREE.ConeGeometry(2.3, 3.6, 12), shiny('#c22a72', { emissive: '#8a1450', emissiveIntensity: 0.6 }), cones.length, (o, i) => o.position.set(...cones[i])));
  const unit = new THREE.BoxGeometry(1, 1, 1);
  tubes.forEach((list, c) => tile.add(instances(unit, tube(COLORS[c]), list.length, (o, i) => { o.position.set(...list[i].slice(0, 3)); o.scale.set(...list[i].slice(3)); })));
  tile.add(instances(heartGeo(2.1, 0.35).rotateY(Math.PI / 2), tube(PINK), hearts.length, (o, i) => o.position.set(...hearts[i])));
  const board = shiny('#14102a');
  TALL.forEach((s, k) => { // 進行方向から読める袖看板(両面)
    const m = signPaint(s, COLORS[k % 5], true), front = [0, 1, 2, 3, 4, 5].map(f => (f > 3 ? m : board));
    tile.add(instances(new THREE.BoxGeometry(1.7, 8.2, 0.35), front, tallSpots[k].length, (o, i) => o.position.set(...tallSpots[k][i])));
  });
  WIDE.forEach((s, k) => {
    const m = signPaint(s, COLORS[(k + 1) % 5]);
    tile.add(instances(new THREE.BoxGeometry(0.4, 2.9, 9.8), [m, board, board, board, board, board], wideSpots[k].length, (o, i) => o.position.set(...wideSpots[k][i])));
  });
  // 川向こうの大看板
  const far = Array.from({ length: 8 }, (_, i) => [60.5, 11 + (i % 3) * 5, -(i + 0.5) * 42]);
  far.forEach(([x, y, z], i) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(17, 5), signPaint(WIDE[i % WIDE.length], COLORS[i % 5]));
    m.position.set(x, y, z); m.rotation.y = -Math.PI / 2;
    tile.add(m);
  });

  // 路面ににじむ灯りと街灯
  const pool = paint(128, 128, (g) => { const k = g.createRadialGradient(64, 64, 0, 64, 64, 64); k.addColorStop(0, '#ffffffb0'); k.addColorStop(0.5, '#ffffff38'); k.addColorStop(1, '#fff0'); g.fillStyle = k; g.fillRect(0, 0, 128, 128); });
  const spill = instances(new THREE.PlaneGeometry(17, 17).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: pool, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55 }), lamps.length, (o, i, m) => {
    o.position.set(lamps[i][0], 0.45, lamps[i][1]);
    m.setColorAt(i, new THREE.Color(COLORS[lamps[i][2]]));
  });
  tile.add(spill);
  const posts = Array.from({ length: TILE / 21 }, (_, i) => -(i + 0.2) * 21);
  tile.add(instances(new THREE.CylinderGeometry(0.09, 0.12, 5, 8), shiny('#3a3860'), posts.length, (o, i) => o.position.set(37.2, 2.5, posts[i])));
  tile.add(instances(new THREE.SphereGeometry(0.36, 12, 8), glow('#ffd9a0', 2), posts.length, (o, i) => o.position.set(37.2, 5.1, posts[i])));

  // 高架と線路
  const line = [-1, 1], concrete = shiny('#6c6a92', { roughness: 0.6 }), dark = shiny('#34335a', { metalness: 0.4 });
  tile.add(block(7.2, 1.2, TILE, 0.06, shiny('#4a4970', { roughness: 0.6 }), 0, DECK - 0.6, -TILE / 2));
  for (const x of line) {
    tile.add(block(0.28, 1.05, TILE, 0.04, concrete, x * 3.6, DECK + 0.1, -TILE / 2));
    tile.add(block(0.12, 0.12, TILE, 0.03, tube(LIME), x * 3.78, DECK + 0.42, -TILE / 2));
    tile.add(block(0.2, 0.26, TILE, 0.04, shiny('#dfe6ff', { metalness: 1, roughness: 0.18 }), x * 0.95, DECK + 0.34, -TILE / 2));
  }
  tile.add(instances(new THREE.BoxGeometry(2.4, DECK, 1.8), concrete, TILE / 21, (o, i) => o.position.set(0, DECK / 2 - 0.6, -(i + 0.25) * 21), true));
  tile.add(instances(new THREE.BoxGeometry(2.9, 0.22, 0.6), shiny('#8d87a6', { roughness: 0.7 }), TILE / 1.5, (o, i) => o.position.set(0, DECK + 0.1, -(i + 0.5) * 1.5)));
  const masts = TILE / 42;
  tile.add(instances(new THREE.BoxGeometry(0.22, 7.6, 0.22), dark, masts * 2, (o, i) => o.position.set(line[i % 2] * 3.3, DECK + 3.8, -((i >> 1) + 0.25) * 42)));
  tile.add(instances(new THREE.BoxGeometry(6.8, 0.22, 0.22), dark, masts, (o, i) => o.position.set(0, DECK + 7.5, -(i + 0.25) * 42)));
  tile.add(block(0.045, 0.045, TILE, 0.01, dark, 0, DECK + 6.35, -TILE / 2));
  tile.traverse(o => { o.frustumCulled = false; });
  return { tile };
}

// ---- 列車 ----
// 銀色の車体。帯とドアの粒と床下の光が、答える人の色に変わる
function buildTrain(scene) {
  const silver = vinyl('#e6eaf6', { metalness: 0.3, roughness: 0.24, emissive: '#aab4d8', emissiveIntensity: 0.14 }), dark = shiny('#23233c', { metalness: 0.5 }), black = vinyl('#07080f', { roughness: 0.05 });
  const steel = shiny('#a9b0c8', { metalness: 0.9, roughness: 0.25 }), seam = shiny('#6b7190', { metalness: 0.6 });
  const body = vinyl(LIME, { emissive: LIME, emissiveIntensity: 0.55 });
  // 誰もいない車内の灯り。吊り革と網棚の影だけが見える
  const cabin = paint(512, 256, (g, w, h) => {
    const k = g.createLinearGradient(0, 0, 0, h);
    k.addColorStop(0, '#fff3d8'); k.addColorStop(0.55, '#ffd59a'); k.addColorStop(1, '#c4687a');
    g.fillStyle = k; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#7a4a5a'; g.lineWidth = 5; g.beginPath(); g.moveTo(0, 46); g.lineTo(w, 46); g.stroke();
    for (let x = 40; x < w; x += 72) { g.beginPath(); g.moveTo(x, 46); g.lineTo(x, 84); g.stroke(); g.beginPath(); g.arc(x, 98, 13, 0, 7); g.stroke(); }
    g.fillStyle = '#8a2f58'; g.fillRect(0, 206, w, 50);
  });
  const lit = new THREE.MeshStandardMaterial({ map: cabin, emissiveMap: cabin, emissive: '#fff', emissiveIntensity: 0.95, roughness: 0.1 });
  const dots = new THREE.MeshBasicMaterial({ transparent: true, map: paint(192, 384, (g, w, h) => { // ドアの粒模様
    g.fillStyle = '#fff';
    for (let y = 0; y < 12; y++) for (let x = 0; x < 6; x++) { const k = 27 * (1 - y / 13); g.fillRect(x * 32 + (32 - k) / 2, y * 32 + (32 - k) / 2, k, k); }
  }) });
  const wheelGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.2, 32).rotateZ(Math.PI / 2), hub = new THREE.CylinderGeometry(0.17, 0.17, 0.3, 16).rotateZ(Math.PI / 2);
  const wheels = [], cars = [];
  const doorsAt = [-3.7, 0, 3.7], windowsAt = [[-1.85, 1.75], [1.85, 1.75], [-5, 0.7], [5, 0.7]];
  for (let i = 0; i < CARS; i++) {
    const car = new THREE.Group(), shell = new THREE.Group();
    shell.add(
      block(W, H, CAR, 0.34, silver, 0, H / 2, 0),
      block(W + 0.05, 0.2, CAR - 0.3, 0.02, body, 0, 1.12, 0),
      block(W + 0.05, 0.26, CAR - 0.3, 0.02, body, 0, 2.82, 0),
      block(2.4, 0.7, CAR - 5.6, 0.06, dark, 0, -0.2, 0),
    );
    for (const z of [-3, 0, 3]) shell.add(block(1.8, 0.34, 2.2, 0.08, seam, 0, H + 0.12, z));
    for (const k of [-1, 1]) {
      const wallX = k * (W / 2 + 0.01), face = k * Math.PI / 2;
      const pane = (w, h, material, x, y, z) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material); m.position.set(x, y, z); m.rotation.y = face; shell.add(m); };
      for (const [z, w] of windowsAt) { shell.add(block(0.06, 1.16, w + 0.14, 0.02, black, wallX, 2.02, z)); pane(w, 1.02, lit, wallX + k * 0.04, 2.02, z); }
      for (const z of doorsAt) {
        shell.add(block(0.08, 2.5, 1.42, 0.03, silver, wallX, 1.4, z), block(0.1, 2.5, 0.03, 0.01, seam, wallX, 1.4, z));
        for (const d of [-1, 1]) { shell.add(block(0.1, 1.12, 0.52, 0.04, black, wallX, 1.98, z + d * 0.35)); pane(0.42, 1, lit, wallX + k * 0.06, 1.98, z + d * 0.35); }
        pane(1.3, 1.1, dots, wallX + k * 0.05, 0.75, z);
      }
      shell.add(block(0.07, 0.07, CAR - 1, 0.02, body, k * 1.35, -0.12, 0)); // 床下のネオン
    }
    if (i < CARS - 1) shell.add(block(2.1, 2.5, 0.7, 0.06, dark, 0, 1.6, CAR / 2 + 0.25));
    if (i % 2) { // パンタグラフ
      for (const a of [-1, 1]) { const arm = block(1.1, 0.08, 1.75, 0.03, steel, 0, H + 0.85, a * 0.6); arm.rotation.x = a * 0.72; shell.add(arm); }
      shell.add(block(1.8, 0.09, 0.34, 0.03, steel, 0, H + 1.42, 0));
    }
    shell.position.y = 1.3;
    car.add(shell);
    car.userData.shell = shell;
    for (const z of [-3.9, 3.9]) {
      for (const x of [-1, 1]) car.add(block(0.2, 0.34, 2.9, 0.05, steel, x * 1.22, 0.98, z), block(0.24, 0.5, 0.5, 0.08, dark, x * 1.24, 0.98, z));
      car.add(block(2.1, 0.3, 0.8, 0.05, dark, 0, 0.98, z));
      for (const dz of [-0.95, 0.95]) for (const x of [-1, 1]) {
        const wheel = new THREE.Group();
        wheel.position.set(x * 0.98, 0.92, z + dz);
        wheel.add(mesh(wheelGeo, steel), mesh(hub, dark));
        for (const a of [0, Math.PI / 2]) { const bar = block(0.24, 0.74, 0.08, 0.02, seam); bar.rotation.x = a; wheel.add(bar); }
        wheels.push(wheel);
        car.add(wheel);
      }
    }
    scene.add(car);
    cars.push(car);
  }

  // 先頭: 黒いガラスと行き先表示
  const front = cars[0].userData.shell, Z = -CAR / 2;
  const led = paint(768, 192, () => {});
  const plane = (w, h, material, x, y, z) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material); m.position.set(x, y, z); m.rotation.y = Math.PI; front.add(m); };
  front.add(block(2.76, 2.02, 0.2, 0.08, black, 0, 2.02, Z + 0.02), block(2.98, 0.3, 0.14, 0.04, body, 0, 0.8, Z));
  plane(2.6, 0.65, new THREE.MeshBasicMaterial({ map: led, color: new THREE.Color(1.4, 1.4, 1.4) }), 0, 2.62, Z - 0.1);
  const night = vinyl('#1b2148', { roughness: 0.02, emissive: '#3a2470', emissiveIntensity: 0.4 });
  for (const x of [-0.68, 0.68]) {
    front.add(block(1.22, 1.04, 0.06, 0.02, night, x, 1.66, Z - 0.09));
    const wiper = block(0.04, 0.75, 0.04, 0.01, dark, x, 1.5, Z - 0.14); wiper.rotation.z = 0.55; front.add(wiper);
  }
  for (const x of [-1.12, 1.12]) front.add(block(0.62, 0.17, 0.1, 0.05, glow('#fff1d0', 3), x, 0.42, Z - 0.04), block(0.3, 0.1, 0.08, 0.03, glow('#ff2038', 1.6), x * 0.55, 0.42, Z - 0.03));
  front.add(block(2.5, 0.5, 0.5, 0.05, dark, 0, -0.2, Z + 0.2), block(0.42, 0.36, 0.7, 0.06, steel, 0, -0.1, Z - 0.25));
  const beam = new THREE.SpotLight('#ffe6b8', 500, 70, 0.42, 0.8);
  beam.position.set(0, 0.8, Z - 0.4); beam.target.position.set(0, -1.6, Z - 24);
  front.add(beam, beam.target);
  const under = new THREE.PointLight(LIME, 45, 26, 1.8); // 街に落ちる、その人の色
  under.position.set(4.5, -1.2, -1);
  cars[1].add(under);

  let key = '';
  return {
    cars, wheels, body, dots, under,
    label(s, color) {
      if (key === s + color) return;
      key = s + color;
      led.redraw((g, w, h) => { g.fillStyle = '#05060d'; g.fillRect(0, 0, w, h); neon(g, s, w / 2, h / 2 + 4, w - 40, 128, color); }, s);
    },
  };
}

// ---- 舞い散るハート ----
function buildBits(scene) {
  const N = 420, bits = Array.from({ length: N }, () => ({ life: 0 }));
  const m = new THREE.InstancedMesh(heartGeo(0.42, 0.12), new THREE.MeshBasicMaterial(), N);
  m.frustumCulled = false;
  bits.forEach((_, i) => m.setColorAt(i, new THREE.Color(1, 1, 1)));
  scene.add(m);
  const o = new THREE.Object3D(), c = new THREE.Color();
  let next = 0;
  return {
    burst(p, colors, count, { speed = 10, size = 0.8, life = 1.8, push = V() } = {}) {
      for (let i = 0; i < count; i++, next = (next + 1) % N) {
        bits[next] = { p: p.clone(), v: V(rand(-1, 1), rand(0.1, 1.6), rand(-1, 1)).multiplyScalar(speed).add(push), life: life * rand(0.5, 1), size: size * rand(0.5, 1.2), spin: rand(3, 10) };
        m.setColorAt(next, c.set(colors[i % colors.length]).multiplyScalar(1.5));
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
    [PINK, ROSE, '#ff3b3b', VIOLET, CYAN, PINK].forEach((c, i) => { g.fillStyle = c; g.fillRect(0, i * h / 6 + 4, w, h / 6 - 9); });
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
  const HAZE = new THREE.Color('#3a1a5e'), ALARM = new THREE.Color('#c0102e');
  scene.fog = new THREE.Fog(HAZE.clone(), 130, 600);

  const sky = new THREE.Mesh(new THREE.SphereGeometry(2500, 32, 24), new THREE.MeshBasicMaterial({
    side: THREE.BackSide, fog: false, depthWrite: false,
    map: paint(4, 512, (g, w, h) => {
      const k = g.createLinearGradient(0, 0, 0, h);
      [[0, '#060618'], [0.28, '#120e36'], [0.42, '#2a1758'], [0.5, '#7a2a78'], [0.52, '#3a1a5e'], [1, '#3a1a5e']].forEach(s => k.addColorStop(...s));
      g.fillStyle = k; g.fillRect(0, 0, w, h);
    }),
  }));
  scene.add(sky);
  const moon = new THREE.Sprite(new THREE.SpriteMaterial({ fog: false, transparent: true, depthWrite: false, map: paint(512, 512, g => {
    const k = g.createRadialGradient(256, 256, 90, 256, 256, 256);
    k.addColorStop(0, '#ffd9ecb0'); k.addColorStop(0.35, '#ff8fc840'); k.addColorStop(1, '#ff8fc800');
    g.fillStyle = k; g.fillRect(0, 0, 512, 512);
    g.fillStyle = '#fff0e2'; g.beginPath(); g.arc(256, 256, 96, 0, 7); g.fill();
    g.fillStyle = '#f0c9c480'; for (const [x, y, r] of [[226, 230, 22], [290, 262, 30], [240, 300, 16], [282, 206, 12]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
  }) }));
  moon.scale.setScalar(620);
  const stars = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: 700 }, () => {
    const a = rand(0, 7), e = rand(0.12, 1.4); return [Math.cos(a) * Math.cos(e) * 2000, Math.sin(e) * 2000, Math.sin(a) * Math.cos(e) * 2000];
  }).flat(), 3)), new THREE.PointsMaterial({ color: '#dcd6ff', size: 2.2, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.8 }));
  scene.add(stars, moon);
  const hemi = new THREE.HemisphereLight('#7a78e0', '#7a2a66', 1.5);
  const sun = new THREE.DirectionalLight('#c3b8ff', 2.1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -65, right: 65, top: 55, bottom: -55, near: 1, far: 260 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.06;
  const rim = new THREE.DirectionalLight(PINK, 1.5); // 歓楽街の照り返し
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
  const bits = buildBits(scene);
  const rainbow = buildRainbow(scene);

  // ---- 拍のゲート ----
  const word = (s, color, w = 1024) => decal(paint(w, 320, (g, w, h) => neon(g, s, w / 2, h / 2, w - 90, 200, color), s));
  const panPaint = [glow('#ffe9d2', 0.85), glow('#ffe9d2', 0.85)];
  const panLabel = [word('パン', PINK), word('パン', AMBER)];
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
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.42, 0.55, 0.95));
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
    for (const c of [train.body.emissive, train.dots.color, train.under.color]) c.copy(train.body.color);
    train.label(mode === 'idle' ? '夜の山手線' : out && since > 0.9 ? 'アウト' : team.name, mode === 'idle' ? '#ff9a2f' : out ? '#ff2038' : team.color);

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
    moon.position.copy(camera.position).add(V(-1500, 620, -900));
    rim.target.position.copy(sun.target.position);
    rim.position.copy(sun.target.position).add(V(60, 16, 34));
    voice *= Math.exp(-dt * 8);
    composer.render(dt);
  }
  function drop(s) { scene.remove(s.group); s.board.material.map.dispose(); s.board.material.dispose(); }

  const post = shiny('#8a8fb0', { metalness: 0.7 }), platform = shiny('#56547c'), edge = glow(AMBER, 1.3);
  const boardGeo = new THREE.PlaneGeometry(10, 5.2);
  const platformGeo = new THREE.BoxGeometry(4.2, 0.6, 15), edgeGeo = new THREE.BoxGeometry(0.2, 0.08, 14.8), postGeo = new THREE.CapsuleGeometry(0.22, 7, 6, 14);

  setTeams([{ name: 'きみ', color: '#ff3b4e' }, { name: 'あなた', color: '#2f9dff' }]);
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
        g.fillStyle = '#fbfaf4'; g.fillRect(0, 0, w, h);
        g.font = `900 210px ${FACE}`;
        const tw = g.measureText(name).width;
        if (tw > w - 90) g.font = `900 ${210 * (w - 90) / tw}px ${FACE}`;
        g.fillStyle = '#16211c'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(name, w / 2, 180);
        g.fillStyle = LIME; g.fillRect(0, h - 160, w, 84);
        g.fillStyle = color; g.fillRect(w / 2 - 42, h - 160, 84, 84);
      }, name);
      const group = new THREE.Group();
      group.position.copy(at(s, -6.6, 0));
      const board = new THREE.Mesh(boardGeo, decal(map));
      board.position.y = 9;
      group.add(board, mesh(platformGeo, platform, 0, 0.7, 0), mesh(edgeGeo, edge, 1.8, 1.04, 0), mesh(postGeo, post, 0, 4, -0.3));
      scene.add(group);
      const now = performance.now() / 1000;
      signs.set(slot, { group, board, s, t: now });
      combo++;
      const total = combo;
      tallyMap.redraw((g, w, h) => neon(g, `${total}駅目`, w / 2, h / 2, w - 60, 140, CYAN), `${total}駅目`);
      happyAt = now;
      bits.burst(at(dist - 3, 0, 6), [color, PINK, ROSE, '#ffffff'], 60 + Math.min(60, combo * 5), { speed: 12, push: V(0, 3, -speed) });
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
    cheer() { for (let i = 0; i < 4; i++) bits.burst(at(dist + 6 - i * 10, 0, 6), ['#ffffff', PINK, ROSE, VIOLET, AMBER], 100, { speed: 17, life: 4, push: V(0, 4, -17) }); },
    voice(v) { voice = Math.max(voice, clamp(v)); },
  };
}
