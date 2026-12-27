// 実行: node --test tests/logic.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildView, compareTasks, isMorning, isOverdue, makeBackup, normalizeTask, parseBackup, formatDeadline, consultTask, consultList, parseChat, chatRequest } from '../logic.js';

let n = 0;
const T = (title, o = {}) => normalizeTask({ id: `t${n}`, title, createdAt: ++n, ...o });
const at = (h, m = 0, s = 0) => new Date(2026, 5, 10, h, m, s);
const names = (l) => l.map((t) => t.title);

test('並び順: 締め切り→緊急度→重要度→作成順、締め切りなしは最後', () => {
  const list = [
    T('なし', { urgency: 'high', importance: 'high' }),
    T('後の日', { date: '2026-06-12', urgency: 'high' }),
    T('緊急中・重要中・先に作成', { date: '2026-06-11', time: '10:00' }),
    T('緊急中・重要中・後に作成', { date: '2026-06-11', time: '10:00' }),
    T('緊急中・重要高', { date: '2026-06-11', time: '10:00', importance: 'high' }),
    T('緊急高・重要低', { date: '2026-06-11', time: '10:00', urgency: 'high', importance: 'low' }),
    T('緊急低・重要高', { date: '2026-06-11', time: '10:00', urgency: 'low', importance: 'high' }),
    T('期限切れ', { date: '2026-06-09', urgency: 'low', importance: 'low' }),
  ];
  const want = ['期限切れ', '緊急高・重要低', '緊急中・重要高', '緊急中・重要中・先に作成', '緊急中・重要中・後に作成', '緊急低・重要高', '後の日', 'なし'];
  assert.deepEqual(names([...list].sort(compareTasks)), want);
  assert.deepEqual(names([...list].reverse().sort(compareTasks)), want);
});

test('時刻なしは23:59と同じ扱い', () => {
  const none = T('時刻なし', { date: '2026-06-10' });
  const same = T('23:59', { date: '2026-06-10', time: '23:59', urgency: 'high' });
  const before = T('23:58', { date: '2026-06-10', time: '23:58', urgency: 'low' });
  assert.deepEqual(names([none, same, before].sort(compareTasks)), ['23:58', '23:59', '時刻なし']);
  assert.equal(isOverdue(none, at(23, 58, 59)), false);
  assert.equal(isOverdue(none, new Date(2026, 5, 11)), true);
  assert.equal(isOverdue({ ...none, done: true }, new Date(2026, 5, 11)), false);
});

test('午前の判定: 5:00〜11:59', () => {
  assert.deepEqual([at(4, 59, 59), at(5), at(11, 59, 59), at(12), at(0)].map(isMorning), [false, true, true, false, false]);
});

test('午前のおすすめ: 重要度高を最大3件、重複なし、残りは通常順', () => {
  const list = [
    T('低', { date: '2026-06-09', importance: 'low' }),
    T('高4', { importance: 'high' }),
    T('高3', { date: '2026-06-13', importance: 'high' }),
    T('高1', { date: '2026-06-09', importance: 'high' }),
    T('高2', { date: '2026-06-12', importance: 'high' }),
    T('高・完了', { date: '2026-06-01', importance: 'high', done: true }),
    T('高・私用', { date: '2026-06-01', importance: 'high', category: 'private' }),
  ];
  const am = buildView(list, 'work', at(11, 59));
  assert.deepEqual(names(am.picks), ['高1', '高2', '高3']);
  assert.deepEqual(names(am.rest), ['低', '高4']);
  assert.deepEqual(names(am.done), ['高・完了']);
  const pm = buildView(list, 'work', at(12));
  assert.deepEqual(pm.picks, []);
  assert.deepEqual(names(pm.rest), ['高1', '低', '高2', '高3', '高4']);
  assert.deepEqual(names(buildView(list, 'all', at(9)).picks), ['高・私用', '高1', '高2']);
  assert.deepEqual(names(buildView(list, 'private', at(12)).rest), ['高・私用']);
});

test('バックアップ: 往復で同じ内容、不正なファイルは拒否', () => {
  const list = [T('a', { date: '2026-06-10', time: '09:30' }), T('b', { done: true, doneAt: 5, category: 'private' })];
  assert.deepEqual(parseBackup(makeBackup(list, at(9))), { tasks: list, skipped: 0 });
  for (const bad of ['', 'x', 'null', '[]', '{"tasks":[]}', '{"app":"todo","tasks":[{"title":" "}]}']) assert.throws(() => parseBackup(bad));
  const odd = parseBackup('{"app":"todo","tasks":[{"title":"x","id":"1","date":"2026-02-31","time":"10:00","urgency":"constructor"},{"title":"y","id":"1"},{}]}');
  assert.equal(odd.skipped, 1);
  assert.equal(odd.tasks[0].date + odd.tasks[0].time + odd.tasks[0].urgency, 'mid');
  assert.notEqual(odd.tasks[0].id, odd.tasks[1].id);
});

test('締め切りの表示', () => {
  assert.equal(formatDeadline(T('a', { date: '2026-06-10', time: '18:00' }), at(9)), '今日 18:00');
  assert.equal(formatDeadline(T('a', { date: '2026-06-15' }), at(9)), '6/15(月)');
  assert.equal(formatDeadline(T('a', { date: '2027-01-01' }), at(9)), '2027/1/1(金)');
});

test('Claudeへの相談文', () => {
  const a = T('見積書', { date: '2026-06-09', time: '18:00', urgency: 'high' });
  const one = consultTask(a, at(9, 5));
  assert.match(one, /現在の日時:2026-06-10\(水\) 09:05/);
  assert.match(one, /見積書\(区分:仕事、締め切り:2026-06-09\(火\) 18:00【期限切れ】、緊急度:高、重要度:中\)/);
  const list = consultList([T('後', { importance: 'high' }), a, T('済', { done: true }), T('私用', { category: 'private' })], 'work', at(9));
  assert.match(list, /一覧\(2件\):\n1\. 見積書.*\n2\. 後\(区分:仕事、締め切り:なし/);
  assert.doesNotMatch(list, /済\(|私用\(/);
});

test('チャットの読み取り', () => {
  const now = at(9);
  const brief = (text) => parseChat(text, 'private', now).map((t) => [t.title, t.category, t.date, t.time, t.urgency, t.importance].join('/'));
  // 決まった形の行があれば、前後の説明や箇条書きは無視する
  assert.deepEqual(brief('はい、まとめます。\n- 説明の箇条書き\n```\n- 見積書を確認 | 仕事 | 2026-12-28 15:00 | 緊急:高 | 重要:低\n- **予約** | プライベート | なし | 緊急:中 | 重要:中\n```\n以上です。'),
    ['見積書を確認/work/2026-12-28/15:00/high/low', '予約/private///mid/mid']);
  // 表・全角・表記ゆれ・年の省略
  assert.deepEqual(brief('| タスク | 区分 | 締め切り |\n|---|---|---|\n| A | 仕事 | 7月1日(水) 9:05 |\nB ｜ 緊急度:高 ｜ 明日\n1. C | 1/5 | 重要度:高\n- D | メモ | 仕事'),
    ['A/work/2026-07-01/09:05/mid/mid', 'B/private/2026-06-11//high/mid', 'C/private/2027-01-05//mid/high', 'D | メモ/work///mid/mid']);
  // ありえない日付は締め切りなしにする
  assert.deepEqual(brief('- A | 仕事 | 2026-02-31 10:00'), ['A/work///mid/mid']);
  // 普通の箇条書き、ただの行
  assert.deepEqual(brief('# 見出し\nやること:\n1. **電話**する\n・[資料](https://x.jp)を読む\n- [ ] 3.5%に直す').map((s) => s.split('/private')[0]), ['電話する', '資料を読む', '3.5%に直す']);
  assert.deepEqual(brief('牛乳\n\n3.5インチの箱').length, 2);
  assert.deepEqual(brief(' \n---\n'), []);
  assert.equal(new Set(parseChat('- a\n- a', 'work', now).map((t) => t.id)).size, 2);
  // 頼み方の文そのものを貼っても、決まった形のタスクとは読まない
  assert.ok(!brief(chatRequest(now)).some((s) => /high|low/.test(s)));
});
