/* Hanzi Lens (Nuvio fork) — player-page host.
 *
 * Chinese text subtitles are drawn by the Hanzi Lens overlay (hanzi/overlay.html, the IINA plugin's
 * overlay, in an iframe over the video) with pinyin over every character and the file's English
 * track as a line underneath. Clicking a word pauses and opens a dictionary card.
 *
 * The macOS player bridge (player_bridge.mm) feeds this script mpv's subtitle text and track list
 * through window.nuvioHanziNative and takes commands over the "player" message handler
 * ({type: "hanziLens", op, data}). Other platforms never call window.nuvioHanziNative, so on
 * Windows and Linux this script stays idle and no iframe is created.
 *
 * Like IINA's plugin host, the iframe never receives pointer events: this script hit-tests clicks
 * against the rectangles the overlay publishes and forwards them as taps. */
(function () {
  "use strict";

  const DEFAULTS = {
    enabled: true,      // Hanzi Lens draws Chinese subtitle tracks
    pinyin: true,       // reading over every character
    translate: true,    // English line from the file's English track
    lookup: true,       // click a word for its dictionary card
    pauseOnLookup: true,
    toneColors: false,
    toneShapes: true,
    zhuyin: false,
    jyutping: false,
  };

  const playerRoot = document.getElementById("playerRoot");
  const S = {
    native: false,          // the bridge has initialised us (macOS only)
    settings: Object.assign({}, DEFAULTS),
    style: null,            // mpv sub-* properties
    tracks: [],             // [{id, lang, title, external, filename, codec, forced, default}]
    sid: "no",
    secondarySid: "no",
    secondaryByUs: false,
    zhSeen: new Set(),      // track ids that have shown a Chinese line (add-on subtitles carry no language)
    takeover: false,
    userVisible: true,      // Nuvio's own show/hide subtitles
    line: null,             // {id, text, start, end}
    sec: { text: "", start: NaN, end: NaN },
    trackTr: new Map(),     // Chinese line -> English cue from the track
    seq: 0,
    waitTimer: 0,
  };

  // ------------------------------------------------------------------ native bridge
  function native(op, data) {
    const handlers = window.webkit && window.webkit.messageHandlers;
    const bridge = handlers && handlers.player;
    if (bridge) bridge.postMessage({ type: "hanziLens", value: 0, op, data: data || {} });
  }

  // ------------------------------------------------------------------ overlay iframe
  let frame = null;
  let frameReady = false;
  const pending = [];
  let hitmap = null;
  let cardOpen = false;

  function ensureFrame() {
    if (frame) return;
    frame = document.createElement("iframe");
    frame.id = "hanziLensFrame";
    frame.src = "hanzi/overlay.html";
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("title", "Hanzi Lens");
    const anchor = playerRoot && playerRoot.querySelector(".content");
    if (anchor) playerRoot.insertBefore(frame, anchor);
    else (playerRoot || document.body).appendChild(frame);
  }

  function toOverlay(name, data) {
    if (!frame || !frameReady) {
      // Only the latest of each kind matters before the page is up (the line is re-sent on ready).
      if (name === "sub" || name === "translation" || name === "tap" || name === "key") return;
      const i = pending.findIndex((p) => p[0] === name);
      if (i >= 0) pending.splice(i, 1);
      pending.push([name, data]);
      return;
    }
    frame.contentWindow.postMessage({ hlHost: true, name, data: data === undefined ? null : data }, "*");
  }

  window.addEventListener("message", (e) => {
    if (!frame || e.source !== frame.contentWindow) return;
    const m = e.data;
    if (!m || m.hl !== true) return;
    onOverlayMessage(m.name, m.data || {});
  });

  function overlaySettings() {
    const s = S.settings;
    return {
      enabled: s.enabled, pinyin: s.pinyin, translate: s.translate, toneColors: s.toneColors,
      toneShapes: s.toneShapes, zhuyin: s.zhuyin, jyutping: s.jyutping, blurTranslation: false,
    };
  }

  function onOverlayMessage(name, d) {
    switch (name) {
      case "ready":
        frameReady = true;
        toOverlay("settings", overlaySettings());
        pushStyle();
        toOverlay("visible", { visible: S.takeover && S.userVisible });
        while (pending.length) { const [n, x] = pending.shift(); toOverlay(n, x); }
        if (S.takeover && S.line) {
          toOverlay("sub", { id: S.line.id, text: S.line.text, start: S.line.start, end: S.line.end, translation: readyTranslation(S.line.text) });
        }
        break;
      case "card": {
        const open = !!d.open;
        if (open && !cardOpen) {
          if (S.settings.pauseOnLookup) native("pause");
          playerRoot && playerRoot.classList.add("hanzi-card-open");
        }
        if (!open && cardOpen) {
          native("resume", { keepPaused: !!d.keepPaused });
          playerRoot && playerRoot.classList.remove("hanzi-card-open");
        }
        cardOpen = open;
        break;
      }
      case "hitmap":
        hitmap = d;
        break;
      default:
        break;   // star / openSidebar / translateNow: not offered in this build
    }
  }

  // ------------------------------------------------------------------ tracks
  const hasChinese = (s) => /[㐀-鿿豈-﫿]/.test(s || "");
  const isZhTrack = (t) => /^(zh|chi|zho|cmn|chs|cht|yue|chinese)/i.test(t.lang || "") ||
    /chinese|mandarin|中文|简体|簡體|繁體|繁体|國語|国语|普通话|粵語/i.test((t.title || "") + " " + (t.filename || ""));
  const isEnglish = (t) => /^(en|eng)([-_].*)?$/i.test(t.lang || "") ||
    /\benglish\b|英文|英语|英語/i.test((t.title || "") + " " + (t.filename || ""));
  function englishScore(t) {
    const name = (t.title || "") + " " + (t.filename || "");
    let s = 0;
    if (t.forced || /forced|signs/i.test(name)) s -= 4;
    if (/sdh|\bcc\b|hearing/i.test(name)) s -= 2;
    if (t.default) s += 1;
    return s;
  }
  const isOn = (v) => !!v && v !== "no" && v !== "false" && v !== "auto";
  const currentTrack = () => S.tracks.find((t) => String(t.id) === String(S.sid));

  function currentIsChinese() {
    if (!isOn(S.sid)) return false;
    const t = currentTrack();
    return (t && isZhTrack(t)) || S.zhSeen.has(String(S.sid));
  }

  function applyTakeover() {
    if (!S.native) return;
    const want = S.settings.enabled && currentIsChinese();
    if (want !== S.takeover) {
      S.takeover = want;
      native("takeover", { on: want });
      if (!want) {
        if (cardOpen) toOverlay("key", { key: "dismiss" });
        toOverlay("sub", { id: ++S.seq, text: "" });
      }
    }
    if (want) ensureFrame();
    syncSecondary();
    toOverlay("visible", { visible: want && S.userVisible });
    if (want && S.line) sendLine();
  }

  /** The file's English track becomes mpv's (hidden) secondary subtitle while Hanzi Lens draws. */
  function syncSecondary() {
    const want = S.takeover && S.settings.translate;
    if (!want) {
      if (S.secondaryByUs) { native("setSecondary", { id: "no" }); S.secondaryByUs = false; }
      return;
    }
    if (isOn(S.secondarySid)) {
      const cur = S.tracks.find((t) => String(t.id) === String(S.secondarySid));
      if (cur && isEnglish(cur) && String(cur.id) !== String(S.sid)) return;
      if (S.secondaryByUs || !cur) { native("setSecondary", { id: "no" }); S.secondaryByUs = false; }
    }
    const en = S.tracks.filter((t) => String(t.id) !== String(S.sid) && isEnglish(t))
      .sort((a, b) => englishScore(b) - englishScore(a));
    if (en.length) {
      native("setSecondary", { id: String(en[0].id) });
      S.secondaryByUs = true;
    }
  }

  // ------------------------------------------------------------------ lines
  function secondaryFor(line) {
    if (!line || !isOn(S.secondarySid)) return "";
    const sec = (S.sec.text || "").replace(/\r/g, "").trim();
    if (!sec || hasChinese(sec)) return "";
    const flowed = /^\s*[-–]/.test(sec) ? sec : sec.replace(/\s*\n\s*/g, " ");
    const s = S.sec.start, e = S.sec.end;
    if (isFinite(s) && isFinite(e) && e > s && isFinite(line.start) && isFinite(line.end) && line.end > line.start) {
      const overlap = Math.min(e, line.end) - Math.max(s, line.start);
      if (overlap < Math.min(0.25, (line.end - line.start) / 2)) return "";
    }
    return flowed;
  }
  function readyTranslation(text) {
    if (!S.settings.translate || !hasChinese(text)) return "";
    return secondaryFor(S.line) || S.trackTr.get(text) || "";
  }
  function sendLine() {
    const l = S.line;
    toOverlay("sub", { id: l.id, text: l.text, start: l.start, end: l.end, translation: readyTranslation(l.text) });
  }

  function onSub(d) {
    const text = String(d.text || "").replace(/\r/g, "").trim();
    if (!text) {
      S.line = null;
      if (S.takeover) toOverlay("sub", { id: ++S.seq, text: "" });
      return;
    }
    if (hasChinese(text) && isOn(S.sid) && !S.zhSeen.has(String(S.sid))) {
      S.zhSeen.add(String(S.sid));
      if (!S.takeover) applyTakeover();
    }
    const start = Number(d.start), end = Number(d.end);
    if (S.line && S.line.text === text && Math.abs((S.line.start || 0) - start) < 0.01) return;
    S.line = { id: ++S.seq, text, start, end };
    if (!S.takeover) return;
    sendLine();
    clearTimeout(S.waitTimer);
    if (!readyTranslation(text) && S.settings.translate) {
      // The English cue can start a beat after the Chinese one; it arrives through onSecondary.
      const id = S.line.id;
      S.waitTimer = setTimeout(() => {
        if (S.line && S.line.id === id) {
          const tr = readyTranslation(S.line.text);
          if (tr) toOverlay("translation", { id, text: S.line.text, translation: tr, source: "track" });
        }
      }, 450);
    }
  }

  function onSecondary(d) {
    S.sec = { text: String(d.text || ""), start: Number(d.start), end: Number(d.end) };
    if (!S.takeover || !S.line || !S.settings.translate) return;
    const tr = secondaryFor(S.line);
    if (!tr) return;
    S.trackTr.set(S.line.text, tr);
    if (S.trackTr.size > 4000) S.trackTr.delete(S.trackTr.keys().next().value);
    toOverlay("translation", { id: S.line.id, text: S.line.text, translation: tr, source: "track" });
  }

  // ------------------------------------------------------------------ style & placement
  function controlsClearance() {
    if (!playerRoot || playerRoot.classList.contains("chrome-hidden")) return 0;
    const bar = playerRoot.querySelector(".progress");
    if (!bar) return 0;
    const r = bar.getBoundingClientRect();
    if (!r.height) return 0;
    return Math.max(0, window.innerHeight - r.top + 14);
  }
  let lastStyleKey = "";
  function pushStyle() {
    if (!S.style) return;
    const st = Object.assign({}, S.style);
    const H = window.innerHeight || 720;
    const k = st.scaleByWindow === false ? 1 : H / 720;
    const marginY = st.marginY === undefined ? 22 : st.marginY;
    const pos = st.pos === undefined ? 100 : st.pos;
    const base = marginY * k + ((100 - pos) / 100) * H;
    const bottom = Math.max(base, controlsClearance());
    // The overlay places the line from marginY and pos the way libass does; fold the control-bar
    // clearance into marginY so the line rises above Nuvio's controls while they are shown.
    st.pos = 100;
    st.marginY = bottom / k;
    const key = JSON.stringify(st);
    if (key === lastStyleKey && frameReady) return;
    lastStyleKey = key;
    toOverlay("style", st);
  }
  window.addEventListener("resize", () => { lastStyleKey = ""; pushStyle(); });
  if (playerRoot && window.MutationObserver) {
    new MutationObserver(() => pushStyle()).observe(playerRoot, { attributes: true, attributeFilter: ["class"] });
  }

  // ------------------------------------------------------------------ clicks, wheel, keys
  function lensShown() {
    return !!frame && frameReady && S.takeover && S.userVisible;
  }
  function modalOpen() {
    return !!document.querySelector(".modal-layer:not([hidden])");
  }
  function hitAt(x, y) {
    if (!hitmap || !hitmap.rects) return false;
    for (const r of hitmap.rects) if (x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3]) return true;
    return false;
  }
  function interactive(target) {
    return !!(target && target.closest && target.closest(
      "button, input, textarea, select, .header-actions, .center-controls, .progress, .modal-layer, .skip-prompt, .next-episode-card"));
  }
  let down = null;
  let swallowUntil = 0;
  function swallow(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  function swallowFollowing() { swallowUntil = Date.now() + 450; }

  window.addEventListener("pointerdown", (e) => {
    if (!lensShown() || e.button !== 0 || modalOpen()) return;
    const x = e.clientX, y = e.clientY;
    if ((S.settings.lookup || cardOpen) && hitAt(x, y)) {
      down = { x, y };
      swallow(e);
      swallowFollowing();
      return;
    }
    if (cardOpen) {
      // A click away from the card closes it (and resumes). On the video itself it does nothing else,
      // so it doesn't also toggle playback; on a control the control still works.
      toOverlay("key", { key: "dismiss" });
      if (!interactive(e.target)) { swallow(e); swallowFollowing(); }
    }
  }, true);
  window.addEventListener("pointerup", (e) => {
    if (!down) return;
    const start = down;
    down = null;
    swallow(e);
    swallowFollowing();
    if (Math.abs(e.clientX - start.x) > 4 || Math.abs(e.clientY - start.y) > 4) return;
    if (!hitAt(e.clientX, e.clientY)) return;
    toOverlay("tap", { x: e.clientX, y: e.clientY });
  }, true);
  for (const type of ["mousedown", "mouseup", "click", "dblclick"]) {
    window.addEventListener(type, (e) => {
      if (Date.now() < swallowUntil) swallow(e);
    }, true);
  }
  window.addEventListener("wheel", (e) => {
    if (!lensShown() || !cardOpen || !hitAt(e.clientX, e.clientY)) return;
    swallow(e);
    toOverlay("nuvioWheel", { x: e.clientX, y: e.clientY, dy: e.deltaY });
  }, { capture: true, passive: false });
  window.addEventListener("mousemove", (e) => {
    if (!playerRoot) return;
    const over = lensShown() && !modalOpen() && (S.settings.lookup || cardOpen) && hitAt(e.clientX, e.clientY);
    playerRoot.classList.toggle("hanzi-hover", over);
  }, { capture: true, passive: true });

  const CARD_KEYS = {
    ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down",
    Escape: "escape", Enter: "dismiss", Space: "dismiss", KeyP: "speak",
  };
  let swallowSpaceUp = false;
  window.addEventListener("keydown", (e) => {
    if (!cardOpen || !lensShown() || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = CARD_KEYS[e.code] || CARD_KEYS[e.key];
    if (!k) return;
    swallow(e);
    if (e.code === "Space") swallowSpaceUp = true;
    toOverlay("key", { key: k });
  }, true);
  window.addEventListener("keyup", (e) => {
    if (e.code === "Space" && swallowSpaceUp) { swallowSpaceUp = false; swallow(e); }
  }, true);

  // ------------------------------------------------------------------ subtitle menu switches
  const SWITCHES = [
    ["enabled", "hanziLensToggle"],
    ["pinyin", "hanziPinyinToggle"],
    ["translate", "hanziEnglishToggle"],
    ["lookup", "hanziLookupToggle"],
  ];
  function renderSwitches() {
    const section = document.getElementById("hanziLensSection");
    if (!section) return;
    section.hidden = !S.native;
    for (const [key, id] of SWITCHES) {
      const b = document.getElementById(id);
      if (!b) continue;
      const on = !!S.settings[key];
      b.textContent = on ? "On" : "Off";
      b.classList.toggle("primary", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
      if (key !== "enabled") b.disabled = !S.settings.enabled;
    }
  }
  function setSetting(key, value) {
    if (!(key in DEFAULTS) || S.settings[key] === value) return;
    S.settings[key] = value;
    native("saveSettings", { settings: S.settings });
    renderSwitches();
    toOverlay("settings", overlaySettings());
    if (key === "pinyin" && S.takeover && S.line) {
      // The overlay re-renders the line for a reading change but leaves the English line where the
      // empty line put it; drawing the line afresh lays both out together.
      toOverlay("sub", { id: ++S.seq, text: "" });
      S.line.id = ++S.seq;
      sendLine();
    }
    if (key === "enabled") applyTakeover();
    else if (key === "translate") { syncSecondary(); if (S.line && S.takeover) sendLine(); }
    else if (key === "lookup" && !value && cardOpen) toOverlay("key", { key: "dismiss" });
  }
  for (const [key, id] of SWITCHES) {
    const b = document.getElementById(id);
    if (!b) continue;
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      setSetting(key, !S.settings[key]);
    });
  }

  // ------------------------------------------------------------------ entry point for the bridge
  window.nuvioHanziNative = (msg) => {
    if (!msg || typeof msg !== "object") return;
    switch (msg.kind) {
      case "init": {
        S.native = true;
        if (msg.settings && typeof msg.settings === "object") {
          for (const k of Object.keys(DEFAULTS)) {
            if (typeof msg.settings[k] === typeof DEFAULTS[k]) S.settings[k] = msg.settings[k];
          }
        }
        if (msg.style) S.style = msg.style;
        if (typeof msg.visible === "boolean") S.userVisible = msg.visible;
        renderSwitches();
        if (msg.tracks) onTracks(msg.tracks);
        if (msg.sub) onSub(msg.sub);
        if (msg.secondary) onSecondary(msg.secondary);
        toOverlay("settings", overlaySettings());
        pushStyle();
        break;
      }
      case "tracks": onTracks(msg); break;
      case "sub": onSub(msg); break;
      case "secondary": onSecondary(msg); break;
      case "style": S.style = msg.style || S.style; lastStyleKey = ""; pushStyle(); break;
      case "visible":
        S.userVisible = !!msg.visible;
        if (!S.userVisible && cardOpen) toOverlay("key", { key: "dismiss" });
        toOverlay("visible", { visible: S.takeover && S.userVisible });
        break;
      default: break;
    }
  };

  function onTracks(d) {
    if (Array.isArray(d.tracks)) S.tracks = d.tracks;
    const sidChanged = String(d.sid) !== String(S.sid);
    if (d.sid !== undefined) S.sid = String(d.sid);
    if (d.secondarySid !== undefined) S.secondarySid = String(d.secondarySid);
    if (sidChanged) { S.line = null; S.trackTr.clear(); }
    applyTakeover();
  }

  // For debugging from Web Inspector.
  window.__hanziLensState = () => ({
    takeover: S.takeover, native: S.native, sid: S.sid, secondarySid: S.secondarySid,
    settings: Object.assign({}, S.settings), frameReady, cardOpen, hitmap,
  });

  // Ask the bridge for the current state once the page is up (it answers with "init").
  native("hello");
})();
