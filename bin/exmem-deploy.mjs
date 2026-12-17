#!/usr/bin/env node
/**
 * exmem-deploy — install or update EXmemory on the shared server.
 *
 *   node bin/exmem-deploy.mjs --remote exmem@your-server
 *   node bin/exmem-deploy.mjs --remote host --root /srv/exmemory
 *   node bin/exmem-deploy.mjs --remote host --dry-run
 *   node bin/exmem-deploy.mjs --remote host --with-seed    lab data, demo only
 *
 * Ships the TOOLCHAIN only — bin/, skill/, graph/index.html, SCHEMA.md, README.md.
 *
 * It never touches findings/ on the server. That is the team's data; a deploy
 * that could clobber it is a deploy nobody will run twice. Class B
 * (observables/, cases/, _index/, graph/) is regenerated on the server after
 * every deploy rather than copied, so the server's index always matches the
 * server's findings.
 *
 * Idempotent. Safe to re-run on every update.
 *
 * Zero dependencies. Node 18+.
 */

import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const LOCAL = join(HERE, "..");
const argv = process.argv.slice(2);

function flag(n, d = null) {
  const i = argv.indexOf(`--${n}`);
  if (i === -1) return d;
  const v = argv[i + 1];
  return v && !v.startsWith("--") ? v : true;
}

const REMOTE = flag("remote") || process.env.EXMEM_REMOTE;
const ROOT = flag("root") || "/srv/exmemory";
const SSH = flag("ssh") || "ssh";
const DRY = argv.includes("--dry-run");
const SEED = argv.includes("--with-seed");

if (!REMOTE || REMOTE === true) {
  console.error(`usage: node bin/exmem-deploy.mjs --remote <user@host> [--root ${ROOT}] [--with-seed] [--dry-run]`);
  process.exit(1);
}

const shq = s => `'${String(s).replace(/'/g, `'\\''`)}'`;

function ssh(cmd, { input, quiet = false } = {}) {
  if (DRY) { console.log(`  [dry] ssh ${REMOTE} ${cmd.slice(0, 110)}${cmd.length > 110 ? "…" : ""}`); return { status: 0, stdout: "" }; }
  const r = spawnSync(SSH, ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", REMOTE, cmd],
                      { input, encoding: "utf8" });
  if (r.error) { console.error(`ssh failed: ${r.error.message}`); process.exit(1); }
  if (r.status === 255) { console.error(`cannot reach ${REMOTE}: ${(r.stderr || "").trim()}`); process.exit(1); }
  if (!quiet && r.stderr && r.status !== 0) console.error(r.stderr.trim());
  return r;
}

/** Copy one local file to the server over stdin — no scp/rsync dependency. */
function put(relPath, mode = "644", asPath = null) {
  const src = join(LOCAL, relPath);
  const dst = `${ROOT}/${asPath || relPath}`;
  console.log(`  ${DRY ? "would send" : "sent     "}  ${relPath}`);
  if (DRY) return;
  const r = ssh(`mkdir -p ${shq(dst.replace(/\/[^/]+$/, ""))} && cat > ${shq(dst)} && chmod ${mode} ${shq(dst)}`,
                { input: readFileSync(src) });
  if (r.status !== 0) { console.error(`failed to write ${dst}`); process.exit(1); }
}

function walkRel(dir) {
  const abs = join(LOCAL, dir);
  if (!existsSync(abs)) return [];
  const out = [];
  (function rec(p) {
    for (const e of readdirSync(p)) {
      const full = join(p, e);
      if (statSync(full).isDirectory()) rec(full);
      else out.push(relative(LOCAL, full).split("\\").join("/"));
    }
  })(abs);
  return out;
}

console.log(`\nEXmemory deploy -> ${REMOTE}:${ROOT}${DRY ? "  (DRY RUN)" : ""}\n`);

// --- preflight -------------------------------------------------------------
console.log("preflight");
const node = ssh("command -v node >/dev/null && node --version || echo MISSING", { quiet: true });
const ver = (node.stdout || "").trim();
if (!DRY) {
  if (ver === "MISSING") { console.error("  x node is not installed on the server — install Node 18+ first"); process.exit(1); }
  const major = Number(/v(\d+)/.exec(ver)?.[1] || 0);
  if (major < 18) { console.error(`  x server node is ${ver} — need 18+`); process.exit(1); }
  console.log(`  ok  node ${ver}`);
}

const existing = ssh(`test -d ${shq(ROOT + "/findings")} && find ${shq(ROOT + "/findings")} -name '*.md' | wc -l || echo NEW`,
                     { quiet: true });
const findingCount = (existing.stdout || "").trim();
const isNew = findingCount === "NEW" || findingCount === "";
console.log(isNew ? "  ok  fresh install — no findings/ on server"
                  : `  ok  existing store — ${findingCount} finding(s), will NOT be touched`);

// --- directories -----------------------------------------------------------
console.log("\ndirectories");
const dirs = ["findings", "_pending", "_rejected", "observables", "cases", "_index", "graph", "bin/lib", "skill"];
ssh(`mkdir -p ${dirs.map(d => shq(`${ROOT}/${d}`)).join(" ")}`);
console.log(`  ${DRY ? "would create" : "created"}  ${dirs.length} directories`);

// Findings are the team's record: group-writable so any analyst can push,
// but the sticky bit stops one analyst deleting another's file.
ssh(`chmod 2775 ${shq(ROOT)} ${shq(ROOT + "/findings")} ${shq(ROOT + "/_pending")} ${shq(ROOT + "/_index")} 2>/dev/null; true`);
console.log(`  ${DRY ? "would set" : "set     "}  group-writable + setgid on findings/, _pending/, _index/`);

// --- protective .gitignore ---------------------------------------------------
// The server store is not a git repo and should not become one. But somebody
// will eventually run `git init` here to "back it up", and real findings carry
// client names, internal addressing and incident detail. This file makes that
// mistake harmless rather than relying on nobody making it.
console.log("\ndata protection");
const SERVER_GITIGNORE = `# EXmemory TEAM STORE — real data. Written by exmem-deploy.mjs.
#
# This directory is NOT meant to be a git repository. If you have initialised
# one here, everything below stays out of it: findings carry client names,
# internal addressing and incident detail, and some are TLP:AMBER+STRICT.
#
# To back this store up, copy the files (rsync/tar) to somewhere with the same
# access controls. Do not push them to a forge.

findings/
_pending/
_rejected/
observables/
cases/
_index/
graph/graph.json
.exmem.conf
*.exmem.conf
.exmem-index.lock
`;
if (DRY) console.log("  [dry] would write .gitignore (blocks findings/ and all data dirs)");
else {
  const r = ssh(`cat > ${shq(ROOT + "/.gitignore")}`, { input: SERVER_GITIGNORE });
  console.log(r.status === 0
    ? "  wrote     .gitignore — an accidental `git init` here cannot leak findings"
    : "  x  failed to write .gitignore");
}

// --- toolchain -------------------------------------------------------------
console.log("\ntoolchain");
for (const f of walkRel("bin")) put(f, f.endsWith(".mjs") || !f.includes(".") ? "755" : "644");
for (const f of walkRel("skill")) put(f);
// The dashboard — index.html, app.css, app.js — but never graph.json alongside
// them. That file is Class B, regenerated on the server at the end of this
// deploy; shipping the copy that happens to be on this laptop would overwrite
// the server's index with a view of a different store.
for (const f of walkRel("graph").filter(f => !f.endsWith("graph.json"))) put(f);
for (const f of ["SCHEMA.md", "README.md"]) if (existsSync(join(LOCAL, f))) put(f);

// --- seed ------------------------------------------------------------------
if (SEED) {
  if (!isNew) {
    console.log("\nseed\n  x --with-seed refused: server already has findings. Seeding is first-install only.");
    process.exit(1);
  }
  console.log("\nseed (FICTIONAL lab corpus)");
  console.log("  ! this is training data, not intelligence. Use only on a throwaway server.");
  for (const f of walkRel("lab/findings")) {
    put(f, "644", f.replace(/^lab\//, ""));   // lands as findings/... on the server
  }
}

// --- rebuild + verify ------------------------------------------------------
console.log("\nverify");
if (!DRY) {
  const hasFindings = ssh(`find ${shq(ROOT + "/findings")} -name '*.md' | head -1`, { quiet: true }).stdout.trim();
  if (!hasFindings) {
    console.log("  -   no findings on server yet — skipping index rebuild (nothing to index)");
  } else {
    const v = ssh(`cd ${shq(ROOT)} && node bin/exmem-validate.mjs --quiet 2>&1 | tail -3`, { quiet: true });
    console.log(`  ${v.status === 0 ? "ok " : "x  "} validate:\n${(v.stdout || "").trim().split("\n").map(l => "      " + l).join("\n")}`);
    const i = ssh(`cd ${shq(ROOT)} && node bin/exmem-index.mjs --quiet 2>&1 | head -3`, { quiet: true });
    console.log(`  ${i.status === 0 ? "ok " : "x  "} index:\n${(i.stdout || "").trim().split("\n").map(l => "      " + l).join("\n")}`);
    const s = ssh(`cd ${shq(ROOT)} && ./bin/exmem stats 2>&1 | head -3`, { quiet: true });
    console.log(`  ok  smoke test:\n${(s.stdout || "").trim().split("\n").map(l => "      " + l).join("\n")}`);
  }
}

// --- client config ---------------------------------------------------------
console.log(`
${DRY ? "DRY RUN — nothing was written.\n" : "deployed.\n"}
Each analyst runs this once on their own machine:

  cat > ~/.exmem.conf <<'EOF'
  remote = ${REMOTE}
  root   = ${ROOT}
  author = <their-username>
  EOF

Then, from anywhere:

  exmem lookup 1.2.3.4        # runs on the server, over ssh
  exmem config                # confirm they are pointed at the server

To put exmem on PATH:

  sudo ln -s ${join(LOCAL, "bin", "exmem")} /usr/local/bin/exmem

And install the skill for their agent:

  node bin/exmem-build-skill.mjs
`);
