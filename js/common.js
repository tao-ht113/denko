export const CANDIDATES = Array.from({ length: 13 }, (_, i) => i + 1);
export const MINUTE_PRESETS = [30, 35, 40];

// 欠陥の選択肢（自由に追加・変更できます）
export const DEFECT_OPTIONS = [
  "未完成",
  "配線・結線の誤り（回路の誤り）",
  "電線の色・極性の誤り",
  "リングスリーブの圧着マーク・サイズの誤り",
  "リングスリーブから心線が見えない／出過ぎ",
  "差込形コネクタの差込み不足・心線の露出",
  "絶縁被覆の剥ぎ取り過ぎ（心線の露出）",
  "心線の傷・切れ",
  "外装（シース）の傷・剥ぎ取り寸法の不適切",
  "端子ねじの締付け不良・ゆるみ",
  "心線の巻き方向・巻き付け不良",
  "被覆のかみ込み（端子部）",
  "ランプレセプタクル等の極性（接地側）の誤り",
  "ジョイントボックス内の寸法・ゆとり不足",
];

const pad = (n) => String(n).padStart(2, "0");

export function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function normName(s) {
  return (s || "").normalize("NFKC").replace(/\s+/g, " ").trim();
}

export function userDocId(name) {
  return "u_" + encodeURIComponent(normName(name));
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

export function fmtDate(s) {
  if (!s) return "-";
  const d = new Date(s + "T00:00:00");
  if (isNaN(d)) return s;
  return `${d.getMonth() + 1}/${d.getDate()}(${"日月火水木金土"[d.getDay()]})`;
}

export const isDone = (e) => e.minutes != null || e.hasDefect != null;

export function defectText(e) {
  if (e.hasDefect === true) {
    const list = [...(e.defects || [])];
    if (e.defectOther) list.push("その他: " + e.defectOther);
    return list.join("、") || "あり";
  }
  return e.hasDefect === false ? "なし" : "-";
}

export function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2800);
}

export function lockScroll(on) {
  document.body.classList.toggle("noscroll", on);
}

export function openSheet(html) {
  const ov = document.createElement("div");
  ov.className = "overlay";
  ov.innerHTML = `<div class="sheet">${html}</div>`;
  document.body.appendChild(ov);
  lockScroll(true);
  const close = () => {
    ov.remove();
    if (!document.querySelector(".overlay")) lockScroll(false);
  };
  ov.addEventListener("mousedown", (e) => { if (e.target === ov) close(); });
  return { ov, sheet: ov.firstElementChild, close };
}

export function summarize(list) {
  const done = list.filter(isDone);
  const mins = done.map((e) => e.minutes).filter((m) => m != null);
  const avg = mins.length ? Math.round((mins.reduce((a, b) => a + b, 0) / mins.length) * 10) / 10 : null;
  return {
    planned: list.length - done.length,
    done: done.length,
    avg,
    min: mins.length ? Math.min(...mins) : null,
    defect: done.filter((e) => e.hasDefect === true).length,
    ok: done.filter((e) => e.hasDefect === false).length,
  };
}

// 候補No.×周回の進捗表
export function renderMatrix(container, entries, onCell) {
  const pick = (n, r) => {
    const l = entries.filter((e) => e.candidate === n && e.round === r);
    if (!l.length) return null;
    const d = l.filter(isDone).sort((a, b) => (b.doneDate || "").localeCompare(a.doneDate || ""));
    if (d.length) return d[0];
    return l.sort((a, b) => (a.plannedDate || "").localeCompare(b.plannedDate || ""))[0];
  };
  let h = '<table class="matrix"><thead><tr><th>候補</th><th>1周目</th><th>2周目</th></tr></thead><tbody>';
  for (const n of CANDIDATES) {
    h += `<tr><th>No.${n}</th>`;
    for (const r of [1, 2]) {
      const e = pick(n, r);
      let cls = "none", txt = "＋";
      if (e) {
        if (isDone(e)) {
          cls = e.hasDefect ? "bad" : "ok";
          const mt = e.minutes != null ? `${e.minutes}分` : "済";
          const dt = e.hasDefect === true ? "欠陥あり" : e.hasDefect === false ? "欠陥なし" : "";
          txt = `${mt}<small>${dt}</small>`;
        } else {
          cls = "plan";
          txt = `予定<small>${fmtDate(e.plannedDate)}</small>`;
        }
      }
      h += `<td><button type="button" class="mcell ${cls}" data-n="${n}" data-r="${r}" data-id="${e ? e.id : ""}">${txt}</button></td>`;
    }
    h += "</tr>";
  }
  h += "</tbody></table>";
  container.innerHTML = h;
  container.onclick = (ev) => {
    const b = ev.target.closest(".mcell");
    if (b && onCell) onCell(+b.dataset.n, +b.dataset.r, b.dataset.id || null);
  };
}
