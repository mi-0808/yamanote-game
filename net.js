// 離れた端末どうしの接続。部屋を作った端末(ホスト)に全員がつながる。
const PREFIX = 'yoru-yamanote-';
const SILENCE = 10; // この秒数、便りがなければ切れたとみなす
const local = () => performance.now() / 1000;

// 往復がいちばん速かった回を信じて、ホストの時計との差を求める
export class Offset {
  #samples = [];
  value = 0;
  add(sent, theirs, received) {
    this.#samples.push({ trip: received - sent, offset: theirs - (sent + received) / 2 });
    if (this.#samples.length > 30) this.#samples.shift();
    this.value = this.#samples.reduce((a, b) => (b.trip < a.trip ? b : a)).offset;
  }
}

const newCode = () => [...crypto.getRandomValues(new Uint8Array(8))].map(x => 'abcdefghjkmnpqrstuvwxyz23456789'[x % 31]).join('');

async function connect(id) {
  const { Peer } = await import('https://cdn.jsdelivr.net/npm/peerjs@1.5.5/+esm');
  const peer = id ? new Peer(id) : new Peer();
  await within(new Promise((ok, no) => { peer.once('open', ok); peer.once('error', no); }), peer);
  // 仲介サーバーと切れても、つながった相手とは続けられる。後から来る人のために戻しておく
  peer.on('disconnected', () => setTimeout(() => { if (!peer.destroyed) peer.reconnect(); }, 2000));
  addEventListener('pagehide', () => peer.destroy());
  return peer;
}

function within(promise, peer) {
  let timer;
  return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error('timeout')), 15000); })])
    .catch(err => { peer.destroy(); throw err; })
    .finally(() => clearTimeout(timer));
}

// onMessage(相手のid, 内容)、onLeave(相手のid)
export async function hostRoom(onMessage, onLeave) {
  const code = newCode();
  const peer = await connect(PREFIX + code);
  const guests = new Map(); // id -> { conn, seen }
  const drop = id => {
    const guest = guests.get(id);
    if (!guest) return;
    guests.delete(id);
    guest.conn.close();
    onLeave(id);
  };
  peer.on('connection', conn => {
    const id = conn.peer;
    conn.on('open', () => guests.set(id, { conn, seen: local() }));
    conn.on('data', m => {
      const guest = guests.get(id);
      if (!guest || typeof m !== 'object' || !m) return;
      guest.seen = local();
      if (m.type === 'ping') conn.send({ type: 'pong', sent: m.sent, at: local() });
      else onMessage(id, m);
    });
    conn.on('close', () => drop(id));
    conn.on('error', () => drop(id));
  });
  peer.on('error', console.warn);
  const watch = setInterval(() => { for (const [id, g] of guests) if (local() - g.seen > SILENCE) drop(id); }, 2000);
  return {
    code, me: 'host', now: local,
    send(m, except) { for (const [id, { conn }] of guests) if (id !== except) conn.send(m); },
    close() { clearInterval(watch); guests.clear(); peer.destroy(); },
  };
}

export async function joinRoom(code, onMessage, onLeave) {
  const peer = await connect();
  const conn = peer.connect(PREFIX + code, { reliable: true });
  await within(new Promise((ok, no) => { conn.once('open', ok); conn.once('error', no); peer.once('error', no); }), peer);
  peer.on('error', console.warn);
  const offset = new Offset();
  let seen = local(), closed = false, pongs = 0;
  const close = () => { closed = true; clearInterval(beat); peer.destroy(); };
  const lost = () => { if (!closed) { close(); onLeave('host'); } };
  const ping = () => { if (local() - seen > SILENCE) lost(); else if (conn.open) conn.send({ type: 'ping', sent: local() }); };
  const beat = setInterval(ping, 2000);
  conn.on('data', m => {
    seen = local();
    if (m.type === 'pong') { offset.add(m.sent, m.at, seen); pongs++; } else onMessage('host', m);
  });
  conn.on('close', lost);
  conn.on('error', lost);
  for (let i = 0; i < 40 && pongs < 6; i++) { ping(); await new Promise(r => setTimeout(r, 100)); }
  return { code, me: peer.id, now: () => local() + offset.value, send: m => conn.send(m), close };
}
