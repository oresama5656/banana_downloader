# 🍌 Banana Downloader

**Gemini（gemini.google.com）で生成した画像を一括ダウンロードするUserScript。**

DOM操作とURL直接取得で安定動作。スクロールに合わせて画像を自動検出し、個別ダウンロードします。

---

## ✨ 特徴

- **自動スキャン** — スクロールすると画像を自動検出（MutationObserver + scrollイベント）
- **差分ダウンロード** — ダウンロード済み画像を記憶し、新しい画像だけダウンロード
- **連番継続** — 複数回に分けてダウンロードしても連番が途切れない
- **最新順** — チャット最下部（最新）の画像から `gemini_001`, `gemini_002`... と連番
- **フルサイズ取得** — Google CDNのサイズ制限パラメータを自動除去
- **CORS回避** — `GM_xmlhttpRequest` で cross-origin 画像も取得可能

---

## 📦 セットアップ

### 方法1: UserScript（推奨）

1. ブラウザに [Tampermonkey](https://www.tampermonkey.net/) をインストール
2. `banana_downloader.user.js` を開く
3. 内容をすべてコピー
4. Tampermonkeyダッシュボード → 「+」 → 貼り付け → 保存（Ctrl+S）
5. `gemini.google.com` を開くと右下に 🍌 ボタンが表示される

### 方法2: ブックマークレット（お手軽版）

外部依存なし、現在表示中の画像のみダウンロード（自動スキャン・差分ダウンロードなし）。

1. `banana_downloader_bookmarklet.js` を開く
2. `javascript:(function(){...})();` の部分をコピー
3. ブラウザで新しいブックマークを作成
4. **URL欄** にコピーしたコードを貼り付けて保存
5. Geminiで画像生成後、ブックマークをクリック

---

## 🎮 使い方（UserScript版）

1. **🍌 ボタンをクリック** → パネルが開く
2. **チャットを上にスクロール** → 画像が自動で検出される（バッジに新規画像数が表示）
3. **「� N枚をダウンロード」をクリック** → 新しい画像だけダウンロード開始
4. **さらにスクロール** → 新たに検出された画像のみ追加ダウンロード可能

> 連番は前回のダウンロードから継続されます。  
> 例: 1回目 5枚 → `gemini_001`〜`005`、2回目 3枚 → `gemini_006`〜`008`

---

## 🔧 トラブルシューティング

### 画像が検出されない場合

GeminiはUIが頻繁にアップデートされます。画像が検出されない場合：

1. ブラウザのDevTools（F12）を開く
2. 生成画像の `<img>` 要素を確認
3. `banana_downloader.user.js` の `CONFIG.selectors.generatedImages` にセレクターを追加

### CORS エラーが出る場合

UserScript版は `GM_xmlhttpRequest` を使用しているため、通常はCORS制約を回避できます。ブックマークレット版で問題が出る場合はUserScript版をご利用ください。

---

## ライセンス

MIT License
