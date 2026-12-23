import { Round } from './round.js';
import { THEMES } from './themes.js';
import { createScene } from './scene.js';

const $ = id => document.getElementById(id);
const COLORS = ['#ff3b4e', '#1f7bff', '#ffb300', '#9a4dff', '#00b884', '#ff5fae'];
const LABEL = { ok: 'セーフ', late: '時間切れ', dup: '重複', unclear: '審議', objection: '異議あり' };

let ctx, stream, meter, rec, timer;
let level = 0;
let recSession = 0;
let players = [], round, verdict, theme, lastTurn;
let phase = 'idle'; // idle | starting | playing | verdict
let counted, first, t0, beat, nextCycle, floor, loud, latencies;

// currentTimeは飛び飛びに進むので、表示用に滑らかにし、音が耳に届く遅れも合わせる
let drift = 0;
function clock() {
  const wall = performance.now() / 1000;
  if (!ctx) return wall;
  const target = ctx.currentTime - (ctx.outputLatency || 0) - wall;
  drift = Math.abs(target - drift) > 0.1 ? target : drift + (target - drift) * 0.05;
  return wall + drift;
}
let world;
try {
  world = createScene($('view'), clock);
} catch (err) {
  console.error(err);
  fail('3D表示を始められませんでした。ブラウザのハードウェアアクセラレーションを有効にしてください。');
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const player = n => players[(first + n + players.length) % players.length];
const color = i => COLORS[i % COLORS.length];

// ステッカー文字を弾ませて出す。keepがなければ自分で消える
function pop(id, text, { tint, keep = false } = {}) {
  const el = $(id);
  el.textContent = text;
  if (tint) el.style.color = tint;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const frames = [
    { transform: calm ? 'none' : 'scale(.2) rotate(-14deg)', opacity: 0 },
    { transform: calm ? 'none' : 'scale(1.28) rotate(5deg)', opacity: 1, offset: 0.16 },
    { transform: calm ? 'none' : 'scale(.92) rotate(-4deg)', opacity: 1, offset: 0.3 },
    { transform: 'scale(1) rotate(-3deg)', opacity: 1, offset: 0.44 },
    { transform: 'scale(1) rotate(-3deg)', opacity: 1, offset: 0.8 },
    { transform: keep || calm ? 'scale(1) rotate(-3deg)' : 'scale(1.5) rotate(-3deg)', opacity: keep ? 1 : 0 },
  ];
  el.getAnimations().forEach(a => a.cancel());
  el.animate(frames, { duration: 900, fill: 'forwards' });
}

// ---- 音 ----
function clap(at) {
  // 短いノイズを少しずらして重ね、複数人の手拍子に聞かせる
  for (const offset of [0, 0.011, 0.024]) {
    const buf = ctx.createBuffer(1, ctx.sampleRate * 0.09, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.014));
    const src = new AudioBufferSourceNode(ctx, { buffer: buf });
    src.connect(new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 1500, Q: 0.8 }))
      .connect(new GainNode(ctx, { gain: 0.9 })).connect(ctx.destination);
    src.start(at + offset);
  }
}

function tone(at, frequency, length = 0.09, type = 'sine') {
  const osc = new OscillatorNode(ctx, { frequency, type });
  const gain = new GainNode(ctx, { gain: 0.25 });
  gain.gain.setValueAtTime(0.25, at);
  gain.gain.exponentialRampToValueAtTime(0.001, at + length);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + length);
}

// ---- マイク ----
function onLevel({ data: { t, level: l } }) {
  level = l;
  if (phase !== 'playing') return;
  loud = l > threshold() ? loud + 1 : 0;
  if (loud < 3) return; // 約60ms続いた音だけを声とみなす
  round.voice(t);
  world.voice(l * 6);
}
const threshold = () => Math.max(0.01, floor * 3) * $('sens').value;

function listen() {
  const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  const mine = rec = new Recognition();
  const session = ++recSession;
  mine.lang = 'ja-JP';
  mine.continuous = true;
  mine.interimResults = true;
  mine.onresult = e => {
    if (rec !== mine) return;
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const text = e.results[i][0].transcript;
      const caption = round.hear(`${session}/${i}`, text, ctx.currentTime);
      const words = caption.slice(-14);
      if (phase === 'playing' && words !== $('heard').textContent) pop('heard', words, { keep: true });
    }
  };
  mine.onerror = e => {
    if (rec !== mine || e.error === 'no-speech' || e.error === 'aborted') return;
    finish();
    fail(`音声認識が使えませんでした(${e.error})。マイクの許可とネット接続を確認してください。`);
  };
  // Chromeは一定時間で認識を終えるので、遊んでいる間は繋ぎ直す
  mine.onend = () => setTimeout(() => { if (rec === mine) listen(); }, 200);
  mine.start();
}

// ---- 進行 ----
async function start(e) {
  e.preventDefault();
  if (phase !== 'idle' || !world) return;
  $('error').hidden = true;
  players = $('names').value.split(/[、,\n]/).map(s => s.trim()).filter(Boolean).map((name, i) => ({ name, i, color: color(i) }));
  theme = chosen();
  if (!theme.name) return fail('お題を入力してください。');
  if (players.length < 2) return fail('プレイヤーを2人以上入力してください。');
  if (!(window.SpeechRecognition ?? window.webkitSpeechRecognition))
    return fail('このブラウザは音声認識に対応していません。PC版Chromeで開いてください。');
  phase = 'starting';
  try {
    if (!ctx) {
      const c = new AudioContext();
      await c.audioWorklet.addModule('level.js');
      ctx = c;
    }
    await ctx.resume();
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
    });
  } catch (err) {
    finish();
    return fail(`マイクを使えませんでした(${err.name})。ブラウザのマイク許可を確認してください。`);
  }
  meter = new AudioWorkletNode(ctx, 'level', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
  meter.port.onmessage = onLevel;
  ctx.createMediaStreamSource(stream).connect(meter);
  round = new Round(theme.dict);
  lastTurn = null;
  world.clear();
  world.setTeams(players);
  latencies = [];
  $('log').replaceChildren();
  $('setup').hidden = true;
  document.body.className = '';
  $('sub').textContent = '周りの音を測っています';
  $('title').textContent = 'お静かに';
  const noise = [];
  for (let i = 0; i < 25; i++) { await sleep(30); noise.push(level); }
  floor = noise.sort((a, b) => a - b)[12];
  listen();
  depart(0);
}

function depart(index) {
  first = index;
  beat = 60 / $('bpm').value;
  t0 = ctx.currentTime + 0.2 + beat * 4;
  nextCycle = 0;
  loud = 0;
  counted = null;
  for (let i = 0; i < 4; i++) tone(t0 - beat * (4 - i), i === 3 ? 1320 : 880);
  $('verdict').hidden = true;
  $('quit').hidden = false;
  $('object').hidden = !!theme.dict;
  $('heard').textContent = '';
  $('heard').hidden = false;
  phase = 'playing';
  world.depart(t0, beat, index);
  clearInterval(timer);
  timer = setInterval(tick, 25);
}

function tick() {
  const now = ctx.currentTime;
  const cycle = beat * 4;
  const at = t0 + nextCycle * cycle;
  if (now > at - 0.15) {
    clap(at);
    clap(at + beat);
    // 手拍子がスピーカーから出て鳴り止むまで、声とみなさない
    round.open(player(nextCycle).i, at + beat + 0.2 + (ctx.outputLatency || 0), at + cycle);
    round.turns.at(-1).n = nextCycle;
    nextCycle++;
  }

  $('level').style.transform = `scaleX(${Math.min(1, level * 6)})`;
  $('limit').style.left = `${Math.min(99, threshold() * 600)}%`;

  const n = Math.floor((now - t0) / cycle);
  show(Math.max(0, n), n < 0);
  const count = Math.ceil((t0 - now) / beat);
  if (count > 0 && count < 5 && count !== counted) {
    counted = count;
    pop('call', ['出発！', '1', '2', '3'][count - 1], { tint: ['#ff2f74', '#ff9500', '#00b884', '#1f6bff'][count - 1] });
  }
  $('mark').style.left = `${n < 0 ? 0 : ((now - t0) / cycle % 1) * 93}%`;

  for (let v; phase === 'playing' && (v = round.judge(now));) {
    record(v);
    if (v.result !== 'ok') halt(v);
    else {
      lastTurn = v.turn;
      pop('call', 'セーフ！', { tint: players[v.turn.player].color });
      world.ok(v.turn.answer, players[v.turn.player].color, v.turn.n);
      if (round.used.size === round.size) complete();
    }
  }
}

function show(n, waiting) {
  $('sub').textContent = waiting ? 'まもなく出発、最初は' : `${theme.name}、答えるのは`;
  $('title').textContent = player(n).name;
  $('prev').textContent = n ? `← ${player(n - 1).name}` : '';
  $('next').textContent = `${player(n + 1).name} →`;
  document.body.style.setProperty('--who', color(player(n).i));
}

function record({ turn, result }) {
  const sec = x => `${x.toFixed(2)}秒`;
  const delay = turn.answer ? turn.answerAt - turn.onset : null;
  if (delay !== null) latencies.push(delay);
  const row = $('log').insertRow(0);
  for (const text of [players[turn.player].name, turn.answer ?? '—', LABEL[result],
    turn.onset === null ? '—' : sec(turn.onset - turn.from), delay === null ? '—' : sec(delay)])
    row.insertCell().textContent = text;
  if (latencies.length) $('stats').textContent =
    `文字が届くまで 平均${sec(latencies.reduce((a, b) => a + b) / latencies.length)}、最大${sec(Math.max(...latencies))}(${latencies.length}回)`;
}

function halt(v) {
  phase = 'verdict';
  clearInterval(timer);
  round.turns = [];
  verdict = v;
  const { turn, result } = v;
  const name = players[turn.player].name;
  const unclear = result === 'unclear' || result === 'objection';
  $('title').textContent = name; // 判定中に次の番へ進んでいるため戻す
  $('sub').textContent = LABEL[result] ?? 'アウト';
  $('prev').textContent = $('next').textContent = '';
  document.body.style.setProperty('--who', color(turn.player));
  world.halt(players[turn.player], !unclear);
  $('heard').hidden = true;
  if (!unclear) { tone(ctx.currentTime, 200, 0.5, 'sawtooth'); tone(ctx.currentTime + 0.15, 150, 0.7, 'sawtooth'); }
  panel(unclear ? `${name} 審議中` : `${name} アウト`, {
    late: '時間内に声が聞こえませんでした。',
    dup: `「${turn.answer}」は${players[round.owner(turn.answer)]?.name}がもう答えています。`,
    unclear: `答えを確認できませんでした。最後に聞こえた言葉は「${$('heard').textContent || 'なし'}」。`,
    objection: `「${turn.answer}」は「${theme.name}」に入る？`,
    out: '審議の結果、アウトになりました。',
  }[result], { neutral: unclear, safe: true, out: unclear });
}

function complete() {
  finish();
  world.cheer();
  panel('全制覇', `${round.size}個すべて答えました。全員の勝ちです。`, { neutral: true });
}

function panel(title, text, { neutral = false, safe = false, out = false }) {
  pop('vTitle', title, { keep: true });
  $('call').textContent = '';
  $('vText').textContent = text;
  $('verdict').classList.toggle('neutral', neutral);
  $('safe').hidden = !safe;
  $('out').hidden = !out;
  $('quit').hidden = $('object').hidden = true;
  $('setup').hidden = true;
  $('verdict').hidden = false;
}

function finish() {
  phase = 'idle';
  world.idle();
  document.body.className = 'idle';
  $('heard').textContent = '';
  $('mark').style.left = 0;
  document.body.style.removeProperty('--who');
  clearInterval(timer);
  const old = rec;
  rec = null;
  old?.abort();
  stream?.getTracks().forEach(t => t.stop());
  stream = null;
  if (meter) meter.port.onmessage = null;
  $('quit').hidden = $('object').hidden = $('verdict').hidden = true;
  $('setup').hidden = false;
  $('sub').textContent = '山手線ゲーム お題';
  $('title').textContent = chosen().name || 'お題を決めてね';
  $('prev').textContent = $('next').textContent = '';
  $('level').style.transform = 'scaleX(0)';
}

function chosen() {
  return THEMES.find(t => t.name === $('theme').value) ?? { name: $('custom').value.trim() };
}

function fail(message) {
  $('error').textContent = message;
  $('error').hidden = false;
}

$('setup').onsubmit = start;
$('gear').onclick = () => $('settings').showModal();
$('quit').onclick = $('again').onclick = finish;
$('safe').onclick = () => {
  const { turn, result } = verdict;
  if (result === 'objection' && round.owner(turn.answer) === undefined) { // 判定前に止めた答えを認める
    round.accept(turn);
    world.ok(turn.answer, players[turn.player].color, turn.n);
  }
  depart((turn.player + 1) % players.length);
};
// 自由なお題では、直近の答えを人が審議にかけられる
$('object').onclick = () => {
  const turn = round.turns.findLast(t => t.answer) ?? lastTurn;
  if (phase === 'playing' && turn) halt({ turn, result: 'objection' });
};
addEventListener('keydown', e => {
  if (e.code !== 'Space' || $('object').hidden || $('settings').open) return;
  e.preventDefault();
  $('object').click();
});

THEMES.forEach(t => $('theme').add(new Option(t.name)));
$('theme').add(new Option('自由に決める…', ''));
$('theme').onchange = $('custom').oninput = () => {
  $('custom').hidden = $('theme').value !== '';
  $('title').textContent = chosen().name || 'お題を決めてね';
};
$('out').onclick = () => halt({ ...verdict, result: 'out' });
$('bpm').oninput = () => { $('bpmText').textContent = `${$('bpm').value} BPM(次の出発から反映)`; };
$('bpm').oninput();
