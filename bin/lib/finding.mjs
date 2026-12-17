/**
 * Shared finding parser. ONE parser for the whole toolchain.
 *
 * The validator and the indexer must agree byte-for-byte on what a finding
 * says. Two parsers drifting apart is a silent-corruption bug: the validator
 * passes a file the indexer then misreads. So there is exactly one.
 *
 * Handles the subset of YAML that SCHEMA.md permits:
 *   key: scalar
 *   key: [a, b]
 *   key:
 *     - scalar
 *     - {k: v, k2: "v, with comma"}
 */

import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

/** Split a flow-style list on top-level commas (respects quotes + brackets). */
export function splitTopLevel(s) {
  const out = [];
  let buf = "", depth = 0, quote = null;
  for (const ch of s) {
    if (quote) {
      if (ch === quote) quote = null;
      buf += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch; buf += ch;
    } else if (ch === "[" || ch === "{") {
      depth++; buf += ch;
    } else if (ch === "]" || ch === "}") {
      depth--; buf += ch;
    } else if (ch === "," && depth === 0) {
      out.push(buf.trim()); buf = "";
    } else buf += ch;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

export function unquote(v) {
  v = v.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1);
  }
  return v;
}

export function scalar(v) {
  v = unquote(v);
  if (v === "null" || v === "~" || v === "") return null;
  if (v === "true") return true;
  if (v === "false") return false;
  return v;
}

/** Parse `{k: v, k2: "v, with comma"}` into an object. */
export function parseInlineObject(s) {
  const inner = s.trim().replace(/^\{/, "").replace(/\}$/, "");
  const obj = {};
  for (const pair of splitTopLevel(inner)) {
    const i = pair.indexOf(":");
    if (i === -1) continue;
    obj[pair.slice(0, i).trim()] = scalar(pair.slice(i + 1));
  }
  return obj;
}

export function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { error: "no frontmatter block found" };

  const data = {};
  let key = null;

  for (const raw of m[1].split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith("#")) continue;

    const item = raw.match(/^\s+-\s+(.*)$/);
    if (item && key) {
      const val = item[1].trim();
      data[key].push(val.startsWith("{") ? parseInlineObject(val) : scalar(val));
      continue;
    }

    const kv = raw.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!kv) continue;
    const [, k, rest] = kv;
    key = k;

    if (rest === "") {
      data[k] = [];
    } else if (rest.startsWith("[")) {
      const inner = rest.trim().replace(/^\[/, "").replace(/\]$/, "");
      data[k] = inner.trim() ? splitTopLevel(inner).map(scalar) : [];
      key = null;
    } else {
      data[k] = scalar(rest);
      key = null;
    }
  }
  return { data, body: text.slice(m[0].length) };
}

/** Split a body into { "Heading": "text", ... } on `## ` markers. */
export function splitSections(body) {
  const marks = [];
  const re = /^##\s+(.+?)\s*$/gm;
  let m;
  while ((m = re.exec(body)) !== null) {
    marks.push({ name: m[1], end: re.lastIndex, start: m.index });
  }
  const out = {};
  for (let i = 0; i < marks.length; i++) {
    const stop = i + 1 < marks.length ? marks[i + 1].start : body.length;
    out[marks[i].name] = body.slice(marks[i].end, stop).trim();
  }
  return out;
}

export function loadFinding(file) {
  const text = readFileSync(file, "utf8");
  const parsed = parseFrontmatter(text);
  if (parsed.error) return { file, error: parsed.error };
  return {
    file,
    data: parsed.data,
    body: parsed.body,
    sections: splitSections(parsed.body),
  };
}

/**
 * Harvest the "what I did not check" statements out of a `## Pre-empt` section.
 *
 * Lives here rather than in a caller because three consumers need it — the CLI's
 * lookup, the CLI's ask, and the indexer feeding the dashboard — and a gap the
 * terminal reports but the dashboard does not is the same silent-drift bug two
 * parsers would be.
 *
 * The section is prose, wrapped at ~80 columns, so one statement routinely spans
 * several lines. Reflow first, then split on the NOT/BELUM markers. Case is
 * significant: `NOT` is the marker, `not` is an ordinary word, and "does not
 * prove historical membership" must not start a new gap.
 */
export function harvestGaps(section) {
  const flat = String(section || "").replace(/\s+/g, " ").trim();
  if (!flat || /^(none|n\/a|nil|-)\b/i.test(flat)) return [];
  return flat
    .split(/(?=\b(?:NOT|BELUM)\b)/)
    .map(s => s.trim())
    .filter(s => /^(?:NOT|BELUM)\b/.test(s) && s.length > 12);
}

/** Split `<type>:<value>` — the first colon only, so URLs and IPv6 survive. */
export function splitObservable(o) {
  const i = String(o).indexOf(":");
  if (i === -1) return null;
  return { type: o.slice(0, i), value: o.slice(i + 1) };
}

/**
 * Filesystem-safe name for an observable value.
 * Readable when it can be; hash-suffixed when the mapping would be lossy,
 * so two different values can never collide onto one file.
 */
export function slugify(value) {
  const safe = String(value).replace(/[^A-Za-z0-9._-]/g, "_");
  if (safe === value && safe.length <= 80) return safe;
  const h = createHash("sha1").update(String(value)).digest("hex").slice(0, 8);
  return `${safe.slice(0, 60)}-${h}`;
}
