const $ = id => document.getElementById(id);
let G = null, adj = new Map(), byId = new Map();

const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;" }[c]));

/** Undo analyst defanging so pasted IoCs resolve. Mirrors bin/exmem. */
const refang = s => String(s)
  .replace(/h(?:xx|XX)p/gi, "http").replace(/\[\.\]|\(\.\)|\{\.\}/g, ".")
  .replace(/\[:\]/g, ":").replace(/\[@\]|\(at\)/gi, "@").trim();

const short = s => s.length > 46 ? s.slice(0, 34) + "…" + s.slice(-8) : s;
const activeFindings = () => (G.findings || []).filter(f => !f.superseded_by);

export function start() {
  return fetch("graph.json", { cache: "no-store" })
    .then(r => r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status)))
    .then(init)
    .catch(e => {
      $("counts").textContent = "could not load graph.json — " + e.message;
      $("d-empty").innerHTML = "<strong>graph.json not loaded.</strong><br><br>" +
        "This page must be served over HTTP, not opened as a file.<br>" +
        "Run <code>node bin/exmem-index.mjs</code>, then serve this directory.";
    });
}

// Boot when loaded by the page; stay inert when imported by a test, which has
// no document.body. That is what lets the tests import this module directly
// instead of scraping the script block out of the HTML with a string split.
if (typeof document !== "undefined" && document.body) start();

export { init, showMap, showCase, showNode, showFinding, forceLayout, caseRelations, radial };

function init(g) {
  G = g;
  byId = new Map(g.nodes.map(n => [n.id, n]));

  for (const e of g.edges) {
    if (e.kind === "case") continue;
    for (const [a, b] of [[e.source, e.target], [e.target, e.source]]) {
      if (!adj.has(a)) adj.set(a, []);
      adj.get(a).push({ to: b, type: e.type, kind: e.kind });
    }
  }

  const s = g.stats;
  $("counts").innerHTML =
    `<b>${s.findings}</b> findings · <b>${s.observables}</b> observables · ` +
    `<b>${s.cases}</b> cases · generated ${esc(String(g.generated).replace("T", " ").replace(/:\d\dZ$/, "Z"))}`;

  renderDecide();
  renderCases();
  renderRecent();

  $("q").addEventListener("input", onSearch);
  $("btn-map").addEventListener("click", showMap);

  const hash = decodeURIComponent(location.hash.slice(1));
  if (hash === "map") showMap();
  else if (hash) { $("q").value = hash; onSearch(); }
}

function btn(cls, html, onClick) {
  const b = document.createElement("button");
  b.className = cls; b.innerHTML = html;
  b.addEventListener("click", onClick);
  return b;
}

function wire(root) {
  root.querySelectorAll("[data-node]").forEach(el =>
    el.addEventListener("click", () => showNode(el.dataset.node)));
  root.querySelectorAll("[data-find]").forEach(el =>
    el.addEventListener("click", () => showFinding(G.findings.find(f => f.id === el.dataset.find), false)));
  root.querySelectorAll("[data-case]").forEach(el =>
    el.addEventListener("click", () => showCase(el.dataset.case)));
}

/** Who says what about a disputed observable, so the queue states both sides. */
function disputeSides(id) {
  const groups = new Map();
  for (const f of activeFindings()) {
    if (!(f.observables || []).includes(id)) continue;
    if (!groups.has(f.verdict)) groups.set(f.verdict, []);
    groups.get(f.verdict).push(f);
  }
  return [...groups.entries()];
}

/*
 * Pending and disputed were two panels doing one job: something is waiting on a
 * human. Merged, and lifted above everything else, because position is what
 * communicates priority once colour is reserved for verdicts.
 */
function renderDecide() {
  const box = $("l-decide");
  const pending = G.pending || [];
  const disputed = G.nodes.filter(n => n.kind === "observable" && n.disputed);
  $("c-decide").textContent = pending.length + disputed.length;

  for (const f of pending) {
    box.appendChild(btn("item",
      `<span class="what">A finding is held by the gate</span>
       <span class="id">${esc(f.id)}</span>
       <span class="why">${esc(f.gate_reason)}. ${esc(f.author)} / ${esc(f.agent)}, ${esc(f.case)}.
         <span class="act">exmem approve ${esc(f.id)}</span></span>`,
      () => showFinding(f, true)));
  }

  for (const n of disputed) {
    const sides = disputeSides(n.id)
      .map(([verdict, fs]) => `<em>${esc(fs.map(f => f.author).join(", "))}</em> called it ` +
                              `<span class="v-${esc(verdict)}">${esc(verdict)}</span>`)
      .join(", ");
    box.appendChild(btn("item",
      `<span class="what">Analysts disagree, both findings active</span>
       <span class="id">${esc(n.id)}</span>
       <span class="why">${sides}. Consensus
         <span class="v-${esc(n.consensus)}">${esc(n.consensus)}</span> is a majority, not a settled fact.</span>`,
      () => showNode(n.id)));
  }

  if (!pending.length && !disputed.length) {
    box.innerHTML = `<div class="quiet">Nothing is waiting on a human.</div>`;
  }
}

function renderCases() {
  const cs = G.nodes.filter(n => n.kind === "case");
  $("c-cases").textContent = cs.length;
  for (const c of cs) {
    const linked = new Set();
    for (const n of G.nodes) {
      if (n.kind !== "observable" || !(n.cases || []).includes(c.label)) continue;
      for (const other of n.cases) if (other !== c.label) linked.add(other);
    }
    const li = document.createElement("li");
    li.appendChild(btn("navrow",
      `<div class="t">${esc(c.label)}</div>
       <div class="s">${c.findings} findings${linked.size ? ` · links ${esc([...linked].map(x => x.replace(/^\w+-\d+-/, "")).join(", "))}` : ""}</div>`,
      () => showCase(c.label)));
    $("l-cases").appendChild(li);
  }
}

function renderRecent() {
  const list = [...(G.findings || [])]
    .sort((a, b) => String(b.created).localeCompare(String(a.created))).slice(0, 8);
  $("c-recent").textContent = list.length;
  for (const f of list) {
    const li = document.createElement("li");
    li.appendChild(btn("navrow",
      `<div class="t">${esc(f.author)} · ${esc(f.date.slice(5))}</div>
       <div class="s">${esc(f.claim.slice(0, 62))}${f.claim.length > 62 ? "…" : ""}</div>`,
      () => showFinding(f, false)));
    $("l-recent").appendChild(li);
  }
}

function onSearch() {
  const raw = $("q").value.trim();
  if (!raw) { $("d-body").hidden = true; $("d-empty").hidden = false; return; }
  const q = refang(raw).toLowerCase();

  const exact = G.nodes.find(n =>
    n.id.toLowerCase() === q || String(n.label).toLowerCase() === q);
  if (exact) return exact.kind === "case" ? showCase(exact.label) : showNode(exact.id);

  const nodes = G.nodes.filter(n => n.kind === "observable" && n.id.toLowerCase().includes(q));
  const finds = (G.findings || []).filter(f =>
    f.claim.toLowerCase().includes(q) || f.case.toLowerCase().includes(q) ||
    f.author.toLowerCase().includes(q) || (f.tags || []).join(" ").toLowerCase().includes(q));

  $("d-empty").hidden = true; $("d-body").hidden = false;

  if (!nodes.length && !finds.length) {
    $("d-body").innerHTML =
      `<div class="dhead"><h1>No record</h1>
       <div class="meta">Nothing in team memory matches “${esc(raw)}”.</div></div>
       <p class="lead" style="margin-top:16px">That is a useful result. This indicator is new to the
       team and worth investigating properly.</p>`;
    return;
  }

  $("d-body").innerHTML =
    `<div class="dhead"><h1>${nodes.length + finds.length} match${nodes.length + finds.length === 1 ? "" : "es"}</h1>
     <div class="meta">for “${esc(raw)}”</div></div>` +
    (nodes.length ? `<section><h2 class="zone">Observables</h2>${nodes.map(n =>
      `<button class="obsrow" data-node="${esc(n.id)}"><span class="v">${esc(n.id)}</span>
       <span class="c v-${esc(n.consensus)}">${esc(n.consensus)}${n.disputed ? " · disputed" : ""}</span>
       <span class="also">${n.findings} finding(s)</span></button>`).join("")}</section>` : "") +
    (finds.length ? `<section><h2 class="zone">Findings</h2>${finds.slice(0, 20).map(f =>
      findingRow(f)).join("")}</section>` : "");
  wire($("d-body"));
}

function findingRow(f) {
  return `<button class="f${f.superseded_by ? " sup" : ""}" data-find="${esc(f.id)}">
    <span class="bar b-${esc(f.verdict)}"></span>
    <span class="top">${esc(f.date)} · <span class="who">${esc(f.author)}</span> / ${esc(f.agent)} ·
      ${esc(f.verdict)}, ${esc(f.confidence)}${f.superseded_by ? ' · <span class="flag">superseded</span>' : ""}</span>
    <span class="claim">${esc(f.claim)}</span></button>`;
}

/*
 * The open scope, aggregated. The read protocol calls this the highest-value
 * thing a lookup returns, and until now the terminal had it and this page did
 * not. Never truncated: a gap cut off mid-sentence stops being actionable.
 */
function gapsSection(findings, blurb) {
  const rows = [];
  const seen = new Set();
  for (const f of findings) {
    for (const g of f.gaps || []) {
      if (seen.has(g)) continue;
      seen.add(g);
      rows.push(`<li>${esc(g)} <span class="by">${esc(f.author)} · ${esc(f.date)}</span></li>`);
    }
  }
  if (!rows.length) return "";
  return `<section><h2 class="zone">Known gaps <span class="n">${rows.length}</span></h2>
    <p class="lead">${esc(blurb)}</p>
    <ul class="gaps">${rows.join("")}</ul></section>`;
}

function showNode(id) {
  const n = byId.get(id);
  if (!n) return;
  location.hash = encodeURIComponent(id);
  $("d-empty").hidden = true; $("d-body").hidden = false;

  const mine = (G.findings || [])
    .filter(f => (f.observables || []).includes(id))
    .sort((a, b) => String(b.created).localeCompare(String(a.created)));

  $("d-body").innerHTML =
    `<div class="dhead"><h1 class="mono">${esc(id)}</h1>
      <div class="meta">consensus <span class="v-${esc(n.consensus)}">${esc(n.consensus)}</span> ·
        confidence ${esc(n.confidence_agg ?? "n/a")} · ${n.findings} finding${n.findings === 1 ? "" : "s"} ·
        seen ${esc(n.first_seen)} to ${esc(n.last_seen)} · ${esc((n.cases || []).join(", "))}</div></div>` +
    (n.disputed ? `<div class="note"><div class="lede"><b>Disputed.</b> Active findings do not agree.</div>
       <div class="sub">The consensus is a majority call, not a settled fact. Read both sides before acting.</div></div>` : "") +
    `<section><h2 class="zone">Findings</h2>${mine.map(findingRow).join("")}</section>` +
    gapsSection(mine, "Harvested from every Pre-empt on this observable. Nobody has checked these.") +
    `<section><h2 class="zone">Neighbourhood</h2><figure>${radial(id)}</figure>
      <div class="legend"><span>solid — relation an analyst asserted</span><span>dashed — named by the same finding</span></div>
     </section>`;
  wire($("d-body"));
}

function showFinding(f, isPending) {
  if (!f) return;
  $("d-empty").hidden = true; $("d-body").hidden = false;
  location.hash = encodeURIComponent(f.id);

  $("d-body").innerHTML =
    `<div class="dhead"><h1 class="mono">${esc(f.id)}</h1>
      <div class="meta">${esc(f.author)} · ${esc(f.agent)}/${esc(f.model)} · ${esc(f.created)} ·
        TLP:${esc(String(f.tlp).toUpperCase())} · ${esc(f.case)} ·
        <span class="v-${esc(f.verdict)}">${esc(f.verdict)}</span>, confidence ${esc(f.confidence)}</div></div>` +
    (isPending ? `<div class="note"><div class="lede"><b>Held by the gate.</b> ${esc(f.gate_reason)}</div>
      <div class="sub">Not team knowledge until a human approves it. Release with
      <code>exmem approve ${esc(f.id)}</code>.</div></div>` : "") +
    (f.superseded_by ? `<div class="note"><div class="lede"><b>Superseded</b> by <code>${esc(f.superseded_by)}</code>.</div>
      <div class="sub">Excluded from consensus, kept on disk. History is the audit record.</div></div>` : "") +
    `<section><h2 class="zone">Claim</h2><p style="margin:12px 0 0;font-size:14.5px">${esc(f.claim)}</p></section>
     <section><h2 class="zone">Observables</h2>${(f.observables || []).map(o => {
        const n = byId.get(o) || {};
        return `<button class="obsrow" data-node="${esc(o)}"><span class="v">${esc(o)}</span>
          <span class="c v-${esc(n.consensus || "unknown")}">${esc(n.consensus || "—")}</span></button>`;
      }).join("") || '<p class="lead">none</p>'}</section>` +
    gapsSection([f], "What this finding did not check. Its author's own honest scope.") +
    `<section><h2 class="zone">Source</h2><p class="lead" style="margin-top:12px;font-family:var(--mono)">${esc(f.file)}</p></section>`;
  wire($("d-body"));
}

function showCase(caseId) {
  const fs = (G.findings || []).filter(f => f.case === caseId)
    .sort((a, b) => String(b.created).localeCompare(String(a.created)));
  if (!fs.length) return;
  location.hash = encodeURIComponent(caseId);
  $("d-empty").hidden = true; $("d-body").hidden = false;

  document.querySelectorAll("#l-cases li").forEach(li =>
    li.classList.toggle("on", li.textContent.startsWith(caseId)));

  const obs = [...new Set(fs.flatMap(f => f.observables || []))];
  const shared = new Map();          // other case -> observables that carry the link
  for (const o of obs) {
    for (const c of (byId.get(o)?.cases || [])) {
      if (c === caseId) continue;
      if (!shared.has(c)) shared.set(c, []);
      shared.get(c).push(o);
    }
  }

  // Grouped by type rather than drawn as a hub: at nine observables a radial
  // layout collides its own labels, and type is how an analyst reads the set.
  const byType = new Map();
  for (const o of obs.sort()) {
    const n = byId.get(o);
    if (!n) continue;
    if (!byType.has(n.otype)) byType.set(n.otype, []);
    byType.get(n.otype).push(n);
  }

  const authors = [...new Set(fs.map(f => f.author))];
  const dates = fs.map(f => f.date).sort();

  $("d-body").innerHTML =
    `<div class="dhead"><h1>${esc(caseId)}</h1>
      <div class="meta">${fs.length} findings · ${esc(authors.join(", "))} ·
        ${esc(dates[0])} to ${esc(dates.at(-1))} · ${obs.length} observables</div></div>` +
    (shared.size ? `<div class="note">
      <div class="lede"><b>Connected to ${esc([...shared.keys()].sort().join(" and "))}</b> through
        ${[...new Set([...shared.values()].flat())].sort().map(o =>
          `<code>${esc(short(o))}</code>`).join(", ")}.</div>
      <div class="sub">Nobody filed these cases together. The link came from a shared observable.</div></div>` : "") +
    `<section><h2 class="zone">Timeline</h2>${fs.map(findingRow).join("")}</section>` +
    (() => {
      const svg = caseRelations(obs);
      return svg ? `<section><h2 class="zone">Relations</h2>
        <p class="lead">Only what an analyst asserted. Co-occurrence is left out — inside one
        case almost everything co-occurs, and it would bury the chain.</p>
        <figure>${svg}</figure></section>` : "";
    })() +
    `<section><h2 class="zone">Observables <span class="n">${obs.length}</span></h2>
      <dl class="obs">${[...byType.entries()].map(([t, list]) =>
        `<dt>${esc(t)}</dt><dd>${list.map(n => {
          const also = (n.cases || []).filter(c => c !== caseId);
          return `<button class="obsrow" data-node="${esc(n.id)}">
            <span class="v">${esc(short(n.label))}</span>
            <span class="c v-${esc(n.consensus)}">${esc(n.consensus)} · ${esc(n.confidence_agg ?? "n/a")}</span>
            ${also.length ? `<span class="also">also in <b>${esc(also.join(", "))}</b></span>` : ""}</button>`;
        }).join("")}</dd>`).join("")}</dl></section>` +
    gapsSection(fs, "Harvested from every Pre-empt in this case. Start here, not at the beginning.");
  wire($("d-body"));
}

/* ---------------------------------------------------------------- map
 *
 * Fruchterman-Reingold, computed once and drawn as static SVG. No animation
 * loop: the corpus does not change while you are looking at it, and a settling
 * animation spends frames without telling you anything.
 *
 * The seed is fixed, so the same corpus draws the same map on every load. A
 * graph that reshuffles on refresh makes the analyst re-learn the picture each
 * time, which defeats the point of having a picture at all.
 *
 * This is a peer view, reached from the left column — deliberately not the
 * landing page. REPORT §12.1: a dashboard is opened when it carries someone's
 * work, and the queue is what carries it.
 */

// Asserted relations pull hardest, containment next, co-occurrence barely — so
// the shape reflects what analysts claimed, not what merely appeared together.
const EDGE_PULL = { typed: 1.5, case: 1.0, cooccurrence: 0.45 };

let MAP = null;

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function forceLayout(nodes, links) {
  const n = nodes.length;
  if (!n) return nodes;
  const W = 1200, H = 820;
  const k = Math.sqrt((W * H) / n);
  const rnd = mulberry32(0x5ec1f1);
  for (const d of nodes) { d.x = rnd() * W; d.y = rnd() * H; }
  const idx = new Map(nodes.map((d, i) => [d.id, i]));

  // O(n²) repulsion. Fine to a few hundred nodes; past that this wants a
  // quadtree, and past that the map wants filtering rather than more physics.
  const iterations = n > 200 ? 160 : 320;
  let t = W / 8;

  for (let it = 0; it < iterations; it++) {
    for (const d of nodes) { d.dx = 0; d.dy = 0; }

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = nodes[i], b = nodes[j];
        const dx = a.x - b.x, dy = a.y - b.y;
        const d = Math.hypot(dx, dy) || 0.01;
        const f = (k * k) / d, ux = dx / d, uy = dy / d;
        a.dx += ux * f; a.dy += uy * f;
        b.dx -= ux * f; b.dy -= uy * f;
      }
    }
    for (const l of links) {
      const a = nodes[idx.get(l.source)], b = nodes[idx.get(l.target)];
      if (!a || !b) continue;
      const dx = a.x - b.x, dy = a.y - b.y;
      const d = Math.hypot(dx, dy) || 0.01;
      const f = ((d * d) / k) * (EDGE_PULL[l.kind] ?? 1);
      const ux = dx / d, uy = dy / d;
      a.dx -= ux * f; a.dy -= uy * f;
      b.dx += ux * f; b.dy += uy * f;
    }
    for (const d of nodes) {
      d.dx += (W / 2 - d.x) * 0.014;
      d.dy += (H / 2 - d.y) * 0.014;
      const m = Math.hypot(d.dx, d.dy) || 0.01;
      d.x += (d.dx / m) * Math.min(m, t);
      d.y += (d.dy / m) * Math.min(m, t);
    }
    t *= 0.975;
  }

  // Rescale to a fixed density before drawing. Label font sizes are in user
  // units, so if the simulation happens to settle across 3000 units the text
  // renders at three screen pixels and the map is unreadable at 100%. Pinning
  // spacing per node keeps one unit near one pixel at fit, and lets a large
  // corpus legitimately overflow the stage — that is what zoom is for.
  const spread = Math.max(520, Math.sqrt(n) * 150);
  const b = bbox(nodes, 0);
  const s = spread / Math.max(b.w, b.h, 1);
  for (const d of nodes) { d.x = (d.x - b.x) * s; d.y = (d.y - b.y) * s; }
  return nodes;
}

function bbox(nodes, pad = 70) {
  const xs = nodes.map(d => d.x), ys = nodes.map(d => d.y);
  return {
    x: Math.min(...xs) - pad, y: Math.min(...ys) - pad,
    w: (Math.max(...xs) - Math.min(...xs)) + pad * 2,
    h: (Math.max(...ys) - Math.min(...ys)) + pad * 2,
  };
}

function showMap() {
  location.hash = "map";
  $("d-empty").hidden = true; $("d-body").hidden = false;
  document.querySelectorAll("#l-cases li").forEach(li => li.classList.remove("on"));

  if (!MAP) {
    const nodes = G.nodes.map(n => ({
      id: n.id, kind: n.kind, label: n.label,
      consensus: n.consensus, disputed: n.disputed, deg: 0,
    }));
    const pos = new Map(nodes.map(d => [d.id, d]));
    const links = (G.edges || []).filter(e => pos.has(e.source) && pos.has(e.target));
    for (const l of links) { pos.get(l.source).deg++; pos.get(l.target).deg++; }
    forceLayout(nodes, links);
    MAP = { nodes, links, pos, labels: true, vb: null, base: null, moved: false };
  }

  const P = MAP.pos;
  const cut = s => s.length > 22 ? s.slice(0, 10) + "…" + s.slice(-6) : s;

  let edges = "";
  for (const l of MAP.links) {
    const a = P.get(l.source), b = P.get(l.target);
    edges += `<line class="medge ${esc(l.kind)}" x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" ` +
             `x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}"/>`;
  }

  let dots = "";
  for (const d of MAP.nodes) {
    const isCase = d.kind === "case";
    // Size carries degree: the observables everything hangs off are the ones an
    // analyst wants to find first.
    const r = isCase ? 13 : 5.5 + Math.min(d.deg, 10) * 0.65;
    const fill = isCase ? "var(--ink-2)" : `var(--${d.consensus || "unknown"})`;
    dots += `<g class="mnode" data-${isCase ? "case" : "node"}="${esc(isCase ? d.label : d.id)}"
        tabindex="0" role="button" aria-label="${esc(d.id)}">
      <circle cx="${d.x.toFixed(1)}" cy="${d.y.toFixed(1)}" r="${r.toFixed(1)}" fill="${fill}"` +
      `${d.disputed ? ' stroke="var(--ink)" stroke-width="2"' : ""}/>
      <text class="${isCase ? "mcase" : "mlabel"}" x="${d.x.toFixed(1)}" y="${(d.y - r - 6).toFixed(1)}"
        text-anchor="middle">${esc(isCase ? d.label : cut(d.label))}</text></g>`;
  }

  const obsN = MAP.nodes.filter(d => d.kind === "observable").length;
  const caseN = MAP.nodes.length - obsN;

  $("d-body").innerHTML =
    `<div class="dhead"><h1>Map</h1>
      <div class="meta">${obsN} observables · ${caseN} cases · ${MAP.links.length} edges ·
        drag to pan, scroll to zoom, click a node to open it</div></div>
     <div class="mapctl">
       <button id="m-fit">Fit <span class="flag">z</span></button>
       <button id="m-center">Center <span class="flag">c</span></button>
       <button id="m-out">−</button><span class="zoom" id="m-zoom">100%</span><button id="m-in">+</button>
       <button id="m-labels">Labels</button>
     </div>
     <div class="mapstage" id="m-stage">
       <svg id="m-svg" role="img" aria-label="Every observable and case in team memory, positioned by how they connect"${MAP.labels ? "" : ' class="nolabels"'}>${edges}${dots}</svg>
     </div>
     <div class="legend">
       <span>solid — asserted relation</span><span>dashed — co-occurrence</span>
       <span>faint — case membership</span><span>grey, larger — a case</span>
       <span>ringed — disputed</span><span>size — how much hangs off it</span>
     </div>`;

  bindMap();
}

function bindMap() {
  const stage = $("m-stage"), svg = $("m-svg");
  if (!stage || !svg) return;

  const rect = () => {
    const r = stage.getBoundingClientRect?.();
    // Falls back when the stage has no layout yet — off-screen, or under test.
    return r && r.width ? r : { width: 900, height: 560, left: 0, top: 0 };
  };
  const apply = () => {
    const v = MAP.vb;
    svg.setAttribute("viewBox", `${v.x.toFixed(1)} ${v.y.toFixed(1)} ${v.w.toFixed(1)} ${v.h.toFixed(1)}`);
    $("m-zoom").textContent = Math.round((MAP.base.w / v.w) * 100) + "%";
  };
  const fit = () => {
    const r = rect(), b = bbox(MAP.nodes);
    // Match the viewBox aspect to the stage so screen pixels map linearly to
    // user units — otherwise preserveAspectRatio letterboxes and pan drifts.
    const aspect = r.width / r.height;
    let w = b.w, h = b.h;
    if (w / h < aspect) w = h * aspect; else h = w / aspect;
    MAP.base = { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h };
    MAP.vb = { ...MAP.base };
    // Baseline for label sizing: at fit, one label em should be the size the
    // stylesheet asks for in screen pixels, whatever the corpus extent is.
    svg.style?.setProperty("--ms", (h / r.height).toFixed(3));
    apply();
  };
  const zoomBy = (factor, ox, oy) => {
    const v = MAP.vb;
    const nw = Math.min(Math.max(v.w * factor, MAP.base.w / 10), MAP.base.w * 5);
    const s = nw / v.w;
    v.x = ox - (ox - v.x) * s;
    v.y = oy - (oy - v.y) * s;
    v.w = nw; v.h *= s;
    apply();
  };
  const centre = () => {
    const b = bbox(MAP.nodes);
    MAP.vb.x = b.x + b.w / 2 - MAP.vb.w / 2;
    MAP.vb.y = b.y + b.h / 2 - MAP.vb.h / 2;
    apply();
  };
  const toUser = (cx, cy) => {
    const r = rect();
    return { x: MAP.vb.x + ((cx - r.left) / r.width) * MAP.vb.w,
             y: MAP.vb.y + ((cy - r.top) / r.height) * MAP.vb.h };
  };

  fit();

  $("m-fit").addEventListener("click", fit);
  $("m-center").addEventListener("click", centre);
  $("m-in").addEventListener("click", () => zoomBy(1 / 1.25, MAP.vb.x + MAP.vb.w / 2, MAP.vb.y + MAP.vb.h / 2));
  $("m-out").addEventListener("click", () => zoomBy(1.25, MAP.vb.x + MAP.vb.w / 2, MAP.vb.y + MAP.vb.h / 2));
  $("m-labels").addEventListener("click", () => {
    MAP.labels = !MAP.labels;
    svg.classList.toggle("nolabels", !MAP.labels);
  });

  stage.addEventListener("wheel", e => {
    e.preventDefault();
    const p = toUser(e.clientX, e.clientY);
    zoomBy(e.deltaY > 0 ? 1.15 : 1 / 1.15, p.x, p.y);
  }, { passive: false });

  let drag = null;
  stage.addEventListener("pointerdown", e => {
    drag = { cx: e.clientX, cy: e.clientY, vx: MAP.vb.x, vy: MAP.vb.y };
    MAP.moved = false;
    stage.classList.add("drag");
  });
  window.addEventListener("pointermove", e => {
    if (!drag) return;
    const r = rect();
    if (Math.hypot(e.clientX - drag.cx, e.clientY - drag.cy) > 3) MAP.moved = true;
    MAP.vb.x = drag.vx - (e.clientX - drag.cx) * (MAP.vb.w / r.width);
    MAP.vb.y = drag.vy - (e.clientY - drag.cy) * (MAP.vb.h / r.height);
    apply();
  });
  window.addEventListener("pointerup", () => { drag = null; stage.classList.remove("drag"); });

  // A pan that ends on a node must not also open it.
  const open = el => {
    if (MAP.moved) return;
    if (el.dataset.case) showCase(el.dataset.case); else showNode(el.dataset.node);
  };
  svg.querySelectorAll(".mnode").forEach(el => {
    el.addEventListener("click", () => open(el));
    el.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); MAP.moved = false; open(el); }
    });
  });

  document.addEventListener("keydown", e => {
    if (location.hash !== "#map" || e.target === $("q")) return;
    if (e.key === "z") fit();
    if (e.key === "c") centre();
  });
}

/*
 * Typed relations inside one case — the chain, not the inventory.
 *
 * The observables list above answers "what is in this case". It cannot answer
 * "how do these connect", and that answer exists in the data: a domain resolves
 * to an IP, a URL downloads a hash, a hash indicates a domain. The old case hub
 * did not show this either — it drew case-to-observable spokes, which is
 * containment, something the list already says better.
 *
 * Only typed edges are drawn. Co-occurrence is excluded on purpose: inside a
 * single case nearly everything co-occurs with everything, so including it
 * produces a mesh that hides the asserted chain underneath.
 */
function caseRelations(caseObs) {
  const inCase = new Set(caseObs);
  const edges = (G.edges || []).filter(e =>
    e.kind === "typed" && inCase.has(e.source) && inCase.has(e.target));
  if (!edges.length) return "";

  const deg = new Map();
  for (const e of edges) {
    deg.set(e.source, (deg.get(e.source) || 0) + 1);
    deg.set(e.target, (deg.get(e.target) || 0) + 1);
  }

  // Walk outward from the busiest node so connected observables land next to
  // each other on the ring. Chords between neighbours cross far less than
  // chords across the circle, and the ordering is deterministic — the same
  // case draws the same picture on every load.
  const near = new Map([...deg.keys()].map(k => [k, []]));
  for (const e of edges) { near.get(e.source).push(e.target); near.get(e.target).push(e.source); }
  const order = [], seen = new Set();
  const roots = [...deg.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  for (const r of roots) {
    if (seen.has(r)) continue;
    const q = [r]; seen.add(r);
    while (q.length) {
      const k = q.shift();
      order.push(k);
      for (const t of near.get(k)) if (!seen.has(t)) { seen.add(t); q.push(t); }
    }
  }

  const n = order.length;
  const W = 660, H = Math.max(340, 150 + n * 34);
  const cx = W / 2, cy = H / 2, R = Math.min(cx, cy) - 112;
  const pos = new Map();
  order.forEach((k, i) => {
    const a = (i / n) * 2 * Math.PI - Math.PI / 2;
    pos.set(k, { x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) });
  });

  const cut = s => s.length > 26 ? s.slice(0, 13) + "…" + s.slice(-8) : s;
  const fill = v => `var(--${v || "unknown"})`;
  const R_NODE = 7;

  let lines = "", labels = "", nodes = "";
  for (const e of edges) {
    const a = pos.get(e.source), b = pos.get(e.target);
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    // Stop short of both circles so the line never runs under a node, and leave
    // room at the head end for the arrow.
    const x1 = a.x + ux * (R_NODE + 2), y1 = a.y + uy * (R_NODE + 2);
    const x2 = b.x - ux * (R_NODE + 7), y2 = b.y - uy * (R_NODE + 7);
    lines += `<line class="edge rel" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" ` +
             `x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" marker-end="url(#rel-arrow)">` +
             `<title>${esc(e.source)} ${esc(e.type)} ${esc(e.target)}</title></line>`;
    // Nudge the label off the line along the normal so it does not sit on it.
    const mx = (x1 + x2) / 2 - uy * 7, my = (y1 + y2) / 2 + ux * 7;
    labels += `<text class="elabel" x="${mx.toFixed(1)}" y="${my.toFixed(1)}" text-anchor="middle">${esc(e.type)}</text>`;
  }

  for (const k of order) {
    const p = pos.get(k), t = byId.get(k) || { consensus: "unknown" };
    const anchor = Math.abs(p.x - cx) < 30 ? "middle" : (p.x > cx ? "start" : "end");
    const off = anchor === "middle" ? 0 : (p.x > cx ? 13 : -13);
    const dy = anchor === "middle" ? (p.y < cy ? -14 : 20) : 4;
    nodes += `<g class="node" data-node="${esc(k)}" tabindex="0" role="button" aria-label="${esc(k)}">
      <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${R_NODE}" fill="${fill(t.consensus)}"/>
      <text class="nlabel" x="${(p.x + off).toFixed(1)}" y="${(p.y + dy).toFixed(1)}" text-anchor="${anchor}">${esc(cut(k))}</text></g>`;
  }

  return `<svg viewBox="0 0 ${W} ${H}" role="img"
    aria-label="Typed relations asserted between observables in this case">
    <defs><marker id="rel-arrow" viewBox="0 0 10 10" refX="9" refY="5"
      markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M1 1L9 5L1 9" fill="none" stroke="context-stroke" stroke-width="1.6"
        stroke-linecap="round" stroke-linejoin="round"/></marker></defs>
    ${lines}${labels}${nodes}</svg>`;
}

/**
 * Radial neighbourhood, one hop out. Kept for a single observable, where the
 * shape is right: centre is the subject, the ring is what touches it. It is
 * deliberately NOT a force layout of the whole corpus — an analyst pivots from
 * a point, and a 500-node hairball is unreadable.
 */
function radial(center) {
  const neigh = [];
  const seen = new Set([center]);
  for (const e of adj.get(center) || []) {
    if (seen.has(e.to)) continue;
    seen.add(e.to);
    neigh.push(e);
  }
  if (!neigh.length) return `<p class="lead">No connected observables.</p>`;

  const W = 660, H = Math.max(340, 150 + neigh.length * 26);
  const cx = W / 2, cy = H / 2, R = Math.min(cx, cy) - 100;
  const cut = s => s.length > 30 ? s.slice(0, 15) + "…" + s.slice(-8) : s;
  const fill = v => `var(--${v || "unknown"})`;

  let edges = "", nodes = "";
  neigh.forEach((e, i) => {
    const a = (i / neigh.length) * 2 * Math.PI - Math.PI / 2;
    const x = cx + R * Math.cos(a), y = cy + R * Math.sin(a);
    const t = byId.get(e.to) || { consensus: "unknown" };
    edges += `<line class="edge${e.kind === "cooccurrence" ? " co" : ""}" x1="${cx}" y1="${cy}" x2="${x}" y2="${y}"/>`;
    if (e.kind !== "cooccurrence") {
      edges += `<text class="elabel" x="${(cx + x) / 2}" y="${(cy + y) / 2 - 5}" text-anchor="middle">${esc(e.type)}</text>`;
    }
    const anchor = Math.abs(x - cx) < 30 ? "middle" : (x > cx ? "start" : "end");
    const dx = anchor === "middle" ? 0 : (x > cx ? 13 : -13);
    nodes += `<g class="node" data-node="${esc(e.to)}" tabindex="0" role="button" aria-label="${esc(e.to)}">
      <circle cx="${x}" cy="${y}" r="7" fill="${fill(t.consensus)}"/>
      <text class="nlabel" x="${x + dx}" y="${y + 4}" text-anchor="${anchor}">${esc(cut(e.to))}</text></g>`;
  });

  const c = byId.get(center);
  nodes += `<circle cx="${cx}" cy="${cy}" r="11" fill="${fill(c.consensus)}"/>
    <text class="nlabel" x="${cx}" y="${cy + 30}" text-anchor="middle" style="font-weight:600">${esc(cut(center))}</text>`;

  return `<svg viewBox="0 0 ${W} ${H}" role="img"
    aria-label="Observables directly connected to ${esc(center)}">${edges}${nodes}</svg>`;
}
