// 画面に依存しない処理(並び順・絞り込み・午前のおすすめ・データ検証)

export const CATEGORIES = { work: '仕事', private: 'プライベート' };
export const LEVELS = { high: '高', mid: '中', low: '低' };
const RANK = { high: 0, mid: 1, low: 2 };
const NO_DEADLINE = '9999-99-99T99:99';
const pad = (n) => String(n).padStart(2, '0');

export const dateKey = (d) =>
  `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// 端末の現地時刻のまま文字列で比較する。時刻なしは23:59、締め切りなしは最後。
const deadlineKey = (t) => (t.date ? `${t.date}T${t.time || '23:59'}` : NO_DEADLINE);

export function deadlineDate(t) {
  if (!t.date) return null;
  const [y, m, d] = t.date.split('-').map(Number);
  const [h, mi] = (t.time || '23:59').split(':').map(Number);
  return new Date(y, m - 1, d, h, mi);
}

export function isOverdue(t, now) {
  return !t.done && !!t.date && deadlineDate(t) < now;
}

export function compareTasks(a, b) {
  const ka = deadlineKey(a);
  const kb = deadlineKey(b);
  if (ka !== kb) return ka < kb ? -1 : 1;
  return RANK[a.urgency] - RANK[b.urgency]
    || RANK[a.importance] - RANK[b.importance]
    || a.createdAt - b.createdAt;
}

export function isMorning(now) {
  const h = now.getHours();
  return h >= 5 && h < 12;
}

// 表示中のタブに出す内容を { picks, rest, done } に分ける
export function buildView(tasks, tab, now) {
  const visible = tasks.filter((t) => tab === 'all' || t.category === tab);
  const open = visible.filter((t) => !t.done).sort(compareTasks);
  const picks = isMorning(now) ? open.filter((t) => t.importance === 'high').slice(0, 3) : [];
  return {
    picks,
    rest: open.filter((t) => !picks.includes(t)),
    done: visible.filter((t) => t.done).sort((a, b) => b.doneAt - a.doneAt),
  };
}

export function formatDeadline(t, now) {
  if (!t.date) return '締め切りなし';
  const d = deadlineDate(t);
  const dayOffset = (n) => dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
  let day;
  if (t.date === dayOffset(0)) day = '今日';
  else if (t.date === dayOffset(1)) day = '明日';
  else if (t.date === dayOffset(-1)) day = '昨日';
  else {
    const year = d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()}/`;
    day = `${year}${d.getMonth() + 1}/${d.getDate()}(${'日月火水木金土'[d.getDay()]})`;
  }
  return t.time ? `${day} ${t.time}` : day;
}

// parseChat が読み取れる形を Claude に伝える文
const CHAT_FORMAT = `Todoアプリに貼り付けるので、1行に1件ずつ、次の形式でコードブロックに書いてください。
- タスク名 | 仕事かプライベート | 締め切り | 緊急:高か中か低 | 重要:高か中か低
締め切りは「2026-01-31 15:00」の形で書き、時刻がなければ日付だけ、締め切りがなければ「なし」にしてください。`;

export function chatRequest(now) {
  return `ここまでの会話から、私がやることをまとめてください。

${consultNow(now)}
${CHAT_FORMAT}`;
}

// 「|」で区切られた1項目を読み取る。タスクの項目として読めなければ null
function parseChatField(raw, now) {
  const s = raw.normalize('NFKC').replace(/\s+/g, ' ').trim();
  const category = s.replace(/^区分: ?/, '');
  for (const [key, label] of Object.entries(CATEGORIES)) if (category === label) return { category: key };
  const level = s.match(/^(緊急|重要)度?: ?([高中低])$/);
  if (level) {
    const key = Object.keys(LEVELS).find((k) => LEVELS[k] === level[2]);
    return level[1] === '緊急' ? { urgency: key } : { importance: key };
  }
  const due = s.replace(/^(締め?切り?|期限):? ?/, '');
  if (/^(なし|未定|-)$/.test(due)) return { date: '', time: '' };
  const m = due.match(/^(?:(今日|明日|明後日)|(?:(\d{4})[-/年])?(\d{1,2})[-/月](\d{1,2})日?) ?(?:\([日月火水木金土]\))? ?(?:(\d{1,2}):(\d{2}))?(?:まで)?$/);
  if (!m) return null;
  const today = dateKey(now);
  let date;
  if (m[1]) {
    const offset = { 今日: 0, 明日: 1, 明後日: 2 }[m[1]];
    date = dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset));
  } else {
    const make = (y) => `${y}-${pad(m[3])}-${pad(m[4])}`;
    date = make(m[2] || now.getFullYear());
    if (!m[2] && date < today) date = make(now.getFullYear() + 1); // 年の省略は次に来る日とみなす
  }
  return { date, time: m[5] ? `${pad(m[5])}:${m[6]}` : '' };
}

const BULLET = /^(?:[-*+–] +|[•・◦▪●○☐□] *|\d{1,3}[.、)](?!\d) *)(?:\[[ xX]?\] *)?/;

// チャットからコピーした文章をタスクの一覧にする。
// 決まった形の行があればそれだけ、なければ箇条書き、それもなければ全部の行を使う。
export function parseChat(text, category, now) {
  const lines = text.split(/\r?\n/).map((l) => l.trim())
    .filter((l) => l && !/^(```|#{1,6} |[-*_|: ]+$)/.test(l));
  const rows = lines.map((line) => {
    const cells = line.replace(BULLET, '').split(/[|｜]/).map((c) => c.trim()).filter(Boolean);
    const [first = '', ...rest] = cells;
    const extra = [];
    const fields = {};
    for (const cell of rest) {
      const parsed = parseChatField(cell, now);
      if (parsed) Object.assign(fields, parsed);
      else extra.push(cell); // 読み取れない部分は捨てずにタスク名に残す
    }
    const title = [first, ...extra].join(' | ')
      .replace(/\*\*|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim().slice(0, 200);
    return { title, fields, bullet: BULLET.test(line), structured: Object.keys(fields).length > 0 };
  }).filter((r) => r.title);
  const use = rows.some((r) => r.structured) ? rows.filter((r) => r.structured)
    : rows.some((r) => r.bullet) ? rows.filter((r) => r.bullet) : rows;
  return use.map((r) => normalizeTask({ category, ...r.fields, title: r.title, createdAt: now.getTime() }));
}

// Claudeに貼り付ける相談文。後で読んでも通じるよう、締め切りは「今日」ではなく日付で書く
function consultLine(t, now) {
  const d = deadlineDate(t);
  const due = d
    ? `${t.date}(${'日月火水木金土'[d.getDay()]})${t.time ? ` ${t.time}` : ''}${isOverdue(t, now) ? '【期限切れ】' : ''}`
    : 'なし';
  return `${t.title}(区分:${CATEGORIES[t.category]}、締め切り:${due}、緊急度:${LEVELS[t.urgency]}、重要度:${LEVELS[t.importance]})`;
}
function consultNow(now) {
  const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  return `現在の日時:${dateKey(now)}(${'日月火水木金土'[now.getDay()]}) ${time}`;
}

export function consultTask(t, now) {
  return `次のタスクの進め方を相談させてください。

${consultNow(now)}
タスク:${consultLine(t, now)}

最初の一歩と、完了までの手順を具体的に教えてください。判断に必要な情報が足りなければ、先に質問してください。

新しくタスクに加えたほうがよい作業があれば、回答の最後にまとめてください。
${CHAT_FORMAT}`;
}

export function consultList(tasks, tab, now) {
  const { picks, rest } = buildView(tasks, tab, now);
  const open = [...picks, ...rest].sort(compareTasks);
  return `未完了のタスクについて、今日の進め方を相談させてください。

${consultNow(now)}
タスク一覧(${open.length}件):
${open.map((t, i) => `${i + 1}. ${consultLine(t, now)}`).join('\n')}

今日は何から始めるべきか、順番と理由を教えてください。後回しにしてよいものがあれば、それも教えてください。

新しくタスクに加えたほうがよい作業があれば、回答の最後にまとめてください。
${CHAT_FORMAT}`;
}

export function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function validDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const [y, m, d] = s.split('-').map(Number);
  return dateKey(new Date(y, m - 1, d)) === s ? s : '';
}

const oneOf = (value, table, fallback) => (Object.hasOwn(table, value) ? value : fallback);
const timestamp = (v, fallback) => (Number.isFinite(v) ? v : fallback);

// 保存データや読み込んだファイルを正しい形にそろえる。タスク名がなければ null。
export function normalizeTask(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.title !== 'string') return null;
  const title = raw.title.trim();
  if (!title) return null;
  const date = validDate(raw.date);
  const time = date && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.time) ? raw.time : '';
  const createdAt = timestamp(raw.createdAt, Date.now());
  const done = raw.done === true;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
    title,
    category: oneOf(raw.category, CATEGORIES, 'work'),
    date,
    time,
    urgency: oneOf(raw.urgency, LEVELS, 'mid'),
    importance: oneOf(raw.importance, LEVELS, 'mid'),
    done,
    doneAt: done ? timestamp(raw.doneAt, createdAt) : null,
    createdAt,
  };
}

export function normalizeTasks(list) {
  const seen = new Set();
  return list.map(normalizeTask).filter(Boolean).map((t) => {
    const task = seen.has(t.id) ? { ...t, id: newId() } : t;
    seen.add(task.id);
    return task;
  });
}

export function makeBackup(tasks, now) {
  return JSON.stringify({ app: 'todo', version: 1, exportedAt: now.toISOString(), tasks }, null, 2);
}

// 読めないファイルなら例外を投げる(今のデータには触らない)
export function parseBackup(text) {
  const data = JSON.parse(text);
  if (!data || data.app !== 'todo' || !Array.isArray(data.tasks)) throw new Error('not a backup');
  const tasks = normalizeTasks(data.tasks);
  if (data.tasks.length && !tasks.length) throw new Error('no valid tasks');
  return { tasks, skipped: data.tasks.length - tasks.length };
}
