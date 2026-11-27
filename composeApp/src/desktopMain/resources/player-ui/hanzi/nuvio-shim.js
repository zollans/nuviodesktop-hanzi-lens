/* Hanzi Lens in Nuvio: the overlay page (overlay.js, unchanged from the IINA plugin) runs in an
 * iframe over the player. This file gives it the `iina` messaging object it expects, carried over
 * window.postMessage to the player page's hanzi-host.js. The iframe itself never takes pointer
 * events; the host hit-tests clicks against the overlay's hit map and sends taps, as IINA's
 * plugin host does. */
(function () {
  "use strict";
  const listeners = {};
  window.iina = {
    onMessage(name, cb) { listeners[name] = cb; },
    postMessage(name, data) {
      window.parent.postMessage({ hl: true, name, data: JSON.parse(JSON.stringify(data === undefined ? null : data)) }, "*");
    },
  };

  // Mouse-wheel over the card: the host forwards it, since the iframe gets no pointer events.
  function scrollAt(x, y, dy) {
    let el = document.elementFromPoint(x, y);
    while (el && el !== document.body) {
      const cs = getComputedStyle(el);
      if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1) {
        el.scrollTop += dy;
        return;
      }
      el = el.parentElement;
    }
  }

  window.addEventListener("message", (e) => {
    if (e.source !== window.parent) return;
    const m = e.data;
    if (!m || m.hlHost !== true || typeof m.name !== "string") return;
    if (m.name === "nuvioWheel") { scrollAt(m.data.x, m.data.y, m.data.dy); return; }
    const cb = listeners[m.name];
    if (typeof cb === "function") cb(m.data === null ? undefined : m.data);
  });
})();
