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

最初の一歩と、完了までの手順を具体的に教えてください。判断に必要な情報が足りなければ、先に質問してください。`;
}

export function consultList(tasks, tab, now) {
  const { picks, rest } = buildView(tasks, tab, now);
  const open = [...picks, ...rest].sort(compareTasks);
  return `未完了のタスクについて、今日の進め方を相談させてください。

${consultNow(now)}
タスク一覧(${open.length}件):
${open.map((t, i) => `${i + 1}. ${consultLine(t, now)}`).join('\n')}

今日は何から始めるべきか、順番と理由を教えてください。後回しにしてよいものがあれば、それも教えてください。`;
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
