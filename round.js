// 判定ロジック。時刻はすべて秒。DOMや音には触らない。
const kana = s => s.normalize('NFKC').replace(/[\s、。・]/g, '')
  .replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));

const QUIET = 1; // 声が拾えなかったとき、文字だけでも届くのを待つ秒数

export function makeFinder(dict) {
  const byText = new Map();
  for (const [name, aliases] of Object.entries(dict))
    for (const a of [name, ...aliases]) byText.set(kana(a), name);
  const re = new RegExp([...byText.keys()].sort((a, b) => b.length - a.length).join('|'), 'g');
  return text => (kana(text).match(re) ?? []).map(m => byText.get(m));
}

export class Round {
  used = new Map();   // 答え -> プレイヤー番号
  turns = [];         // 判定待ちの手番(古い順)
  #seen = new Map();  // 認識結果のどの部分を、どの手番に割り当てたか

  constructor(dict, grace = 3) {
    this.size = dict ? Object.keys(dict).length : Infinity;
    this.find = dict && makeFinder(dict); // なければ自由なお題
    this.grace = grace; // 声は出たのに文字が来ないとき、待つ秒数
  }

  open(player, from, to) {
    this.turns.push({ player, from, to, onset: null, answer: null, answerAt: null });
  }

  voice(now) {
    const t = this.turns.find(t => t.onset === null && now >= t.from && now <= t.to);
    if (t) t.onset = now;
  }

  // 認識結果を1本の文にする。区切りは後から変わるので、分けたまま数えると同じ答えを二重に数える。
  // 候補が複数あれば、お題の答えが入っているものを選ぶ
  join(results) {
    return results.map(texts => texts.find(t => this.find?.(t).length) ?? texts[0]).join('').replace(/\s/g, '');
  }

  // 認識の途中経過を受け取り、画面に出す言葉を返す
  hear(key, text, now) {
    return this.find ? this.#hearListed(key, text, now) : this.#hearFree(key, text, now);
  }

  // 声の小さい人は音量で拾えないことがある。その場合は、文字が届いたこと自体を声とみなす。
  // delayは、前の人の言葉の続きが遅れて届いても取り違えないための間
  #waiting(now, delay = 0) {
    const heard = this.turns.find(t => t.onset !== null && !t.answer);
    if (heard) return heard;
    const quiet = this.turns.find(t => t.onset === null && now >= t.from + delay);
    if (quiet) quiet.onset = Math.min(now, quiet.to);
    return quiet ?? null;
  }

  // 途中経過は同じkeyで何度も届くので、割り当て済みなら上書きする。
  // ponytail: 認識結果に発声時刻がないため、声を出した最古の手番に割り当てる。
  // 聞き取れない回答の直後はずれ得る。頻発するなら時刻付きの認識APIへ。
  #hearListed(key, text, now) {
    const names = this.find(text);
    names.forEach((name, k) => {
      const id = `${key}:${k}`;
      if (!this.#seen.has(id)) {
        const t = this.#waiting(now);
        this.#seen.set(id, t);
        if (t) t.answerAt = now;
      }
      const t = this.#seen.get(id);
      if (t) t.answer = name;
    });
    const last = names.at(-1);
    const i = last ? text.lastIndexOf(last) : -1;
    return i < 0 ? text : text.slice(i + last.length).trim() || last;
  }

  // 答えのリストがないお題。次の人が声を出した後に伸びた分を、次の人の答えとみなす。
  // ponytail: 認識が前の部分を別の長さに直すと区切りがずれる。上と同じ対処になる。
  #hearFree(key, text, now) {
    let seg = this.#seen.get(key);
    const grown = text.length > (seg?.end ?? 0);
    const next = grown ? this.#waiting(now, 0.7) : null;
    if (!seg || next) {
      seg = { turn: next, start: seg?.end ?? 0 };
      this.#seen.set(key, seg);
      if (next) next.answerAt = now;
    }
    seg.end = text.length;
    const said = text.slice(seg.start).replace(/^[\s、。]+|[\s、。]+$/g, '').replace(/^(えーっと|えーと|えっと|えー|うーん)+/, '');
    if (seg.turn && said) seg.turn.answer = said;
    return said || text;
  }

  #id(answer) { return this.find ? answer : kana(answer); }
  owner(answer) { return answer === null ? undefined : this.used.get(this.#id(answer)); }
  accept(turn) { this.used.set(this.#id(turn.answer), turn.player); }

  // 先頭の手番を判定。まだ決まらなければ null。
  judge(now) {
    const turn = this.turns[0];
    if (!turn || now < turn.to) return null;
    let result;
    if (turn.onset === null) {
      // 小さい声の文字が遅れて届くのを少し待つ。次の人が話し始めたら打ち切る
      if (now < turn.to + QUIET && !(this.turns[1]?.onset > 0)) return null;
      result = 'late';
    }
    else if (!turn.answer) {
      if (now < turn.to + this.grace) return null;
      result = 'unclear';
    } else if (this.owner(turn.answer) !== undefined) result = 'dup';
    else {
      result = 'ok';
      this.accept(turn);
    }
    this.turns.shift();
    return { turn, result };
  }
}
