#!/usr/bin/env node
/**
 * exmem-index — rebuild every Class B file from findings/.
 *
 * Class A (findings/**) is written by agents, one immutable file per push.
 * Class B (everything below) is derived and regenerated wholesale:
 *
 *   observables/<type>/<slug>.md   one node per IoC, with its rollup
 *   cases/<CASE>.md                per-case timeline + linked cases
 *   _index/observables.md          grep target: every IoC on one line
 *   _index/cases.md                grep target: every case
 *   _index/recent.md               newest findings first
 *   graph/graph.json               nodes + edges for the viewer
 *
 * Merging happens HERE, at read time — never at write time. That is what
 * makes concurrent pushes collision-free.
 *
 *   node bin/exmem-index.mjs              rebuild
 *   node bin/exmem-index.mjs --dry-run    report without writing
 *   node bin/exmem-index.mjs --quiet      summary only
 *
 * Zero dependencies. Node 18+.
 */

import { readdirSync, statSync, existsSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadFinding, splitObservable, slugify, harvestGaps } from "./lib/finding.mjs";
import { withLock } from "./lib/lock.mjs";
import { gateDecision } from "./lib/gate.mjs";

const argv = process.argv.slice(2);
const DRY = argv.includes("--dry-run");
const QUIET = argv.includes("--quiet");

// Defaults to the store this script lives in — true on the server, where bin/
// sits inside /srv/exmemory. --root is for the lab corpus, which lives in a
// subdirectory of the toolchain rather than around it.
const rootFlag = (() => { const i = argv.indexOf("--root"); return i === -1 ? null : argv[i + 1]; })();
const ROOT = rootFlag || join(fileURLToPath(new URL(".", import.meta.url)), "..");

const VERDICT_RANK = { high: 3, medium: 2, low: 1 };
const TLP_RANK = { clear: 0, green: 1, amber: 2, "amber-strict": 3, red: 4 };

// ---------------------------------------------------------------- load

function walk(p) {
  if (!existsSync(p)) return [];
  if (statSync(p).isFile()) return p.endsWith(".md") ? [p] : [];
  return readdirSync(p).flatMap(e => walk(join(p, e)));
}

const files = walk(join(ROOT, "findings")).sort();
if (!files.length) {
  console.error("no findings found under findings/ — nothing to index");
  process.exit(1);
}

const findings = [];
for (const f of files) {
  const l = loadFinding(f);
  if (l.error) {
    console.error(`SKIP ${relative(ROOT, f)}: ${l.error}`);
    continue;
  }
  findings.push({
    ...l.data,
    file: f,
    rel: relative(ROOT, f).split("\\").join("/"),
    claim: (l.sections.Claim || "").split("\n").join(" ").trim(),
    // The open scope, carried into Class B. Without this the dashboard cannot
    // show what nobody checked, which the read protocol calls the single
    // highest-value thing a lookup returns.
    gaps: harvestGaps(l.sections["Pre-empt"]),
    date: String(l.data.created || "").slice(0, 10),
  });
}

// Findings held by the gate. They are NOT part of the graph — they are not
// team knowledge yet — but the dashboard needs them, because an unreviewed
// queue is the one thing on a dashboard that carries a job.
const pendingFindings = [];
for (const f of walk(join(ROOT, "_pending")).sort()) {
  const l = loadFinding(f);
  if (l.error) continue;
  const g = gateDecision(l.data);
  pendingFindings.push({
    id: l.data.id, case: l.data.case, author: l.data.author, agent: l.data.agent,
    model: l.data.model, created: l.data.created, tlp: l.data.tlp,
    verdict: l.data.verdict, confidence: l.data.confidence,
    observables: l.data.observables || [],
    claim: (l.sections.Claim || "").replace(/\s+/g, " ").trim(),
    gaps: harvestGaps(l.sections["Pre-empt"]),
    gate_rule: g.rule, gate_reason: g.reason,
    file: relative(ROOT, f).split("\\").join("/"),
  });
}

// A finding is superseded when some other finding names it.
const supersededBy = new Map();
for (const f of findings) {
  if (f.supersedes) supersededBy.set(f.supersedes, f.id);
}
for (const f of findings) f.superseded = supersededBy.get(f.id) || null;

const byId = new Map(findings.map(f => [f.id, f]));

// ---------------------------------------------------------------- rollup

/**
 * Consensus over the ACTIVE findings on one observable.
 * SCHEMA.md §7: majority verdict; ties break by confidence, then by recency;
 * a true tie yields `unknown` + disputed. `informational` abstains.
 */
function rollup(fs) {
  const active = fs.filter(f => !f.superseded);
  const voting = active.filter(f => f.verdict !== "informational");
  if (!voting.length) {
    return { consensus: "informational", disputed: false, confidence_agg: null, active: active.length };
  }

  const groups = new Map();
  for (const f of voting) {
    if (!groups.has(f.verdict)) groups.set(f.verdict, []);
    groups.get(f.verdict).push(f);
  }

  const ranked = [...groups.entries()].sort((a, b) => {
    if (b[1].length !== a[1].length) return b[1].length - a[1].length;      // majority
    const ca = Math.max(...a[1].map(f => VERDICT_RANK[f.confidence] || 0));
    const cb = Math.max(...b[1].map(f => VERDICT_RANK[f.confidence] || 0));
    if (cb !== ca) return cb - ca;                                          // confidence
    const da = a[1].map(f => f.created).sort().at(-1);
    const db = b[1].map(f => f.created).sort().at(-1);
    return db.localeCompare(da);                                            // recency
  });

  const [winner, members] = ranked[0];
  let consensus = winner;

  // A genuine tie — same count, same top confidence, same newest timestamp.
  if (ranked.length > 1) {
    const [, second] = ranked[1];
    const tie = second.length === members.length &&
      Math.max(...second.map(f => VERDICT_RANK[f.confidence] || 0)) ===
      Math.max(...members.map(f => VERDICT_RANK[f.confidence] || 0)) &&
      second.map(f => f.created).sort().at(-1) === members.map(f => f.created).sort().at(-1);
    if (tie) consensus = "unknown";
  }

  return {
    consensus,
    disputed: groups.size > 1,
    // §7: lowest confidence among the winning group — the rollup is only as
    // strong as its weakest supporting finding.
    confidence_agg: members
      .map(f => f.confidence)
      .sort((a, b) => (VERDICT_RANK[a] || 0) - (VERDICT_RANK[b] || 0))[0],
    active: active.length,
  };
}

// ---------------------------------------------------------------- build graph

const obs = new Map();        // "type:value" -> { type, value, findings[], ... }
const cases = new Map();      // "INC-..."    -> { findings[], observables:Set }
const typedEdges = new Map(); // "a\u0000b\u0000type" -> { from, to, type, findings[] }
const coEdges = new Map();    // "a\u0000b"           -> { from, to, findings[] }

function touch(key) {
  if (!obs.has(key)) {
    const p = splitObservable(key);
    obs.set(key, { key, type: p.type, value: p.value, findings: [], relations: [], cases: new Set() });
  }
  return obs.get(key);
}

for (const f of findings) {
  // case bucket
  if (!cases.has(f.case)) cases.set(f.case, { id: f.case, findings: [], observables: new Set() });
  const c = cases.get(f.case);
  c.findings.push(f);

  const list = (f.observables || []).filter(o => splitObservable(o));

  for (const o of list) {
    const node = touch(o);
    node.findings.push(f);
    node.cases.add(f.case);
    c.observables.add(o);
  }

  // typed edges asserted by the finding
  for (const r of f.relations || []) {
    if (!r?.from || !r?.to || !r?.type) continue;
    touch(r.from); touch(r.to);
    const k = [r.from, r.to, r.type].join("\u0000");
    if (!typedEdges.has(k)) typedEdges.set(k, { from: r.from, to: r.to, type: r.type, findings: [] });
    typedEdges.get(k).findings.push(f.id);
  }

  // co-occurrence: every pair of observables named by the same finding.
  // This is the mechanism that links two cases through a shared artifact.
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const [a, b] = [list[i], list[j]].sort();
      const k = `${a}\u0000${b}`;
      if (!coEdges.has(k)) coEdges.set(k, { from: a, to: b, findings: [] });
      coEdges.get(k).findings.push(f.id);
    }
  }
}

// A typed relation is strictly better information than co-occurrence — drop the
// weaker duplicate so the graph does not double-draw the same connection.
for (const e of typedEdges.values()) {
  const [a, b] = [e.from, e.to].sort();
  coEdges.delete(`${a}\u0000${b}`);
}

for (const node of obs.values()) {
  Object.assign(node, rollup(node.findings));
  node.first_seen = node.findings.map(f => f.date).sort()[0];
  node.last_seen = node.findings.map(f => f.date).sort().at(-1);
  node.relations = [...typedEdges.values()].filter(e => e.from === node.key || e.to === node.key);
  node.cooccur = [...coEdges.values()].filter(e => e.from === node.key || e.to === node.key);
}

// cases linked by a shared observable
for (const c of cases.values()) {
  c.linked = new Map();
  for (const o of c.observables) {
    for (const other of obs.get(o).cases) {
      if (other === c.id) continue;
      if (!c.linked.has(other)) c.linked.set(other, []);
      c.linked.get(other).push(o);
    }
  }
}

// ---------------------------------------------------------------- render

const written = [];
const pending = [];              // buffered; flushed inside the lock
function emit(relPath, content) {
  written.push(relPath);
  if (DRY) return;
  pending.push([relPath, content]);
}

/**
 * Everything Class B is written and pruned inside one lock, so a concurrent
 * indexer never observes a half-rebuilt store. Rendering happens outside the
 * lock; only the write window is serialized.
 */
function flush() {
  withLock(join(ROOT, "_index", ".exmem-index.lock"), () => {
    for (const [relPath, content] of pending) {
      const abs = join(ROOT, relPath);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content);
    }
    // Class B is fully derived, so stale files are removed rather than merged.
    // findings/ is never touched.
    for (const dir of ["observables", "cases", "_index"]) {
      const abs = join(ROOT, dir);
      if (!existsSync(abs)) continue;
      for (const f of walk(abs)) {
        const rel = relative(ROOT, f).split("\\").join("/");
        if (!written.includes(rel)) rmSync(f);
      }
    }
  }, { label: "exmem-index" });
}

const STAMP = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
const banner = "<!-- GENERATED by exmem-index.mjs — do not edit. Class B file. -->";

const obsPath = n => `observables/${n.type}/${slugify(n.value)}.md`;
const casePath = c => `cases/${c}.md`;

/** Relative link from one generated file to another path. */
function link(fromRel, toRel) {
  const up = "../".repeat(fromRel.split("/").length - 1);
  return up + toRel;
}

// --- observable nodes
for (const n of obs.values()) {
  const self = obsPath(n);
  const L = p => link(self, p);
  const sorted = [...n.findings].sort((a, b) => b.created.localeCompare(a.created));

  const rows = sorted.map(f => {
    const state = f.superseded
      ? `superseded by [${f.superseded.slice(0, 24)}…](${L(byId.get(f.superseded).rel)})`
      : "active";
    const tools = [...new Set((f.sources || []).map(s => s.tool))].join(", ");
    return `| [${f.id.slice(0, 26)}…](${L(f.rel)}) | ${f.author} | ${f.agent} | \`${f.verdict}\` | ${f.confidence} | ${f.date} | ${tools} | ${state} |`;
  }).join("\n");

  const relLines = n.relations.length
    ? n.relations.map(e => {
        const other = e.from === n.key ? e.to : e.from;
        const dir = e.from === n.key ? "->" : "<-";
        const t = obs.get(other);
        // An edge resting only on retracted findings is weak evidence and must
        // not read the same as a live one.
        const src = e.findings.map(id => byId.get(id)).filter(Boolean);
        const stale = src.length && src.every(f => f.superseded);
        const who = src.map(f => `[${f.author} ${f.date}](${L(f.rel)})`).join(", ");
        return `- \`${e.type}\` ${dir} [${other}](${L(obsPath(t))}) — asserted by ${who}` +
               (stale ? " **(superseded finding only)**" : "");
      }).join("\n")
    : "_none asserted_";

  const coLines = n.cooccur.length
    ? n.cooccur
        .sort((a, b) => b.findings.length - a.findings.length)
        .map(e => {
          const other = e.from === n.key ? e.to : e.from;
          const t = obs.get(other);
          return `| [${other}](${L(obsPath(t))}) | ${e.findings.length} |`;
        }).join("\n")
    : null;

  emit(self, `---
observable: ${n.key}
type: ${n.type}
value: ${n.value}
first_seen: ${n.first_seen}
last_seen: ${n.last_seen}
finding_count: ${n.findings.length}
active_count: ${n.active}
consensus: ${n.consensus}
disputed: ${n.disputed}
confidence_agg: ${n.confidence_agg ?? "null"}
cases: [${[...n.cases].sort().join(", ")}]
generated: ${STAMP}
---
${banner}

# \`${n.key}\`
${n.disputed ? `
> **DISPUTED** — active findings do not agree. Consensus \`${n.consensus}\` is the
> majority call, not a settled fact. Read both sides before acting.
` : ""}
**Consensus:** \`${n.consensus}\` · confidence ${n.confidence_agg ?? "n/a"} · ${n.active} active of ${n.findings.length} finding(s) · seen ${n.first_seen} to ${n.last_seen}

## Findings

| Finding | Author | Agent | Verdict | Conf | Date | Sources | State |
|---|---|---|---|---|---|---|---|
${rows}

## Typed relations

${relLines}
${coLines ? `
## Co-occurring observables

Named by the same finding. This is the pivot surface.

| Observable | Shared findings |
|---|---|
${coLines}
` : ""}
## Cases

${[...n.cases].sort().map(c => `- [${c}](${L(casePath(c))})`).join("\n")}
`);
}

// --- case files
for (const c of [...cases.values()].sort((a, b) => a.id.localeCompare(b.id))) {
  const self = casePath(c.id);
  const L = p => link(self, p);
  const fs = [...c.findings].sort((a, b) => a.created.localeCompare(b.created));
  const tlpMax = fs.map(f => f.tlp).sort((a, b) => (TLP_RANK[b] ?? 0) - (TLP_RANK[a] ?? 0))[0];

  const byType = new Map();
  for (const o of [...c.observables].sort()) {
    const t = obs.get(o);
    if (!byType.has(t.type)) byType.set(t.type, []);
    byType.get(t.type).push(t);
  }

  emit(self, `---
case: ${c.id}
finding_count: ${fs.length}
first_activity: ${fs[0].date}
last_activity: ${fs.at(-1).date}
analysts: [${[...new Set(fs.map(f => f.author))].sort().join(", ")}]
observable_count: ${c.observables.size}
linked_cases: [${[...c.linked.keys()].sort().join(", ")}]
tlp_max: ${tlpMax}
generated: ${STAMP}
---
${banner}

# ${c.id}

${fs.length} finding(s) · ${[...new Set(fs.map(f => f.author))].sort().join(", ")} · ${fs[0].date} to ${fs.at(-1).date} · TLP:${tlpMax.toUpperCase()}

## Timeline

| Date | Author | Agent / model | Verdict | Claim |
|---|---|---|---|---|
${fs.map(f => `| ${f.date} | ${f.author} | ${f.agent} / ${f.model} | \`${f.verdict}\`${f.superseded ? " _(superseded)_" : ""} | [${f.claim.slice(0, 96)}${f.claim.length > 96 ? "…" : ""}](${L(f.rel)}) |`).join("\n")}

## Observables

${[...byType.entries()].sort().map(([t, list]) =>
  `**${t}**\n${list.map(n => `- [${n.value}](${L(obsPath(n))})${n.disputed ? " — **disputed**" : ""} · \`${n.consensus}\``).join("\n")}`
).join("\n\n")}

## Linked cases

${c.linked.size
  ? [...c.linked.entries()].sort().map(([other, shared]) =>
      `- [${other}](${L(casePath(other))}) — shares ${shared.length} observable(s):\n${shared.sort().map(o => `  - [\`${o}\`](${L(obsPath(obs.get(o)))})`).join("\n")}`
    ).join("\n")
  : "_no shared observables with any other case_"}
`);
}

// --- grep indexes
const obsSorted = [...obs.values()].sort((a, b) =>
  a.type.localeCompare(b.type) || a.value.localeCompare(b.value));

emit("_index/observables.md", `---
kind: index
observable_count: ${obs.size}
disputed_count: ${obsSorted.filter(n => n.disputed).length}
generated: ${STAMP}
---
${banner}

# Observable index

Grep target. One line per observable — the line carries everything needed to
decide whether to open the node file.

${obsSorted.map(n =>
  `- \`${n.key}\` — \`${n.consensus}\`${n.disputed ? " **DISPUTED**" : ""} · ${n.findings.length} finding(s) · ${[...n.cases].sort().join(", ")} · seen ${n.first_seen}..${n.last_seen} → [node](${link("_index/x", obsPath(n))})`
).join("\n")}
`);

emit("_index/cases.md", `---
kind: index
case_count: ${cases.size}
generated: ${STAMP}
---
${banner}

# Case index

${[...cases.values()].sort((a, b) => a.id.localeCompare(b.id)).map(c =>
  `- \`${c.id}\` — ${c.findings.length} finding(s) · ${c.observables.size} observable(s) · ${[...new Set(c.findings.map(f => f.author))].sort().join(", ")} · ${[...c.findings].sort((a,b)=>a.created.localeCompare(b.created))[0].date}..${[...c.findings].sort((a,b)=>a.created.localeCompare(b.created)).at(-1).date}${c.linked.size ? ` · linked: ${[...c.linked.keys()].sort().join(", ")}` : ""} → [case](${link("_index/x", casePath(c.id))})`
).join("\n")}
`);

const recent = [...findings].sort((a, b) => b.created.localeCompare(a.created)).slice(0, 20);
emit("_index/recent.md", `---
kind: index
showing: ${recent.length}
of: ${findings.length}
generated: ${STAMP}
---
${banner}

# Recent findings

${recent.length} most recent of ${findings.length}.

| Date | Author | Agent | Case | Verdict | Claim |
|---|---|---|---|---|---|
${recent.map(f => `| ${f.date} | ${f.author} | ${f.agent} | ${f.case} | \`${f.verdict}\`${f.superseded ? " _(sup.)_" : ""} | [${f.claim.slice(0, 80)}${f.claim.length > 80 ? "…" : ""}](${link("_index/x", f.rel)}) |`).join("\n")}
`);

// --- graph
const graph = {
  generated: STAMP,
  findings: findings.map(f => ({
    id: f.id, case: f.case, author: f.author, agent: f.agent, model: f.model,
    created: f.created, date: f.date, tlp: f.tlp, verdict: f.verdict,
    confidence: f.confidence, claim: f.claim, gaps: f.gaps || [],
    observables: f.observables || [],
    superseded_by: f.superseded, supersedes: f.supersedes || null,
    tags: f.tags || [], file: f.rel,
  })),
  pending: pendingFindings,
  stats: {
    findings: findings.length,
    pending: pendingFindings.length,
    observables: obs.size,
    cases: cases.size,
    typed_edges: typedEdges.size,
    cooccurrence_edges: coEdges.size,
    disputed: obsSorted.filter(n => n.disputed).length,
  },
  nodes: [
    ...obsSorted.map(n => ({
      id: n.key, kind: "observable", otype: n.type, label: n.value,
      consensus: n.consensus, disputed: n.disputed,
      // Carried into the graph, not only into the node file: the dashboard
      // prints it beside the consensus, and a rollup shown without the
      // confidence that qualifies it reads stronger than it is.
      confidence_agg: n.confidence_agg ?? null,
      findings: n.findings.length, first_seen: n.first_seen, last_seen: n.last_seen,
      // cases is what makes cross-case linkage computable by any consumer
      // without re-deriving it from the case edges.
      cases: [...n.cases].sort(),
      file: obsPath(n),
    })),
    ...[...cases.values()].sort((a, b) => a.id.localeCompare(b.id)).map(c => ({
      id: `case:${c.id}`, kind: "case", label: c.id,
      findings: c.findings.length, observables: c.observables.size,
      file: casePath(c.id),
    })),
  ],
  edges: [
    ...[...typedEdges.values()].map(e => ({
      source: e.from, target: e.to, kind: "typed", type: e.type, findings: e.findings,
    })),
    ...[...coEdges.values()].map(e => ({
      source: e.from, target: e.to, kind: "cooccurrence", type: "co-occurs",
      weight: e.findings.length, findings: e.findings,
    })),
    ...[...cases.values()].flatMap(c => [...c.observables].map(o => ({
      source: `case:${c.id}`, target: o, kind: "case", type: "touches",
    }))),
  ],
};
emit("graph/graph.json", JSON.stringify(graph, null, 2) + "\n");

// ---------------------------------------------------------------- report

if (!DRY) flush();

if (!QUIET) {
  for (const w of written.sort()) console.log(`  ${DRY ? "would write" : "wrote"}  ${w}`);
  console.log("");
}

const disputed = obsSorted.filter(n => n.disputed);
console.log(`${findings.length} findings · ${obs.size} observables · ${cases.size} cases`);
console.log(`edges: ${typedEdges.size} typed · ${coEdges.size} co-occurrence`);
console.log(`superseded: ${findings.filter(f => f.superseded).length} · disputed observables: ${disputed.length}`);
for (const n of disputed) {
  const verdicts = [...new Set(n.findings.filter(f => !f.superseded).map(f => f.verdict))];
  console.log(`  ! ${n.key} — ${verdicts.join(" vs ")} -> consensus ${n.consensus}`);
}
const multi = [...cases.values()].filter(c => c.linked.size);
if (multi.length) {
  console.log(`cross-case links:`);
  for (const c of multi) {
    for (const [other, shared] of c.linked) {
      if (c.id < other) console.log(`  * ${c.id} <-> ${other} via ${shared.join(", ")}`);
    }
  }
}
if (DRY) console.log("\n(dry run — nothing written)");
