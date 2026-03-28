// ==UserScript==
// @name         🍌 Banana Downloader - Gemini Image Bulk Downloader
// @namespace    https://github.com/banana-downloader
// @version      1.0.0
// @description  Geminiのチャット画面から生成画像を一括ダウンロードするツール
// @author       Banana Downloader
// @match        https://gemini.google.com/*
// @icon         data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">🍌</text></svg>
// @grant        GM_xmlhttpRequest
// @grant        GM_addStyle
// @grant        GM_download
// @connect      *.googleusercontent.com
// @connect      *.google.com
// @connect      *.gstatic.com
// @connect      *
// @require      https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js
// @run-at       document-idle
// ==/UserScript==

(function () {
  "use strict";

  // ============================================================
  // 設定（セレクター等はここで一元管理。DOM変更時はここだけ修正）
  // ============================================================
  const CONFIG = {
    // 画像検出に使うセレクター群（優先順位順にフォールバック）
    selectors: {
      // チャットコンテナ（スクロール対象）
      chatContainer: [
        'div[class*="conversation-container"]',
        'main',
        'div[role="main"]',
        'div[class*="chat"]',
      ],
      // AI生成画像を含む可能性のある要素
      generatedImages: [
        // Geminiが返す応答内の画像
        'img[src*="googleusercontent.com"]',
        'img[src*="gstatic.com"]',
        'img[src*="lh3."]',
        'img[src*="lh4."]',
        'img[src*="lh5."]',
        'img[src*="lh6."]',
        'img[src*="lh7."]',
        // blob URL（Canvas等から生成された画像）
        'img[src^="blob:"]',
        // data URL
        'img[src^="data:image/png"]',
        'img[src^="data:image/jpeg"]',
        'img[src^="data:image/webp"]',
      ],
    },
    // 除外する画像のパターン（アバター、UIアイコン等）
    excludePatterns: [
      /\/avatar/i,
      /\/icon/i,
      /\/emoji/i,
      /\/logo/i,
      /profile/i,
      /favicon/i,
      /1x1/,
      /googlelogo/i,
    ],
    // 最小画像サイズ（これ以下はUIアイコンとみなして除外）
    minImageSize: {
      width: 64,
      height: 64,
    },
    // スクロール設定
    scroll: {
      stepPx: 800,
      delayMs: 500,
      maxAttempts: 200,
    },
    // ダウンロード設定
    download: {
      prefix: "gemini",
      delayBetweenMs: 300,
    },
  };

  // ============================================================
  // ユーティリティ
  // ============================================================
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  /**
   * Google画像URLからフルサイズ版URLを生成
   * Google CDNの `=w400` `=s800` 等のサイズパラメータを除去/変更
   */
  function getFullSizeUrl(url) {
    if (!url || url.startsWith("data:") || url.startsWith("blob:")) return url;
    // Google CDN URL のサイズ制約を除去
    // 例: =w400-h300 → =s0 (オリジナルサイズ)
    // 例: =w400 → =s0
    let fullUrl = url.replace(/=w\d+(-h\d+)?(-[a-zA-Z]+)*$/, "=s0");
    fullUrl = fullUrl.replace(/=s\d+(-[a-zA-Z]+)*$/, "=s0");
    // もし変換されなかったらそのまま返す
    if (fullUrl === url && url.includes("googleusercontent.com")) {
      // URLの末尾にサイズパラメータがない場合、追加
      if (!url.includes("=s0")) {
        fullUrl = url + (url.includes("=") ? "" : "=s0");
      }
    }
    return fullUrl;
  }

  /**
   * 画像URLが除外パターンに一致するかチェック
   */
  function isExcludedImage(url) {
    return CONFIG.excludePatterns.some((pattern) => pattern.test(url));
  }

  /**
   * 画像要素がUI生成画像として有効かチェック
   */
  function isValidGeneratedImage(img) {
    const src = img.src || img.currentSrc;
    if (!src) return false;
    if (isExcludedImage(src)) return false;

    // サイズチェック（表示されている場合）
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      if (
        img.naturalWidth < CONFIG.minImageSize.width ||
        img.naturalHeight < CONFIG.minImageSize.height
      ) {
        return false;
      }
    }

    // 非常に小さい表示サイズの画像も除外
    const rect = img.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      if (rect.width < 48 || rect.height < 48) {
        return false;
      }
    }

    return true;
  }

  // ============================================================
  // 画像スキャンエンジン
  // ============================================================
  class ImageScanner {
    constructor() {
      this.foundImages = new Map(); // url -> {url, fullUrl, element}
      this.downloadedUrls = new Set(); // ダウンロード済みURL
    }

    /**
     * 現在のページから全ての生成画像を検出
     */
    scan() {
      const allSelectors = CONFIG.selectors.generatedImages.join(", ");
      const imgElements = document.querySelectorAll(allSelectors);

      for (const img of imgElements) {
        if (!isValidGeneratedImage(img)) continue;
        const src = img.src || img.currentSrc;
        const fullUrl = getFullSizeUrl(src);

        if (!this.foundImages.has(fullUrl)) {
          this.foundImages.set(fullUrl, {
            url: src,
            fullUrl: fullUrl,
            element: img,
          });
        }
      }

      // 追加: 汎用的なimg要素も走査（上記セレクターに引っかからないケース）
      this._scanGenericImages();

      // 追加: 画像がロード済みであれば、Canvasに即座にキャッシュする（DOMから消されたり、srcが消される対策）
      for (const [url, data] of this.foundImages.entries()) {
        if (!data.cachedCanvas && url.startsWith("blob:") && data.element && data.element.complete && data.element.naturalWidth > 0) {
          try {
            const canvas = document.createElement("canvas");
            canvas.width = data.element.naturalWidth;
            canvas.height = data.element.naturalHeight;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(data.element, 0, 0);
            data.cachedCanvas = canvas;
          } catch (e) {
            console.warn("[🍌] Canvasキャッシュ失敗:", e);
          }
        }
      }

      return this.foundImages.size;
    }

    /**
     * 未ダウンロードの画像数を取得
     */
    getNewCount() {
      let count = 0;
      for (const [url] of this.foundImages) {
        if (!this.downloadedUrls.has(url)) count++;
      }
      return count;
    }

    /**
     * 未ダウンロードの画像リストを取得（逆順=最下部から）
     */
    getNewImages() {
      const newImages = Array.from(this.foundImages.values())
        .filter(img => !this.downloadedUrls.has(img.fullUrl));

      // DOM位置順にソート（上→下）してから逆転（下→上＝最新が001）
      newImages.sort((a, b) => {
        if (a.element === b.element) return 0;
        const pos = a.element.compareDocumentPosition(b.element);
        return pos & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
      });
      newImages.reverse();

      return newImages;
    }

    /**
     * 画像をダウンロード済みとしてマーク
     */
    markAsDownloaded(images) {
      for (const img of images) {
        this.downloadedUrls.add(img.fullUrl);
      }
    }

    /**
     * 汎用的なimg走査（フォールバック）
     * 大きなimg要素で、チャットのレスポンス内にあるものを拾う
     */
    _scanGenericImages() {
      const allImages = document.querySelectorAll("img");
      for (const img of allImages) {
        const src = img.src || img.currentSrc;
        if (!src) continue;
        if (src.startsWith("data:image/svg")) continue; // SVGアイコンは除外
        if (isExcludedImage(src)) continue;

        // 大きな画像のみ対象
        const isLargeNatural =
          img.naturalWidth >= 200 && img.naturalHeight >= 200;
        const rect = img.getBoundingClientRect();
        const isLargeDisplay = rect.width >= 150 && rect.height >= 150;

        if (isLargeNatural || isLargeDisplay) {
          const fullUrl = getFullSizeUrl(src);
          if (!this.foundImages.has(fullUrl)) {
            this.foundImages.set(fullUrl, {
              url: src,
              fullUrl: fullUrl,
              element: img,
            });
          }
        }
      }
    }

    /**
     * 検出済み画像をリセット
     */
    reset() {
      this.foundImages.clear();
      // downloadedUrlsはリセットしない（ダウンロード済み記録は保持）
    }

    /**
     * 検出済み画像のリストを取得
     */
    getImages() {
      // 逆順で返す（最下部=最新の画像から連番にするため）
      return Array.from(this.foundImages.values()).reverse();
    }
  }

  // ============================================================
  // 自動スクロール
  // ============================================================
  class AutoScroller {
    constructor() {
      this.isScrolling = false;
    }

    /**
     * チャットエリアの中心座標を取得（WheelEventの発火先）
     */
    _getScrollTarget() {
      // チャットエリアの中心付近の要素を取得
      const centerX = window.innerWidth / 2;
      const centerY = window.innerHeight / 2;
      const target = document.elementFromPoint(centerX, centerY);
      console.log(`[🍌] スクロールターゲット: <${target?.tagName}> class="${(target?.className || '').substring(0, 60)}" at (${centerX}, ${centerY})`);
      return target || document.documentElement;
    }

    /**
     * WheelEventを発火してスクロールをシミュレート
     * @param {Element} target - イベント発火先の要素
     * @param {number} deltaY - スクロール量（正=下, 負=上）
     */
    _simulateWheel(target, deltaY) {
      const event = new WheelEvent("wheel", {
        deltaY: deltaY,
        deltaMode: 0, // pixels
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: window.innerWidth / 2,
        clientY: window.innerHeight / 2,
      });
      target.dispatchEvent(event);
    }

    /**
     * ページをスクロールしながら画像をスキャン
     * WheelEventシミュレーションを使用（コンテナ特定不要）
     * @param {ImageScanner} scanner
     * @param {Function} onProgress - (scannedCount) => void
     */
    async scrollAndScan(scanner, onProgress) {
      this.isScrolling = true;

      const target = this._getScrollTarget();

      // 初回スキャン
      scanner.scan();
      if (onProgress) onProgress(scanner.foundImages.size);
      const initialCount = scanner.foundImages.size;
      console.log(`[🍌] スクロールスキャン開始: 初回スキャン ${initialCount}枚検出`);

      // まず一番上までスクロール（大量のWheelEventで上へ）
      console.log("[🍌] 最上部へスクロール中...");
      for (let i = 0; i < 50; i++) {
        this._simulateWheel(target, -3000);
        await sleep(50);
      }
      await sleep(CONFIG.scroll.delayMs * 2);

      scanner.scan();
      if (onProgress) onProgress(scanner.foundImages.size);
      console.log(`[🍌] 最上部スキャン: ${scanner.foundImages.size}枚検出`);

      // 下方向にゆっくりスクロールしながらスキャン
      let prevImageCount = scanner.foundImages.size;
      let noNewImagesCount = 0;
      let attempts = 0;

      while (this.isScrolling && attempts < CONFIG.scroll.maxAttempts) {
        // 下方向にスクロール
        this._simulateWheel(target, CONFIG.scroll.stepPx);
        attempts++;
        await sleep(CONFIG.scroll.delayMs);

        // スキャン
        scanner.scan();
        const currentCount = scanner.foundImages.size;
        if (onProgress) onProgress(currentCount);

        // 画像数が変わらなくなったらカウント
        if (currentCount === prevImageCount) {
          noNewImagesCount++;
          // 20回連続で新しい画像が見つからない = スクロール完了と判断
          if (noNewImagesCount >= 20) {
            console.log(`[🍌] 新しい画像が見つからなくなりました（${noNewImagesCount}回連続）. 終了.`);
            break;
          }
        } else {
          console.log(`[🍌] 新しい画像検出: ${prevImageCount} → ${currentCount}枚`);
          noNewImagesCount = 0;
          prevImageCount = currentCount;
        }

        if (attempts % 20 === 0) {
          console.log(`[🍌] スクロール進捗: ${attempts}回, 検出=${scanner.foundImages.size}枚`);
        }
      }

      // 最後にもう一度スキャン
      scanner.scan();
      if (onProgress) onProgress(scanner.foundImages.size);

      console.log(`[🍌] スクロールスキャン完了: 合計${scanner.foundImages.size}枚検出, ${attempts}回スクロール`);
      this.isScrolling = false;
      return scanner.foundImages.size;
    }

    stop() {
      this.isScrolling = false;
    }
  }

  // ============================================================
  // ダウンローダー
  // ============================================================
  class Downloader {
    /**
     * 画像URLからBlobを取得（CORS対応: GM_xmlhttpRequest使用）
     */
    static fetchImageAsBlob(url, imgData = null) {
      const imageElement = imgData ? imgData.element : null;
      const cachedCanvas = imgData ? imgData.cachedCanvas : null;

      return new Promise((resolve, reject) => {
        if (url.startsWith("data:")) {
          // Data URL → Blob変換
          try {
            const [header, base64] = url.split(",");
            const mime = header.match(/data:(.*?);/)?.[1] || "image/png";
            const binary = atob(base64);
            const array = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) {
              array[i] = binary.charCodeAt(i);
            }
            resolve(new Blob([array], { type: mime }));
          } catch (e) {
            reject(e);
          }
          return;
        }

        if (url.startsWith("blob:")) {
          // Blob URL → fetch
          fetch(url)
            .then((r) => r.blob())
            .then(resolve)
            .catch((err) => {
              // fetch失敗時（Revoke済み等）、キャッシュ用Canvasがあればそこから抽出
              let canvasFallback = cachedCanvas;
              if (!canvasFallback && imageElement && imageElement.complete && imageElement.naturalWidth > 0) {
                try {
                  const canvas = document.createElement("canvas");
                  canvas.width = imageElement.naturalWidth;
                  canvas.height = imageElement.naturalHeight;
                  const ctx = canvas.getContext("2d");
                  ctx.drawImage(imageElement, 0, 0);
                  canvasFallback = canvas;
                } catch (ce) {
                  canvasFallback = null;
                }
              }

              if (canvasFallback) {
                console.log(`[🍌] fetch(blob)失敗。Canvasからデータ抽出を試行: ${url}`);
                try {
                  canvasFallback.toBlob((b) => {
                    if (b) resolve(b);
                    else reject(new Error("Canvas toBlob null (possibly tainted)"));
                  }, "image/png");
                } catch (ce) {
                  reject(new Error(`Canvas fallback error: ${ce.message}`));
                }
              } else {
                reject(err);
              }
            });
          return;
        }

        // 通常URL → GM_xmlhttpRequest（CORS回避）
        GM_xmlhttpRequest({
          method: "GET",
          url: url,
          responseType: "blob",
          onload: (response) => {
            if (response.status >= 200 && response.status < 300) {
              resolve(response.response);
            } else {
              reject(new Error(`HTTP ${response.status}: ${url}`));
            }
          },
          onerror: (err) => reject(new Error(`Network error: ${url}`)),
          ontimeout: () => reject(new Error(`Timeout: ${url}`)),
        });
      });
    }

    /**
     * Blobの拡張子を推定
     */
    static getExtension(blob) {
      const type = blob.type || "";
      if (type.includes("png")) return "png";
      if (type.includes("jpeg") || type.includes("jpg")) return "jpg";
      if (type.includes("webp")) return "webp";
      if (type.includes("gif")) return "gif";
      return "png"; // デフォルト
    }

    /**
 * 単一ファイルをダウンロード（CSP対応版）
 * Gemini環境ではa.click()がブロックされる可能性があるため
 * GM_downloadまたはwindow.openにフォールバック
 */
    static downloadBlob(blob, filename) {
      const url = URL.createObjectURL(blob);
      try {
        // 方法1: GM_download（Tampermonkey API）
        if (typeof GM_download === "function") {
          GM_download({
            url: url,
            name: filename,
            onerror: (err) => {
              console.warn("[🍌] GM_download失敗、フォールバック:", err);
              Downloader._downloadViaAnchor(url, filename);
            },
          });
          // GM_downloadは非同期なのでrevokeを遅延
          setTimeout(() => URL.revokeObjectURL(url), 30000);
          return;
        }
      } catch (e) {
        console.warn("[🍌] GM_download利用不可:", e);
      }

      // 方法2: a要素のclickでダウンロード
      Downloader._downloadViaAnchor(url, filename);
    }

    static _downloadViaAnchor(url, filename) {
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        URL.revokeObjectURL(url);
        a.remove();
      }, 5000);
    }

    /**
     * 全画像をZIPにまとめてダウンロード
     * @param {Array} images - [{url, fullUrl}]
     * @param {Function} onProgress - (current, total) => void
     */
    static async downloadAsZip(images, onProgress) {
      const zip = new JSZip();
      const imgFolder = zip.folder("gemini_images");
      let completed = 0;
      const errors = [];

      for (let i = 0; i < images.length; i++) {
        const img = images[i];
        try {
          const blob = await Downloader.fetchImageAsBlob(img.fullUrl, img);
          const ext = Downloader.getExtension(blob);
          const filename = `${CONFIG.download.prefix}_${String(i + 1).padStart(3, "0")}.${ext}`;
          imgFolder.file(filename, blob);
          completed++;
        } catch (e) {
          console.warn(`[🍌] ダウンロード失敗: ${img.fullUrl}`, e);
          errors.push({
            index: i + 1,
            url: img.fullUrl,
            error: e.message,
            timestamp: new Date().toLocaleTimeString()
          });
        }

        if (onProgress) onProgress(completed + errors.length, images.length);
        await sleep(CONFIG.download.delayBetweenMs);
      }

      // ZIP生成
      const zipBlob = await zip.generateAsync({
        type: "blob",
        compression: "DEFLATE",
        compressionOptions: { level: 6 },
      });

      const now = new Date();
      const timestamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}_${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
      Downloader.downloadBlob(zipBlob, `gemini_images_${timestamp}.zip`);

      return { completed, errors };
    }

    /**
     * 全画像を個別にダウンロード
     * @param {Array} images - [{url, fullUrl}]
     * @param {Function} onProgress - (current, total) => void
     * @param {number} startNumber - 連番の開始番号（前回のダウンロードからの続き）
     */
    static async downloadIndividually(images, onProgress, startNumber = 0) {
      let completed = 0;
      const errors = [];

      for (let i = 0; i < images.length; i++) {
        const img = images[i];
        try {
          const blob = await Downloader.fetchImageAsBlob(img.fullUrl, img);
          const ext = Downloader.getExtension(blob);
          const filename = `${CONFIG.download.prefix}_${String(startNumber + i + 1).padStart(3, "0")}.${ext}`;
          Downloader.downloadBlob(blob, filename);
          completed++;
        } catch (e) {
          console.warn(`[🍌] ダウンロード失敗: ${img.fullUrl}`, e);
          errors.push({
            index: startNumber + i + 1,
            url: img.fullUrl,
            error: e.message,
            timestamp: new Date().toLocaleTimeString()
          });
        }

        if (onProgress) onProgress(completed + errors.length, images.length);
        await sleep(CONFIG.download.delayBetweenMs);
      }

      return { completed, errors };
    }
  }

  // ============================================================
  // フローティングUI
  // ============================================================
  class FloatingUI {
    constructor(scanner) {
      this.scanner = scanner;
      this.isOpen = false;
      this.host = null;
      this.shadow = null;
      this.elements = {};
      this._autoScanTimer = null;
      this._downloadCounter = 0; // ダウンロード済み総数（連番用）
      this._createUI();
      this._startAutoScan();
    }

    _createUI() {
      // Shadow DOM Host
      this.host = document.createElement("div");
      this.host.id = "banana-downloader-host";
      // ホスト要素に直接スタイルを設定（Gemini側CSSに負けないよう）
      this.host.style.cssText = `
        position: fixed !important;
        bottom: 24px !important;
        right: 24px !important;
        z-index: 2147483647 !important;
        display: block !important;
        visibility: visible !important;
        opacity: 1 !important;
        pointer-events: auto !important;
        width: auto !important;
        height: auto !important;
        overflow: visible !important;
        transform: none !important;
        font-family: 'Segoe UI', 'Helvetica Neue', Arial, sans-serif !important;
      `;
      this.shadow = this.host.attachShadow({ mode: "closed" });

      // スタイル
      const style = document.createElement("style");
      style.textContent = `
        :host {
          all: initial;
          position: fixed;
          bottom: 24px;
          right: 24px;
          z-index: 2147483647;
          font-family: 'Segoe UI', 'Helvetica Neue', Arial, sans-serif;
        }

        * {
          box-sizing: border-box;
          margin: 0;
          padding: 0;
        }

        .banana-fab {
          width: 56px;
          height: 56px;
          border-radius: 50%;
          border: none;
          background: linear-gradient(135deg, #FFE135 0%, #FFC107 50%, #FF9800 100%);
          color: white;
          font-size: 28px;
          cursor: pointer;
          box-shadow: 0 4px 16px rgba(255, 193, 7, 0.4), 0 2px 4px rgba(0,0,0,0.1);
          display: flex;
          align-items: center;
          justify-content: center;
          transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
          position: relative;
        }

        .banana-fab:hover {
          transform: scale(1.1) rotate(-10deg);
          box-shadow: 0 6px 24px rgba(255, 193, 7, 0.6), 0 4px 8px rgba(0,0,0,0.15);
        }

        .banana-fab:active {
          transform: scale(0.95);
        }

        .banana-fab .badge {
          position: absolute;
          top: -4px;
          right: -4px;
          background: #f44336;
          color: white;
          border-radius: 12px;
          min-width: 22px;
          height: 22px;
          font-size: 12px;
          font-weight: 700;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 0 5px;
          box-shadow: 0 2px 6px rgba(244,67,54,0.4);
          opacity: 0;
          transition: opacity 0.3s;
        }

        .banana-fab .badge.visible {
          opacity: 1;
        }

        .panel {
          position: absolute;
          bottom: 68px;
          right: 0;
          width: 320px;
          background: #1a1a2e;
          border-radius: 16px;
          box-shadow: 0 12px 48px rgba(0,0,0,0.3), 0 0 0 1px rgba(255,255,255,0.05);
          overflow: hidden;
          transform: scale(0.8) translateY(20px);
          opacity: 0;
          pointer-events: none;
          transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
        }

        .panel.open {
          transform: scale(1) translateY(0);
          opacity: 1;
          pointer-events: auto;
        }

        .panel-header {
          background: linear-gradient(135deg, #FFE135 0%, #FFC107 100%);
          padding: 16px 20px;
          display: flex;
          align-items: center;
          gap: 10px;
        }

        .panel-header h3 {
          color: #1a1a2e;
          font-size: 15px;
          font-weight: 700;
          flex: 1;
        }

        .panel-body {
          padding: 16px 20px;
        }

        .status-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 10px 0;
          border-bottom: 1px solid rgba(255,255,255,0.06);
        }

        .status-label {
          color: #8b8ba3;
          font-size: 13px;
        }

        .status-value {
          color: #e0e0ff;
          font-size: 15px;
          font-weight: 600;
        }

        .status-value.highlight {
          color: #FFE135;
        }

        .btn-group {
          display: flex;
          flex-direction: column;
          gap: 8px;
          margin-top: 16px;
        }

        .btn {
          width: 100%;
          padding: 10px 16px;
          border: none;
          border-radius: 10px;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          transition: all 0.2s;
        }

        .btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        .btn-primary {
          background: linear-gradient(135deg, #FFE135 0%, #FFC107 100%);
          color: #1a1a2e;
        }

        .btn-primary:hover:not(:disabled) {
          box-shadow: 0 4px 16px rgba(255, 193, 7, 0.4);
          transform: translateY(-1px);
        }

        .btn-secondary {
          background: rgba(255,255,255,0.06);
          color: #c0c0d8;
          border: 1px solid rgba(255,255,255,0.08);
        }

        .btn-secondary:hover:not(:disabled) {
          background: rgba(255,255,255,0.1);
          color: #e0e0ff;
        }

        .btn-discard {
          background: rgba(255, 255, 255, 0.04);
          color: #8b8ba3;
          border: 1px solid rgba(255, 255, 255, 0.06);
          font-size: 11px;
          padding: 6px 12px;
        }

        .btn-discard:hover:not(:disabled) {
          background: rgba(255, 75, 75, 0.1);
          color: #ff6b6b;
          border-color: rgba(255, 75, 75, 0.2);
        }

        .btn-scan {
          background: linear-gradient(135deg, #4CAF50 0%, #2E7D32 100%);
          color: white;
        }

        .btn-scan:hover:not(:disabled) {
          box-shadow: 0 4px 16px rgba(76, 175, 80, 0.4);
          transform: translateY(-1px);
        }

        .btn-outline-error {
          background: rgba(255, 107, 107, 0.1);
          color: #ff6b6b;
          border: 1px solid rgba(255, 107, 107, 0.3);
          margin-top: 4px;
          display: none;
        }

        .btn-outline-error:hover {
          background: rgba(255, 107, 107, 0.2);
          border-color: rgba(255, 107, 107, 0.5);
        }

        .btn-outline-error.visible {
          display: flex;
        }

        .progress-container {
          margin-top: 12px;
          display: none;
        }

        .progress-container.visible {
          display: block;
        }

        .progress-bar-bg {
          width: 100%;
          height: 6px;
          background: rgba(255,255,255,0.08);
          border-radius: 3px;
          overflow: hidden;
        }

        .progress-bar-fill {
          height: 100%;
          background: linear-gradient(90deg, #FFE135, #FFC107);
          border-radius: 3px;
          width: 0%;
          transition: width 0.3s;
        }

        .progress-text {
          color: #8b8ba3;
          font-size: 12px;
          margin-top: 6px;
          text-align: center;
        }

        .error-text {
          color: #ff6b6b;
          font-size: 12px;
          margin-top: 8px;
          display: none;
        }

        .error-text.visible {
          display: block;
        }

        @keyframes spin {
          to { transform: rotate(360deg); }
        }

        .spinning {
          animation: spin 1s linear infinite;
        }
      `;

      // HTML構造（Trusted Types CSP対応: innerHTMLを使わずDOM APIのみで構築）
      const container = document.createElement("div");

      // --- パネル ---
      const panel = document.createElement("div");
      panel.className = "panel";

      // パネルヘッダー
      const panelHeader = document.createElement("div");
      panelHeader.className = "panel-header";
      const headerIcon = document.createElement("span");
      headerIcon.style.fontSize = "22px";
      headerIcon.textContent = "🍌";
      const headerTitle = document.createElement("h3");
      headerTitle.textContent = "Banana Downloader";
      panelHeader.appendChild(headerIcon);
      panelHeader.appendChild(headerTitle);
      panel.appendChild(panelHeader);

      // パネルボディ
      const panelBody = document.createElement("div");
      panelBody.className = "panel-body";

      // ステータス行1: 検出画像数
      const row1 = document.createElement("div");
      row1.className = "status-row";
      const label1 = document.createElement("span");
      label1.className = "status-label";
      label1.textContent = "検出画像数";
      const imageCount = document.createElement("span");
      imageCount.className = "status-value highlight";
      imageCount.textContent = "0";
      row1.appendChild(label1);
      row1.appendChild(imageCount);
      panelBody.appendChild(row1);

      // ステータス行2: ステータス
      const row2 = document.createElement("div");
      row2.className = "status-row";
      const label2 = document.createElement("span");
      label2.className = "status-label";
      label2.textContent = "ステータス";
      const statusText = document.createElement("span");
      statusText.className = "status-value";
      statusText.textContent = "待機中";
      row2.appendChild(label2);
      row2.appendChild(statusText);
      panelBody.appendChild(row2);

      // ボタングループ
      const btnGroup = document.createElement("div");
      btnGroup.className = "btn-group";

      const btnDownloadEach = document.createElement("button");
      btnDownloadEach.className = "btn btn-primary";
      btnDownloadEach.disabled = true;
      btnDownloadEach.textContent = "📥 新しい画像をダウンロード";
      btnGroup.appendChild(btnDownloadEach);

      const btnDiscard = document.createElement("button");
      btnDiscard.className = "btn btn-discard";
      btnDiscard.disabled = true;
      btnDiscard.textContent = "🗑️ 現在の検出分をすべて既読にする";
      btnGroup.appendChild(btnDiscard);

      const btnCopyErrors = document.createElement("button");
      btnCopyErrors.className = "btn btn-outline-error";
      btnCopyErrors.textContent = "📋 エラー情報をコピー";
      btnGroup.appendChild(btnCopyErrors);

      panelBody.appendChild(btnGroup);

      // プログレスバー
      const progressContainer = document.createElement("div");
      progressContainer.className = "progress-container";
      const progressBarBg = document.createElement("div");
      progressBarBg.className = "progress-bar-bg";
      const progressFill = document.createElement("div");
      progressFill.className = "progress-bar-fill";
      progressBarBg.appendChild(progressFill);
      const progressText = document.createElement("div");
      progressText.className = "progress-text";
      progressText.textContent = "0 / 0";
      progressContainer.appendChild(progressBarBg);
      progressContainer.appendChild(progressText);
      panelBody.appendChild(progressContainer);

      // エラーテキスト
      const errorText = document.createElement("div");
      errorText.className = "error-text";
      panelBody.appendChild(errorText);

      panel.appendChild(panelBody);
      container.appendChild(panel);

      // --- FABボタン ---
      const fab = document.createElement("button");
      fab.className = "banana-fab";
      fab.title = "🍌 Banana Downloader";
      fab.textContent = "🍌";
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = "0";
      fab.appendChild(badge);
      container.appendChild(fab);

      this.shadow.appendChild(style);
      this.shadow.appendChild(container);

      // 要素への参照を保存
      this.elements = {
        fab: fab,
        badge: badge,
        panel: panel,
        imageCount: imageCount,
        statusText: statusText,
        btnDownloadEach: btnDownloadEach,
        btnDiscard: btnDiscard,
        btnCopyErrors: btnCopyErrors,
        progressContainer: progressContainer,
        progressFill: progressFill,
        progressText: progressText,
        errorText: errorText,
      };

      // イベントリスナー
      this.elements.fab.addEventListener("click", () => this._togglePanel());
      this.elements.btnDownloadEach.addEventListener("click", () =>
        this._handleDownloadEach()
      );
      this.elements.btnDiscard.addEventListener("click", () =>
        this._handleDiscard()
      );
      this.elements.btnCopyErrors.addEventListener("click", () =>
        this._handleCopyErrors()
      );

      document.body.appendChild(this.host);
    }

    _togglePanel() {
      this.isOpen = !this.isOpen;
      this.elements.panel.classList.toggle("open", this.isOpen);
      if (this.isOpen) {
        // パネルを開いた時にスキャン
        this._doAutoScan();
      }
    }

    _updateImageCount(totalCount) {
      const newCount = this.scanner.getNewCount();
      this.elements.imageCount.textContent = `${newCount} / ${totalCount}`;
      this.elements.badge.textContent = newCount;
      this.elements.badge.classList.toggle("visible", newCount > 0);
      this.elements.btnDownloadEach.disabled = newCount === 0;
      this.elements.btnDiscard.disabled = newCount === 0;

      // ボタンラベルを更新
      if (newCount > 0) {
        this.elements.btnDownloadEach.textContent = `📥 ${newCount}枚をダウンロード`;
      } else {
        this.elements.btnDownloadEach.textContent = "✅ ダウンロード済み";
      }
    }

    _setStatus(text) {
      this.elements.statusText.textContent = text;
    }

    _showProgress(current, total) {
      this.elements.progressContainer.classList.add("visible");
      const pct = total > 0 ? Math.round((current / total) * 100) : 0;
      this.elements.progressFill.style.width = pct + "%";
      this.elements.progressText.textContent = `${current} / ${total}`;
    }

    _hideProgress() {
      this.elements.progressContainer.classList.remove("visible");
    }

    _showError(text) {
      this.elements.errorText.textContent = text;
      this.elements.errorText.classList.add("visible");
      setTimeout(
        () => this.elements.errorText.classList.remove("visible"),
        8000
      );
    }

    _setButtonsDisabled(disabled) {
      this.elements.btnDownloadEach.disabled = disabled;
    }

    /**
     * 自動スキャンを開始（MutationObserver + スクロールイベント）
     */
    _startAutoScan() {
      // DOM変更監視
      this._mutationObserver = new MutationObserver(() => {
        this._scheduleAutoScan();
      });
      this._mutationObserver.observe(document.body, {
        childList: true,
        subtree: true,
      });

      // スクロールイベント監視（キャプチャフェーズで全スクロールを検知）
      window.addEventListener("scroll", () => {
        this._scheduleAutoScan();
      }, true);

      // 初回スキャン
      this._doAutoScan();
      console.log("[🍌] 自動スキャンを開始しました");
    }

    /**
     * デバウンス付き自動スキャンをスケジュール
     */
    _scheduleAutoScan() {
      if (this._autoScanTimer) clearTimeout(this._autoScanTimer);
      this._autoScanTimer = setTimeout(() => {
        this._doAutoScan();
      }, 500); // 500msデバウンス
    }

    /**
     * 自動スキャン実行
     */
    _doAutoScan() {
      const prevCount = this.scanner.foundImages.size;
      const totalCount = this.scanner.scan();
      this._updateImageCount(totalCount);

      if (totalCount > prevCount) {
        const newCount = this.scanner.getNewCount();
        console.log(`[🍌] 自動スキャン: ${totalCount}枚検出 (新規${newCount}枚)`);
        this._setStatus(`${totalCount}枚検出 (新規${newCount}枚)`);
      }
    }





    /**
     * 現在検出されている新しい画像をすべて既読（ダウンロード済み）としてマークする
     */
    _handleDiscard() {
      const images = this.scanner.getNewImages();
      if (images.length === 0) return;

      if (!confirm(`未保存の画像が ${images.length} 枚あります。\nこれらを「ダウンロード済み」としてリストから除外しますか？`)) {
        return;
      }

      this.scanner.markAsDownloaded(images);
      this._updateImageCount(this.scanner.foundImages.size);
      this._setStatus(`🗑️ ${images.length} 枚を既読にしました`);
    }

    async _handleDownloadEach() {
      const images = this.scanner.getNewImages();
      if (images.length === 0) return;

      this._setStatus("ダウンロード中...");
      this._setButtonsDisabled(true);
      this._showProgress(0, images.length);
      this._lastErrors = [];
      this.elements.btnCopyErrors.classList.remove("visible");

      try {
        const startNumber = this._downloadCounter;
        const result = await Downloader.downloadIndividually(
          images,
          (current, total) => {
            this._showProgress(current, total);
            this._setStatus(`ダウンロード中... ${current}/${total}`);
          },
          startNumber
        );

        // ダウンロード済みとしてマーク
        this.scanner.markAsDownloaded(images);
        this._downloadCounter += result.completed;
        this._lastErrors = result.errors;

        if (result.errors.length > 0) {
          this.elements.btnCopyErrors.classList.add("visible");
          console.groupCollapsed(`[🍌] Banana Downloader 失敗レポート (${result.errors.length}件)`);
          console.table(result.errors);
          console.log("失敗したURLの詳細は [📋 エラー情報をコピー] ボタンからも取得できます。");
          console.groupEnd();
        }

        this._setStatus(
          `✅ ${result.completed}枚完了 / ${result.errors.length}枚失敗` +
          ` (累計${this._downloadCounter}枚)`
        );
      } catch (e) {
        console.error("[🍌] ダウンロードエラー:", e);
        this._setStatus("❌ エラーが発生しました");
        this._showError(e.message);
      } finally {
        this._hideProgress();
        this._setButtonsDisabled(false);
        this._updateImageCount(this.scanner.foundImages.size);
      }
    }

    /**
     * 失敗したURLと理由をコピー
     */
    _handleCopyErrors() {
      if (!this._lastErrors || this._lastErrors.length === 0) return;

      const report = this._lastErrors.map(err => {
        return `[No.${err.index}] ${err.timestamp}\nReason: ${err.error}\nURL: ${err.url}`;
      }).join("\n\n---\n\n");

      const header = `Banana Downloader Failure Report\nTotal Failures: ${this._lastErrors.length}\nGenerated at: ${new Date().toLocaleString()}\n\n`;

      navigator.clipboard.writeText(header + report).then(() => {
        const oldText = this.elements.btnCopyErrors.textContent;
        this.elements.btnCopyErrors.textContent = "✅ コピーしました！";
        setTimeout(() => {
          this.elements.btnCopyErrors.textContent = oldText;
        }, 2000);
      }).catch(err => {
        console.error("[🍌] コピーに失敗しました:", err);
        alert("クリップボードへのコピーに失敗しました。詳細はコンソールを確認してください。");
      });
    }

    /**
     * UIを破棄
     */
    destroy() {
      this.host?.remove();
    }
  }

  // ============================================================
  // メインエントリーポイント
  // ============================================================
  console.log("[🍌] Banana Downloader を初期化中...");

  let scanner = null;
  let scroller = null;
  let ui = null;

  /**
   * UIを初期化して画面に挿入する
   */
  function initUI() {
    // 既に存在する場合は何もしない
    if (document.getElementById("banana-downloader-host")) {
      console.log("[🍌] UIは既に存在します");
      return;
    }

    scanner = new ImageScanner();
    ui = new FloatingUI(scanner);
    console.log("[🍌] Banana Downloader 準備完了！ 🍌ボタンをクリックして開始");
  }

  /**
   * bodyが準備できるまでリトライしてからUIを初期化
   */
  function waitForBodyAndInit() {
    let retries = 0;
    const maxRetries = 50; // 最大10秒（200ms × 50）

    function tryInit() {
      retries++;
      if (document.body) {
        console.log(`[🍌] document.body を検出 (試行 ${retries}回目)`);
        initUI();
      } else if (retries < maxRetries) {
        console.log(`[🍌] document.body 待機中... (${retries}/${maxRetries})`);
        setTimeout(tryInit, 200);
      } else {
        console.error("[🍌] document.body が見つかりませんでした。手動でページをリロードしてください。");
      }
    }

    tryInit();
  }

  // SPA対応: ページ遷移でUIが消えた場合に再挿入
  const observer = new MutationObserver(() => {
    if (document.body && !document.getElementById("banana-downloader-host")) {
      console.log("[🍌] UIが消失を検知。再挿入します...");
      initUI();
    }
  });

  // document が準備できたらobserverを開始
  if (document.documentElement) {
    observer.observe(document.documentElement, { childList: true, subtree: false });
  }

  // 初期化開始
  waitForBodyAndInit();
})();
