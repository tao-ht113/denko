import { esc, toast, lockScroll } from "./common.js";
import { db, doc, getDoc } from "./firebase.js";

// 複線図：管理者画面で登録（Firestore diagrams/no{n}）。無ければ diagrams/no{n}.png を探す
export const diagramPath = (n) => `diagrams/no${n}.png`;

function loadImage(src) {
  return new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error("load"));
    i.src = src;
  });
}

async function loadDiagram(n) {
  try {
    const s = await getDoc(doc(db, "diagrams", "no" + n));
    if (s.exists() && s.data().image) return await loadImage(s.data().image);
  } catch { /* 登録なし・権限なし → ファイルを探す */ }
  return loadImage(diagramPath(n));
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

const FONT = '-apple-system,"Hiragino Sans","Yu Gothic UI",Meiryo,sans-serif';
const COLORS = [["#e11d2e", "赤"], ["#1d4ed8", "青"], ["#111111", "黒"], ["#15803d", "緑"], ["#ffffff", "白"]];
const SIZES = [[3, "細"], [6, "中"], [10, "太"]];
const TEXT_SIZE = { 3: 24, 6: 34, 10: 48 }; // 太さの選択 → 文字の大きさ(幅1000px換算)
const TEXT_BG = [["", "なし"], ["#ffffff", "白"], ["#fff3a0", "黄"]];
const ZMAX = 6;

function textBox(ctx, s, W, H) {
  ctx.font = `700 ${s.s}px ${FONT}`;
  const w = ctx.measureText(s.v).width, pad = s.s * 0.25;
  const x = s.x * W, y = s.y * H;
  return { x0: x - pad, y0: y - s.s / 2 - pad, x1: x + w + pad, y1: y + s.s / 2 + pad, x, y };
}

function draw(ctx, W, H, img, strokes) {
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, H);
  if (img) ctx.drawImage(img, 0, 0, W, H);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const s of strokes) {
    if (s.t === "t") {
      const b = textBox(ctx, s, W, H);
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      if (s.bg) { ctx.fillStyle = s.bg; ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); }
      else {
        ctx.lineWidth = s.s * 0.2;
        ctx.strokeStyle = s.c === "#ffffff" ? "#000" : "#fff";
        ctx.strokeText(s.v, b.x, b.y);
      }
      ctx.fillStyle = s.c;
      ctx.fillText(s.v, b.x, b.y);
      continue;
    }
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

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function hitStroke(ctx, s, x, y, th, W, H) {
  if (s.t === "p") {
    const r = th + s.w / 2;
    if (s.p.length < 4) return Math.hypot(x - s.p[0] * W, y - s.p[1] * H) < r;
    for (let i = 0; i + 3 < s.p.length; i += 2) {
      if (segDist(x, y, s.p[i] * W, s.p[i + 1] * H, s.p[i + 2] * W, s.p[i + 3] * H) < r) return true;
    }
    return false;
  }
  if (s.t === "o") {
    const rx = Math.max(1, s.rx * W), ry = Math.max(1, s.ry * H);
    const k = Math.hypot((x - s.cx * W) / rx, (y - s.cy * H) / ry);
    return Math.abs(k - 1) * Math.min(rx, ry) < th + s.w / 2;
  }
  const b = textBox(ctx, s, W, H);
  return x > b.x0 - th / 2 && x < b.x1 + th / 2 && y > b.y0 - th / 2 && y < b.y1 + th / 2;
}

// 印の編集・閲覧画面
// mark: { baseType:'diagram'|'photo'|'blank', baseImage, strokes(JSON文字列) }
export function openMarkup({ candidate, mark = null, readOnly = false, title = "", onSave }) {
  const st = {
    baseType: mark?.baseType || "diagram",
    photo: mark?.baseType === "photo" ? mark.baseImage : null,
    strokes: mark?.strokes ? JSON.parse(mark.strokes) : [],
    tool: "pen", color: COLORS[0][0], size: 6, tbg: "", img: null,
  };
  const hist = [];
  let dirty = false, zoom = 1;

  const ov = document.createElement("div");
  ov.className = "overlay full";
  const seg = (group, items, cur) =>
    `<div class="seg" data-g="${group}">${items.map(([v, l]) => `<button type="button" data-v="${v}" class="${v == cur ? "on" : ""}">${l}</button>`).join("")}</div>`;
  const zoomRow = `
      <div class="seg zoomseg"><button type="button" data-act="zout">－</button><button type="button" data-act="zreset" data-role="zlabel">100%</button><button type="button" data-act="zin">＋</button></div>`;
  ov.innerHTML = `
  <div class="mk">
    <div class="mk-head">
      <button type="button" class="btn" data-act="back">← 戻る</button>
      <strong class="mk-title">${esc(title)}</strong>
      ${readOnly ? "" : '<button type="button" class="btn" data-act="bar">道具 ▲</button><button type="button" class="btn primary" data-act="save">保存</button>'}
    </div>
    <div class="mk-bar">
    ${readOnly ? `<div class="mk-tools">${zoomRow}<small>ピンチ／＋－で拡大、ドラッグで移動</small></div>` : `
      <div class="mk-tools">${seg("base", [["diagram", "複線図"], ["photo", "作品の写真"], ["blank", "白紙"]], st.baseType)}</div>
      <div class="mk-tools" data-role="pick" hidden>
        <label class="btn">📷 カメラで撮影<input type="file" accept="image/*" capture="environment" hidden></label>
        <label class="btn">🖼 ファイルから選択<input type="file" accept="image/*" hidden></label>
      </div>
      <div class="mk-tools">
        ${seg("tool", [["pen", "✎ ペン"], ["circle", "◯ 丸"], ["text", "Ｔ 文字"], ["erase", "⌫ 消す"], ["pan", "✋ 移動"]], st.tool)}
      </div>
      <div class="mk-tools">
        <div class="seg" data-g="color">${COLORS.map(([c, l]) => `<button type="button" data-v="${c}" class="${c === st.color ? "on" : ""}"><i class="dot" style="background:${c}"></i>${l}</button>`).join("")}</div>
        ${seg("size", SIZES, st.size)}
      </div>
      <div class="mk-tools" data-role="tbg" hidden><small>文字の背景</small>${seg("tbg", TEXT_BG, st.tbg)}</div>
      <div class="mk-tools">
        ${zoomRow}
        <button type="button" class="btn" data-act="undo">↩ 取り消し</button>
        <button type="button" class="btn" data-act="clear">全消去</button>
      </div>`}
    </div>
    <div class="mk-note" hidden></div>
    <div class="mk-canvas"><canvas></canvas></div>
  </div>`;
  document.body.appendChild(ov);
  lockScroll(true);

  const wrap = ov.querySelector(".mk-canvas");
  const canvas = ov.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const noteEl = ov.querySelector(".mk-note");
  const pickRow = ov.querySelector('[data-role="pick"]');
  const tbgRow = ov.querySelector('[data-role="tbg"]');
  const zlabel = ov.querySelector('[data-role="zlabel"]');
  const W = 1000;
  let H = 700, token = 0, cur = null;

  const note = (t) => { noteEl.hidden = !t; noteEl.textContent = t || ""; };
  const snap = () => { hist.push(JSON.stringify(st.strokes)); dirty = true; };
  const redraw = () => draw(ctx, W, H, st.img, cur ? [...st.strokes, ...preview()] : st.strokes);

  function close() {
    window.removeEventListener("resize", layout);
    ov.remove();
    if (!document.querySelector(".overlay")) lockScroll(false);
  }
  function back() {
    if (!readOnly && dirty && !confirm("保存していない変更があります。破棄して戻りますか？")) return;
    close();
  }

  // ---- 拡大・移動 ----
  const fit = () => Math.max(120, Math.min(wrap.clientWidth - 16, ((wrap.clientHeight - 16) * W) / H));
  function layout() {
    canvas.style.width = fit() * zoom + "px";
    if (zlabel) zlabel.textContent = Math.round(zoom * 100) + "%";
  }
  function applyZoom(nz, ax, ay) {
    nz = Math.min(ZMAX, Math.max(1, nz));
    if (nz === zoom) return;
    const r = wrap.getBoundingClientRect();
    const px = ax == null ? wrap.clientWidth / 2 : ax - r.left;
    const py = ay == null ? wrap.clientHeight / 2 : ay - r.top;
    const k = nz / zoom;
    const sl = (wrap.scrollLeft + px) * k - px, stp = (wrap.scrollTop + py) * k - py;
    zoom = nz;
    layout();
    wrap.scrollLeft = sl;
    wrap.scrollTop = stp;
  }
  window.addEventListener("resize", layout);
  wrap.addEventListener("wheel", (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    applyZoom(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY);
  }, { passive: false });

  // ---- 描画 ----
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

  async function refreshBase() {
    const my = ++token;
    note("");
    if (pickRow) pickRow.hidden = st.baseType !== "photo";
    let img = null;
    try {
      if (st.baseType === "diagram") {
        img = await loadDiagram(candidate).catch(() => {
          note(`No.${candidate} の複線図がまだ登録されていません。管理者画面の「複線図」タブで登録するか、「作品の写真」で画像を選んでください。`);
          return null;
        });
      } else if (st.baseType === "photo") {
        if (st.photo) img = await loadImage(st.photo);
        else note("上の「カメラで撮影」または「ファイルから選択」で写真を選んでください。");
      }
    } catch { note("画像を読み込めませんでした。"); }
    if (my !== token) return;
    st.img = img;
    H = img ? Math.round((W * img.naturalHeight) / img.naturalWidth) : 700;
    canvas.width = W;
    canvas.height = H;
    layout();
    redraw();
  }

  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    const c = (v) => Math.min(1, Math.max(0, v));
    return { x: +c((e.clientX - r.left) / r.width).toFixed(4), y: +c((e.clientY - r.top) / r.height).toFixed(4) };
  };

  function eraseAt(p, e) {
    const r = canvas.getBoundingClientRect();
    const th = (18 * W) / r.width; // 画面上およそ18px
    const x = p.x * W, y = p.y * H;
    for (let i = st.strokes.length - 1; i >= 0; i--) {
      if (hitStroke(ctx, st.strokes[i], x, y, th, W, H)) {
        if (!eraseAt.done) { snap(); eraseAt.done = true; }
        st.strokes.splice(i, 1);
        return;
      }
    }
  }

  function askText() {
    return new Promise((resolve) => {
      const d = document.createElement("div");
      d.className = "mk-dlg";
      d.innerHTML = `<div class="box"><label>追加する文字<input type="text" maxlength="40" placeholder="例：圧着不足"></label>
        <div class="foot"><button type="button" class="btn" data-x="c">キャンセル</button><button type="button" class="btn primary" data-x="o">追加</button></div></div>`;
      ov.appendChild(d);
      const inp = d.querySelector("input");
      const fin = (v) => { d.remove(); resolve(v); };
      d.addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (b) fin(b.dataset.x === "o" ? inp.value.trim() : "");
        else if (e.target === d) fin("");
      });
      inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); fin(inp.value.trim()); } });
      setTimeout(() => inp.focus(), 50);
    });
  }

  // ---- ポインター操作（ペン／丸／文字／消しゴム／移動／ピンチ） ----
  const ptrs = new Map();
  let mode = null, last = null, g = null, tap = null;
  const two = () => { const [a, b] = [...ptrs.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }; };

  canvas.style.touchAction = "none";
  canvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch { /* 無視 */ }
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size >= 2) {
      cur = null; tap = null; mode = "pinch";
      const t = two(); g = { d0: t.d, z0: zoom, mx: t.mx, my: t.my };
      redraw();
      return;
    }
    mode = readOnly || st.tool === "pan" ? "pan" : st.tool;
    last = { x: e.clientX, y: e.clientY };
    if (mode === "pan" || readOnly) return;
    const p = pos(e);
    if (mode === "pen") cur = { t: "p", c: st.color, w: st.size, p: [p.x, p.y] };
    else if (mode === "circle") cur = { t: "o", c: st.color, w: st.size, x0: p.x, y0: p.y, x: p.x, y: p.y };
    else if (mode === "erase") { eraseAt.done = false; eraseAt(p); }
    else if (mode === "text") tap = { p, x: e.clientX, y: e.clientY };
    redraw();
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!ptrs.has(e.pointerId)) return;
    e.preventDefault();
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (mode === "pinch") {
      if (ptrs.size < 2 || !g) return;
      const t = two();
      applyZoom(g.z0 * (t.d / g.d0), t.mx, t.my);
      wrap.scrollLeft += g.mx - t.mx;
      wrap.scrollTop += g.my - t.my;
      g.mx = t.mx; g.my = t.my;
      return;
    }
    if (mode === "pan") {
      wrap.scrollLeft -= e.clientX - last.x;
      wrap.scrollTop -= e.clientY - last.y;
      last = { x: e.clientX, y: e.clientY };
      return;
    }
    const p = pos(e);
    if (mode === "pen" && cur) cur.p.push(p.x, p.y);
    else if (mode === "circle" && cur) { cur.x = p.x; cur.y = p.y; }
    else if (mode === "erase") eraseAt(p);
    else if (mode === "text" && tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 12) tap = null;
    redraw();
  });

  function up(e) {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (mode === "pinch") { if (!ptrs.size) { mode = null; g = null; } return; }
    if (mode === "pen" && cur) {
      snap();
      if (cur.p.length < 4) cur.p.push(cur.p[0] + 0.0008, cur.p[1]);
      st.strokes.push(cur);
    } else if (mode === "circle" && cur) {
      snap();
      const { cx, cy, rx, ry } = circleFrom(cur.x0, cur.y0, cur.x, cur.y);
      st.strokes.push({ t: "o", c: cur.c, w: cur.w, cx, cy, rx, ry });
    } else if (mode === "text" && tap) {
      const t = tap;
      tap = null;
      askText().then((v) => {
        if (!v) return;
        snap();
        st.strokes.push({ t: "t", c: st.color, s: TEXT_SIZE[st.size], v, bg: st.tbg, x: t.p.x, y: t.p.y });
        redraw();
      });
    }
    cur = null;
    mode = null;
    redraw();
  }
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);

  // ---- ボタン ----
  const setCursor = () => { canvas.style.cursor = readOnly || st.tool === "pan" ? "grab" : st.tool === "text" ? "text" : "crosshair"; };
  setCursor();

  ov.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b || b.closest(".mk-dlg")) return;
    const act = b.dataset.act;
    if (act === "back") return back();
    if (act === "bar") {
      const bar = ov.querySelector(".mk-bar");
      bar.hidden = !bar.hidden;
      b.textContent = bar.hidden ? "道具 ▼" : "道具 ▲";
      layout();
      return;
    }
    if (act === "zin") return applyZoom(zoom * 1.5);
    if (act === "zout") return applyZoom(zoom / 1.5);
    if (act === "zreset") { applyZoom(1); wrap.scrollLeft = 0; wrap.scrollTop = 0; return; }
    if (act === "undo") { if (hist.length) { st.strokes = JSON.parse(hist.pop()); redraw(); } return; }
    if (act === "clear") {
      if (st.strokes.length && confirm("印をすべて消しますか？")) { snap(); st.strokes = []; redraw(); }
      return;
    }
    if (act === "save") {
      if (st.baseType === "diagram" && !st.img) return toast("複線図の画像がありません。写真または白紙を選んでください。");
      if (st.baseType === "photo" && !st.photo) return toast("写真を選んでください。");
      const data = {
        baseType: st.baseType,
        baseImage: st.baseType === "photo" ? st.photo : null,
        strokes: JSON.stringify(st.strokes),
      };
      if (JSON.stringify(data).length > 950000) return toast("データが大きすぎます。別の写真を選んでください。");
      b.disabled = true;
      try { await onSave(data); dirty = false; close(); }
      catch (err) { b.disabled = false; toast("保存に失敗しました: " + (err.code || err.message)); }
      return;
    }
    const grp = b.closest(".seg")?.dataset.g;
    if (!grp) return;
    const v = b.dataset.v;
    if (grp === "base") {
      if (v === st.baseType) return;
      if (st.strokes.length && !confirm("背景を変えると、いま描いた印は消えます。よろしいですか？")) return;
      snap();
      st.strokes = [];
      st.baseType = v;
    } else if (grp === "tool") { st.tool = v; tbgRow.hidden = v !== "text"; setCursor(); }
    else if (grp === "color") st.color = v;
    else if (grp === "size") st.size = +v;
    else if (grp === "tbg") st.tbg = v;
    b.parentElement.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    if (grp === "base") refreshBase();
  });

  ov.querySelectorAll('input[type="file"]').forEach((inp) => inp.addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try {
      const d = await fileToDataURL(f);
      if (st.strokes.length && !confirm("写真を変えると、いま描いた印は消えます。よろしいですか？")) return;
      snap();
      st.strokes = [];
      st.photo = d;
      refreshBase();
    } catch { toast("写真を読み込めませんでした"); }
  }));

  refreshBase();
}
