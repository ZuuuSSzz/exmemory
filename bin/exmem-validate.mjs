#!/usr/bin/env node
/**
 * exmem-validate — enforce SCHEMA.md against finding files.
 *
 * Zero dependencies. Node 18+.
 *
 *   node bin/exmem-validate.mjs                  validate findings/ and _pending/
 *   node bin/exmem-validate.mjs <path...>        validate specific files or dirs
 *   node bin/exmem-validate.mjs --gate <file>    print the policy-gate decision only
 *   node bin/exmem-validate.mjs --quiet          errors only
 *   node bin/exmem-validate.mjs --as-input <f>   candidate not yet in the store
 *   node bin/exmem-validate.mjs --root <p>       validate a store elsewhere
 *
 * Exit 0 = every file passed. Exit 1 = at least one FAIL.
 * WARN never fails the run; it is the lazy-burndown tier.
 */

import { readdirSync, statSync, existsSync } from "node:fs";
import { join, basename, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadFinding, splitObservable } from "./lib/finding.mjs";
import { gateDecision } from "./lib/gate.mjs";

// See exmem-index.mjs — same reasoning for --root.
const rootFlag = (() => {
  const i = process.argv.indexOf("--root");
  return i === -1 ? null : process.argv[i + 1];
})();
const ROOT = rootFlag || join(fileURLToPath(new URL(".", import.meta.url)), "..");

// ---------------------------------------------------------------- schema

const ENUMS = {
  agent: ["claude-code", "antigravity", "cursor", "copilot", "codex", "zed", "manual"],
  tlp: ["clear", "green", "amber", "amber-strict", "red"],
  verdict: ["malicious", "suspicious", "benign", "unknown", "informational"],
  confidence: ["high", "medium", "low"],
  tool: ["shodan", "virustotal", "abuseipdb", "urlscan", "whois", "crtsh",
         "passivedns", "misp", "opencti", "siem", "sandbox", "manual", "osint"],
  relation: ["resolves-to", "communicates-with", "hosts", "indicates", "uses",
             "attributed-to", "targets", "downloads", "drops", "same-as", "related-to"],
};

const REQUIRED_FIELDS = ["id", "case", "author", "agent", "model", "created",
                         "tlp", "verdict", "confidence", "observables", "sources"];

const BODY_SECTIONS = ["Claim", "Evidence", "Assessment", "Pre-empt"];

// observable type -> value validator
const OBSERVABLE_TYPES = {
  ipv4: v => /^(\d{1,3}\.){3}\d{1,3}$/.test(v) &&
             v.split(".").every(o => +o <= 255 && String(+o) === o),
  ipv6: v => /^[0-9a-f:]+$/.test(v),
  cidr: v => /^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/.test(v),
  domain: v => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(v),
  url: v => /^https?:\/\/.+/.test(v),
  email: v => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v),
  md5: v => /^[0-9a-f]{32}$/.test(v),
  sha1: v => /^[0-9a-f]{40}$/.test(v),
  sha256: v => /^[0-9a-f]{64}$/.test(v),
  ssdeep: v => v.length > 0,
  asn: v => /^\d+$/.test(v),
  jarm: v => /^[0-9a-f]{62}$/.test(v),
  ja3: v => /^[0-9a-f]{32}$/.test(v),
  ja4: v => v.length > 0,
  "cert-sha1": v => /^[0-9a-f]{40}$/.test(v),
  cve: v => /^CVE-\d{4}-\d{4,}$/.test(v),
  // MITRE ATT&CK tactic (TA0001), technique (T1190) or sub-technique (T1566.001).
  // A technique ID is an observable in the same sense an IP is: a canonical
  // identifier that recurs across cases, so it pivots with the existing engine.
  attack: v => /^(TA\d{4}|T\d{4}(\.\d{3})?)$/.test(v),
  cwe: v => /^CWE-\d+$/.test(v),
  mutex: v => v.length > 0,
  regkey: v => v.length > 0,
  filename: v => v.length > 0,
  useragent: v => v.length > 0,
  wallet: v => v.length > 0,
};

// substrings that mean somebody forgot to refang
const DEFANG_MARKERS = ["[.]", "(.)", "{.}", "[:]", "[@]", "(at)", "hxxp", "[//]"];

// ---------------------------------------------------------------- checks

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

function validate(file) {
  const issues = [];
  const fail = msg => issues.push({ sev: "FAIL", msg });
  const warn = msg => issues.push({ sev: "WARN", msg });

  const loaded = loadFinding(file);
  if (loaded.error) {
    fail(loaded.error);
    return { issues, gate: null };
  }
  const { data, sections } = loaded;

  // --- required fields
  for (const f of REQUIRED_FIELDS) {
    if (data[f] === undefined || data[f] === null ||
        (Array.isArray(data[f]) && data[f].length === 0)) {
      fail(`missing required field: ${f}`);
    }
  }

  // --- id must equal filename
  //
  // AS_INPUT skips the path-derived checks. `exmem push` hands us a temp file
  // whose name it is about to assign from `id`, so filename and directory are
  // not yet meaningful. Everything else — including the id FORMAT — still
  // applies, and push re-validates at rest once the file has landed.
  const stem = basename(file, ".md");
  if (!AS_INPUT && data.id !== stem) fail(`id "${data.id}" does not match filename "${stem}"`);

  const idm = /^f-(\d{8})-(\d{6})-([a-z0-9-]+)-([0-9a-f]{8})$/.exec(AS_INPUT ? String(data.id ?? "") : stem);
  if (!idm) {
    fail(`${AS_INPUT ? "id" : "filename"} does not match f-<YYYYMMDD>-<HHMMSS>-<author>-<hash8>`);
  } else {
    const [, dpart, tpart, author] = idm;
    if (data.author && data.author !== author) {
      fail(`author "${data.author}" does not match filename author "${author}"`);
    }
    // created must agree with the id timestamp
    if (typeof data.created === "string" && ISO.test(data.created)) {
      const fromId = `${dpart.slice(0,4)}-${dpart.slice(4,6)}-${dpart.slice(6,8)}` +
                     `T${tpart.slice(0,2)}:${tpart.slice(2,4)}:${tpart.slice(4,6)}Z`;
      if (fromId !== data.created) {
        fail(`created "${data.created}" does not match id timestamp "${fromId}"`);
      }
    }
    // path date must agree (findings/ only; _pending/ is flat)
    const rel = relative(ROOT, file).split(sep);
    if (!AS_INPUT && rel[0] === "findings") {
      const want = [dpart.slice(0,4), dpart.slice(4,6), dpart.slice(6,8)].join("/");
      const got = rel.slice(1, 4).join("/");
      if (want !== got) fail(`path date "${got}" does not match id date "${want}"`);
    }
  }

  // --- scalars
  if (typeof data.created === "string" && !ISO.test(data.created)) {
    fail(`created "${data.created}" is not ISO 8601 UTC (YYYY-MM-DDTHH:MM:SSZ)`);
  }
  if (data.case && !/^([A-Z]+-\d{4}-\d+|ad-hoc)$/.test(data.case)) {
    fail(`case "${data.case}" does not match <PREFIX>-<YYYY>-<N> or "ad-hoc"`);
  }
  for (const k of ["agent", "tlp", "verdict", "confidence"]) {
    if (data[k] && !ENUMS[k].includes(data[k])) {
      fail(`${k} "${data[k]}" not in {${ENUMS[k].join(", ")}}`);
    }
  }
  if (data.agent === "manual" && data.model !== "n/a") {
    warn(`agent is "manual" but model is "${data.model}" (expected "n/a")`);
  }
  if (data.agent && data.agent !== "manual" && data.model === "n/a") {
    fail(`agent "${data.agent}" requires a real model, not "n/a"`);
  }

  // --- observables
  const seen = new Set();
  for (const o of data.observables || []) {
    if (typeof o !== "string") { fail(`observable is not a string: ${JSON.stringify(o)}`); continue; }
    for (const d of DEFANG_MARKERS) {
      if (o.includes(d)) fail(`observable "${o}" is defanged ("${d}") — refang before storing`);
    }
    const parts = splitObservable(o);
    if (!parts) { fail(`observable "${o}" is missing a <type>: prefix`); continue; }
    const { type, value } = parts;
    if (!OBSERVABLE_TYPES[type]) { fail(`unknown observable type "${type}" in "${o}"`); continue; }
    if (!OBSERVABLE_TYPES[type](value)) fail(`observable "${o}" fails ${type} format/normalization`);
    if (seen.has(o)) warn(`duplicate observable "${o}"`);
    seen.add(o);
  }

  // --- sources
  const sources = data.sources || [];
  for (const [n, s] of sources.entries()) {
    if (typeof s !== "object" || s === null) { fail(`sources[${n}] is not an object`); continue; }
    if (!s.tool) fail(`sources[${n}] missing "tool"`);
    else if (!ENUMS.tool.includes(s.tool)) fail(`sources[${n}].tool "${s.tool}" not in the allowed list`);
    if (!s.retrieved) {
      fail(`sources[${n}] missing "retrieved" — a finding that cannot be re-checked is worthless`);
    } else if (!ISO.test(String(s.retrieved))) {
      fail(`sources[${n}].retrieved "${s.retrieved}" is not ISO 8601 UTC`);
    } else if (ISO.test(String(data.created)) && s.retrieved > data.created) {
      fail(`sources[${n}].retrieved is after created — evidence cannot postdate the finding`);
    }
  }

  // --- relations
  for (const [n, r] of (data.relations || []).entries()) {
    if (typeof r !== "object" || r === null) { fail(`relations[${n}] is not an object`); continue; }
    if (!ENUMS.relation.includes(r.type)) fail(`relations[${n}].type "${r.type}" not in the allowed list`);
    for (const end of ["from", "to"]) {
      const v = r[end];
      if (!v) { fail(`relations[${n}] missing "${end}"`); continue; }
      const parts = splitObservable(v);
      if (!parts || !OBSERVABLE_TYPES[parts.type]) {
        fail(`relations[${n}].${end} "${v}" is not a valid observable reference`);
      }
    }
  }
  const rels = data.relations || [];
  const generic = rels.filter(r => r?.type === "related-to").length;
  if (rels.length >= 5 && generic / rels.length > 0.5) {
    warn(`${generic}/${rels.length} relations are "related-to" — ontology may be too loose`);
  }

  // --- body sections
  const heads = Object.keys(sections);
  for (const s of BODY_SECTIONS) {
    if (!(s in sections)) { fail(`missing required body section: ## ${s}`); continue; }
    if (!sections[s]) fail(`body section "## ${s}" is empty`);
  }
  if (heads.length && heads.filter(h => BODY_SECTIONS.includes(h)).join("|") !== BODY_SECTIONS.join("|")) {
    warn(`body sections out of order or interleaved (expected ${BODY_SECTIONS.join(" -> ")})`);
  }

  // Pre-empt is the anti-overclaim mechanism; a stub defeats it.
  const pre = sections["Pre-empt"];
  if (pre !== undefined && pre) {
    if (/^(none|n\/a|nil|-)\b/i.test(pre) || pre.length < 40) {
      warn(`"## Pre-empt" looks like a stub — state what was NOT checked, or it teaches the next analyst nothing`);
    }
  }

  // Schema validity is a precondition for the gate — an invalid finding never
  // reaches a policy decision, so do not report one.
  const invalid = issues.some(i => i.sev === "FAIL");
  return { issues, gate: invalid ? null : gateDecision(data) };
}

// ---------------------------------------------------------------- runner

function walk(p) {
  if (!existsSync(p)) return [];
  if (statSync(p).isFile()) return p.endsWith(".md") ? [p] : [];
  return readdirSync(p).flatMap(e => walk(join(p, e)));
}

const argv = process.argv.slice(2);
const quiet = argv.includes("--quiet");
// Validate a candidate not yet placed in the store (see the id check above).
const AS_INPUT = argv.includes("--as-input");
const gateOnly = argv.includes("--gate");
const targets = argv.filter((a, i) => !a.startsWith("--") && argv[i - 1] !== "--root");

const files = (targets.length ? targets : [join(ROOT, "findings"), join(ROOT, "_pending")])
  .flatMap(walk).sort();

if (!files.length) {
  console.error("no finding files found");
  process.exit(1);
}

let fails = 0, warns = 0;
const gates = { push: 0, stage: 0, reject: 0 };

for (const f of files) {
  const rel = relative(ROOT, f);
  const { issues, gate } = validate(f);
  const nFail = issues.filter(i => i.sev === "FAIL").length;
  const nWarn = issues.length - nFail;
  fails += nFail;
  warns += nWarn;
  if (gate) gates[gate.decision]++;

  if (gateOnly) {
    console.log(`${(gate ? gate.decision.toUpperCase() : "INVALID").padEnd(7)} ${rel}` +
                (gate?.reason ? `\n        ${gate.rule} — ${gate.reason}` : ""));
    continue;
  }

  if (!issues.length) {
    if (!quiet) console.log(`  ok   ${rel}${gate?.decision !== "push" ? `  [gate: ${gate.decision}]` : ""}`);
    continue;
  }
  console.log(`${nFail ? "FAIL" : "warn"}   ${rel}`);
  for (const i of issues) console.log(`         ${i.sev === "FAIL" ? "x" : "!"} ${i.msg}`);
}

if (gateOnly) process.exit(0);

console.log(`\n${files.length} finding(s)  ·  ${fails} fail  ·  ${warns} warn`);
console.log(`gate: ${gates.push} push · ${gates.stage} stage · ${gates.reject} reject`);
process.exit(fails ? 1 : 0);
