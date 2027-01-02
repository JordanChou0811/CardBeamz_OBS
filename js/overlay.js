const stage = document.getElementById("stage");
const badge = document.getElementById("link-badge");

if (new URLSearchParams(location.search).has("preview")) {
  document.body.classList.add("preview");
}

function fit() {
  const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
  stage.style.transform = `scale(${scale || 1})`;
}

window.addEventListener("resize", fit);
fit();

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

function text(selector, value) {
  const node = document.querySelector(selector);
  node.textContent = value || "";
  return node;
}

function paintBanner(selector, value) {
  const node = document.querySelector(selector);
  const label = String(value || "").replace(/^\s+|\s+$/g, "");
  node.textContent = label;
  node.hidden = !label;
}

function whole(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : null;
}

function tally(group) {
  const sold = whole(group.sold);
  const open = whole(group.open);
  if (sold !== null && open !== null) return { sold, open, total: sold + open };
  const spots = Array.isArray(group.spots) ? group.spots : [];
  const soldFromSpots = spots.filter((spot) => spot.status === "sold" || spot.status === "hit").length;
  return { sold: soldFromSpots, open: spots.length - soldFromSpots, total: spots.length };
}

function groupsOf(state) {
  if (Array.isArray(state.groups) && state.groups.length) {
    return state.groups.slice(0, 3).map((group, index) => ({
      id: group.id || `g${index + 1}`,
      code: typeof group.code === "string" ? group.code : "",
      bounty: typeof group.bounty === "string" ? group.bounty : String(state.bounty || ""),
      sold: group.sold,
      open: group.open,
      spots: Array.isArray(group.spots) ? group.spots : [],
    }));
  }
  return [{
    id: "g1",
    code: "",
    bounty: String(state.bounty || ""),
    sold: state.sold,
    open: state.open,
    spots: Array.isArray(state.spots) ? state.spots : [],
  }];
}

let lastRaw = "";
let fails = 0;
let shownScreen = "";
let shownGroups = [];
let groupIndex = 0;
let groupTimer = 0;

const SCREENS = {
  soon: ["STARTING SOON", "開播準備中"],
  brb: ["BE RIGHT BACK", "休息中"],
  end: ["ENDING SOON", "直播結束"],
};

function play(node, className) {
  node.classList.remove(className);
  void node.offsetWidth;
  node.classList.add(className);
}

function paintScreen(mode, show) {
  text("[data-screen-kicker]", mode[0]);
  text("[data-screen-title]", mode[1]);
  const showLine = document.querySelector("[data-screen-show]");
  showLine.textContent = show.title || "";
  showLine.hidden = !show.title;
}

document.querySelector("[data-screen]").addEventListener("animationend", (event) => {
  if (event.target !== event.currentTarget || event.animationName !== "screen-out") return;
  if (shownScreen !== "live") return;
  event.currentTarget.hidden = true;
  event.currentTarget.classList.remove("is-leaving");
});

function paintGroup(animate) {
  const group = shownGroups[groupIndex];
  if (!group) return;
  const count = tally(group);
  const code = group.code.trim();
  text("[data-sold]", String(count.sold));
  text("[data-open]", String(count.open));
  const codeNode = document.querySelector("[data-bounty-code]");
  codeNode.textContent = code || "團號";
  codeNode.classList.toggle("is-empty", !code);
  const bounty = String(group.bounty || "");
  const bountyNode = text("[data-bounty]", bounty || "這一團的 BOUNTY");
  bountyNode.classList.toggle("is-empty", !bounty);
  const bountyLength = [...bounty].length;
  bountyNode.style.fontSize = bountyLength > 48 ? "18px" : bountyLength > 34 ? "22px" : bountyLength > 22 ? "28px" : "34px";
  if (animate) {
    const bar = document.querySelector(".bottom");
    bar.classList.remove("is-swap");
    void bar.offsetWidth;
    bar.classList.add("is-swap");
  }
}

function stopGroupRotate() {
  if (groupTimer) clearInterval(groupTimer);
  groupTimer = 0;
}

function startGroupRotate() {
  stopGroupRotate();
  if (shownGroups.length < 2) return;
  groupTimer = setInterval(() => {
    if (document.hidden) return;
    groupIndex = (groupIndex + 1) % shownGroups.length;
    paintGroup(true);
  }, 4000);
}

function render(state) {
  const show = state.show || {};
  text("[data-title]", show.title || "團拆直播");
  const meta = document.querySelector("[data-meta]");
  meta.textContent = show.meta || "";
  meta.hidden = !show.meta;
  const bannersOn = show.bannerVisible !== false;
  paintBanner("[data-top-text]", bannersOn ? show.topText : "");
  paintBanner("[data-bottom-text]", bannersOn ? show.bottomText : "");

  const groups = groupsOf(state);
  const sameGroups = groups.map((group) => group.id).join("|") === shownGroups.map((group) => group.id).join("|");
  shownGroups = groups;
  if (groupIndex >= shownGroups.length) groupIndex = 0;
  paintGroup(false);
  if (!sameGroups) startGroupRotate();

  const screen = document.querySelector("[data-screen]");
  const next = SCREENS[state.screen] ? state.screen : "live";
  if (!shownScreen) {
    shownScreen = next;
    if (next !== "live") {
      paintScreen(SCREENS[next], show);
      screen.hidden = false;
    }
  } else if (next !== shownScreen) {
    const previous = shownScreen;
    shownScreen = next;
    if (next === "live") {
      screen.classList.remove("is-entering");
      play(screen, "is-leaving");
    } else {
      paintScreen(SCREENS[next], show);
      screen.hidden = false;
      screen.classList.remove("is-leaving");
      if (previous === "live") play(screen, "is-entering");
      else play(screen.querySelector(".intermission-copy"), "is-swap");
    }
  } else if (next !== "live") {
    paintScreen(SCREENS[next], show);
  }

  stage.classList.add("ready");
}

async function poll() {
  try {
    const response = await fetch("/api/state", { cache: "no-store" });
    if (!response.ok) throw new Error("bad status");
    const raw = await response.text();
    fails = 0;
    badge.hidden = true;
    if (raw !== lastRaw) {
      lastRaw = raw;
      render(JSON.parse(raw));
    }
  } catch (error) {
    fails += 1;
    if (fails >= 2) badge.hidden = false;
  }
}

poll();
setInterval(poll, 400);

let photoKey = "";
let photoUrls = [];
let slideIndex = 0;

function stopSlideshow(node) {
  if (node._timer) clearInterval(node._timer);
  node._timer = 0;
}

function showSlide(node, urls) {
  const slides = [...node.querySelectorAll(".slide")];
  const [current, incoming] = slides;
  current.src = urls[slideIndex % urls.length];
  current.className = "slide is-on";
  incoming.className = "slide";
  incoming.removeAttribute("src");
}

function startSlideshow(node, urls) {
  stopSlideshow(node);
  slideIndex = 0;
  showSlide(node, urls);
  if (urls.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  node._timer = setInterval(() => {
    if (document.hidden || node.hidden) return;
    const slides = [...node.querySelectorAll(".slide")];
    const current = slides.find((slide) => slide.classList.contains("is-on")) || slides[0];
    const incoming = slides.find((slide) => slide !== current);
    const next = (slideIndex + 1) % urls.length;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      current.className = "slide";
      incoming.className = "slide is-on";
      slideIndex = next;
    };
    incoming.src = urls[next];
    incoming.className = "slide is-enter";
    current.className = "slide is-leave";
    incoming.addEventListener("animationend", finish, { once: true });
    setTimeout(finish, 1000);
  }, 4200);
}

function paintPhotos(urls) {
  const safe = urls.filter((url) => typeof url === "string" && (url.startsWith("/") || url.startsWith("http://127.0.0.1") || url.startsWith("https://")));
  const key = safe.join("\n");
  const same = key === photoKey;
  photoKey = key;
  photoUrls = safe;
  const node = document.querySelector("[data-marquee]");
  if (!safe.length) {
    stopSlideshow(node);
    node.hidden = true;
    node.querySelectorAll(".slide").forEach((slide) => {
      slide.className = "slide";
      slide.removeAttribute("src");
    });
    return;
  }
  node.hidden = false;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!same || (!node._timer && safe.length > 1 && !reduce)) startSlideshow(node, photoUrls);
}

async function pollPhotos() {
  try {
    const response = await fetch("/api/photos", { cache: "no-store" });
    if (!response.ok) return;
    const data = await response.json();
    paintPhotos(Array.isArray(data.images) ? data.images : []);
  } catch (error) {
    /* The break board keeps running when the photo folder is unreachable. */
  }
}

document.addEventListener("visibilitychange", () => {
  const node = document.querySelector("[data-marquee]");
  if (document.hidden) {
    if (node) stopSlideshow(node);
    stopGroupRotate();
    return;
  }
  if (node && photoUrls.length) startSlideshow(node, photoUrls);
  startGroupRotate();
});

pollPhotos();
setInterval(pollPhotos, 10000);
