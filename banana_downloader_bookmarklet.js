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
    const unique = [];
    const imgDataMap = new Map();
    Array.from(document.querySelectorAll("img")).forEach((img) => {
        let url = img.src || img.currentSrc;
        if (!url || url.startsWith("data:image/svg") || EXCLUDE.test(url)) return;
        const w = img.naturalWidth || img.getBoundingClientRect().width;
        const h = img.naturalHeight || img.getBoundingClientRect().height;
        if (w >= MIN_SIZE && h >= MIN_SIZE) {
            if (url.includes("googleusercontent.com")) {
                url = url.replace(/=w\d+(-h\d+)?(-[a-zA-Z]+)*$/, "=s0");
                url = url.replace(/=s\d+(-[a-zA-Z]+)*$/, "=s0");
                if (!url.includes("=s0")) url += "=s0";
            }
            if (!imgDataMap.has(url)) {
                // 即座にCanvasにキャッシュ（後でRevokeされる対策）
                let cachedCanvas = null;
                if (url.startsWith("blob:") && img.complete && img.naturalWidth > 0) {
                    try {
                        cachedCanvas = document.createElement("canvas");
                        cachedCanvas.width = img.naturalWidth;
                        cachedCanvas.height = img.naturalHeight;
                        cachedCanvas.getContext("2d").drawImage(img, 0, 0);
                    } catch(e) { cachedCanvas = null; }
                }
                imgDataMap.set(url, img);
                unique.push({ url, el: img, cachedCanvas });
            }
        }
    });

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

        const item = unique[i];
        const num = String(i + 1).padStart(3, "0");

        const finishBlob = (blob) => {
            const ext = blob.type?.includes("png") ? "png" : 
                       blob.type?.includes("jpeg") ? "jpg" : 
                       blob.type?.includes("webp") ? "webp" : "png";
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = `${PREFIX}_${num}.${ext}`;
            a.click();
            URL.revokeObjectURL(a.href);
            ok++;
            setTimeout(() => downloadNext(i + 1), 500);
        };

        fetch(item.url)
            .then((r) => r.blob())
            .then(finishBlob)
            .catch(() => {
                // fall back to canvas
                let canvasFallback = item.cachedCanvas;
                if (!canvasFallback && item.url.startsWith("blob:") && item.el && item.el.complete && item.el.naturalWidth > 0) {
                    try {
                        canvasFallback = document.createElement("canvas");
                        canvasFallback.width = item.el.naturalWidth;
                        canvasFallback.height = item.el.naturalHeight;
                        canvasFallback.getContext("2d").drawImage(item.el, 0, 0);
                    } catch (e) {
                        canvasFallback = null;
                    }
                }

                if (canvasFallback) {
                    try {
                        canvasFallback.toBlob((blob) => {
                            if (blob) finishBlob(blob);
                            else { ng++; setTimeout(() => downloadNext(i + 1), 500); }
                        }, "image/png");
                    } catch (e) {
                        ng++;
                        setTimeout(() => downloadNext(i + 1), 500);
                    }
                } else {
                    ng++;
                    setTimeout(() => downloadNext(i + 1), 500);
                }
            });
    }

    downloadNext(0);
})();
