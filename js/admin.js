import {
  configured, auth, db, onAuthStateChanged, signInWithEmailAndPassword, signOut,
  collection, doc, getDoc, setDoc, deleteDoc, onSnapshot, serverTimestamp,
} from "./firebase.js";
import {
  CANDIDATES, todayStr, esc, fmtDate, isDone, defectText, summarize, renderMatrix, toast,
} from "./common.js";
import { openMarkup, fileToDataURL } from "./markup.js";

const $ = (s) => document.querySelector(s);
const ADMIN_DOMAIN = "@admin.local"; // IDだけ入力された場合に付け足すドメイン

let users = [], entries = [], unsubs = [], tab = "sched", selUser = null, schedView = "cal", schedFrom = null, schedUser = "", schedAll = false;

function fatal(msg) {
  $("#setup").hidden = false;
  if (msg) $("#setupMsg").textContent = msg;
}

// ---- ログイン ----
function showLogin() { $("#dash").hidden = true; $("#login").hidden = false; }
function showDash(email) {
  $("#login").hidden = true; $("#dash").hidden = false;
  $("#who").textContent = email.replace(ADMIN_DOMAIN, "");
}

$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#loginErr");
  err.textContent = "";
  const id = $("#idInput").value.trim();
  const email = id.includes("@") ? id : id + ADMIN_DOMAIN;
  try {
    await signInWithEmailAndPassword(auth, email, $("#pwInput").value);
  } catch (ex) {
    const c = ex.code || "";
    err.textContent = /invalid-credential|wrong-password|user-not-found|invalid-email/.test(c)
      ? "IDまたはパスワードが違います"
      : c === "auth/too-many-requests" ? "試行回数が多すぎます。しばらくしてからお試しください"
      : "ログインできません（" + (c || ex.message) + "）";
  }
});

$("#logout").addEventListener("click", async () => {
  if (confirm("ログアウトしますか？")) await signOut(auth);
});

function start() {
  stop();
  unsubs.push(onSnapshot(collection(db, "entries"),
    (s) => { entries = s.docs.map((d) => ({ id: d.id, ...d.data() })); renderAll(); },
    (er) => toast("読み込みエラー: " + (er.code || er.message))));
  unsubs.push(onSnapshot(collection(db, "users"),
    (s) => { users = s.docs.map((d) => ({ id: d.id, ...d.data() })); renderAll(); },
    (er) => toast("読み込みエラー: " + (er.code || er.message))));
}
function stop() { unsubs.forEach((u) => u()); unsubs = []; entries = []; users = []; selUser = null; }

if (!configured) fatal();
else {
  onAuthStateChanged(auth, async (u) => {
    if (u && !u.isAnonymous) {
      let ok = false;
      try { ok = (await getDoc(doc(db, "admins", u.uid))).exists(); } catch { ok = false; }
      if (ok) { showDash(u.email || ""); start(); }
      else {
        await signOut(auth);
        $("#loginErr").textContent = "このアカウントには管理者権限がありません";
      }
    } else { stop(); showLogin(); }
  });
}

// ---- 集計 ----
function userMap() {
  const m = new Map();
  users.forEach((u) => m.set(u.id, u.name));
  entries.forEach((e) => { if (!m.has(e.userId)) m.set(e.userId, e.userName); });
  return m;
}

function renderAll() {
  if (!$("#dash") || $("#dash").hidden) return;
  renderSched(); renderUsers(); renderDetail(); renderCands(); renderAll_(); fillUserSelect();
}

function show() {
  $("#v-sched").hidden = tab !== "sched";
  $("#v-users").hidden = tab !== "users" || !!selUser;
  $("#v-detail").hidden = tab !== "users" || !selUser;
  $("#v-cands").hidden = tab !== "cands";
  $("#v-all").hidden = tab !== "all";
  $("#v-diag").hidden = tab !== "diag";
  if (tab === "diag") renderDiag();
  $("#tabs").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
}
$("#tabs").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  tab = b.dataset.tab;
  if (tab === "users") selUser = null;
  show(); renderAll();
});

// ---- 予定表（だれが・いつ・どれをやるか） ----
const addDays = (str, n) => {
  const d = new Date(str + "T00:00:00");
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const wd = (str) => new Date(str + "T00:00:00").getDay();
const byDate = (a, b) => (a.plannedDate || "").localeCompare(b.plannedDate || "") || a.candidate - b.candidate || a.round - b.round;
const chip = (e, today) => {
  const cls = isDone(e) ? (e.hasDefect ? "bad" : "ok") : (e.plannedDate < today ? "late" : "plan");
  const st = isDone(e) ? (e.minutes != null ? e.minutes + "分" : "済") : e.plannedDate < today ? "未実施" : "予定";
  return `<span class="pchip ${cls}" title="${st}">No.${e.candidate}<small>${e.round}周${isDone(e) ? "・" + st : e.plannedDate < today ? "・遅れ" : ""}</small></span>`;
};
function renderSched() {
  const box = $("#v-sched");
  if (!box) return;
  const today = todayStr();
  if (!schedFrom) schedFrom = today;
  const names = userMap();
  const ctl = `<div class="toolbar">
      <div class="seg" id="sView"><button type="button" data-v="cal" class="${schedView === "cal" ? "on" : ""}">カレンダー</button><button type="button" data-v="list" class="${schedView === "list" ? "on" : ""}">日付順リスト</button></div>
      <select id="sUser" style="width:auto;min-width:9rem"><option value="">全員</option>${[...names.entries()].sort((a, b) => a[1].localeCompare(b[1], "ja")).map(([id, n]) => `<option value="${esc(id)}" ${id === schedUser ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>
    </div>`;
  const pool = entries.filter((e) => e.plannedDate && (!schedUser || e.userId === schedUser));
  let body = "";
  if (schedView === "cal") {
    const days = Array.from({ length: 14 }, (_, i) => addDays(schedFrom, i));
    const inRange = pool.filter((e) => e.plannedDate >= days[0] && e.plannedDate <= days[13]);
    const ids = [...new Set(inRange.map((e) => e.userId))].sort((a, b) => (names.get(a) || "").localeCompare(names.get(b) || "", "ja"));
    const lateN = pool.filter((e) => !isDone(e) && e.plannedDate < today);
    const lateBar = lateN.length ? `<div class="mk-note" style="margin:.4rem 0">⚠ 予定日を過ぎて未実施が${lateN.length}件あります（${[...new Set(lateN.map((e) => names.get(e.userId) || e.userName))].map(esc).join("、")}）。「日付順リスト」で確認できます。</div>` : "";
    body = lateBar + `<div class="toolbar"><div><button type="button" class="btn" data-sn="-14">◀ 前の2週間</button> <button type="button" class="btn" data-sn="0">今日</button> <button type="button" class="btn" data-sn="14">次の2週間 ▶</button></div><small>${fmtDate(days[0])} 〜 ${fmtDate(days[13])}</small></div>
    <div class="tablewrap calwrap"><table class="tbl cal"><thead><tr><th class="sticky">名前</th>${days.map((d) => `<th class="${d === today ? "today" : wd(d) === 0 ? "sun" : wd(d) === 6 ? "sat" : ""}">${fmtDate(d)}</th>`).join("")}</tr></thead><tbody>
    ${ids.map((id) => `<tr><th class="sticky"><a href="#" data-u="${esc(id)}">${esc(names.get(id) || "")}</a></th>${days.map((d) => `<td class="${d === today ? "today" : ""}">${inRange.filter((e) => e.userId === id && e.plannedDate === d).sort(byDate).map((e) => chip(e, today)).join("")}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="15">この期間の予定・実績はありません</td></tr>`}
    </tbody></table></div>
    <p class="legend"><span class="pchip plan">予定</span><span class="pchip late">遅れ（予定日を過ぎて未実施）</span><span class="pchip ok">実施済・欠陥なし</span><span class="pchip bad">実施済・欠陥あり</span></p>`;
  } else {
    const late = pool.filter((e) => !isDone(e) && e.plannedDate < today).sort(byDate);
    const fut = pool.filter((e) => e.plannedDate >= today).sort(byDate);
    const row = (e) => `<tr><td><a href="#" data-u="${esc(e.userId)}"><b>${esc(names.get(e.userId) || e.userName)}</b></a></td><td>No.${e.candidate}</td><td>${e.round}周目</td><td>${chip(e, today)}</td></tr>`;
    const groups = [...new Set(fut.map((e) => e.plannedDate))].map((d) => `<h2>${fmtDate(d)}${d === today ? ' <span class="badge ok">今日</span>' : d === addDays(today, 1) ? ' <span class="badge plan">明日</span>' : ""}<small> ${fut.filter((e) => e.plannedDate === d).length}件</small></h2>
      <div class="tablewrap"><table class="tbl"><tbody>${fut.filter((e) => e.plannedDate === d).map(row).join("")}</tbody></table></div>`).join("");
    body = (late.length ? `<h2 style="color:var(--bad)">⚠ 遅れ（予定日を過ぎて未実施） ${late.length}件</h2><div class="tablewrap"><table class="tbl"><tbody>${late.map((e) => `<tr><td><a href="#" data-u="${esc(e.userId)}"><b>${esc(names.get(e.userId) || e.userName)}</b></a></td><td>${fmtDate(e.plannedDate)}</td><td>No.${e.candidate}</td><td>${e.round}周目</td></tr>`).join("")}</tbody></table></div>` : "")
      + (groups || '<p class="empty">今日以降の予定はありません。</p>');
  }
  box.innerHTML = ctl + body;
}
$("#v-sched").addEventListener("click", (e) => {
  const v = e.target.closest("#sView button");
  if (v) { schedView = v.dataset.v; return renderSched(); }
  const n = e.target.closest("[data-sn]");
  if (n) { const k = +n.dataset.sn; schedFrom = k === 0 ? todayStr() : addDays(schedFrom, k); return renderSched(); }
  const u = e.target.closest("a[data-u]");
  if (u) { e.preventDefault(); tab = "users"; selUser = u.dataset.u; show(); renderAll(); }
});
$("#v-sched").addEventListener("change", (e) => {
  if (e.target.id === "sUser") { schedUser = e.target.value; renderSched(); }
});

// ---- 利用者一覧 ----
function renderUsers() {
  const rows = [...userMap().entries()].map(([id, name]) => {
    const list = entries.filter((e) => e.userId === id);
    const last = list.map((e) => e.doneDate || e.plannedDate || "").sort().pop();
    const nx = list.filter((e) => !isDone(e) && (e.plannedDate || "") >= todayStr()).sort((a, b) => (a.plannedDate || "").localeCompare(b.plannedDate || "") || a.candidate - b.candidate)[0];
    return { id, name, s: summarize(list), last, nx };
  }).sort((a, b) => a.name.localeCompare(b.name, "ja"));
  $("#v-users").innerHTML = `
    <div class="toolbar"><small>利用者 ${rows.length}名（タップで詳細）</small></div>
    <div class="tablewrap"><table class="tbl"><thead><tr><th>名前</th><th>予定</th><th>実績</th><th>平均(分)</th><th>欠陥あり</th><th>最終</th><th>次の予定</th></tr></thead><tbody>
    ${rows.map((r) => `<tr class="click" data-u="${esc(r.id)}"><td><b>${esc(r.name)}</b></td><td>${r.s.planned}</td><td>${r.s.done}</td><td>${r.s.avg ?? "-"}</td><td>${r.s.defect}</td><td>${fmtDate(r.last)}</td><td>${r.nx ? `${fmtDate(r.nx.plannedDate)} No.${r.nx.candidate}` : "-"}</td></tr>`).join("") || '<tr><td colspan="7">まだ利用者がいません</td></tr>'}
    </tbody></table></div>`;
}
$("#v-users").addEventListener("click", (e) => {
  const tr = e.target.closest("tr[data-u]");
  if (!tr) return;
  selUser = tr.dataset.u; show(); renderDetail();
});

// ---- 利用者詳細 ----
function entryTable(list, withUser) {
  const names = userMap();
  const sorted = [...list].sort((a, b) => (b.doneDate || b.plannedDate || "").localeCompare(a.doneDate || a.plannedDate || ""));
  return `<div class="tablewrap"><table class="tbl"><thead><tr>${withUser ? "<th>利用者</th>" : ""}<th>候補</th><th>周</th><th>予定日</th><th>実施日</th><th>時間</th><th>欠陥</th><th>メモ</th><th>印</th><th></th></tr></thead><tbody>
  ${sorted.map((e) => `<tr>${withUser ? `<td>${esc(names.get(e.userId) || e.userName)}</td>` : ""}
    <td>No.${e.candidate}</td><td>${e.round}</td><td>${fmtDate(e.plannedDate)}</td><td>${isDone(e) ? fmtDate(e.doneDate) : "-"}</td>
    <td>${e.minutes != null ? e.minutes + "分" : "-"}</td>
    <td class="wrapcell">${e.hasDefect === true ? `<span class="badge bad">あり</span> ` : ""}${esc(e.hasDefect === true ? defectText(e) : e.hasDefect === false ? "なし" : "-")}</td>
    <td class="wrapcell">${esc(e.memo || "")}</td>
    <td>${e.hasMark ? `<button class="btn" data-act="mark" data-id="${e.id}">見る</button>` : "-"}</td>
    <td><button class="btn danger" data-act="del" data-id="${e.id}" data-has="${e.hasMark ? 1 : 0}">削除</button></td></tr>`).join("") || `<tr><td colspan="10">データがありません</td></tr>`}
  </tbody></table></div>`;
}

function renderDetail() {
  const box = $("#v-detail");
  if (!selUser) { box.innerHTML = ""; return; }
  const name = userMap().get(selUser) || "(不明)";
  const list = entries.filter((e) => e.userId === selUser);
  const s = summarize(list);
  box.innerHTML = `
    <div class="toolbar"><button type="button" class="btn" id="back">← 利用者一覧</button><strong>${esc(name)} さん</strong></div>
    <div class="stats">
      <div class="stat"><b>${s.done}</b><small>実績</small></div>
      <div class="stat"><b>${s.planned}</b><small>予定</small></div>
      <div class="stat"><b>${s.avg ?? "-"}</b><small>平均(分)</small></div>
      <div class="stat"><b>${s.min ?? "-"}</b><small>最短(分)</small></div>
    </div>
    <h2>進捗表</h2><div id="dMatrix"></div>
    <h2>計画・実績の一覧</h2>${entryTable(list, false)}`;
  renderMatrix($("#dMatrix"), list, null);
  $("#back").onclick = () => { selUser = null; show(); };
}

// ---- 候補別集計 ----
function renderCands() {
  const rows = CANDIDATES.map((n) => {
    const l = entries.filter((e) => e.candidate === n && isDone(e));
    const s = summarize(l);
    return `<tr><td><b>No.${n}</b></td><td>${s.done}</td><td>${new Set(l.map((e) => e.userId)).size}</td><td>${s.avg ?? "-"}</td><td>${s.min ?? "-"}</td><td>${s.done ? Math.round((s.defect / s.done) * 100) + "%" : "-"}</td></tr>`;
  }).join("");
  const cnt = new Map();
  entries.filter((e) => e.hasDefect === true).forEach((e) => {
    (e.defects || []).forEach((d) => cnt.set(d, (cnt.get(d) || 0) + 1));
    if (e.defectOther) cnt.set("その他", (cnt.get("その他") || 0) + 1);
  });
  const rank = [...cnt.entries()].sort((a, b) => b[1] - a[1]);
  $("#v-cands").innerHTML = `
    <div class="tablewrap"><table class="tbl"><thead><tr><th>候補</th><th>実施回数</th><th>実施人数</th><th>平均(分)</th><th>最短(分)</th><th>欠陥率</th></tr></thead><tbody>${rows}</tbody></table></div>
    <h2>よくある欠陥</h2>
    <div class="tablewrap"><table class="tbl"><tbody>${rank.map(([d, c]) => `<tr><td class="wrapcell">${esc(d)}</td><td><b>${c}</b>件</td></tr>`).join("") || "<tr><td>データがありません</td></tr>"}</tbody></table></div>`;
}

// ---- 全データ ----
$("#fCand").innerHTML += CANDIDATES.map((n) => `<option value="${n}">No.${n}</option>`).join("");
function fillUserSelect() {
  const sel = $("#fUser"), cur = sel.value;
  sel.innerHTML = '<option value="">全利用者</option>' + [...userMap().entries()]
    .sort((a, b) => a[1].localeCompare(b[1], "ja")).map(([id, n]) => `<option value="${esc(id)}">${esc(n)}</option>`).join("");
  sel.value = cur;
}
function filtered() {
  const u = $("#fUser").value, c = $("#fCand").value, r = $("#fRound").value, s = $("#fStatus").value;
  return entries.filter((e) =>
    (!u || e.userId === u) && (!c || e.candidate === +c) && (!r || e.round === +r) &&
    (!s || (s === "plan" ? !isDone(e) : s === "done" ? isDone(e) : e.hasDefect === true)));
}
function renderAll_() {
  const l = filtered();
  $("#allCount").textContent = `${l.length}件`;
  $("#allTable").innerHTML = entryTable(l, true);
}
["fUser", "fCand", "fRound", "fStatus"].forEach((id) => $("#" + id).addEventListener("change", renderAll_));

$("#csv").addEventListener("click", () => {
  const names = userMap();
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const head = ["利用者", "候補No", "周回", "予定日", "実施日", "所要時間(分)", "欠陥", "欠陥内容", "メモ"];
  const lines = filtered().map((e) => [
    names.get(e.userId) || e.userName, e.candidate, e.round, e.plannedDate || "", isDone(e) ? e.doneDate || "" : "",
    e.minutes ?? "", e.hasDefect === true ? "あり" : e.hasDefect === false ? "なし" : "",
    e.hasDefect === true ? defectText(e) : "", e.memo || "",
  ].map(q).join(","));
  const blob = new Blob(["\ufeff" + [head.map(q).join(","), ...lines].join("\r\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `kouji-practice-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// ---- 複線図の登録 ----
async function renderDiag() {
  const box = $("#v-diag");
  box.innerHTML = `<p><small>各候補の複線図（画像）を登録すると、利用者が印をつけるときの背景に表示されます。写真・スクリーンショット・PDFを画像にしたものが使えます。自分たちで使う範囲に限り、公開しないでください。</small></p><div class="dgrid">` +
    CANDIDATES.map((n) => `<div class="dcell" data-n="${n}"><b>No.${n}</b><div class="dthumb" id="dt${n}"><small>確認中…</small></div>
      <label class="btn">画像を選ぶ<input type="file" accept="image/*" hidden data-n="${n}"></label>
      <button type="button" class="btn danger" data-ddel="${n}" hidden id="dd${n}">削除</button></div>`).join("") + "</div>";
  await Promise.all(CANDIDATES.map(async (n) => {
    let img = null;
    try { const s = await getDoc(doc(db, "diagrams", "no" + n)); if (s.exists()) img = s.data().image; } catch { /* なし */ }
    const t = $("#dt" + n);
    if (!t) return;
    t.innerHTML = img ? `<img src="${img}" alt="No.${n}">` : "<small>未登録</small>";
    $("#dd" + n).hidden = !img;
  }));
}
$("#v-diag").addEventListener("change", async (e) => {
  const inp = e.target.closest('input[type="file"]');
  if (!inp || !inp.files[0]) return;
  const n = +inp.dataset.n, f = inp.files[0];
  inp.value = "";
  try {
    toast(`No.${n} を保存中…`);
    const image = await fileToDataURL(f);
    await setDoc(doc(db, "diagrams", "no" + n), { image, updatedAt: serverTimestamp() });
    toast(`No.${n} の複線図を登録しました`);
    renderDiag();
  } catch (er) { toast("登録に失敗しました: " + (er.code || er.message)); }
});
$("#v-diag").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-ddel]");
  if (!b || !confirm(`No.${b.dataset.ddel} の複線図を削除しますか？`)) return;
  try { await deleteDoc(doc(db, "diagrams", "no" + b.dataset.ddel)); renderDiag(); }
  catch (er) { toast("削除に失敗しました: " + (er.code || er.message)); }
});

// ---- 印の閲覧・削除（表内ボタン共通） ----
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-act]");
  if (!b || !b.dataset.id || !b.closest("#dash")) return;
  const id = b.dataset.id;
  const en = entries.find((x) => x.id === id);
  if (b.dataset.act === "mark") {
    try {
      const s = await getDoc(doc(db, "marks", id));
      if (!s.exists()) return toast("印のデータがありません");
      openMarkup({
        candidate: en?.candidate, mark: s.data(), readOnly: true,
        title: `${userMap().get(en?.userId) || ""} / No.${en?.candidate}・${en?.round}周目`,
      });
    } catch (er) { toast("読み込めません: " + (er.code || er.message)); }
  }
  if (b.dataset.act === "del") {
    if (!confirm("このデータを削除しますか？（元に戻せません）")) return;
    try {
      await deleteDoc(doc(db, "entries", id));
      if (b.dataset.has === "1") await deleteDoc(doc(db, "marks", id)).catch(() => {});
      toast("削除しました");
    } catch (er) { toast("削除に失敗しました: " + (er.code || er.message)); }
  }
});
