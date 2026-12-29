const $ = (id) => document.getElementById(id);

let state;
let saveTimer = 0;
let composing = false;

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

function uid() {
  return `s${Math.random().toString(36).slice(2, 8)}`;
}

function whole(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : null;
}

function countsFromSpots(spots) {
  const list = Array.isArray(spots) ? spots : [];
  const sold = list.filter((spot) => spot && (spot.status === "sold" || spot.status === "hit")).length;
  return { sold, open: list.length - sold };
}

function normalize(data) {
  data.show = Object.assign({ title: "", meta: "", format: "", host: "" }, data.show || {});
  data.current = Object.assign({
    kicker: "正在開出",
    title: "等待開卡",
    subtitle: "",
    at: 0,
    spotId: "",
  }, data.current || {});
  data.recent = Array.isArray(data.recent) ? data.recent : [];
  data.bounty = typeof data.bounty === "string" ? data.bounty : "";
  data.screen = ["live", "soon", "brb", "end"].includes(data.screen) ? data.screen : "live";
  if (!Array.isArray(data.groups) || !data.groups.length) {
    data.groups = [{
      id: "g1",
      code: "",
      spots: Array.isArray(data.spots) ? data.spots : [],
    }];
  }
  data.groups = data.groups.slice(0, 3).map((group, index) => {
    const spots = Array.isArray(group.spots) ? group.spots : [];
    const derived = countsFromSpots(spots);
    const sold = whole(group.sold);
    const open = whole(group.open);
    return {
      id: typeof group.id === "string" && group.id ? group.id : `g${index + 1}`,
      code: typeof group.code === "string" ? group.code : "",
      bounty: typeof group.bounty === "string" ? group.bounty : data.bounty,
      sold: sold === null ? derived.sold : sold,
      open: open === null ? derived.open : open,
      spots,
    };
  });
  if (!data.groups.some((group) => group.id === data.activeGroupId)) {
    data.activeGroupId = data.groups[0].id;
  }
  const active = data.groups.find((group) => group.id === data.activeGroupId);
  data.spots = active.spots;
  data.sold = active.sold;
  data.open = active.open;
  data.bounty = active.bounty;
  return data;
}

function activeGroup() {
  return state.groups.find((group) => group.id === state.activeGroupId) || state.groups[0];
}

function useGroup(id) {
  const group = state.groups.find((item) => item.id === id) || state.groups[0];
  state.activeGroupId = group.id;
  state.spots = group.spots;
  state.sold = group.sold;
  state.open = group.open;
  state.bounty = group.bounty;
  return group;
}

function setStatus(text, kind) {
  const node = $("status");
  node.textContent = text;
  node.className = kind || "";
}

function scheduleSave() {
  setStatus("更新中…", "wait");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 220);
}

async function save() {
  clearTimeout(saveTimer);
  try {
    const response = await fetch("/api/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state),
    });
    if (!response.ok) throw new Error("save failed");
    setStatus("已更新畫面", "ok");
  } catch (error) {
    setStatus("更新失敗，確認這個視窗是用控制台開的", "bad");
  }
}

function renderGroups() {
  const tabs = $("group-tabs");
  tabs.innerHTML = state.groups.map((group, index) => {
    const label = group.code.trim() || `第 ${index + 1} 團`;
    const on = group.id === state.activeGroupId ? " is-on" : "";
    return `<button type="button" class="group-tab${on}" data-group="${esc(group.id)}">
      <b>${esc(label)}</b>
      <span>已售 ${group.sold} · 未售 ${group.open}</span>
    </button>`;
  }).join("");
  const code = $("group-code");
  const group = activeGroup();
  if (code.dataset.editing !== group.id) {
    code.value = group.code;
    code.dataset.editing = group.id;
  }
  if (document.activeElement !== $("sold-count")) $("sold-count").value = String(group.sold);
  if (document.activeElement !== $("open-count")) $("open-count").value = String(group.open);
  if (document.activeElement !== $("bounty")) $("bounty").value = group.bounty;
  $("add-group").disabled = state.groups.length >= 3;
  $("remove-group").hidden = state.groups.length <= 1;
}

function markScreen() {
  document.querySelectorAll("#screen-switch [data-screen]").forEach((button) => {
    button.classList.toggle("is-on", button.dataset.screen === state.screen);
  });
}

function fill() {
  $("show-title").value = state.show.title;
  $("show-meta").value = state.show.meta;
  $("show-format").value = state.show.format;
  markScreen();
  renderGroups();
}

function readCount(input) {
  const value = whole(input.value);
  return value === null ? 0 : value;
}

function onBound(target) {
  if (!state || !target || !target.dataset) return;
  if (target.dataset.show) {
    state.show[target.dataset.show] = target.value;
    scheduleSave();
  }
  if ("bounty" in target.dataset) {
    const group = activeGroup();
    group.bounty = target.value;
    state.bounty = target.value;
    scheduleSave();
  }
  if ("groupCode" in target.dataset) {
    const group = activeGroup();
    group.code = target.value;
    const index = state.groups.findIndex((item) => item.id === group.id);
    const label = document.querySelector(`#group-tabs [data-group="${CSS.escape(group.id)}"] b`);
    if (label) label.textContent = target.value.trim() || `第 ${index + 1} 團`;
    scheduleSave();
  }
}

function onCount(target) {
  if (target.id !== "sold-count" && target.id !== "open-count") return;
  const group = activeGroup();
  group.sold = readCount($("sold-count"));
  group.open = readCount($("open-count"));
  state.sold = group.sold;
  state.open = group.open;
  const tab = document.querySelector(`#group-tabs [data-group="${CSS.escape(group.id)}"] span`);
  if (tab) tab.textContent = `已售 ${group.sold} · 未售 ${group.open}`;
  scheduleSave();
}

function sendHit() {
  const titleInput = $("hit-title");
  const title = titleInput.value.trim();
  if (!title) {
    titleInput.classList.add("shake");
    titleInput.focus();
    return;
  }
  const note = $("hit-note").value.trim();
  const item = {
    title,
    subtitle: note,
    at: Date.now(),
    spotId: "",
  };
  state.current = {
    kicker: "正在開出",
    title,
    subtitle: note,
    at: item.at,
    spotId: "",
    groupId: activeGroup().id,
  };
  titleInput.value = "";
  $("hit-note").value = "";
  save();
  titleInput.focus();
}

document.addEventListener("compositionstart", () => { composing = true; });
document.addEventListener("compositionend", (event) => {
  composing = false;
  onBound(event.target);
  onCount(event.target);
});

document.addEventListener("input", (event) => {
  if (composing || event.isComposing) return;
  onBound(event.target);
  onCount(event.target);
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.isComposing) return;
  if (event.target.id === "hit-title" || event.target.id === "hit-note") {
    event.preventDefault();
    sendHit();
  }
});

$("hit-title").addEventListener("animationend", () => {
  $("hit-title").classList.remove("shake");
});

$("hit-send").addEventListener("click", sendHit);

$("screen-switch").addEventListener("click", (event) => {
  const button = event.target.closest("[data-screen]");
  if (!button || !state || button.dataset.screen === state.screen) return;
  state.screen = button.dataset.screen;
  markScreen();
  save();
});

$("group-tabs").addEventListener("click", (event) => {
  const button = event.target.closest("[data-group]");
  if (!button || button.dataset.group === state.activeGroupId) return;
  useGroup(button.dataset.group);
  renderGroups();
  save();
});

$("add-group").addEventListener("click", () => {
  if (state.groups.length >= 3) return;
  const group = { id: uid(), code: "", bounty: "", sold: 0, open: 0, spots: [] };
  state.groups.push(group);
  useGroup(group.id);
  renderGroups();
  save();
  $("group-code").focus();
});

$("remove-group").addEventListener("click", () => {
  if (state.groups.length <= 1) return;
  const group = activeGroup();
  const label = group.code.trim() || "這一團";
  if ((group.sold || group.open || group.code.trim()) && !confirm(`移掉${label}？`)) return;
  const index = state.groups.findIndex((item) => item.id === group.id);
  state.groups.splice(index, 1);
  useGroup(state.groups[Math.max(0, index - 1)].id);
  renderGroups();
  save();
});

async function load() {
  try {
    const response = await fetch("/api/state", { cache: "no-store" });
    if (!response.ok) throw new Error("load failed");
    state = normalize(await response.json());
    fill();
    setStatus("已連上畫面", "ok");
  } catch (error) {
    setStatus("連不上。請用 start.bat 開啟後重整", "bad");
  }
}

function photoStatus(data) {
  const status = $("photo-status");
  status.textContent = [data.message, data.folder].filter(Boolean).join(" ");
  status.classList.toggle("is-bad", Boolean(data.missing));
}

async function loadPhotos() {
  try {
    const response = await fetch("/api/photos", { cache: "no-store" });
    if (!response.ok) throw new Error("photos");
    const data = await response.json();
    $("photo-folder").value = data.folder || "";
    photoStatus(data);
  } catch (error) {
    $("photo-status").textContent = "跑馬燈讀不到。請用 start.bat 開啟後重整。";
    $("photo-status").classList.add("is-bad");
  }
}

$("photo-save").addEventListener("click", async () => {
  const status = $("photo-status");
  status.classList.remove("is-bad");
  status.textContent = "正在讀這個資料夾…";
  try {
    const response = await fetch("/api/photos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folder: $("photo-folder").value.trim() }),
    });
    const data = await response.json();
    if (data.folder) $("photo-folder").value = data.folder;
    photoStatus(data);
    if (!response.ok) status.classList.add("is-bad");
  } catch (error) {
    status.textContent = "存不進去。請用 start.bat 開啟後再試。";
    status.classList.add("is-bad");
  }
});

function applyPreviewZoom(percent) {
  const ratio = Math.min(100, Math.max(40, Number(percent) || 100)) / 100;
  const monitor = document.querySelector(".monitor");
  monitor.style.width = `${Math.round(480 * ratio)}px`;
  monitor.style.height = `${Math.round(270 * ratio)}px`;
  monitor.querySelector("iframe").style.transform = `scale(${0.25 * ratio})`;
  $("preview-zoom").value = String(Math.round(ratio * 100));
  $("preview-zoom-label").textContent = `${Math.round(ratio * 100)}%`;
  try { localStorage.setItem("cardbeamz-preview-zoom", String(Math.round(ratio * 100))); } catch (error) {}
}

$("preview-zoom").addEventListener("input", () => applyPreviewZoom($("preview-zoom").value));

try {
  applyPreviewZoom(localStorage.getItem("cardbeamz-preview-zoom") || 100);
} catch (error) {
  applyPreviewZoom(100);
}

load();
loadPhotos();
