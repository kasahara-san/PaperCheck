import { t } from "/static/lang.js";

const $ = (selector) => document.querySelector(selector);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(t(data.error)), { status: response.status });
  return data;
}

// 箱をそれぞれの希望の高さ（top）に置き、重なる分だけ上下にずらす。anchor番目は動かさない
function stack(boxes, { min, max, gap, anchor = 0 }) {
  const tops = boxes.map((box) => box.top);
  for (let i = anchor - 1; i >= 0; i--) tops[i] = Math.min(tops[i], tops[i + 1] - boxes[i].height - gap);
  for (let i = anchor + 1; i < tops.length; i++) tops[i] = Math.max(tops[i], tops[i - 1] + boxes[i - 1].height + gap);
  // 下端と上端に収める
  for (let i = tops.length - 1, end = max; i >= 0; end = tops[i] - gap, i--) tops[i] = Math.min(tops[i], end - boxes[i].height);
  for (let i = 0, start = min; i < tops.length; start = tops[i] + boxes[i].height + gap, i++) tops[i] = Math.max(tops[i], start);
  return tops;
}

let toastTimer;
function toast(message, undo) {
  const [text, button] = $("#toast").children;
  text.textContent = message;
  button.hidden = !undo;
  button.onclick = () => { $("#toast").hidden = true; undo(); };
  $("#toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("#toast").hidden = true; }, 7000);
}

document.querySelectorAll(".theme-toggle").forEach((button) => {
  button.onclick = theme.toggle;
});

const paper = new URLSearchParams(location.search).get("p");
if (paper) openEditor(paper).catch((e) => toast(t("開けませんでした: {message}", e)));
else openHome().catch((e) => toast(e.message));

// ---- 論文一覧 ----

async function openHome() {
  $("#home").hidden = false;
  const link = (name) => `/?p=${encodeURIComponent(name)}`;

  const add = async (file) => {
    if (!file) return;
    try {
      const { name } = await api(`/api/papers/${encodeURIComponent(file.name)}`, { method: "PUT", body: file });
      location.href = link(name);
    } catch (e) { toast(e.message); }
  };
  $("#file").onchange = (e) => add(e.target.files[0]);
  addEventListener("dragover", (e) => { e.preventDefault(); $("#drop").classList.add("over"); });
  addEventListener("dragleave", (e) => { if (!e.relatedTarget) $("#drop").classList.remove("over"); });
  addEventListener("drop", (e) => {
    e.preventDefault();
    $("#drop").classList.remove("over");
    add(e.dataTransfer.files[0]);
  });

  const papers = await api("/api/papers");
  const render = () => $("#papers").replaceChildren(...papers.map((p) => {
    const count = p.comments === null ? t("査読データを読めません") : p.comments ? t("コメント {n}", { n: p.comments }) : "";
    return el("li", {}, el("a", { href: link(p.name) }, p.name, el("small", {}, count)));
  }));
  render();
  addEventListener("langchange", render);
}

// ---- 編集画面 ----

// PDF.jsは言語指定のないcanvasで文字幅を測り、同じ幅になる前提で透明な文字を重ねる。
// 言語指定がないときの書体はブラウザごとに違うため、表示側の幅が計測と一致する言語を選ぶ。
function matchingLang() {
  const sample = "The quick brown fox jumps over 0123456789";
  const canvas = el("canvas", { lang: "", hidden: true });
  const span = el("span", { textContent: sample });
  span.style.cssText = "position:absolute;visibility:hidden;white-space:pre;font-size:100px;line-height:1";
  document.body.append(canvas, span);
  const context = canvas.getContext("2d");
  const error = (lang) => ["serif", "sans-serif"].reduce((sum, family) => {
    span.lang = lang;
    span.style.fontFamily = family;
    context.font = `100px ${family}`;
    return sum + Math.abs(span.getBoundingClientRect().width - context.measureText(sample).width);
  }, 0);
  const [best] = ["", "en", "ja"].map((lang) => [error(lang), lang]).sort((a, b) => a[0] - b[0]);
  canvas.remove();
  span.remove();
  return best[1];
}

async function openEditor(name) {
  $("#editor").hidden = false;
  $("#name").textContent = name;
  document.title = `${name} - PaperCheck`;

  const file = encodeURIComponent(name);
  const review = await api(`/api/reviews/${file}`);
  const vendor = "/static/vendor/pdfjs/";
  const pdfjs = await import(`${vendor}pdf.min.mjs`);
  const { EventBus, PDFViewer, PDFLinkService, PDFFindController } = await import(`${vendor}pdf_viewer.mjs`);
  const { paintNight } = await import("/static/night.js");
  pdfjs.GlobalWorkerOptions.workerSrc = `${vendor}pdf.worker.min.mjs`;

  const container = $("#container");
  let active = null; // 選択中のコメントのid
  let draft = null;  // コメントを付ける前の範囲

  // -- 保存 --

  let dirty = false, saving = false, blocked = false, saveTimer;

  function changed() {
    dirty = true;
    if (blocked) return;
    status("未保存");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 400);
  }

  async function save() {
    if (!dirty || saving || blocked) return;
    dirty = false;
    saving = true;
    try {
      const body = JSON.stringify(review);
      ({ rev: review.rev } = await api(`/api/reviews/${file}`, { method: "PUT", body }));
      if (!dirty) status("保存済み");
    } catch (e) {
      dirty = true;
      if (e.status === 409) {
        blocked = true;
        status("別のタブで変更されたため保存できません。再読み込みしてください", true);
      } else {
        status("保存できません。再試行中です", true);
        clearTimeout(saveTimer);
        saveTimer = setTimeout(save, 3000);
      }
    } finally {
      saving = false;
    }
    if (dirty && !blocked && !$("#status").classList.contains("error")) save();
  }

  let statusText = "";
  function status(text, error = false) {
    statusText = text;
    $("#status").textContent = t(text);
    $("#status").classList.toggle("error", error);
  }

  // 画面を離れる前に保存を終える。Macアプリの終了時にも呼ばれる
  window.flushReview = async () => {
    clearTimeout(saveTimer);
    await save();
    while (saving) await new Promise((resolve) => setTimeout(resolve, 20));
    return !dirty;
  };
  $("header a").onclick = async (e) => {
    e.preventDefault();
    await window.flushReview();
    location.href = "/"; // 保存に失敗していれば、beforeunloadが確認を出す
  };

  addEventListener("beforeunload", (e) => {
    if (dirty || saving) { save(); e.preventDefault(); }
  });

  // -- PDF表示 --

  container.lang = matchingLang();

  const eventBus = new EventBus();
  const linkService = new PDFLinkService({ eventBus, externalLinkTarget: 2 });
  const findController = new PDFFindController({ eventBus, linkService });
  const viewer = new PDFViewer({
    container, eventBus, linkService, findController,
    removePageBorders: true,
    enableDetailCanvas: false, // 1ページを1枚で描かせ、黒い紙面を作りやすくする
    annotationEditorMode: pdfjs.AnnotationEditorType.DISABLE,
    annotationMode: pdfjs.AnnotationMode.ENABLE,
  });
  linkService.setViewer(viewer);
  eventBus.on("pagesinit", () => { viewer.currentScaleValue = "page-width"; });
  eventBus.on("pagerendered", ({ pageNumber }) => {
    drawMarks(pageNumber);
    night(pageNumber);
  });

  async function night(number) {
    if (document.documentElement.dataset.theme !== "black") return;
    await paintNight(pageDiv(number), viewer.getPageView(number - 1).pdfPage);
  }
  addEventListener("themechange", () => {
    container.querySelectorAll(".page").forEach((p) => night(Number(p.dataset.pageNumber)));
  });

  // -- マーカー --

  const pageDiv = (page) => container.querySelector(`.page[data-page-number="${page}"]`);

  function drawMarks(page) {
    const div = pageDiv(page);
    if (!div) return;
    div.querySelector(".marks")?.remove();
    const layer = el("div", { className: "marks" });
    const add = (rect, className) => {
      const mark = el("i", { className });
      for (const [key, value] of [["left", rect.x], ["top", rect.y], ["width", rect.w], ["height", rect.h]]) {
        mark.style[key] = `${value * 100}%`;
      }
      layer.append(mark);
    };
    for (const c of review.comments) {
      const className = `${c.suggested ? "suggested" : "note"}${c.quote ? "" : " region"}${c.id === active ? " active" : ""}`;
      for (const r of c.rects) if (r.page === page) add(r, className);
    }
    if (draft && !draft.quote) for (const r of draft.rects) if (r.page === page) add(r, "draft");
    div.append(layer);
  }

  const redraw = () => container.querySelectorAll(".page").forEach((p) => drawMarks(Number(p.dataset.pageNumber)));

  const overlap = (a, b) => Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);

  // 選択範囲を、ページに対する割合で表した行ごとの矩形にする
  function selectionRects(range) {
    const rects = [];
    for (const layer of container.querySelectorAll(".textLayer")) {
      if (range.intersectsNode(layer)) rects.push(...layerRects(range, layer));
    }
    return rects;
  }

  function layerRects(range, layer) {
    const rects = [];
    const div = layer.closest(".page");
    const page = Number(div.dataset.pageNumber);
    const box = div.getBoundingClientRect();
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!range.intersectsNode(node) || !node.data.trim()) continue;
      const part = document.createRange();
      part.setStart(node, node === range.startContainer ? range.startOffset : 0);
      part.setEnd(node, node === range.endContainer ? range.endOffset : node.length);
      for (const r of part.getClientRects()) {
        if (r.width < 0.5 || r.height < 0.5) continue;
        const rect = {
          page,
          x: (r.left - box.left) / box.width, y: (r.top - box.top) / box.height,
          w: r.width / box.width, h: r.height / box.height,
        };
        // 同じ行で隣り合う文字列は1本のマーカーにまとめる（段組の間はつながない）
        const last = rects.at(-1);
        const gap = last && Math.max(rect.x - (last.x + last.w), last.x - (rect.x + rect.w));
        if (last?.page === page && overlap(last, rect) > 0.6 * Math.min(last.h, rect.h) && gap < 0.02) {
          const right = Math.max(last.x + last.w, rect.x + rect.w);
          const bottom = Math.max(last.y + last.h, rect.y + rect.h);
          last.x = Math.min(last.x, rect.x);
          last.y = Math.min(last.y, rect.y);
          last.w = right - last.x;
          last.h = bottom - last.y;
        } else rects.push(rect);
      }
    }
    return rects;
  }

  // 改行を取り除く。日本語の途中の改行には空白を入れない
  const cleanText = (text) => text
    .replace(/([\u3000-\u9fff\uff00-\uffef])\s*\n\s*(?=[\u3000-\u9fff\uff00-\uffef])/g, "$1")
    .replace(/\s+/g, " ").trim();

  // -- 範囲を選ぶ → コメントを付ける --

  function showPicker(next, x, y) {
    draft = next;
    const picker = $("#picker");
    picker.hidden = false;
    picker.style.left = `${Math.max(8, Math.min(x, innerWidth - picker.offsetWidth - 8))}px`;
    picker.style.top = `${Math.max(8, Math.min(y + 10, innerHeight - picker.offsetHeight - 8))}px`;
  }

  function closePicker() {
    if (!draft) return;
    draft = null;
    $("#picker").hidden = true;
    redraw();
  }

  function insert(comment) {
    const id = Array.from(crypto.getRandomValues(new Uint32Array(2)), (n) => n.toString(36)).join("");
    review.comments.push({ id, ...comment });
    review.comments.sort((a, b) =>
      a.rects[0].page - b.rects[0].page || a.rects[0].y - b.rects[0].y || a.rects[0].x - b.rects[0].x);
    return id;
  }

  function addComment() {
    if (!draft) return;
    const id = insert({ quote: draft.quote, rects: draft.rects, text: "" });
    active = id;
    getSelection().removeAllRanges();
    closePicker();
    setAreaMode(false);
    renderComments();
    changed();
    $(`#c-${id} textarea`).focus({ preventScroll: true });
  }

  $("#picker").onpointerdown = (e) => e.preventDefault(); // 本文の選択を保つ
  $("#picker").onclick = () => addComment();

  function setAreaMode(on) {
    container.classList.toggle("area", on);
    $("#area").setAttribute("aria-pressed", on);
  }
  $("#area").onclick = () => { closePicker(); setAreaMode(!container.classList.contains("area")); };

  let drag = null;
  container.addEventListener("pointerdown", (e) => {
    closePicker();
    if (e.button !== 0 || !container.classList.contains("area")) return;
    const div = e.target.closest(".page");
    if (!div) return;
    e.preventDefault();
    drag = { div, page: Number(div.dataset.pageNumber), ...pointOn(div, e) };
    container.setPointerCapture(e.pointerId);
  });
  container.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const p = pointOn(drag.div, e);
    draft = { quote: "", rects: [{
      page: drag.page, x: Math.min(p.x, drag.x), y: Math.min(p.y, drag.y),
      w: Math.abs(p.x - drag.x), h: Math.abs(p.y - drag.y),
    }] };
    drawMarks(drag.page);
  });
  container.addEventListener("pointercancel", () => { drag = null; closePicker(); });

  function pointOn(div, e) {
    const box = div.getBoundingClientRect();
    const clamp = (v) => Math.max(0, Math.min(1, v));
    return { x: clamp((e.clientX - box.left) / box.width), y: clamp((e.clientY - box.top) / box.height) };
  }

  // 選択はPDFの外でボタンを離して終わることもあるため、documentで受ける
  document.addEventListener("pointerup", (e) => {
    if (drag) {
      drag = null;
      const r = draft?.rects[0];
      if (r && r.w > 0.01 && r.h > 0.005) showPicker(draft, e.clientX, e.clientY);
      else closePicker();
      return;
    }
    if (e.target.closest?.("#picker, #splitter, aside, header, dialog")) {
      if (getSelection().isCollapsed || draft) return;
    }
    setTimeout(() => { // 選択の確定を待つ
      const selection = getSelection();
      if (selection.isCollapsed || !selection.rangeCount) {
        if (container.contains(e.target)) selectAt(e);
        return;
      }
      const range = selection.getRangeAt(0);
      if (!container.contains(range.startContainer)) return;
      const rects = selectionRects(range);
      const quote = cleanText(selection.toString());
      if (rects.length && quote) showPicker({ quote, rects }, e.clientX, e.clientY);
    });
  });

  // マーカーは文字選択を妨げないよう、クリック位置から探す
  function selectAt(e) {
    const div = e.target.closest(".page");
    if (!div || e.target.closest("a")) return;
    const page = Number(div.dataset.pageNumber);
    const { x, y } = pointOn(div, e);
    const area = (c) => c.rects.reduce((sum, r) => sum + r.w * r.h, 0);
    const hit = review.comments
      .filter((c) => c.rects.some((r) => r.page === page && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h))
      .sort((a, b) => area(a) - area(b))[0];
    activate(hit?.id ?? null);
  }

  // -- コメント欄 --

  // コメントを、紙面の該当箇所と同じ高さに並べる。選択中のコメントは必ず真横に来る
  function arrange() {
    if (!pageDiv(1)) return; // PDFの読み込み前
    const origin = container.getBoundingClientRect().top - container.scrollTop;
    const cards = [...$("#comments").children];
    const boxes = review.comments.map((c, i) => {
      const page = pageDiv(c.rects[0].page)?.getBoundingClientRect();
      return { top: page ? page.top - origin + c.rects[0].y * page.height : 0, height: cards[i].offsetHeight };
    });
    const length = $("#viewer").offsetHeight;
    const anchor = Math.max(0, review.comments.findIndex((c) => c.id === active));
    const tops = stack(boxes, { min: $("#suggestions").offsetHeight + 10, max: length, gap: 8, anchor });
    cards.forEach((card, i) => { card.style.transform = `translateY(${tops[i]}px)`; });
    // 論文の終わりに収まらない分は、その先までスクロールできるようにする
    const end = tops.length ? tops.at(-1) + boxes.at(-1).height + 10 : 0;
    container.style.paddingBottom = `${Math.max(0, end - length)}px`;
    follow();
    $("#comments").style.visibility = "visible";
  }

  const follow = () => { $("#comments").style.transform = `translateY(${-container.scrollTop}px)`; };
  container.addEventListener("scroll", follow);
  $("aside").addEventListener("wheel", (e) => {
    if (!e.ctrlKey) container.scrollBy(0, e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1));
  }, { passive: true });
  // 拡大縮小、入力、欄の幅の変更など、大きさが変わるたびに並べ直す
  const sizes = new ResizeObserver(() => requestAnimationFrame(arrange));

  function fit(textarea) {
    textarea.style.height = "auto";
    textarea.style.height = `${textarea.scrollHeight + 2}px`;
  }

  function activate(id) {
    if (id === active) return;
    active = id;
    document.querySelectorAll(".card").forEach((card) => card.classList.toggle("active", card.id === `c-${id}`));
    redraw();
    arrange();
  }

  function reveal(c) {
    activate(c.id);
    const { page, y } = c.rects[0];
    const div = pageDiv(page);
    const top = div.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
    container.scrollTo({ top: top + y * div.offsetHeight - container.clientHeight / 3 });
  }

  // 該当箇所が画面の外にあるときだけ、そこまで動かす
  function show(c) {
    activate(c.id);
    const { page, y } = c.rects[0];
    const box = pageDiv(page)?.getBoundingClientRect(), view = container.getBoundingClientRect();
    const at = box && box.top + y * box.height;
    if (box && (at < view.top || at > view.bottom - 40)) reveal(c);
  }

  function renderComments() {
    $("#comments").replaceChildren(...review.comments.map((c) => {
      const remove = el("button", { className: "delete", title: t("削除"), ariaLabel: t("削除") }, "✕");
      remove.onclick = () => {
        const index = review.comments.indexOf(c);
        const update = () => { renderComments(); redraw(); changed(); };
        review.comments.splice(index, 1);
        update();
        toast(t("コメントを削除しました"), () => { review.comments.splice(index, 0, c); update(); });
      };
      const decide = (adopted) => {
        const index = review.comments.indexOf(c);
        const update = () => { renderComments(); redraw(); changed(); };
        if (adopted) delete c.suggested;
        else review.comments.splice(index, 1);
        update();
        toast(t(adopted ? "コメントに追加しました" : "候補を却下しました"), () => {
          if (adopted) c.suggested = true;
          else review.comments.splice(index, 0, c);
          update();
        });
        showSuggestion(index);
      };
      const quote = el("blockquote", { title: t("この箇所へ移動") }, c.quote || t("（囲んだ範囲）"));
      quote.onclick = () => reveal(c);
      const text = el("textarea", { value: c.text, rows: 1, placeholder: t("コメント"), ariaLabel: t("コメント") });
      text.onfocus = () => show(c);
      text.oninput = () => { c.text = text.value; fit(text); changed(); };
      const page = `p. ${c.rects[0].page}`;
      const card = el("article", { id: `c-${c.id}`, className: `card${c.suggested ? " suggested" : ""}${c.id === active ? " active" : ""}` });
      if (c.suggested) {
        const reject = el("button", { className: "reject", onclick: () => decide(false) }, t("却下"));
        const adopt = el("button", { className: "adopt", onclick: () => decide(true) }, t("採用"));
        card.append(el("div", {}, `${t("AIの候補")}　${page}`), quote, text, el("div", { className: "decide" }, t("コメントに追加しますか？"), reject, adopt));
      } else card.append(el("div", {}, page, remove), quote, text);
      card.onclick = (e) => { if (!e.target.closest("button, textarea, blockquote")) show(c); };
      return card;
    }));
    document.querySelectorAll(".card textarea").forEach(fit);
    $("#empty").hidden = review.comments.length > 0;
    const waiting = review.comments.filter((c) => c.suggested).length;
    $("#suggestions").hidden = !waiting;
    $("#suggestions span").textContent = t("AIの候補が{n}件あります。採用したものだけがコメントになります。", { n: waiting });
    sizes.disconnect();
    for (const box of [$("#viewer"), $("#suggestions"), ...$("#comments").children]) sizes.observe(box);
    arrange();
  }

  // 次に判断する候補を、紙面とコメント欄の両方で見せる
  function showSuggestion(from = 0) {
    const next = review.comments.slice(from).find((c) => c.suggested) ?? review.comments.find((c) => c.suggested);
    if (next) reveal(next);
  }
  $("#suggestions button").onclick = () => showSuggestion();

  renderComments();
  addEventListener("langchange", () => {
    $("#status").textContent = t(statusText);
    renderComments();
  });

  // -- PDF出力 --

  // 1つのコメントを、PDFの標準の注釈にする。文字はハイライト、囲んだ範囲は枠線で表す
  async function annotations(c) {
    const pages = [...new Set(c.rects.map((r) => r.page))];
    return Promise.all(pages.map(async (number, index) => {
      const viewport = (await pdf.getPage(number)).getViewport({ scale: 1 });
      const at = (x, y) => viewport.convertToPdfPoint(x * viewport.width, y * viewport.height);
      const rects = c.rects.filter((r) => r.page === number).map((r) => ({ ...r }));
      // 重なった部分は塗りが抜けるので、下の行を上の行の下端から始める
      rects.forEach((r, i) => {
        const above = rects[i - 1];
        const cut = above && above.y < r.y && above.x < r.x + r.w && r.x < above.x + above.w ? above.y + above.h - r.y : 0;
        if (cut > 0 && cut < r.h) { r.y += cut; r.h -= cut; }
      });
      const corners = rects.map((r) => [at(r.x, r.y), at(r.x + r.w, r.y), at(r.x + r.w, r.y + r.h), at(r.x, r.y + r.h)]);
      const xs = corners.flat().map(([x]) => x), ys = corners.flat().map(([, y]) => y);
      const rect = [Math.min(...xs) - 1, Math.min(...ys) - 1, Math.max(...xs) + 1, Math.max(...ys) + 1];
      const common = {
        pageIndex: number - 1, rect, rotation: 0, date: new Date(), user: "Reviewer",
        // ページをまたぐときは、最初のページにだけ本文を付ける
        popup: index || !c.text.trim() ? null : { contents: c.text.trim() },
      };
      if (c.quote) {
        return {
          ...common, annotationType: pdfjs.AnnotationEditorType.HIGHLIGHT, color: [255, 214, 60], opacity: 0.5,
          quadPoints: corners.flatMap(([a, b, d, e]) => [...a, ...b, ...e, ...d]),
          outlines: corners.map((points) => points.flat()),
        };
      }
      const loop = [...corners[0], corners[0][0]];
      return {
        ...common, annotationType: pdfjs.AnnotationEditorType.INK, thickness: 1.5, opacity: 1,
        color: [201, 151, 0],
        paths: {
          points: [loop.flat()],
          lines: [loop.flatMap((point) => [NaN, NaN, NaN, NaN, ...point])],
        },
      };
    }));
  }

  // 開いたコメントの枠を、該当箇所と同じ高さでページの右端に、重ならないように並べる
  async function placePopups(all) {
    for (const index of new Set(all.map((a) => a.pageIndex))) {
      const viewport = (await pdf.getPage(index + 1)).getViewport({ scale: 1 });
      const { width, height } = viewport;
      const top = ({ rect }) => Math.min(viewport.convertToViewportPoint(rect[0], rect[1])[1], viewport.convertToViewportPoint(rect[2], rect[3])[1]);
      const items = all.filter((a) => a.pageIndex === index && a.popup).sort((a, b) => top(a) - top(b));
      const size = Math.min(80, height / items.length - 4);
      const tops = stack(items.map((a) => ({ top: top(a), height: size })), { min: 0, max: height, gap: 4 });
      items.forEach((a, i) => {
        const [x1, y1] = viewport.convertToPdfPoint(width - 180, tops[i]);
        const [x2, y2] = viewport.convertToPdfPoint(width, tops[i] + size);
        a.popup.rect = [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
      });
    }
  }

  $("#export").onclick = async (e) => {
    const button = e.currentTarget;
    const storage = pdf.annotationStorage;
    const keys = [];
    button.disabled = true;
    try {
      const adopted = review.comments.filter((c) => !c.suggested);
      const all = (await Promise.all(adopted.map(annotations))).flat();
      await placePopups(all);
      for (const annotation of all) {
        keys.push(`pdfjs_internal_editor_${keys.length}`); // PDF.jsが保存する注釈の目印
        storage.setValue(keys.at(-1), annotation);
      }
      const url = URL.createObjectURL(new Blob([await pdf.saveDocument()], { type: "application/pdf" }));
      el("a", { href: url, download: name.replace(/\.pdf$/i, "_commented.pdf") }).click();
      const waiting = review.comments.length - adopted.length;
      if (waiting) toast(t("未採用のAI候補{n}件は、PDFに含まれません", { n: waiting }));
      setTimeout(() => URL.revokeObjectURL(url), 600000); // 保存先を選んでいる間は残す
    } catch (error) {
      toast(t("PDFを出力できませんでした: {message}", error));
    } finally {
      keys.forEach((key) => storage.remove(key));
      button.disabled = false;
    }
  };

  // -- 検索・拡大縮小・キー操作 --

  const find = (type, findPrevious = false) =>
    eventBus.dispatch("find", { type, query: $("#find").value, highlightAll: true, findPrevious });
  $("#find").oninput = () => find("");
  $("#find").onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) find("again", e.shiftKey);
    if (e.key === "Escape") { e.target.value = ""; find(""); }
  };
  const showMatches = ({ matchesCount: { current, total } }) => {
    $("#matches").textContent = $("#find").value ? `${current} / ${total}` : "";
  };
  eventBus.on("updatefindmatchescount", showMatches);
  eventBus.on("updatefindcontrolstate", showMatches);

  $("#zoom-in").onclick = () => viewer.increaseScale();
  $("#zoom-out").onclick = () => viewer.decreaseScale();
  $("#zoom-fit").onclick = () => { viewer.currentScaleValue = "page-width"; };
  const refit = () => {
    if (viewer.currentScaleValue === "page-width") viewer.currentScaleValue = "page-width";
    document.querySelectorAll(".card textarea").forEach(fit);
  };
  addEventListener("resize", refit);

  // -- コメント欄の幅 --

  const splitter = $("#splitter");
  const setSide = (width) => $("#editor").style.setProperty("--side", `${Math.round(width)}px`);
  const sideWidth = () => $("aside").offsetWidth;
  const keepSide = () => {
    // 配色と同じ理由でCookieに保存する（theme.js）
    document.cookie = `papercheck_side=${sideWidth()}; path=/; max-age=31536000; samesite=strict`;
    refit();
  };
  const savedSide = document.cookie.match(/(?:^|; )papercheck_side=(\d+)/);
  if (savedSide) setSide(savedSide[1]);
  splitter.onpointerdown = (e) => {
    e.preventDefault();
    splitter.setPointerCapture(e.pointerId);
    splitter.classList.add("dragging");
  };
  splitter.onpointermove = (e) => {
    if (splitter.classList.contains("dragging")) setSide(innerWidth - e.clientX);
  };
  splitter.onlostpointercapture = () => { // 紙面の描き直しは重いので、離したときに1度だけ行う
    splitter.classList.remove("dragging");
    keepSide();
  };
  splitter.ondblclick = () => { setSide(330); keepSide(); };
  splitter.onkeydown = (e) => {
    const step = { ArrowLeft: 20, ArrowRight: -20 }[e.key];
    if (!step) return;
    e.preventDefault();
    setSide(sideWidth() + step);
    keepSide();
  };

  addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "f") {
      e.preventDefault();
      $("#find").select();
    } else if ((e.metaKey || e.ctrlKey) && e.key === "s") {
      e.preventDefault(); // 自動保存のため、ブラウザの保存画面を出さない
      save();
    } else if (e.key === "Escape" && !document.querySelector("dialog[open]")) {
      closePicker();
      setAreaMode(false);
    } else if (draft && !drag && e.key === "Enter" && !e.target.closest("input, textarea")) {
      e.preventDefault();
      addComment();
    }
  });

  const pdf = await pdfjs.getDocument({
    url: `/api/papers/${file}`,
    cMapUrl: `${vendor}cmaps/`,
    standardFontDataUrl: `${vendor}standard_fonts/`,
    wasmUrl: `${vendor}wasm/`,
    iccUrl: `${vendor}iccs/`,
  }).promise;
  viewer.setDocument(pdf);
  linkService.setDocument(pdf);

  // -- AIによる誤字脱字の確認 --

  const aiDialog = $("#ai");
  const provider = () => aiDialog.querySelector("[name=provider]:checked")?.value;
  const post = (path, body = {}) => api(`/api/ai/${path}`, { method: "POST", body: JSON.stringify(body) });
  let accounts = {}, polling = false;

  function showAccounts(state) {
    const signedIn = accounts.chatgpt?.pending && state.chatgpt.connected;
    accounts = state;
    for (const key of ["chatgpt", "claude"]) {
      aiDialog.querySelector(`[data-on="${key}"]`).hidden = !state[key].connected;
      aiDialog.querySelector(`[data-off="${key}"]`).hidden = state[key].connected;
    }
    if (!provider()) {
      const first = state.claude.connected && !state.chatgpt.connected ? "claude" : "chatgpt";
      aiDialog.querySelector(`[value="${first}"]`).checked = true;
    }
    $("#chatgpt-email").textContent = state.chatgpt.email ?? t("接続済み");
    $("#chatgpt-login").textContent = state.chatgpt.pending ? t("ブラウザでログインしてください…") : "Continue with ChatGPT";
    $("#chatgpt-new").hidden = !state.chatgpt.email;
    if (state.chatgpt.error) $("#ai-error").textContent = t(state.chatgpt.error);
    const running = state.job?.status === "running";
    $("#ai-open").textContent = t(running && state.job.paper === name ? "AIが確認中…" : "AIで誤字確認");
    $("#ai-start").disabled = running || !$("#ai-consent").checked || !state[provider()].connected;
    if (signedIn) toast(t("ChatGPTプランを使用します。使用量はChatGPTの設定で管理できます"));
  }

  // ログイン待ちと確認中だけ、状態を見に行く
  async function poll() {
    if (polling) return;
    polling = true;
    try {
      for (;;) {
        showAccounts(await api("/api/ai"));
        const { job, chatgpt } = accounts;
        if (job?.paper === name && job.status !== "running") {
          if (job.status === "done") await addFindings(job.findings);
          else toast(t(job.error));
          showAccounts(await post("clear"));
        }
        if (!chatgpt.pending && accounts.job?.status !== "running") break;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    } catch (e) { toast(e.message); } finally { polling = false; }
  }

  async function act(action) {
    $("#ai-error").textContent = "";
    try { showAccounts(await action()); } catch (e) {
      showAccounts(await api("/api/ai"));
      $("#ai-error").textContent = e.message;
    }
    poll();
  }

  $("#ai-open").onclick = () => {
    $("#ai-error").textContent = "";
    $("#ai-consent").checked = false;
    aiDialog.showModal();
    poll();
  };
  $("#ai-close").onclick = () => aiDialog.close();
  $("#ai-consent").onchange = () => showAccounts(accounts);
  aiDialog.querySelectorAll("[name=provider]").forEach((radio) => { radio.onchange = () => showAccounts(accounts); });
  $("#chatgpt-login").onclick = () => act(() => post("chatgpt/login"));
  $("#chatgpt-new").onclick = () => act(() => post("chatgpt/login", { new: true }));
  $("#claude-form").onsubmit = (e) => {
    e.preventDefault();
    const key = $("#claude-key").value;
    $("#claude-key").value = "";
    act(() => post("claude/key", { key }));
  };
  aiDialog.querySelectorAll("[data-disconnect]").forEach((button) => {
    button.onclick = () => act(() => post(`${button.dataset.disconnect}/disconnect`));
  });
  $("#ai-start").onclick = () => act(async () => {
    $("#ai-start").disabled = true;
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const { items } = await (await pdf.getPage(n)).getTextContent();
      pages.push(items.map((item) => (item.str ?? "") + (item.hasEOL ? "\n" : "")).join(""));
    }
    if (!pages.some((page) => page.trim())) throw new Error(t("文字情報のないPDF（スキャン画像など）は確認できません"));
    const state = await post("check", { provider: provider(), paper: name, pages });
    aiDialog.close();
    toast(t("確認を始めました。査読はそのまま続けられます"));
    return state;
  });

  // 表記の揺れ（合字・引用符・空白・行末のハイフン）を吸収して引用文を探し、元の文字位置に戻せるようにする
  const plain = (text) => text.normalize("NFKC").replace(/[\s\u00ad]/g, "")
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[-‐‑–—−]/g, "");

  async function pageLayer(number) {
    const page = await pdf.getPage(number);
    const viewport = page.getViewport({ scale: 1 });
    const layer = el("div", { className: "textLayer" });
    const holder = el("div", { className: "page" }, layer);
    holder.dataset.pageNumber = number;
    holder.style.cssText = `position:absolute;left:0;top:0;visibility:hidden;margin:0;border:0;--scale-factor:1;--user-unit:1;--total-scale-factor:1;width:${viewport.width}px;height:${viewport.height}px`;
    const root = el("div", { className: "pdfViewer", lang: container.lang }, holder);
    root.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;overflow:hidden";
    document.body.append(root);
    await new pdfjs.TextLayer({ textContentSource: await page.getTextContent(), container: layer, viewport }).render();
    const chars = [];
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      let offset = 0;
      for (const char of node.data) {
        for (const c of plain(char)) chars.push({ c, node, start: offset, end: offset + char.length });
        offset += char.length;
      }
    }
    return { root, layer, chars, text: chars.map(({ c }) => c).join("") };
  }

  async function addFindings(findings) {
    const layers = new Map();
    let added = 0, missing = 0;
    try {
      for (const { page, quote, fix } of findings) {
        const target = [...plain(quote)].join("");
        let rects = [];
        // ページ番号が1つずれて返ることがあるため、前後のページも探す
        for (const number of [page, page - 1, page + 1]) {
          if (number < 1 || number > pdf.numPages || !target) continue;
          if (!layers.has(number)) layers.set(number, await pageLayer(number));
          const { layer, chars, text } = layers.get(number);
          const at = text.indexOf(target);
          if (at < 0) continue;
          const first = chars[at], last = chars[at + target.length - 1];
          const range = document.createRange();
          range.setStart(first.node, first.start);
          range.setEnd(last.node, last.end);
          rects = layerRects(range, layer);
          break;
        }
        const text = `→ ${cleanText(fix)}`;
        const same = (c) => c.text === text && c.rects[0].page === rects[0].page && Math.abs(c.rects[0].y - rects[0].y) < 0.005;
        if (!rects.length) missing++;
        else if (!review.comments.some(same)) {
          insert({ suggested: true, quote: cleanText(quote), rects, text });
          added++;
        }
      }
    } finally {
      for (const { root } of layers.values()) root.remove();
    }
    if (added) { renderComments(); redraw(); changed(); await window.flushReview(); }
    toast((added ? t("誤字の候補が{n}件あります。右の欄で、採用するか選んでください", { n: added }) : t("新しい誤字の候補はありませんでした"))
      + (missing ? t("（位置を特定できない{n}件は除外）", { n: missing }) : ""));
  }

  addEventListener("langchange", () => { if (accounts.chatgpt) showAccounts(accounts); });

  poll(); // 前に始めた確認の続きがあれば受け取る
}
