import {
  configured, auth, db, onAuthStateChanged, signInAnonymously,
  collection, doc, setDoc, getDoc, addDoc, updateDoc, deleteDoc, query, where, onSnapshot, serverTimestamp,
} from "./firebase.js";
import {
  CANDIDATES, MINUTE_PRESETS, DEFECT_OPTIONS, todayStr, normName, userDocId, fmtDate, isDone,
  toast, openSheet, renderMatrix, summarize, esc,
} from "./common.js";
import { openMarkup } from "./markup.js";

const KEY = "kouji_user_name";
const $ = (s) => document.querySelector(s);

let name = null, uid = null, entries = [], unsub = null, filter = "all";

function fatal(msg) {
  $("#setup").hidden = false;
  if (msg) $("#setupMsg").textContent = msg;
}

function ensureAuth() {
  return new Promise((resolve, reject) => {
    const off = onAuthStateChanged(auth, async (u) => {
      off();
      try { if (!u) await signInAnonymously(auth); resolve(); } catch (e) { reject(e); }
    });
  });
}

async function boot() {
  if (!configured) return fatal();
  try { await ensureAuth(); }
  catch (e) {
    return fatal("接続に失敗しました（" + (e.code || e.message) + "）。FirebaseのAuthenticationで「匿名」ログインを有効にしてください。");
  }
  const saved = localStorage.getItem(KEY);
  saved ? enter(saved) : showLogin();
}

function showLogin() {
  $("#app").hidden = true;
  $("#login").hidden = false;
  $("#nameInput").value = "";
  $("#loginErr").textContent = "";
}

async function enter(raw) {
  const n = normName(raw);
  if (!n) return;
  name = n;
  uid = userDocId(n);
  localStorage.setItem(KEY, n);
  $("#login").hidden = true;
  $("#app").hidden = false;
  $("#who").textContent = n + " さん";
  try { await setDoc(doc(db, "users", uid), { name: n, lastLogin: serverTimestamp() }, { merge: true }); } catch { /* 名簿の更新失敗は無視 */ }
  if (unsub) unsub();
  unsub = onSnapshot(
    query(collection(db, "entries"), where("userId", "==", uid)),
    (snap) => { entries = snap.docs.map((d) => ({ id: d.id, ...d.data() })); render(); },
    (err) => toast("データを読み込めません: " + (err.code || err.message)),
  );
}

$("#loginForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const n = normName($("#nameInput").value);
  if (!n) { $("#loginErr").textContent = "お名前を入力してください"; return; }
  enter(n);
});

$("#logout").addEventListener("click", () => {
  if (!confirm("ログアウトしますか？")) return;
  if (unsub) unsub();
  unsub = null; entries = []; name = null; uid = null;
  localStorage.removeItem(KEY);
  showLogin();
});

// ---- 表示 ----
function render() {
  renderStats();
  renderList();
  renderMatrix($("#matrix"), entries, (n, r, id) => (id ? openEntry(id) : openAdd({ candidate: n, round: r })));
}

function renderStats() {
  const s = summarize(entries);
  $("#stats").innerHTML = `
    <div class="stat"><b>${s.done}</b><small>実績</small></div>
    <div class="stat"><b>${s.planned}</b><small>予定</small></div>
    <div class="stat"><b>${s.avg ?? "-"}</b><small>平均(分)</small></div>
    <div class="stat"><b>${s.done ? Math.round((s.ok / s.done) * 100) + "%" : "-"}</b><small>欠陥なし</small></div>`;
}

const cardHtml = (e) => {
  const d = isDone(e);
  const right = d
    ? `${e.minutes != null ? `<b>${e.minutes}分</b>` : ""}${e.hasDefect === true ? '<span class="badge bad">欠陥あり</span>' : e.hasDefect === false ? '<span class="badge ok">欠陥なし</span>' : ""}`
    : '<span class="badge plan">予定</span>';
  return `<button type="button" class="card" data-id="${e.id}">
    <span class="no">No.${e.candidate}</span>
    <span class="mid"><b>${e.round}周目</b><small>${d ? "実施 " + fmtDate(e.doneDate || e.plannedDate) : "予定 " + fmtDate(e.plannedDate)}</small></span>
    <span class="end">${right}${e.hasMark ? '<span class="badge">✎ 印あり</span>' : ""}</span></button>`;
};

function renderList() {
  const key = (e) => e.doneDate || e.plannedDate || "";
  const upcoming = entries.filter((e) => !isDone(e)).sort((a, b) => (a.plannedDate || "").localeCompare(b.plannedDate || ""));
  const done = entries.filter(isDone).sort((a, b) => key(b).localeCompare(key(a)));
  const sec = (t, l, empty) => `<h2>${t}</h2>${l.length ? l.map(cardHtml).join("") : `<div class="empty">${empty}</div>`}`;
  let h = "";
  if (filter !== "done") h += sec("これからの予定", upcoming, "予定はありません。「＋ 計画を追加」から登録しましょう。");
  if (filter !== "plan") h += sec("実績", done, "実績はまだありません。");
  $("#list").innerHTML = h;
}

$("#list").addEventListener("click", (e) => {
  const c = e.target.closest(".card");
  if (c) openEntry(c.dataset.id);
});
$("#filter").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  filter = b.dataset.v;
  $("#filter").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
  renderList();
});
$("#tabs").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  $("#tabs").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
  $("#tab-list").hidden = b.dataset.tab !== "list";
  $("#tab-matrix").hidden = b.dataset.tab !== "matrix";
});
$("#fab").addEventListener("click", () => openAdd());

// ---- 計画の追加 ----
function openAdd(pre = {}) {
  const st = { cands: new Set(pre.candidate ? [pre.candidate] : []), round: pre.round || 1, date: todayStr() };
  const { sheet, close } = openSheet(`
    <h2>計画を追加</h2>
    <div class="lbl">やる候補No.（複数選べます）</div>
    <div class="grid13">${CANDIDATES.map((n) => `<button type="button" class="chip" data-n="${n}">${n}</button>`).join("")}</div>
    <div class="lbl">周回</div>
    <div class="seg full" data-g="round"><button type="button" data-v="1">1周目</button><button type="button" data-v="2">2周目</button></div>
    <label>予定日<input type="date" data-f="date" value="${st.date}"></label>
    <div class="foot"><button type="button" class="btn" data-act="cancel">キャンセル</button><button type="button" class="btn primary" data-act="save">追加</button></div>`);
  const sync = () => {
    sheet.querySelectorAll(".chip").forEach((c) => c.classList.toggle("on", st.cands.has(+c.dataset.n)));
    sheet.querySelectorAll('[data-g="round"] button').forEach((b) => b.classList.toggle("on", +b.dataset.v === st.round));
  };
  sync();
  sheet.addEventListener("input", (e) => { if (e.target.dataset.f === "date") st.date = e.target.value; });
  sheet.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.classList.contains("chip")) {
      const n = +b.dataset.n;
      st.cands.has(n) ? st.cands.delete(n) : st.cands.add(n);
      return sync();
    }
    if (b.closest('[data-g="round"]')) { st.round = +b.dataset.v; return sync(); }
    if (b.dataset.act === "cancel") return close();
    if (b.dataset.act === "save") {
      if (!st.cands.size) return toast("候補No.を選んでください");
      if (!st.date) return toast("予定日を入力してください");
      b.disabled = true;
      try {
        await Promise.all([...st.cands].sort((a, c) => a - c).map((n) => addDoc(collection(db, "entries"), {
          userId: uid, userName: name, candidate: n, round: st.round, plannedDate: st.date,
          doneDate: null, minutes: null, hasDefect: null, defects: [], defectOther: "", memo: "", hasMark: false,
          createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        })));
        toast("計画を追加しました");
        close();
      } catch (err) { b.disabled = false; toast("追加に失敗しました: " + (err.code || err.message)); }
    }
  });
}

// ---- 計画・実績の編集 ----
function openEntry(id) {
  const e = entries.find((x) => x.id === id);
  if (!e) return;
  const st = {
    candidate: e.candidate, round: e.round, plannedDate: e.plannedDate || todayStr(),
    doneDate: e.doneDate || todayStr(), minutes: e.minutes ?? null, hasDefect: e.hasDefect ?? null,
    defects: [...(e.defects || [])], defectOther: e.defectOther || "", memo: e.memo || "", hasMark: !!e.hasMark,
  };
  const { sheet, close } = openSheet(`
    <h2>計画・実績</h2>
    <div class="row">
      <label>候補No.<select data-f="candidate">${CANDIDATES.map((n) => `<option value="${n}">No.${n}</option>`).join("")}</select></label>
      <label>周回<select data-f="round"><option value="1">1周目</option><option value="2">2周目</option></select></label>
    </div>
    <label>予定日<input type="date" data-f="plannedDate"></label>

    <h3>実績</h3>
    <label>実施日<input type="date" data-f="doneDate"></label>
    <div class="lbl">所要時間（タップで入力）</div>
    <div class="chips">
      ${MINUTE_PRESETS.map((m) => `<button type="button" class="chip big" data-m="${m}">${m}分</button>`).join("")}
      <input class="num" type="number" inputmode="numeric" min="1" max="300" data-f="minutes" placeholder="その他(分)">
    </div>
    <div class="lbl">欠陥</div>
    <div class="seg full" data-g="defect"><button type="button" data-v="no">なし</button><button type="button" data-v="yes">あり</button></div>
    <div id="defbox" hidden>
      <div class="lbl">欠陥の内容（当てはまるものを選択）</div>
      ${DEFECT_OPTIONS.map((d, i) => `<label class="chk"><input type="checkbox" data-d="${i}"> ${esc(d)}</label>`).join("")}
      <label>その他の欠陥<input type="text" data-f="defectOther" maxlength="100" placeholder="自由入力"></label>
    </div>
    <label>メモ<textarea data-f="memo" rows="2" maxlength="300"></textarea></label>
    <div style="margin-top:.8rem"><button type="button" class="btn" data-act="mark" style="width:100%"></button></div>
    <div class="foot">
      <button type="button" class="btn danger" data-act="del">削除</button>
      <button type="button" class="btn" data-act="cancel">閉じる</button>
      <button type="button" class="btn primary" data-act="save">保存</button>
    </div>`);

  const f = (k) => sheet.querySelector(`[data-f="${k}"]`);
  f("candidate").value = st.candidate;
  f("round").value = st.round;
  f("plannedDate").value = st.plannedDate;
  f("doneDate").value = st.doneDate;
  f("minutes").value = st.minutes ?? "";
  f("defectOther").value = st.defectOther;
  f("memo").value = st.memo;
  sheet.querySelectorAll("[data-d]").forEach((c) => { c.checked = st.defects.includes(DEFECT_OPTIONS[+c.dataset.d]); });

  const sync = () => {
    sheet.querySelectorAll("[data-m]").forEach((c) => c.classList.toggle("on", st.minutes === +c.dataset.m));
    sheet.querySelectorAll('[data-g="defect"] button').forEach((b) => {
      b.classList.toggle("on", (b.dataset.v === "yes" && st.hasDefect === true) || (b.dataset.v === "no" && st.hasDefect === false));
    });
    sheet.querySelector("#defbox").hidden = st.hasDefect !== true;
    sheet.querySelector('[data-act="mark"]').textContent = st.hasMark ? "✎ 印を見る・編集する" : "✎ 複線図・写真に印をつける";
  };
  sync();

  sheet.addEventListener("input", (ev) => {
    const k = ev.target.dataset.f;
    if (!k) return;
    const v = ev.target.value;
    if (k === "candidate" || k === "round") st[k] = +v;
    else if (k === "minutes") { st.minutes = v === "" ? null : Math.round(+v); sync(); }
    else st[k] = v;
  });
  sheet.addEventListener("change", (ev) => {
    if (ev.target.dataset.d === undefined) return;
    const label = DEFECT_OPTIONS[+ev.target.dataset.d];
    st.defects = st.defects.filter((x) => x !== label);
    if (ev.target.checked) st.defects.push(label);
  });

  async function editMark() {
    let mark = null;
    if (st.hasMark) {
      try { const s = await getDoc(doc(db, "marks", id)); if (s.exists()) mark = s.data(); } catch { /* 新規扱い */ }
    }
    openMarkup({
      candidate: st.candidate, mark, title: `No.${st.candidate}・${st.round}周目 の印`,
      onSave: async (data) => {
        await setDoc(doc(db, "marks", id), { ...data, userId: uid, entryId: id, updatedAt: serverTimestamp() });
        await updateDoc(doc(db, "entries", id), { hasMark: true });
        st.hasMark = true;
        sync();
        toast("印を保存しました");
      },
    });
  }

  sheet.addEventListener("click", async (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    if (b.dataset.m) { const m = +b.dataset.m; st.minutes = st.minutes === m ? null : m; f("minutes").value = st.minutes ?? ""; return sync(); }
    if (b.closest('[data-g="defect"]')) {
      const want = b.dataset.v === "yes" ? true : false;
      st.hasDefect = st.hasDefect === want ? null : want;
      return sync();
    }
    const act = b.dataset.act;
    if (act === "cancel") return close();
    if (act === "mark") return editMark();
    if (act === "del") {
      if (!confirm("この計画・実績を削除しますか？")) return;
      try {
        await deleteDoc(doc(db, "entries", id));
        if (st.hasMark) await deleteDoc(doc(db, "marks", id)).catch(() => {});
        toast("削除しました");
        close();
      } catch (err) { toast("削除に失敗しました: " + (err.code || err.message)); }
      return;
    }
    if (act === "save") {
      if (!st.plannedDate) return toast("予定日を入力してください");
      if (st.minutes != null && !(st.minutes >= 1 && st.minutes <= 300)) return toast("所要時間は1〜300分で入力してください");
      const has = st.minutes != null || st.hasDefect != null;
      b.disabled = true;
      try {
        await updateDoc(doc(db, "entries", id), {
          candidate: st.candidate, round: st.round, plannedDate: st.plannedDate,
          doneDate: has ? st.doneDate || todayStr() : null,
          minutes: st.minutes, hasDefect: st.hasDefect,
          defects: st.hasDefect === true ? st.defects : [],
          defectOther: st.hasDefect === true ? st.defectOther.trim() : "",
          memo: st.memo.trim(), updatedAt: serverTimestamp(),
        });
        toast("保存しました");
        close();
      } catch (err) { b.disabled = false; toast("保存に失敗しました: " + (err.code || err.message)); }
    }
  });
}

boot();
