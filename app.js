import {
  CATEGORIES, LEVELS, buildView, chatRequest, consultList, consultTask, dateKey, formatDeadline, isOverdue,
  makeBackup, newId, normalizeTasks, parseBackup, parseChat,
} from './logic.js';

const $ = (id) => document.getElementById(id);

/* ---------- 保存 ---------- */

// github.io の同じアドレスを使う他のアプリと混ざらない名前にする
const KEYS = { tasks: 'my-todo:tasks', tab: 'my-todo:tab', category: 'my-todo:last-category' };

function read(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key, value) {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}

function loadTasks() {
  const raw = read(KEYS.tasks);
  if (!raw) return [];
  try {
    return normalizeTasks(JSON.parse(raw));
  } catch {
    write(`${KEYS.tasks}:broken`, raw); // 読めないデータも捨てずに控えておく
    return [];
  }
}

let tasks = loadTasks();
let tab = ['work', 'private', 'all'].includes(read(KEYS.tab)) ? read(KEYS.tab) : 'work';
let lastCategory = read(KEYS.category) === 'private' ? 'private' : 'work';
let saved = true;

function commit(next) {
  tasks = next;
  saved = write(KEYS.tasks, JSON.stringify(tasks));
  render();
  if (!saved) showToast('保存できませんでした。バックアップを書き出してください');
  return saved;
}

/* ---------- 表示 ---------- */

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function taskHtml(t, now) {
  const overdue = isOverdue(t, now);
  const title = escapeHtml(t.title);
  const level = (label, v) => `<span class="level-${v}">${label}:${LEVELS[v]}</span>`;
  return `<li class="task${t.done ? ' is-done' : ''}${overdue ? ' is-overdue' : ''}" data-id="${escapeHtml(t.id)}">
    <button type="button" class="check" data-act="toggle" aria-pressed="${t.done}" aria-label="${title}を${t.done ? '未完了に戻す' : '完了にする'}"><i>${t.done ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l5 5L19 7"/></svg>' : ''}</i></button>
    <button type="button" class="body" data-act="edit"><span class="title">${title}</span><span class="meta">${
      tab === 'all' ? `<span class="cat cat-${t.category}">${CATEGORIES[t.category]}</span>` : ''
    }<span class="due">${overdue ? '期限切れ ' : ''}${formatDeadline(t, now)}</span>${level('緊急', t.urgency)}${level('重要', t.importance)}</span></button>
  </li>`;
}

// 内容が変わったときだけ書き換える(毎分の更新でタップ操作を邪魔しないため)
const lastHtml = new Map();
function setList(id, list, now) {
  const html = list.map((t) => taskHtml(t, now)).join('');
  if (lastHtml.get(id) === html) return;
  lastHtml.set(id, html);
  $(id).innerHTML = html;
}

function render() {
  const now = new Date();
  const { picks, rest, done } = buildView(tasks, tab, now);
  setList('picks-list', picks, now);
  setList('open-list', rest, now);
  setList('done-list', done, now);
  $('picks').hidden = !picks.length;
  $('empty').hidden = picks.length + rest.length > 0;
  $('done').hidden = !done.length;
  $('done-count').textContent = `${done.length}件`;
  for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-pressed', b.dataset.tab === tab);
  $('quick-cat').hidden = tab !== 'all';
  for (const r of $('quick').elements.quickCategory) r.checked = r.value === lastCategory;
}

let toastTimer;
let undoAction = null;
function showToast(text, undo = null) {
  clearTimeout(toastTimer);
  undoAction = undo;
  $('toast-text').textContent = text;
  $('toast-undo').hidden = !undo;
  $('toast').hidden = false;
  toastTimer = setTimeout(hideToast, undo ? 8000 : 5000);
}
function hideToast() {
  $('toast').hidden = true;
  undoAction = null;
}
$('toast-undo').addEventListener('click', () => {
  const undo = undoAction;
  hideToast();
  undo?.();
});

/* ---------- タブ・一覧 ---------- */

document.querySelector('.tabs').addEventListener('click', (e) => {
  const button = e.target.closest('[data-tab]');
  if (!button) return;
  tab = button.dataset.tab;
  write(KEYS.tab, tab);
  render();
  scrollTo(0, 0);
});

document.querySelector('main').addEventListener('click', (e) => {
  const button = e.target.closest('[data-act]');
  if (!button) return;
  const id = button.closest('.task').dataset.id;
  if (button.dataset.act === 'edit') openEditor(tasks.find((t) => t.id === id));
  else {
    commit(tasks.map((t) => (t.id === id
      ? { ...t, done: !t.done, doneAt: t.done ? null : Date.now() }
      : t)));
  }
});

/* ---------- 追加 ---------- */

const quick = $('quick').elements;
const defaultCategory = () => (tab === 'all' ? lastCategory : tab);

function rememberCategory(category) {
  lastCategory = category;
  write(KEYS.category, category);
}

function addTask(fields) {
  const task = {
    id: newId(), ...fields, done: false, doneAt: null, createdAt: Date.now(),
  };
  rememberCategory(task.category);
  commit([...tasks, task]);
  const row = document.querySelector(`.task[data-id="${CSS.escape(task.id)}"]`);
  row?.classList.add('is-new');
  row?.scrollIntoView({ block: 'nearest' });
}

// 時刻は日付があるときだけ入力できる
function syncWhen(date, time) {
  if (!date.value) time.value = '';
  time.disabled = !date.value;
  for (const input of [date, time]) input.classList.toggle('empty', !input.value);
}
function syncQuick() {
  syncWhen(quick.quickDate, quick.quickTime);
  $('quick-clear').hidden = !quick.quickDate.value;
}
for (const input of [quick.quickDate, quick.quickTime]) {
  input.addEventListener('input', syncQuick);
  input.addEventListener('change', syncQuick);
}
$('quick-clear').addEventListener('click', () => {
  quick.quickDate.value = '';
  syncQuick();
});
syncQuick();

$('quick').addEventListener('change', (e) => {
  if (e.target.name === 'quickCategory') rememberCategory(e.target.value);
});
$('quick').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('quick-title');
  const title = input.value.trim();
  if (title) {
    const task = {
      title,
      category: defaultCategory(),
      date: quick.quickDate.value,
      time: quick.quickTime.value,
      urgency: quick.quickUrgency.value,
      importance: quick.quickImportance.value,
    };
    e.target.reset(); // 次のタスクのために「中・締め切りなし」へ戻す
    syncQuick();
    addTask(task);
  }
  input.focus(); // 続けて入力できるようにキーボードを出したままにする
});

/* ---------- 編集画面 ---------- */

const editor = $('editor');
const form = $('editor-form');
const field = form.elements;
let editingId = null;

function syncDateFields() {
  syncWhen(field.date, field.time);
  $('clear-date').disabled = !field.date.value;
  $('clear-time').disabled = !field.time.value;
}

function openEditor(task) {
  editingId = task.id;
  for (const name of ['title', 'category', 'date', 'time', 'urgency', 'importance']) field[name].value = task[name];
  $('title-error').hidden = true;
  $('consult-task-field').hidden = task.done;
  $('consult-task-status').textContent = CONSULT_HINT;
  syncDateFields();
  editor.showModal();
  editor.scrollTop = 0;
}

for (const name of ['date', 'time']) {
  field[name].addEventListener('input', syncDateFields);
  field[name].addEventListener('change', syncDateFields);
  $(`clear-${name}`).addEventListener('click', () => {
    field[name].value = '';
    syncDateFields();
  });
}

const editorValues = () => ({
  title: field.title.value.trim(),
  category: field.category.value,
  date: field.date.value,
  time: field.time.value,
  urgency: field.urgency.value,
  importance: field.importance.value,
});

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const values = editorValues();
  const { title } = values;
  $('title-error').hidden = !!title;
  if (!title) {
    field.title.focus();
    return;
  }
  editor.close();
  commit(tasks.map((t) => (t.id === editingId ? { ...t, ...values } : t)));
});

$('delete').addEventListener('click', () => {
  const index = tasks.findIndex((t) => t.id === editingId);
  editor.close();
  if (index < 0) return;
  const removed = tasks[index];
  if (!commit(tasks.filter((t) => t !== removed))) return;
  showToast('タスクを削除しました', () => {
    commit([...tasks.slice(0, index), removed, ...tasks.slice(index)]);
  });
});

for (const b of document.querySelectorAll('[data-close]')) {
  b.addEventListener('click', () => b.closest('dialog').close());
}

/* ---------- Claudeに相談 ---------- */

const CONSULT_HINT = '相談文をコピーしてClaudeを開きます。入力欄に貼り付けて送ってください。';

// リンクとして開くので、画面の移動はブラウザに任せてここではコピーだけを行う
function setupCopy(id, makeText, copied = 'コピーしました。Claudeの入力欄に貼り付けて送ってください。') {
  $(id).addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(makeText());
      $(`${id}-status`).textContent = copied;
    } catch {
      $(`${id}-status`).textContent = 'コピーできませんでした。もう一度押してください。';
    }
  });
}
setupCopy('consult-task', () => consultTask({ ...editorValues(), done: false }, new Date()));
setupCopy('consult-list', () => consultList(tasks, tab, new Date()));

/* ---------- チャットから追加 ---------- */

let chatItems = [];
const chatChecks = () => [...$('chat-list').querySelectorAll('input')];

function syncChatCount() {
  const count = chatChecks().filter((c) => c.checked).length;
  $('chat-count').textContent = chatItems.length ? `${chatItems.length}件中${count}件を追加します` : 'タスクが見つかりません';
  $('chat-add').disabled = !count;
}

function renderChat() {
  const now = new Date();
  const text = $('chat-text').value;
  chatItems = parseChat(text, defaultCategory(), now);
  const existing = new Set(tasks.filter((t) => !t.done).map((t) => t.title));
  $('chat-list').innerHTML = chatItems.map((t) => {
    const known = existing.has(t.title);
    return `<li><label class="pick"><input type="checkbox"${known ? '' : ' checked'}><span class="body"><span class="title">${escapeHtml(t.title)}</span><span class="meta">${
      known ? '<strong>登録済み</strong>' : ''
    }<span class="cat cat-${t.category}">${CATEGORIES[t.category]}</span><span>${formatDeadline(t, now)}</span><span>緊急:${LEVELS[t.urgency]}</span><span>重要:${LEVELS[t.importance]}</span></span></span></label></li>`;
  }).join('');
  $('chat-preview').hidden = !text.trim();
  syncChatCount();
}

$('open-chat').addEventListener('click', () => {
  $('backup').close();
  $('chat-text').value = '';
  $('chat-request-status').textContent = 'チャットの最後に貼り付けて送ると、読み取りやすい形でまとめてくれます。';
  renderChat();
  $('chat').showModal();
  $('chat').scrollTop = 0;
});
$('chat-text').addEventListener('input', renderChat);
$('chat-list').addEventListener('change', syncChatCount);
setupCopy('chat-request', () => chatRequest(new Date()), 'コピーしました。Claudeのチャットに貼り付けて送ってください。');

$('chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const checks = chatChecks();
  const added = chatItems.filter((_, i) => checks[i].checked);
  if (!added.length) return;
  $('chat').close();
  if (!commit([...tasks, ...added])) return;
  const elsewhere = added.filter((t) => tab !== 'all' && t.category !== tab).length;
  const ids = new Set(added.map((t) => t.id));
  showToast(`${added.length}件を追加しました${elsewhere ? `(うち${elsewhere}件は別のタブ)` : ''}`, () => {
    commit(tasks.filter((t) => !ids.has(t.id)));
  });
});

/* ---------- メニュー・バックアップ ---------- */

$('open-backup').addEventListener('click', () => {
  const count = tasks.filter((t) => !t.done && (tab === 'all' || t.category === tab)).length;
  $('consult-list-field').hidden = !count;
  $('consult-list').textContent = `${tab === 'all' ? 'すべて' : CATEGORIES[tab]}の未完了${count}件を相談`;
  $('consult-list-status').textContent = CONSULT_HINT;
  $('backup').showModal();
});

function download(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

$('export').addEventListener('click', async () => {
  const now = new Date();
  const file = new File([makeBackup(tasks, now)], `todo-backup-${dateKey(now)}.json`, { type: 'application/json' });
  if (!navigator.canShare?.({ files: [file] })) {
    download(file);
    return;
  }
  try {
    await navigator.share({ files: [file] });
  } catch (err) {
    if (err.name !== 'AbortError') download(file); // AbortError は利用者が共有を閉じただけ
  }
});

$('import').addEventListener('click', () => $('import-file').click());
$('import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  let result;
  try {
    result = parseBackup(await file.text());
  } catch {
    $('backup').close();
    showToast('このファイルは読み込めませんでした。今のタスクはそのままです');
    return;
  } finally {
    e.target.value = '';
  }
  const count = result.tasks.length;
  if (!confirm(`今の${tasks.length}件を、ファイルの${count}件に置き換えますか?`)) return;
  const previous = tasks;
  $('backup').close();
  if (!commit(result.tasks)) return;
  const skipped = result.skipped ? `(${result.skipped}件は読み込めず除外)` : '';
  showToast(`${count}件を読み込みました${skipped}`, () => commit(previous));
});

/* ---------- 時刻による自動更新 ---------- */

// 毎分0秒に表示を見直す(12:00の切り替え、期限切れ、日付の変わり目)
function scheduleTick() {
  setTimeout(() => {
    render();
    scheduleTick();
  }, 60000 - (Date.now() % 60000) + 20);
}
scheduleTick();

// アプリを開き直したとき。iPhoneでは裏にいる間タイマーが止まるため必要
function refresh() {
  if (document.visibilityState !== 'visible') return;
  if (saved) tasks = loadTasks();
  render();
}
document.addEventListener('visibilitychange', refresh);
addEventListener('pageshow', refresh);
addEventListener('focus', refresh);
addEventListener('storage', refresh);

/* ---------- 画面下部とキーボード ---------- */

const viewport = window.visualViewport;
function placeBottom() {
  const typing = document.activeElement === $('quick-title');
  const hidden = viewport && viewport.scale === 1 ? innerHeight - viewport.height - viewport.offsetTop : 0;
  document.documentElement.style.setProperty('--kb', `${typing ? Math.max(0, Math.round(hidden)) : 0}px`);
  document.documentElement.classList.toggle('kb-open', typing && !!viewport && innerHeight - viewport.height > 120);
}
viewport?.addEventListener('resize', placeBottom);
viewport?.addEventListener('scroll', placeBottom);
$('quick-title').addEventListener('focus', placeBottom);
$('quick-title').addEventListener('blur', placeBottom);

new ResizeObserver(([entry]) => {
  document.documentElement.style.setProperty('--bottom-h', `${Math.ceil(entry.target.offsetHeight)}px`);
}).observe($('bottom'));

render();

/* ---------- オフライン対応 ---------- */

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
navigator.storage?.persist?.().catch(() => {});
