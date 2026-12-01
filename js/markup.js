import { esc, toast, lockScroll } from "./common.js";
import { db, doc, getDoc } from "./firebase.js";

// 施工図：管理者画面で登録（Firestore diagrams/no{n}）。無ければ diagrams/no{n}.png を探す
export const diagramPath = (n) => `diagrams/no${n}.png`;

async function loadDiagram(n) {
  try {
    const s = await getDoc(doc(db, "diagrams", "no" + n));
    if (s.exists() && s.data().image) return await loadImage(s.data().image);
  } catch { /* 登録なし・権限なし → ファイルを探す */ }
  return loadImage(diagramPath(n));
}

function loadImage(src) {
  return new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error("load"));
    i.src = src;
  });
}

// 写真を縮小してJPEG(dataURL)にする（Firestoreの1MB制限対策）
export async function fileToDataURL(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    for (const [max, q] of [[1000, 0.72], [800, 0.6], [640, 0.5]]) {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      const d = c.toDataURL("image/jpeg", q);
      if (d.length < 650000) return d;
    }
    throw new Error("too big");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function draw(ctx, W, H, img, strokes) {
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, H);
  if (img) ctx.drawImage(img, 0, 0, W, H);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const s of strokes) {
    ctx.strokeStyle = s.c;
    ctx.lineWidth = (s.w * W) / 1000;
    ctx.beginPath();
    if (s.t === "p") {
      for (let i = 0; i < s.p.length; i += 2) {
        const x = s.p[i] * W, y = s.p[i + 1] * H;
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
    } else {
      ctx.ellipse(s.cx * W, s.cy * H, Math.max(1, s.rx * W), Math.max(1, s.ry * H), 0, 0, Math.PI * 2);
    }
    ctx.stroke();
  }
}

const COLORS = [["#e11d2e", "赤"], ["#1d4ed8", "青"], ["#111111", "黒"]];
const SIZES = [[3, "細"], [6, "中"], [10, "太"]];

// 印の編集・閲覧画面
// mark: { baseType:'diagram'|'photo'|'blank', baseImage, strokes(JSON文字列) }
export function openMarkup({ candidate, mark = null, readOnly = false, title = "", onSave }) {
  const st = {
    baseType: mark?.baseType || "diagram",
    photo: mark?.baseType === "photo" ? mark.baseImage : null,
    strokes: mark?.strokes ? JSON.parse(mark.strokes) : [],
    tool: "pen", color: COLORS[0][0], size: 6, img: null,
  };
  const ov = document.createElement("div");
  ov.className = "overlay top";
  const seg = (group, items, cur) =>
    `<div class="seg" data-g="${group}">${items.map(([v, l]) => `<button type="button" data-v="${v}" class="${v == cur ? "on" : ""}">${l}</button>`).join("")}</div>`;
  ov.innerHTML = `
  <div class="mk">
    <div class="mk-head"><strong>${esc(title)}</strong><button type="button" class="btn ghost" data-act="close">閉じる</button></div>
    ${readOnly ? "" : `
    <div class="mk-tools">
      ${seg("base", [["diagram", "施工図"], ["photo", "作品の写真"], ["blank", "白紙"]], st.baseType)}
      <label class="btn" data-role="pick" hidden>📷 撮影／選択<input type="file" accept="image/*" hidden></label>
    </div>
    <div class="mk-tools">
      ${seg("tool", [["pen", "✎ ペン"], ["circle", "◯ 丸"]], st.tool)}
      <div class="seg" data-g="color">${COLORS.map(([c, l]) => `<button type="button" data-v="${c}" class="${c === st.color ? "on" : ""}"><i class="dot" style="background:${c}"></i>${l}</button>`).join("")}</div>
      ${seg("size", SIZES, st.size)}
      <button type="button" class="btn" data-act="undo">↩ 戻す</button>
      <button type="button" class="btn" data-act="clear">全消去</button>
    </div>`}
    <div class="mk-note" hidden></div>
    <div class="mk-canvas"><canvas></canvas></div>
    ${readOnly ? "" : `<div class="mk-foot"><button type="button" class="btn" data-act="close">キャンセル</button><button type="button" class="btn primary" data-act="save">保存</button></div>`}
  </div>`;
  document.body.appendChild(ov);
  lockScroll(true);

  const canvas = ov.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const noteEl = ov.querySelector(".mk-note");
  const pickLabel = ov.querySelector('[data-role="pick"]');
  let W = 1000, H = 700, token = 0, cur = null;

  const close = () => {
    ov.remove();
    if (!document.querySelector(".overlay")) lockScroll(false);
  };
  const note = (t) => { noteEl.hidden = !t; noteEl.textContent = t || ""; };

  function circleFrom(x0, y0, x, y) {
    if (Math.abs(x - x0) < 0.012 && Math.abs(y - y0) < 0.012) {
      return { cx: x0, cy: y0, rx: 0.045, ry: (0.045 * W) / H };
    }
    return { cx: (x0 + x) / 2, cy: (y0 + y) / 2, rx: Math.abs(x - x0) / 2, ry: Math.abs(y - y0) / 2 };
  }
  function preview() {
    if (!cur) return [];
    if (cur.t === "p") return [cur];
    return [{ ...cur, ...circleFrom(cur.x0, cur.y0, cur.x, cur.y) }];
  }
  const redraw = () => draw(ctx, W, H, st.img, [...st.strokes, ...preview()]);

  async function refreshBase() {
    const my = ++token;
    note("");
    let img = null;
    try {
      if (st.baseType === "diagram") {
        img = await loadDiagram(candidate).catch(() => {
          note(`No.${candidate} の施工図がまだ登録されていません。管理者画面の「施工図」タブで登録するか、「作品の写真」で画像を選んでください。`);
          return null;
        });
      } else if (st.baseType === "photo") {
        if (st.photo) img = await loadImage(st.photo);
        else note("「📷 撮影／選択」から写真を選んでください。");
      }
    } catch { note("画像を読み込めませんでした。"); }
    if (my !== token) return;
    st.img = img;
    W = 1000;
    H = img ? Math.round((1000 * img.naturalHeight) / img.naturalWidth) : 700;
    canvas.width = W;
    canvas.height = H;
    redraw();
    if (pickLabel) pickLabel.hidden = st.baseType !== "photo";
  }

  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    const c = (v) => Math.min(1, Math.max(0, v));
    return { x: +c((e.clientX - r.left) / r.width).toFixed(4), y: +c((e.clientY - r.top) / r.height).toFixed(4) };
  };

  if (!readOnly) {
    canvas.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      const p = pos(e);
      cur = st.tool === "pen"
        ? { t: "p", c: st.color, w: st.size, p: [p.x, p.y] }
        : { t: "o", c: st.color, w: st.size, x0: p.x, y0: p.y, x: p.x, y: p.y };
      redraw();
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!cur) return;
      e.preventDefault();
      const p = pos(e);
      if (cur.t === "p") cur.p.push(p.x, p.y);
      else { cur.x = p.x; cur.y = p.y; }
      redraw();
    });
    const end = () => {
      if (!cur) return;
      if (cur.t === "p") {
        if (cur.p.length < 4) cur.p.push(cur.p[0] + 0.0008, cur.p[1]);
        st.strokes.push(cur);
      } else {
        const { cx, cy, rx, ry } = circleFrom(cur.x0, cur.y0, cur.x, cur.y);
        st.strokes.push({ t: "o", c: cur.c, w: cur.w, cx, cy, rx, ry });
      }
      cur = null;
      redraw();
    };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
  }
  canvas.style.touchAction = "none";

  ov.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const act = b.dataset.act;
    if (act === "close") return close();
    if (act === "undo") { st.strokes.pop(); return redraw(); }
    if (act === "clear") { if (st.strokes.length && confirm("印をすべて消しますか？")) { st.strokes = []; redraw(); } return; }
    if (act === "save") {
      if (st.baseType === "diagram" && !st.img) return toast("施工図の画像がありません。写真または白紙を選んでください。");
      if (st.baseType === "photo" && !st.photo) return toast("写真を選んでください。");
      const data = {
        baseType: st.baseType,
        baseImage: st.baseType === "photo" ? st.photo : null,
        strokes: JSON.stringify(st.strokes),
      };
      if (JSON.stringify(data).length > 950000) return toast("データが大きすぎます。別の写真を選んでください。");
      b.disabled = true;
      try { await onSave(data); close(); }
      catch (err) { b.disabled = false; toast("保存に失敗しました: " + (err.code || err.message)); }
      return;
    }
    const g = b.closest(".seg")?.dataset.g;
    if (!g) return;
    const v = b.dataset.v;
    if (g === "base") {
      if (v === st.baseType) return;
      if (st.strokes.length && !confirm("背景を変えると、いま描いた印は消えます。よろしいですか？")) return;
      st.strokes = [];
      st.baseType = v;
    } else if (g === "tool") st.tool = v;
    else if (g === "color") st.color = v;
    else if (g === "size") st.size = +v;
    b.parentElement.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    if (g === "base") refreshBase();
  });

  ov.querySelector('input[type="file"]')?.addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try {
      const d = await fileToDataURL(f);
      if (st.strokes.length && !confirm("写真を変えると、いま描いた印は消えます。よろしいですか？")) return;
      st.strokes = [];
      st.photo = d;
      refreshBase();
    } catch { toast("写真を読み込めませんでした"); }
  });

  refreshBase();
}
