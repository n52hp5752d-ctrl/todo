# Todo

iPhoneのホーム画面に追加して使う、1人用のTodoリストです。サーバーは使わず、タスクは端末の中(localStorage)だけに保存します。「Claudeに相談」は相談文をコピーしてclaude.aiを開くだけで、自動では送信しません。「チャットから追加」は貼り付けた文章を端末内で読み取ります。

- `index.html` / `style.css` / `app.js`:画面
- `logic.js`:並び順、午前のおすすめ、バックアップの検証
- `sw.js`:オフライン対応。**アプリのファイルを変更したら、先頭の `VERSION` を必ず1つ上げる**
- `tests/`:`node --test tests/logic.test.mjs` と `node tests/e2e.cjs`(Playwrightが必要)

ビルドは不要です。GitHub Pagesで `main` ブランチの `/ (root)` を公開すれば動きます。
