// 実行: node tests/e2e.cjs [スクリーンショットの保存先]  (Playwright が必要)
const { chromium, devices } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');

const root = path.join(__dirname, '..');
const shots = process.argv[2];
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
// GitHub Pages と同じく /todo/ の下で配信し、相対パスを確かめる
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const file = p === '/todo/' ? 'index.html' : p.replace(/^\/todo\//, '');
  const full = path.join(root, file);
  if (!p.startsWith('/todo/') || !fs.existsSync(full)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[path.extname(full)] || 'text/plain' }).end(fs.readFileSync(full));
});

(async () => {
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}/todo/`;
  const browser = await chromium.launch();
  const errors = [];
  const open = async (time, opts = {}) => {
    const ctx = await browser.newContext({ ...devices['iPhone SE (3rd gen)'], locale: 'ja-JP', timezoneId: 'Asia/Tokyo', ...opts });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
    await page.clock.install({ time: new Date(`2026-06-10T${time}+09:00`) });
    await page.goto(url);
    return page;
  };
  const titles = (page, id) => page.locator(`#${id} .title`).allTextContents();
  const quick = async (page, t) => { await page.fill('#quick-title', t); await page.click('#quick .primary'); };
  const detail = async (page, o) => {
    await page.fill('#quick-title', o.title);
    if (o.date) await page.fill('[name=quickDate]', o.date);
    if (o.time) await page.fill('[name=quickTime]', o.time);
    for (const k of ['Category', 'Urgency', 'Importance']) {
      const v = o[k.toLowerCase()];
      if (v) await page.check(`[name=quick${k}][value=${v}]`);
    }
    if (shots && o.time === '11:59') await page.screenshot({ path: `${shots}/filled.png` });
    await page.click('#quick .primary');
  };
  const step = async (name, fn) => { await fn(); console.log('OK', name); };

  const page = await open('11:58:30');
  await step('素早い追加・Enterで追加・空は追加しない', async () => {
    await quick(page, '電話する');
    await page.fill('#quick-title', '<b>資料</b>');
    await page.press('#quick-title', 'Enter');
    await quick(page, '   ');
    assert.deepEqual(await titles(page, 'open-list'), ['電話する', '<b>資料</b>']);
  });
  await step('詳細追加・必須チェック・おすすめ最大3件・重複なし', async () => {
    await page.fill('#quick-title', '');
    assert.ok(await page.isDisabled('[name=quickTime]'));
    await page.fill('[name=quickDate]', '2026-06-12');
    await page.fill('[name=quickTime]', '10:00');
    await page.click('#quick-clear');
    assert.equal(await page.inputValue('[name=quickTime]'), '');
    assert.ok(await page.isDisabled('[name=quickTime]'));
    await detail(page, { title: '高A', date: '2026-06-12', importance: 'high' });
    await detail(page, { title: '高B', date: '2026-06-10', time: '11:59', importance: 'high' });
    await detail(page, { title: '高C', date: '2026-06-09', importance: 'high' });
    await detail(page, { title: '高D', importance: 'high' });
    await detail(page, { title: '見積書を送る', date: '2026-06-10', urgency: 'high' });
    await page.click('[data-tab=all]');
    await detail(page, { title: '歯医者を予約', date: '2026-06-11', time: '15:00', category: 'private', importance: 'high' });
    // 追加後は初期値に戻る
    assert.ok(await page.isChecked('[name=quickUrgency][value=mid]'));
    assert.ok(await page.isChecked('[name=quickImportance][value=mid]'));
    assert.equal(await page.inputValue('[name=quickDate]'), '');
    await page.click('[data-tab=work]');
    assert.deepEqual(await titles(page, 'picks-list'), ['高C', '高B', '高A']);
    assert.deepEqual(await titles(page, 'open-list'), ['見積書を送る', '高D', '電話する', '<b>資料</b>']);
    assert.equal(await page.locator('.is-overdue .title').textContent(), '高C');
  });
  await step('タブの絞り込みと区分の初期値', async () => {
    await page.click('[data-tab=private]');
    assert.deepEqual(await titles(page, 'picks-list'), ['歯医者を予約']);
    assert.equal(await page.isVisible('.cat'), false);
    await quick(page, '牛乳を買う');
    assert.deepEqual(await titles(page, 'open-list'), ['牛乳を買う']);
    await page.click('[data-tab=all]');
    assert.equal(await page.locator('main .task').count(), 9);
    assert.equal(await page.locator('main .cat').count(), 9);
    assert.ok(await page.isChecked('[name=quickCategory][value=private]'));
    if (shots) await page.screenshot({ path: `${shots}/morning.png` });
  });
  await step('11:59は表示、12:00に開いたまま自動で消える', async () => {
    await page.clock.runFor(60000); // 11:59台
    assert.ok(await page.isVisible('#picks'));
    await page.clock.runFor(60000); // 12:00台
    assert.equal(await page.isVisible('#picks'), false);
    assert.deepEqual(await titles(page, 'open-list'), ['高C', '高B', '見積書を送る', '歯医者を予約', '高A', '高D', '電話する', '<b>資料</b>', '牛乳を買う']);
    assert.equal(await page.locator('.is-overdue').count(), 2); // 11:59締め切りも期限切れに
  });
  await step('開き直したときに更新(翌朝5:00)', async () => {
    await page.clock.setSystemTime(new Date('2026-06-11T04:59:59+09:00'));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    assert.equal(await page.isVisible('#picks'), false);
    await page.clock.setSystemTime(new Date('2026-06-11T05:00:00+09:00'));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    assert.ok(await page.isVisible('#picks'));
  });
  await step('完了・未完了の切り替え、折りたたみ', async () => {
    await page.click('.task:has-text("電話する") .check');
    assert.equal(await page.isVisible('#done-list .title'), false);
    await page.click('#done summary');
    assert.deepEqual(await titles(page, 'done-list'), ['電話する']);
    await page.click('#done-list .check');
    assert.ok((await titles(page, 'open-list')).includes('電話する'));
    await page.click('.task:has-text("電話する") .check');
  });
  await step('編集・削除・元に戻す', async () => {
    await page.click('.task:has-text("高D") .body');
    assert.equal(await page.inputValue('[name=title]'), '高D');
    await page.fill('[name=title]', ' ');
    await page.click('.strong');
    assert.ok(await page.isVisible('#title-error'));
    await page.fill('[name=title]', '編集後');
    await page.click('.strong');
    const before = await titles(page, 'open-list');
    await page.click('.task:has-text("編集後") .body');
    await page.click('#delete');
    assert.ok(!(await titles(page, 'open-list')).includes('編集後'));
    if (shots) await page.screenshot({ path: `${shots}/undo.png` });
    await page.click('#toast-undo');
    assert.deepEqual(await titles(page, 'open-list'), before);
  });
  await step('再読み込み後もデータとタブを保持', async () => {
    const all = await page.locator('main .title').allTextContents();
    await page.reload();
    assert.deepEqual(await page.locator('main .title').allTextContents(), all);
    assert.equal(await page.getAttribute('[data-tab=all]', 'aria-pressed'), 'true');
  });
  await step('バックアップの書き出し・読み込み・元に戻す', async () => {
    const all = await page.locator('main .title').allTextContents();
    await page.evaluate(() => { navigator.canShare = undefined; });
    await page.click('#open-backup');
    if (shots) await page.screenshot({ path: `${shots}/backup.png` });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#export')]);
    assert.equal(dl.suggestedFilename(), 'todo-backup-2026-06-11.json');
    const text = fs.readFileSync(await dl.path(), 'utf8');
    const file = (s) => ({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(s) });
    await page.setInputFiles('#import-file', file('こわれたファイル'));
    await page.waitForSelector('#toast:has-text("読み込めませんでした")');
    assert.deepEqual(await page.locator('main .title').allTextContents(), all);
    page.on('dialog', (d) => d.accept());
    await page.click('#open-backup');
    await page.setInputFiles('#import-file', file('{"app":"todo","tasks":[{"title":"だけ"}]}'));
    await page.waitForSelector('#toast:has-text("1件を読み込みました")');
    assert.deepEqual(await page.locator('main .title').allTextContents(), ['だけ']);
    await page.click('#open-backup');
    await page.setInputFiles('#import-file', file(text));
    await page.waitForFunction((n) => document.querySelectorAll('main .task').length === n, all.length);
    assert.deepEqual(await page.locator('main .title').allTextContents(), all);
  });
  await step('Claudeに相談: コピーして開く・編集中の内容も反映', async () => {
    const ctx = page.context();
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
    await ctx.route('https://claude.ai/**', (r) => r.fulfill({ contentType: 'text/html', body: 'claude' }));
    const consult = async (id) => {
      const [popup] = await Promise.all([ctx.waitForEvent('page'), page.click(id)]);
      await popup.waitForLoadState();
      assert.equal(popup.url(), 'https://claude.ai/new'); // タスクの内容をURLに含めない
      await popup.close();
      await page.waitForSelector(`${id}-status:has-text("コピーしました")`);
      await page.bringToFront();
      return page.evaluate(() => navigator.clipboard.readText());
    };
    await page.click('.task:has-text("見積書を送る") .body');
    await page.fill('[name=title]', '見積書を直す');
    if (shots) await page.locator('#editor').evaluate((d) => { d.scrollTop = 9999; });
    if (shots) await page.screenshot({ path: `${shots}/editor.png` });
    assert.match(await consult('#consult-task'), /タスク:見積書を直す\(区分:仕事/);
    await page.click('#editor [data-close]');
    await page.click('[data-tab=private]');
    await page.click('#open-backup');
    if (shots) await page.screenshot({ path: `${shots}/menu.png` });
    const text = await consult('#consult-list');
    assert.match(text, /一覧\(2件\)/);
    assert.match(text, /1\. 歯医者を予約/);
    assert.doesNotMatch(text, /見積書/);
    await page.click('#backup [data-close]');
    await page.click('[data-tab=all]');
    await page.click('#done summary');
    await page.click('#done-list .body');
    assert.equal(await page.isVisible('#consult-task'), false);
    await page.click('#editor [data-close]');
    await page.click('#done summary');
  });
  await step('チャットから追加: 確認・選択・登録済み・元に戻す', async () => {
    const before = await page.locator('main .title').allTextContents();
    await page.click('[data-tab=work]');
    await page.click('#open-backup');
    await page.click('#open-chat');
    assert.ok(await page.isDisabled('#chat-add'));
    await page.click('#chat-request');
    await page.waitForSelector('#chat-request-status:has-text("コピーしました")');
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /ここまでの会話から/);
    await page.fill('#chat-text', 'まとめました。\n- 見積書を送る | 仕事 | なし | 緊急:中 | 重要:中\n- <i>契約</i>を確認 | 仕事 | 2026-06-20 15:00 | 緊急:高 | 重要:低\n- 掃除 | プライベート | なし | 緊急:低 | 重要:低\n- 不要 | 仕事 | なし');
    assert.equal(await page.textContent('#chat-count'), '4件中3件を追加します');
    assert.match(await page.textContent('#chat-list li:first-child'), /登録済み/);
    await page.click('#chat-list li:last-child');
    assert.equal(await page.textContent('#chat-count'), '4件中2件を追加します');
    if (shots) await page.screenshot({ path: `${shots}/chat.png` });
    await page.click('#chat-add');
    assert.match(await page.textContent('#toast-text'), /2件を追加しました\(うち1件は別のタブ\)/);
    assert.ok((await titles(page, 'open-list')).includes('<i>契約</i>を確認'));
    await page.click('[data-tab=all]');
    assert.equal(await page.locator('main .task').count(), before.length + 2);
    await page.click('#toast-undo');
    assert.deepEqual(await page.locator('main .title').allTextContents(), before);
  });
  await step('ボタン44px以上・入力欄16px以上・横はみ出しなし', async () => {
    const check = () => page.evaluate(() => {
      const bad = [];
      for (const el of document.querySelectorAll('button, summary, .consult, .pick, .seg span, .quick-cat span')) {
        const r = el.getBoundingClientRect();
        if (r.width && (r.height < 44 || r.width < 44)) bad.push(el.outerHTML.slice(0, 80));
      }
      for (const el of document.querySelectorAll('input, textarea')) if (parseFloat(getComputedStyle(el).fontSize) < 16 && el.type !== 'radio' && el.type !== 'checkbox' && !el.hidden) bad.push(el.name || el.id);
      if (document.documentElement.scrollWidth > innerWidth) bad.push('overflow');
      return bad;
    });
    assert.deepEqual(await check(), []);
    await page.click('main .body');
    assert.deepEqual(await check(), []);
    await page.click('#editor [data-close]');
    await page.click('#open-backup');
    await page.click('#open-chat');
    await page.fill('#chat-text', '- 電話\n- 買い物');
    assert.deepEqual(await check(), []);
    await page.click('#chat [data-close]');
    await page.setViewportSize({ width: 320, height: 568 });
    assert.deepEqual(await check(), []);
    await page.fill('[name=quickDate]', '2026-06-12');
    assert.deepEqual(await check(), []);
    if (shots) await page.screenshot({ path: `${shots}/small.png` });
    await page.setViewportSize({ width: 667, height: 375 });
    assert.deepEqual(await check(), []);
    if (shots) await page.screenshot({ path: `${shots}/land.png` });
    await page.click('#quick-clear');
    await page.setViewportSize({ width: 375, height: 667 });
  });
  await step('オフラインでも起動', async () => {
    await page.evaluate(() => navigator.serviceWorker.ready);
    const all = await page.locator('main .title').allTextContents();
    await new Promise((r) => { server.close(r); server.closeAllConnections(); });
    await page.reload();
    assert.deepEqual(await page.locator('main .title').allTextContents(), all);
    if (shots) {
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.screenshot({ path: `${shots}/dark.png` });
    }
  });
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('すべて成功');
})().catch((e) => { console.error(e); process.exit(1); });
