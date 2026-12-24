import { Round } from './round.js';
import { THEMES } from './themes.js';
import { createScene } from './scene.js';
import { hostRoom, joinRoom } from './net.js';

const $ = id => document.getElementById(id);
const COLORS = ['#ff3b4e', '#2f9dff', '#ffb300', '#9a4dff', '#00b884', '#ff5fae'];
const LABEL = { ok: 'セーフ', late: '時間切れ', dup: '重複', unclear: '審議', objection: '異議あり' };

let ctx, stream, meter, rec, timer;
let level = 0;
let recSession = 0;
// オンライン。roundは全員分の判定(ホストだけが行う)、earはこの端末の人の番だけを聞く。1台で遊ぶときは同じもの
let net = null; // { room, host, members: 端末 -> 名前の一覧, ready, theme }
let ear, run = 0;
const invited = /^#room=([a-z0-9]{8})$/.exec(location.hash)?.[1];
const guest = () => !!net && !net.host;
const mine = p => !net || p.dev === net.room.me;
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

// 画面中央に短い言葉を出す。自分で消える
function pop(text) {
  const el = $('call');
  el.textContent = text;
  el.getAnimations().forEach(a => a.cancel());
  el.animate([{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { duration: 800, fill: 'forwards' });
}
const cheer = turn => world.ok(turn.answer, players[turn.player], turn.n, theme.dict === THEMES[0].dict ? Object.keys(theme.dict).indexOf(turn.answer) : undefined);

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
  ear.voice(t);
  report();
  world.voice(l * 6);
}
const threshold = () => Math.max(0.004, floor * 2.5) * $('sens').value;

function listen() {
  const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  const mine = rec = new Recognition();
  const session = ++recSession;
  mine.lang = 'ja-JP';
  mine.continuous = true;
  mine.interimResults = true;
  mine.maxAlternatives = 5;
  mine.onresult = e => {
    if (rec !== mine) return;
    const text = ear.join([...e.results].map(r => [...r].map(a => a.transcript)));
    const caption = ear.hear(session, text, ctx.currentTime).slice(-14);
    if (phase !== 'playing') return;
    $('heard').textContent = caption;
    report();
  };
  mine.onerror = e => {
    if (rec !== mine || e.error === 'no-speech' || e.error === 'aborted') return;
    stop(`音声認識が使えませんでした(${e.error})。マイクの許可とネット接続を確認してください。`);
  };
  // Chromeは一定時間で認識を終えるので、遊んでいる間は繋ぎ直す
  mine.onend = () => setTimeout(() => { if (rec === mine) listen(); }, 200);
  mine.start();
}

// ---- オンライン ----
// 時刻は出発からの秒数にして送る
const rel = t => (t === null ? null : t - t0);
const wire = t => ({ player: t.player, n: t.n, answer: t.answer, from: rel(t.from), onset: rel(t.onset), answerAt: rel(t.answerAt) });

// この端末の人の声と答えを、変わるたびにホストへ伝える
function report() {
  if (!net || phase !== 'playing') return;
  for (const t of ear.turns) {
    const key = `${t.onset}/${t.answer}`;
    if (t.onset === null || t.told === key) continue;
    t.told = key;
    const m = { type: 'turn', run, ...wire(t), heard: $('heard').textContent };
    if (net.host) hearFrom('host', m);
    else net.room.send(m);
  }
}

function hearFrom(dev, m) {
  const t = m.run === run && phase === 'playing' && round.turns.find(t => t.n === m.n);
  if (!t || players[t.player].dev !== dev || !Number.isFinite(m.onset)) return;
  t.onset = t0 + m.onset;
  const answer = typeof m.answer === 'string' ? m.answer.slice(0, 30) : null;
  if (answer && (!theme.dict || Object.hasOwn(theme.dict, answer))) {
    t.answer = answer;
    t.answerAt = t0 + (Number.isFinite(m.answerAt) ? m.answerAt : m.onset);
  }
  const heard = String(m.heard ?? '').slice(0, 14);
  if (dev !== 'host') $('heard').textContent = heard;
  net.room.send({ type: 'heard', text: heard }, dev);
}

// ホストに届く
function onGuest(dev, m) {
  if (m.type === 'join' && Array.isArray(m.names)) {
    net.members.set(dev, m.names.slice(0, 4).map(n => String(n).trim().slice(0, 12)).filter(Boolean));
    lobby();
  }
  else if (m.type === 'ready') net.ready?.add(dev);
  else if (m.type === 'turn') hearFrom(dev, m);
  else if (m.type === 'object' && !$('object').hidden) $('object').click();
}

function onGuestLeft(dev) {
  const names = net?.members.get(dev);
  if (!names) return;
  net.members.delete(dev);
  if (phase !== 'idle' && players.some(p => p.dev === dev)) stop(`${names.join('、')}の接続が切れました。`);
  lobby();
}

// ゲストに届く
async function onHost(_, m) {
  if (!net) return;
  if (m.type === 'lobby') {
    net.theme = m.theme;
    net.list = m.list;
    if (phase === 'idle') { $('title').textContent = m.theme || 'お題を選んでいます'; showRoom(); }
  } else if (m.type === 'start') {
    if (phase !== 'idle') finish();
    $('verdict').hidden = $('error').hidden = true;
    phase = 'starting';
    players = m.players;
    theme = named(m.theme);
    if (await openMic() && await board()) net?.room.send({ type: 'ready' });
  } else if (m.type === 'finish') finish();
  else if (phase !== 'idle' && m.type === 'depart' && ear) depart(m.index, m.lead, m);
  else if (phase !== 'playing' && phase !== 'verdict') return;
  else if (m.type === 'judged') {
    record(m);
    if (m.result !== 'ok') return;
    lastTurn = m.turn;
    cheer(m.turn);
  } else if (m.type === 'cheer') cheer(m.turn);
  else if (m.type === 'heard') $('heard').textContent = m.text;
  else if (m.type === 'halt') showHalt(m.turn, m.result, m.text);
  else if (m.type === 'complete') complete();
}

function leave(message = '') {
  net?.room.close();
  net = null;
  finish();
  if (message) fail(message);
}

async function openRoom() {
  if (net) return leave();
  if (phase !== 'idle') return;
  $('online').disabled = true;
  $('online').textContent = '部屋を作っています…';
  $('error').hidden = true;
  try {
    net = { room: await hostRoom(onGuest, onGuestLeft), host: true, members: new Map([['host', []]]) };
    if ($('names').value === $('names').defaultValue) $('names').value = '';
    lobby();
  } catch (err) {
    fail(`部屋を作れませんでした(${err.type ?? err.message})。ネット接続を確認して、もう一度押してください。`);
  }
  $('online').disabled = false;
  showRoom();
}

async function join() {
  const names = myNames().slice(0, 4);
  if (!names.length) return fail('あなたの名前を入力してください。');
  phase = 'joining';
  $('go').disabled = true;
  $('go').textContent = '接続中…';
  // 先にマイクの許可をもらっておく。待っている間は切る
  if (await openMic()) {
    stream.getTracks().forEach(t => t.stop());
    stream = null;
    try {
      const room = await joinRoom(invited, onHost, () => leave('部屋が閉じられたか、接続が切れました。'));
      net = { room, host: false, theme: '', list: [] };
      room.send({ type: 'join', names });
    } catch (err) {
      fail(err.type === 'peer-unavailable' ? '部屋が見つかりません。招待リンクが古いかもしれません。' : `部屋に入れませんでした(${err.type ?? err.message})。もう一度押してください。`);
    }
  }
  phase = 'idle';
  $('go').disabled = false;
  showRoom();
}

// 部屋の顔ぶれとお題を全員に知らせる
function lobby() {
  if (!net?.host) return;
  net.members.set('host', myNames());
  net.list = [...net.members.values()].flat();
  net.room.send({ type: 'lobby', list: net.list, theme: chosen().name });
  showRoom();
}

function showRoom() {
  const online = !!net || !!invited;
  $('themeRow').hidden = $('themeLabel').hidden = !!invited;
  $('namesLabel').textContent = online ? 'あなたの名前(同じ場所に何人かいれば「、」で区切る)' : '遊ぶ人(答える順に「、」で区切る)';
  $('names').placeholder = online ? '例: みなみ' : '';
  $('names').disabled = guest();
  $('go').textContent = invited ? '参加' : '出発';
  $('go').hidden = guest();
  $('room').hidden = !net;
  $('invite').hidden = !net?.host;
  $('online').hidden = !!invited;
  $('online').textContent = net ? '部屋を閉じる' : '離れた人と遊ぶ';
  $('earphone').hidden = !online;
  if (net) $('members').textContent = `参加中 ${net.list?.join('、') || 'なし'}${guest() ? '。部屋を作った人の出発を待っています' : ''}`;
}

async function invite() {
  const url = `${location.origin}${location.pathname}#room=${net.room.code}`;
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) return await navigator.share({ title: '夜の山手線ゲーム', url });
    await navigator.clipboard.writeText(url);
    $('invite').textContent = 'コピーしました';
    setTimeout(() => { $('invite').textContent = '招待リンクをコピー'; }, 2000);
  } catch (err) {
    if (err.name !== 'AbortError') prompt('このリンクを相手に送ってください', url);
  }
}

// ---- 進行 ----
async function start(e) {
  e.preventDefault();
  if (phase !== 'idle' || !world) return;
  $('error').hidden = true;
  if (guest()) return;
  if (invited) return join();
  theme = chosen();
  if (!theme.name) return fail('お題を入力してください。');
  if (net) lobby();
  players = net ? [...net.members].flatMap(([dev, names]) => names.map(name => ({ name, dev }))) : myNames().map(name => ({ name }));
  players = players.map((p, i) => ({ ...p, i, color: color(i) }));
  if (net && !myNames().length) return fail('あなたの名前を入力してください。');
  if (players.length < 2) return fail(net ? 'まだ1人です。招待リンクを送って、相手の参加を待ってください。' : 'プレイヤーを2人以上入力してください。');
  phase = 'starting';
  if (!await openMic()) return;
  if (net) {
    net.ready = new Set();
    net.room.send({ type: 'start', players, theme: theme.name });
  }
  if (!await board()) return;
  // 全員のマイクの準備を待つ
  const devices = new Set(players.map(p => p.dev).filter(d => d && d !== net?.room.me));
  for (let i = 0; i < 100 && net && [...devices].some(d => !net.ready.has(d)); i++) await sleep(100);
  if (phase !== 'starting') return;
  if (net && [...devices].some(d => !net.ready.has(d))) return stop('相手のマイクの準備が終わりませんでした。もう一度出発してください。');
  depart(0);
}

const myNames = () => $('names').value.split(/[、,\n]/).map(s => s.trim().slice(0, 12)).filter(Boolean);

// マイクと音の準備。使えなければ理由を出してfalse
async function openMic() {
  const was = phase;
  if (!(window.SpeechRecognition ?? window.webkitSpeechRecognition)) {
    stop('このブラウザは音声認識に対応していません。PC版Chromeで開いてください。');
    return false;
  }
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
    if (phase === was) return true;
    stream.getTracks().forEach(t => t.stop()); // 許可を待つ間に中止された
    return false;
  } catch (err) {
    stop(`マイクを使えませんでした(${err.name})。ブラウザのマイク許可を確認してください。`);
    return false;
  }
}

// 盤面を新しくし、周りの音を測って聞き取りを始める。途中でやめたらfalse
async function board() {
  meter = new AudioWorkletNode(ctx, 'level', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
  meter.port.onmessage = onLevel;
  // 空調などの低い音を除いて測る。その分、小さい声や高い声まで拾える
  ctx.createMediaStreamSource(stream).connect(new BiquadFilterNode(ctx, { type: 'highpass', frequency: 150 })).connect(meter);
  round = new Round(theme.dict);
  ear = net?.host ? new Round(theme.dict) : round;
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
  if (phase !== 'starting') return false;
  floor = noise.sort((a, b) => a - b)[12];
  listen();
  return true;
}

// leadは走り出すまでの拍数。4なら「3、2、1、出発」と数え、短ければ数えずに手拍子から入る
// mはホストから届いた出発の合図。部屋の時計で時刻を受け取り、全員が同じ瞬間に手拍子を打つ
function depart(index, lead = 4, m) {
  first = index;
  beat = 60 / (m?.bpm ?? $('bpm').value);
  t0 = ctx.currentTime + (m ? m.at - net.room.now() : (net ? 0.8 : 0.2) + beat * lead);
  run = m?.run ?? run + 1;
  if (net?.host) net.room.send({ type: 'depart', index, lead, run, bpm: +$('bpm').value, at: net.room.now() + t0 - ctx.currentTime });
  ear.turns = [];
  nextCycle = 0;
  loud = 0;
  counted = lead < 1 ? 1 : null;
  for (let i = 0; i < Math.floor(lead); i++) if (t0 - beat * (4 - i) > ctx.currentTime) tone(t0 - beat * (4 - i), i === 3 ? 1320 : 880);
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
    const p = player(nextCycle);
    for (const r of new Set([round, ear])) {
      if (r === ear && !mine(p)) continue;
      r.open(p.i, at + beat + 0.2 + (ctx.outputLatency || 0), at + cycle);
      r.turns.at(-1).n = nextCycle;
    }
    nextCycle++;
  }

  $('level').style.transform = `scaleX(${Math.min(1, level * 6)})`;
  $('limit').style.left = `${Math.min(99, threshold() * 600)}%`;

  const n = Math.floor((now - t0) / cycle);
  show(Math.max(0, n), n < 0);
  const count = Math.ceil((t0 - now) / beat);
  if (count > 0 && count < 5 && count !== counted) {
    counted = count;
    pop(['出発', '1', '2', '3'][count - 1]);
  }
  $('mark').style.left = `${n < 0 ? 0 : ((now - t0) / cycle % 1) * 95}%`;

  if (net) while (ear.judge(now)); // 自分の番の聞き取りを締め切る。勝敗はホストが決める
  for (let v; !guest() && phase === 'playing' && (v = round.judge(now));) {
    net?.room.send({ type: 'judged', turn: wire(v.turn), result: v.result });
    record(v);
    if (v.result !== 'ok') halt(v);
    else {
      lastTurn = v.turn;
      cheer(v.turn);
      if (round.used.size === round.size) complete();
    }
  }
}

function show(n, waiting) {
  $('sub').textContent = waiting ? 'まもなく出発、最初は' : net && mine(player(n)) ? `${theme.name}、あなたの番` : `${theme.name}、答えるのは`;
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
  verdict = v;
  const { turn, result } = v;
  const text = {
    late: '時間内に声が聞こえませんでした。',
    dup: `「${turn.answer}」は${players[round.owner(turn.answer)]?.name}がもう答えています。`,
    unclear: `答えを確認できませんでした。最後に聞こえた言葉は「${$('heard').textContent || 'なし'}」。`,
    objection: `「${turn.answer}」は「${theme.name}」に入る？`,
    out: '審議の結果、アウトになりました。',
  }[result];
  net?.room.send({ type: 'halt', turn: wire(turn), result, text });
  showHalt(turn, result, text);
}

function showHalt(turn, result, text) {
  phase = 'verdict';
  clearInterval(timer);
  round.turns = [];
  ear.turns = [];
  const name = players[turn.player].name;
  const unclear = result === 'unclear' || result === 'objection';
  $('title').textContent = name; // 判定中に次の番へ進んでいるため戻す
  $('sub').textContent = LABEL[result] ?? 'アウト';
  $('prev').textContent = $('next').textContent = '';
  document.body.style.setProperty('--who', color(turn.player));
  world.halt(players[turn.player], !unclear);
  $('heard').hidden = true;
  if (!unclear) { tone(ctx.currentTime, 200, 0.5, 'sawtooth'); tone(ctx.currentTime + 0.15, 150, 0.7, 'sawtooth'); }
  panel(unclear ? `${name} 審議中` : `${name} アウト`, text, { neutral: unclear, safe: true, out: unclear });
}

function complete() {
  finish(false);
  net?.host && net.room.send({ type: 'complete' });
  world.cheer();
  panel('全制覇', `${round.size}個すべて答えました。全員の勝ちです。`, { neutral: true });
}

function panel(title, text, { neutral = false, safe = false, out = false }) {
  $('vTitle').textContent = title;
  $('call').textContent = '';
  $('vText').textContent = guest() ? `${text} 部屋を作った人の操作を待っています。` : text;
  $('verdict').classList.toggle('neutral', neutral);
  $('safe').hidden = !safe || guest();
  $('out').hidden = !out || guest();
  $('again').hidden = guest();
  $('quit').hidden = !guest();
  $('object').hidden = true;
  $('setup').hidden = true;
  $('verdict').hidden = false;
}

function finish(tell = true) {
  if (tell && net?.host) net.room.send({ type: 'finish' });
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
  $('sub').textContent = '夜の山手線ゲーム お題';
  $('title').textContent = chosen().name || 'お題を決めてね';
  $('prev').textContent = $('next').textContent = '';
  $('level').style.transform = 'scaleX(0)';
  showRoom();
}

const named = name => THEMES.find(t => t.name === name) ?? { name };
function chosen() {
  return named(guest() ? net.theme : $('theme').value || $('custom').value.trim());
}

// 遊ぶのをやめて理由を出す。ゲストは部屋からも抜け、相手を待たせない
function stop(message) {
  if (guest()) leave(message);
  else { finish(); fail(message); }
}

function fail(message) {
  $('error').textContent = message;
  $('error').hidden = false;
}

$('setup').onsubmit = start;
$('gear').onclick = () => $('settings').showModal();
$('quit').onclick = $('again').onclick = () => guest() ? leave() : finish();
$('safe').onclick = () => {
  const { turn, result } = verdict;
  if (result === 'objection' && round.owner(turn.answer) === undefined) { // 判定前に止めた答えを認める
    round.accept(turn);
    cheer(turn);
    net?.room.send({ type: 'cheer', turn: wire(turn) });
  }
  depart((turn.player + 1) % players.length, 0.5);
};
// 自由なお題では、直近の答えを人が審議にかけられる
$('object').onclick = () => {
  if (guest()) return net.room.send({ type: 'object' });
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
  if (net?.host) lobby();
};
$('out').onclick = () => halt({ ...verdict, result: 'out' });
$('bpm').oninput = () => { $('bpmText').textContent = `${$('bpm').value} BPM(次の出発から反映)`; };
$('bpm').oninput();

$('online').onclick = openRoom;
$('invite').onclick = invite;
$('names').onchange = lobby;
addEventListener('hashchange', () => location.reload());
if (invited) { $('names').value = ''; $('title').textContent = '招待されました'; }
showRoom();
