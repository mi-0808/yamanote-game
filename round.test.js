import assert from 'node:assert/strict';
import { Round, makeFinder } from './round.js';
import { THEMES } from './themes.js';

const [{ dict: STATIONS }, { dict: PREFS }] = THEMES;

const find = makeFinder(STATIONS);
assert.equal(Object.keys(STATIONS).length, 30);
assert.deepEqual(find('西日暮里 ニッポリ'), ['西日暮里', '日暮里']);
assert.deepEqual(find('えっと渋谷駅、新大久保'), ['渋谷', '新大久保']);
assert.deepEqual(find('高輪ゲートウェイ'), ['高輪ゲートウェイ']);
assert.deepEqual(find('横浜'), []);

const r = new Round(STATIONS, 3);
r.open(0, 1, 2); r.open(1, 3, 4); r.open(0, 5, 6); r.open(1, 7, 8);
r.voice(0.5); assert.equal(r.turns[0].onset, null);       // 手拍子中は無視
r.voice(1.5);
r.hear('a', 'しぶ', 1.7);
assert.equal(r.judge(2.1), null);                          // 認識待ち
r.voice(3.2);
r.hear('a', '渋谷', 3.3);                                   // 次の番に入ってから届く
assert.deepEqual([r.turns[0].answer, r.turns[1].answer], ['渋谷', null]);
r.hear('a', '渋谷 新宿', 3.9);                              // 2人分が1つの結果に繋がる
assert.equal(r.judge(4.1).result, 'ok');
assert.equal(r.judge(4.1).result, 'ok');
r.voice(5.5); r.hear('b', '新宿', 5.9);
const dup = r.judge(6.1);
assert.deepEqual([dup.result, dup.turn.player], ['dup', 0]);
assert.deepEqual([r.judge(8.1).result, r.turns.length], ['late', 0]);

r.open(0, 10, 11); r.voice(10.5); r.hear('c', '横浜', 10.9);
assert.equal(r.judge(13.9), null);
assert.equal(r.judge(14).result, 'unclear');
r.hear('d', '上野', 15);                                    // 中断中に届いた声は
r.open(1, 16, 17); r.voice(16.5); r.hear('d', '上野', 16.6);
assert.equal(r.turns[0].answer, null);                      // 再開後の手番に混ざらない

const pref = makeFinder(PREFS);
assert.equal(Object.keys(PREFS).length, 47);
assert.deepEqual(pref('東京都 京都府 福岡山口'), ['東京', '京都', '福岡', '山口']);
for (const { name, dict } of THEMES) if (dict) for (const [k, as] of Object.entries(dict))
  for (const a of [k, ...as]) assert.deepEqual(makeFinder(dict)(a), [k], `${name}: ${a}`);

const f = new Round(null, 3);                               // 自由なお題
f.open(0, 1, 2); f.open(1, 3, 4); f.open(0, 5, 6);
f.voice(1.2); f.hear('a', 'えっとりん', 1.4); f.hear('a', 'えっとりんご', 1.6);
f.voice(3.2);
assert.equal(f.hear('a', 'えっとりんご', 3.3), 'りんご');     // 伸びていなければ次の人に渡さない
assert.equal(f.turns[1].answer, null);
f.hear('a', 'えっとりんごいちご', 3.9);
assert.equal(f.judge(4.1).turn.answer, 'りんご');
assert.equal(f.judge(4.1).turn.answer, 'いちご');
f.voice(5.2); f.hear('b', 'リンゴ', 5.8);
assert.equal(f.judge(6.1).result, 'dup');                   // かな・カナの違いは同じ答え
f.hear('b', 'リンゴみんなの声', 6.5);                        // 中断中の声は再開後に混ざらない
f.open(1, 7, 8); f.voice(7.2); f.hear('b', 'リンゴみんなの声', 7.3);
assert.equal(f.turns[0].answer, null);
f.hear('b', 'リンゴみんなの声バナナ', 7.6);
assert.equal(f.turns[0].answer, 'バナナ');
assert.equal(f.owner(null), undefined);                     // 無回答でも落ちない
console.log('ok');
