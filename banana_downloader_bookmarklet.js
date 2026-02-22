/**
 * 🍌 Banana Downloader - ブックマークレット版
 *
 * 使い方:
 * 1. 下のコードをコピー
 * 2. ブラウザで新しいブックマークを作成
 * 3. URL欄に貼り付けて保存
 * 4. gemini.google.com で画像を生成した後にブックマークをクリック
 *
 * ブックマークレットURL（下記を1行にしてブックマークのURLにペースト）:
 */

// === ブックマークレット用コード（minify前） ===
// 以下を javascript: の後に続けてブックマークのURLに登録する

javascript: (function () {
    /* 設定 */
    const MIN_SIZE = 150;
    const EXCLUDE =
        /avatar|icon|emoji|logo|profile|favicon|1x1|googlelogo/i;
    const PREFIX = "gemini";

    /* 画像収集 */
    const imgs = Array.from(document.querySelectorAll("img"))
        .filter((img) => {
            const src = img.src || img.currentSrc;
            if (!src) return false;
            if (src.startsWith("data:image/svg")) return false;
            if (EXCLUDE.test(src)) return false;
            const w = img.naturalWidth || img.getBoundingClientRect().width;
            const h = img.naturalHeight || img.getBoundingClientRect().height;
            return w >= MIN_SIZE && h >= MIN_SIZE;
        })
        .map((img) => {
            let url = img.src || img.currentSrc;
            /* Google CDNフルサイズ変換 */
            if (url.includes("googleusercontent.com")) {
                url = url.replace(/=w\d+(-h\d+)?(-[a-zA-Z]+)*$/, "=s0");
                url = url.replace(/=s\d+(-[a-zA-Z]+)*$/, "=s0");
                if (!url.includes("=s0")) url += "=s0";
            }
            return url;
        });

    /* 重複排除 */
    const unique = [...new Set(imgs)];

    if (unique.length === 0) {
        alert("🍌 画像が見つかりませんでした。\nGeminiで画像を生成してからお試しください。");
        return;
    }

    if (
        !confirm(
            `🍌 Banana Downloader\n\n${unique.length}枚の画像を検出しました。\nダウンロードしますか？`
        )
    ) {
        return;
    }

    /* 個別ダウンロード */
    let ok = 0;
    let ng = 0;

    function downloadNext(i) {
        if (i >= unique.length) {
            alert(
                `🍌 完了！\n成功: ${ok}枚` + (ng > 0 ? `\n失敗: ${ng}枚` : "")
            );
            return;
        }

        const url = unique[i];
        const num = String(i + 1).padStart(3, "0");

        fetch(url)
            .then((r) => r.blob())
            .then((blob) => {
                const ext = blob.type.includes("png")
                    ? "png"
                    : blob.type.includes("jpeg")
                        ? "jpg"
                        : blob.type.includes("webp")
                            ? "webp"
                            : "png";
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = `${PREFIX}_${num}.${ext}`;
                a.click();
                URL.revokeObjectURL(a.href);
                ok++;
            })
            .catch(() => {
                ng++;
            })
            .finally(() => {
                setTimeout(() => downloadNext(i + 1), 500);
            });
    }

    downloadNext(0);
})();
