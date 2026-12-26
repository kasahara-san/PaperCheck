// 黒い紙面。本文は黒地に白へ変え、写真・図・グラフは元の色のまま残す。
import { OPS, Util } from "./vendor/pdfjs/pdf.min.mjs";

const PAPER = 26, TEXT = 232; // 紙と文字の明るさ（真っ黒・真っ白は避ける）
const regionCache = new WeakMap();

const area = (r) => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]);
const intersect = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
const union = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const near = (a, b, gap) => a[0] - gap < b[2] && b[0] - gap < a[2] && a[1] - gap < b[3] && b[1] - gap < a[3];

function transformBox([x0, y0, x1, y1], m) {
  const xs = [], ys = [];
  for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) {
    xs.push(m[0] * x + m[2] * y + m[4]);
    ys.push(m[1] * x + m[3] * y + m[5]);
  }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

const FILLS = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
const STROKES = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);

function isColorful(color) {
  const n = /^#[0-9a-f]{6}$/i.test(color) ? parseInt(color.slice(1), 16) : 0;
  const rgb = [n >> 16, (n >> 8) & 255, n & 255];
  return Math.max(...rgb) - Math.min(...rgb) > 30;
}

// ページの描画命令をたどり、写真・埋め込み図・図形の範囲を集める（座標はPDFのもの）
function collect({ fnArray, argsArray }, page) {
  const images = [], forms = [], paths = [], stack = [];
  let fill = false, stroke = false; // 今の塗りと線が、色付きかどうか
  let matrix = [1, 0, 0, 1, 0, 0], clip = page, clipping = false, annotation = false;
  const push = () => stack.push([matrix, clip, fill, stroke]);
  const pop = () => { if (stack.length) [matrix, clip, fill, stroke] = stack.pop(); };
  const visible = (box, m = matrix) => intersect(transformBox(box, m), clip);

  fnArray.forEach((fn, i) => {
    const args = argsArray[i];
    if (fn === OPS.beginAnnotation) annotation = true;
    else if (fn === OPS.endAnnotation) annotation = false;
    if (annotation) return;
    switch (fn) {
      case OPS.save: push(); break;
      case OPS.restore: case OPS.paintFormXObjectEnd: case OPS.endGroup: pop(); break;
      case OPS.transform: matrix = Util.transform(matrix, args); break;
      case OPS.setFillRGBColor: fill = isColorful(args[0]); break;
      case OPS.setStrokeRGBColor: stroke = isColorful(args[0]); break;
      case OPS.setFillColorN: fill = true; break;
      case OPS.setStrokeColorN: stroke = true; break;
      case OPS.beginGroup: {
        const { matrix: m, bbox } = args[0];
        if (bbox) forms.push(visible(bbox, m ? Util.transform(matrix, m) : matrix));
        push();
        break;
      }
      case OPS.paintFormXObjectBegin:
        push();
        if (args[0]) matrix = Util.transform(matrix, args[0]);
        if (args[1]) forms.push(clip = visible(args[1]));
        break;
      case OPS.clip: case OPS.eoClip: clipping = true; break;
      case OPS.constructPath: {
        const [op, , bounds] = args;
        if (bounds && Number.isFinite(bounds[0])) {
          const box = visible(bounds);
          if (op !== OPS.endPath) paths.push({ box, color: (fill && FILLS.has(op)) || (stroke && STROKES.has(op)) });
          if (clipping) clip = box;
        }
        clipping = false;
        break;
      }
      case OPS.shadingFill: paths.push({ box: clip, color: true }); break;
      case OPS.paintImageXObject: case OPS.paintInlineImageXObject: images.push(visible([0, 0, 1, 1])); break;
      case OPS.paintImageXObjectRepeat: {
        const [, sx, sy, at] = args;
        for (let k = 0; k < at.length; k += 2) images.push(visible([0, 0, 1, 1], Util.transform(matrix, [sx, 0, 0, sy, at[k], at[k + 1]])));
        break;
      }
      case OPS.paintInlineImageXObjectGroup:
        for (const { transform } of args[1]) images.push(visible([0, 0, 1, 1], Util.transform(matrix, transform)));
        break;
    }
  });
  return { images, forms, paths };
}

// 近くにある線や面をまとめる。まとまったものが1つのグラフや表になる
function cluster(paths, gap) {
  const groups = [];
  for (const path of paths) {
    let { box, color } = path, count = 1;
    for (let i = 0; i < groups.length;) {
      if (near(groups[i].box, box, gap)) {
        box = union(box, groups[i].box);
        color ||= groups[i].color;
        count += groups[i].count;
        groups.splice(i, 1);
        i = 0; // 広がった範囲で、もう一度見直す
      } else i++;
    }
    groups.push({ box, color, count });
  }
  return groups;
}

// 細切れの文字列を、横書きの行にまとめる（斜めの透かしなどは除く）
function textLines(items) {
  const lines = [];
  for (const { str, width, transform: [a, b, , d, x, y] } of items) {
    if (!str?.trim() || Math.abs(b) > 0.01 * Math.abs(a) || d <= 0) continue;
    const box = [x, y - 0.25 * d, x + width, y + 0.8 * d];
    const line = lines.find((l) => Math.abs(l[1] - box[1]) < 0.3 * d && box[0] < l[2] + d && l[0] < box[2] + d);
    if (line) Object.assign(line, union(line, box));
    else lines.push(box);
  }
  return lines;
}

// 図の端が文字の行を途中で横切らないよう、外側にある行の手前まで縮める
function avoidLines(box, lines) {
  let [x0, y0, x1, y1] = box;
  for (const line of lines) {
    if (area(intersect([x0, y0, x1, y1], line)) <= 0) continue;
    const middle = (line[1] + line[3]) / 2;
    if (middle >= y1) y1 = line[1];
    else if (middle <= y0) y0 = line[3];
  }
  return [x0, y0, x1, y1];
}

export async function findRegions(pdfPage) {
  const page = pdfPage.view, limit = area(page);
  const [list, text] = await Promise.all([pdfPage.getOperatorList(), pdfPage.getTextContent()]);
  const { images, forms, paths } = collect(list, page);
  const lines = textLines(text.items);
  const drawn = paths.filter(({ box: p }) => p[2] >= p[0] && p[3] >= p[1] && area(p) < 0.6 * limit)
    // 細い罫線の色は数えない。色付きの罫線だけの表を、図と間違えないため
    .map(({ box, color }) => ({ box, color: color && box[2] - box[0] > 3 && box[3] - box[1] > 3 }));
  const inside = (outer, b) => near(outer, [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2], 0);

  const banner = (b) => b[2] - b[0] > 8 * (b[3] - b[1]); // 雑誌名の帯など、横に細長いものは図ではない
  const figures = forms.filter((f) => images.some((b) => inside(f, b)) || drawn.some((p) => p.color && inside(f, p.box)));
  for (const { box, color, count } of cluster(drawn, 8)) {
    if (!color || count < 4) continue;
    // 軸の目盛りなど、図にかかる短い行も図に含める
    const [x0, y0, x1, y1] = lines.filter((l) => near(box, l, 6) && l[2] - l[0] < 0.4 * (box[2] - box[0])).reduce(union, box);
    figures.push(intersect([x0 - 4, y0 - 4, x1 + 4, y1 + 4], page));
  }
  const boxes = [...figures.filter((f) => !banner(f)).map((box) => ({ box })), ...images.map((box) => ({ box, image: true }))]
    .map(({ box, image }) => ({ box: avoidLines(box, lines), image }));
  const viewport = pdfPage.getViewport({ scale: 1 });
  return boxes
    // ごく小さいものと、スキャン原稿のようにページ全体を占めるものは、本文として扱う
    .filter(({ box: b }) => b[2] - b[0] > 24 && b[3] - b[1] > 24 && area(b) < 0.85 * limit)
    .map(({ box: b, image }) => {
      const [x0, y0] = viewport.convertToViewportPoint(b[0], b[1]), [x1, y1] = viewport.convertToViewportPoint(b[2], b[3]);
      return { image, box: [Math.min(x0, x1) / viewport.width, Math.min(y0, y1) / viewport.height, Math.max(x0, x1) / viewport.width, Math.max(y0, y1) / viewport.height] };
    });
}

// 色も中間の濃さもない画像（数式の画像など）は、本文と同じ扱いにする
function isPicture(pixels, width, [x0, y0, x1, y1]) {
  let total = 0, colored = 0, gray = 0;
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const i = (y * width + x) * 4, r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      total++;
      if (max - min > 30) colored++;
      else if (max > 50 && max < 225) gray++;
    }
  }
  return colored > 0.002 * total || gray > 0.1 * total;
}

function darken({ data, width, height }, regions) {
  const words = new Uint32Array(data.buffer);
  const paper = 0xff000000 | (PAPER * 0x010101);
  const keep = regions
    .map(({ image, box: [x0, y0, x1, y1] }) => [Math.floor(x0 * width), Math.floor(y0 * height), Math.min(width, Math.ceil(x1 * width)), Math.min(height, Math.ceil(y1 * height)), image])
    .filter((r) => !r[4] || isPicture(data, width, r));
  const scale = (TEXT - PAPER) / 255;
  for (let y = 0; y < height; y++) {
    const skips = keep.filter((r) => y >= r[1] && y < r[3]).sort((a, b) => a[0] - b[0]);
    let next = 0;
    for (let x = 0; x < width; x++) {
      while (next < skips.length && x >= skips[next][0]) x = Math.max(x, skips[next++][2]);
      if (x >= width) break;
      const n = y * width + x;
      if (words[n] === 0xffffffff) { words[n] = paper; continue; }
      const i = n * 4, r = data[i], g = data[i + 1], b = data[i + 2];
      // 明るさだけを反転し、色味は保つ
      let shift = 255 - Math.max(r, g, b) - Math.min(r, g, b);
      // 青や赤の文字は黒地に沈むので、元の紙面での見えやすさに応じて明るくする
      const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      shift += Math.max(0, 0.6 * (255 - luminance) - (luminance + shift));
      data[i] = PAPER + (r + shift) * scale;
      data[i + 1] = PAPER + (g + shift) * scale;
      data[i + 2] = PAPER + (b + shift) * scale;
    }
  }
}

/** 描画済みのページに、黒い紙面を重ねる。元の描画は残すので、白へはすぐ戻せる。 */
export async function paintNight(pageDiv, pdfPage) {
  const source = pageDiv.querySelector(".canvasWrapper canvas:not(.night)");
  if (!source || source.dataset.night) return;
  source.dataset.night = "1";
  let regions = [];
  try {
    if (!regionCache.has(pdfPage)) regionCache.set(pdfPage, findRegions(pdfPage));
    regions = await regionCache.get(pdfPage);
  } catch (e) { console.warn("図の位置を調べられませんでした", e); }
  if (!source.isConnected || !source.width) return;
  const image = source.getContext("2d").getImageData(0, 0, source.width, source.height);
  darken(image, regions);
  const night = document.createElement("canvas");
  night.className = "night";
  night.width = source.width;
  night.height = source.height;
  night.getContext("2d").putImageData(image, 0, 0);
  pageDiv.querySelectorAll(".night").forEach((old) => old.remove());
  source.after(night);
}
