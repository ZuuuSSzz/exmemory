# EXmemory

Shared working memory for CTI / OSINT / IR findings, readable and writable by any
coding agent.

**Status: Phase 3.** Schema locked, corpus in place, validator enforcing, indexer
building the graph, `exmem` CLI with question retrieval, two skills installed for
Claude Code and Cursor from canonical sources, static dashboard, SSH transport
and deploy script. Server deployment pending.

---

## What is here

**This repo is the toolchain, not a store.** Two stores exist, neither at the
repository root:

| Store | Where | Contents |
|---|---|---|
| **Team** | `/srv/exmemory` on the server | Real findings. Never in git |
| **Lab** | `lab/` in this repo | 8 fictional findings for training |

```
lab/findings/<Y>/<M>/<D>/*.md   Class A — immutable, agent-written
lab/_pending/                   1 finding the policy gate staged
graph/index.html                the dashboard (source, not generated)
```

Class B — `observables/` `cases/` `_index/` `graph.json` — is derived and
**not tracked**. Build the lab index once after cloning:

```bash
node bin/exmem-index.mjs --root lab
```

**Toolchain**

```
SCHEMA.md                    the finding format — the thing that matters most
skill/EXMEMORY-READ.md       canonical read protocol
skill/EXMEMORY-PUSH.md       canonical push protocol
skill/reference/             shipped with the skill, opened at draft time only
bin/lib/finding.mjs          the ONE parser. Every tool shares it
bin/lib/gate.mjs             the ONE policy gate
bin/exmem                    the command agents call
bin/exmem-validate.mjs       enforces SCHEMA.md
bin/exmem-index.mjs          rebuilds all of Class B from Class A
bin/exmem-build-skill.mjs    renders both skills per harness
bin/exmem-deploy.mjs         provisions the server, idempotently
bin/lib/lock.mjs             atomic lock for the indexer
```

## The CLI

```bash
bin/exmem --lab lookup '185.220.101[.]47'
```

Input is refanged, so `185.220.101[.]47`, `185.220.101.47` and
`ipv4:185.220.101.47` all reach the same node. Exit `2` means no record — not
an error.

```
ipv4:185.220.101.47
  consensus: benign  confidence: high  3 finding(s), 2 active  [DISPUTED]
  seen: 2026-06-14 .. 2026-08-07   cases: INC-2026-0098, INC-2026-0142
  ! active findings do not agree — read both sides before acting
```

Every lookup ends with a **Known gaps** block, harvested from the `## Pre-empt`
sections of every finding on that node. It is the list of what nobody checked —
and it is where the next analyst should start.

Other verbs: `pivot <ioc> --hops N`, `ask "<question>"`, `case <ID>`,
`search <text>`, `recent`, `stats`, `config`, `push --file <path>`,
`approve <finding-id>`. `--json` on any of them.

`--lab` reads the training corpus; without it you are talking to whatever
`~/.exmem.conf` names — normally the team server. `--local` uses this checkout,
`--root <path>` overrides everything.

`ask` is for questions rather than indicators. `search` is a literal substring
match and misses anything not phrased the way the finding was written; `ask`
scores across claims, tags, cases, authors and observables, then expands to
case siblings and the observables they name. It returns **material, not an
answer** — the agent writes the answer.

`push` runs schema check → policy gate → write → re-validate at rest → reindex.
A finding that fails at-rest validation is rolled back. Rejections store an
**audit record only, never the content** — a rejected TLP:RED finding must not
land in the store it was rejected from.

`approve` drains the other end: it promotes a finding the gate staged from
`_pending/` into `findings/`, byte-for-byte, then reindexes and reports what the
release connected. It re-validates but deliberately **does not re-run the gate**
— the rule that staged the file asked for a human decision, and this is it.
Approval never edits the finding; Class A stays immutable.

## The skill

Two canonical protocols — `skill/EXMEMORY-READ.md` and `skill/EXMEMORY-PUSH.md`
— rendered per harness. Reading is safe and frequent; writing is
outward-facing and needs approval, so they are separate skills:

```bash
node bin/exmem-build-skill.mjs
node bin/exmem-build-skill.mjs --check    # exit 1 on drift
```

| Harness | Target | Frontmatter |
|---|---|---|
| Claude Code | `~/.claude/skills/exmemory-{read,push}/SKILL.md` | `name` + `description` + `trigger:` list |
| Cursor | `~/.cursor/skills-cursor/exmemory-{read,push}/SKILL.md` | `name` + `description` (slash derived from name) |
| Universal | `AGENTS-read.md` / `AGENTS-push.md` in the brain root | plain markdown, for AGENTS.md-convention agents |

The push skill ships `reference/FINDING-FORMAT.md` alongside it. The protocol
stays short because the agent reads it every time; the exact field spec lives
one file away and is opened only at Step 3, when drafting. `--check` covers
both, so the reference cannot drift unnoticed.

The **body is identical** across all three except the `{{AGENT}}` stamp, which
must differ — it is what each agent writes into its own findings' `agent:`
field, so provenance survives. Everything governing behaviour is the same text.
That is what makes findings comparable no matter who wrote them.

## Run it

```bash
node bin/exmem-validate.mjs
```

Exit 0 = all valid. Exit 1 = at least one FAIL. WARN never fails the run.

```bash
node bin/exmem-index.mjs --root lab
```

Run this once after cloning — Class B is derived and deliberately untracked.
Idempotent — byte-identical output on repeated runs. Stale Class B files are
removed; `findings/` is never touched. `--dry-run` previews without writing.

The run ends with what the corpus actually contains:

```
8 findings · 15 observables · 3 cases
edges: 12 typed · 22 co-occurrence
superseded: 1 · disputed observables: 1
  ! ipv4:185.220.101.47 — malicious vs benign -> consensus benign
cross-case links:
  * INC-2026-0098 <-> INC-2026-0142 via ipv4:185.220.101.47
  * INC-2026-0142 <-> INC-2026-0151 via ipv4:203.0.113.45, jarm:2ad2ad...c7d8
```

Those last three lines are the point of the whole system. Nobody wrote them.

---

## The lab corpus

Eight findings, three cases, four analysts, four different agent/model
combinations. Full description in [`lab/README.md`](lab/README.md). It is a single continuous story, built to exercise every mechanism
in the schema. Read it in this order.

| # | Date | Author | Agent / model | Case | What it does |
|---|---|---|---|---|---|
| 1 | 06-14 | faiz | cursor / gpt-5.2 | INC-2026-0098 | Weak `malicious` call on a Tor IP. **The finding that will be contradicted** |
| 2 | 07-02 | siti | manual / n/a | INC-2026-0142 | Phishing reported. A manual finding — no agent involved |
| 3 | 07-02 | siti | claude-code / opus-5 | INC-2026-0142 | Same Tor IP, `suspicious`. **Will be superseded** |
| 4 | 07-03 | ammar | antigravity / gemini-3-pro | INC-2026-0142 | Captures the JARM. **The pivot that pays off 36 days later** |
| 5 | 07-03 | ammar | claude-code / opus-5 | INC-2026-0142 | Payload analysis. Credential harvest, no malware |
| 6 | 08-07 | ammar | claude-code / opus-5 | INC-2026-0142 | **The correction.** Tor exit node. Supersedes #3, contradicts #1 |
| 7 | 08-07 | nurul | antigravity / gemini-3-pro | INC-2026-0151 | Second wave. **Same JARM as #4** — cross-case link |
| 8 | 08-07 | nurul | claude-code / opus-5 | INC-2026-0151 | JARM sweep. 4-host cluster, honest `medium` confidence |
| 9 | 08-07 | faiz | copilot / gpt-5.2 | INC-2026-0151 | **Staged by the gate** — attribution with no tool evidence *(in `_pending/`)* |

### The three mechanisms it demonstrates

**Dispute — `ipv4:185.220.101.47`**

Three findings touch this IP and they do not agree:

| Finding | Verdict | Confidence | State |
|---|---|---|---|
| #1 faiz (06-14) | `malicious` | low | active — contradicted |
| #3 siti (07-02) | `suspicious` | medium | **superseded** by #6 |
| #6 ammar (08-07) | `benign` | high | active |

Once the indexer runs, this observable rolls up to `consensus: benign`,
`disputed: true`. Faiz's finding is **not deleted and not superseded** — the
scanning he recorded genuinely happened; only the attribution was wrong. Both
sides stay visible.

**Cross-case pivot — the JARM**

Finding #4 (July, INC-2026-0142, Ammar, Antigravity) and finding #7 (August,
INC-2026-0151, Nurul, Antigravity) share
`jarm:2ad2ad0002ad...c7d8`. Different domain, different IP, different hosting
provider, different pretext, different case, 36 days apart, different analyst.

Nothing links these two cases except that shared observable. Once the indexer
builds `observables/jarm/<value>.md`, the link is automatic — and that is the
entire value proposition of EXmemory in one file.

Note that #4's `## Assessment` explicitly tells the next analyst to JARM-pivot.
That instruction is what made #7 happen.

**Gate — `_pending/`**

Finding #9 claims actor attribution. Its only source is `tool: manual` and its
confidence is `high`. The gate staged it:

```
STAGE  _pending/f-20260807-151200-faiz-d9c30e14.md
       sources_all: manual, confidence: high — High confidence with no tool corroboration
```

The claim may even be correct. It is staged because **nothing in the finding
supports it** — the evidence listed is a restatement of other findings, not new
evidence. This is the anti-hallucination gate doing exactly its job.

It also trips the `## Pre-empt` stub warning, because it says `None`. A finding
that claims to have checked everything has usually checked the least.

---

## About the data

All examples are fictional and safe to publish.

- IPs `203.0.113.x` and `198.51.100.x` are **RFC 5737** documentation ranges
- Domains use the **RFC 2606** reserved `.example` TLD
- Hashes, JARMs and certificate fingerprints are synthetic but format-valid
- `185.220.101.47` is inside a **genuinely public, documented Tor exit range**.
  It is used deliberately: the false-positive lesson only lands with a real one

No real client, no real incident, no real infrastructure.

---

## Design principles

Full detail in [`SCHEMA.md`](SCHEMA.md) §0. In short:

1. **Two file classes.** Agents write only `findings/**`, one immutable file per
   push. Everything else is generated. Concurrent writes cannot collide.
2. **Observables dedup. Findings never do.** Merging happens at read time.
3. **Disagreement is information.** No forced single truth.

## How the indexer merges

Merging happens at **read** time. This is what makes concurrent pushes safe:
two analysts writing at the same instant create two different files, and the
indexer reconciles them afterwards.

**Supersession.** A finding is superseded when another finding names it in
`supersedes:`. Superseded findings drop out of consensus voting but stay
visible in the node, with a link to what replaced them.

**Consensus.** Majority verdict among active findings. Ties break by
confidence, then recency; a true tie yields `unknown` + `disputed`.
`informational` abstains. `confidence_agg` is the **lowest** confidence in the
winning group — a rollup is only as strong as its weakest supporting finding.

**Two edge kinds.** Typed edges come from a finding's `relations:`.
Co-occurrence edges are derived from observables named by the same finding —
that is the pivot surface. Where a typed edge exists, the weaker co-occurrence
duplicate is dropped so the graph never double-draws one connection.

**Edge provenance.** Every typed relation names the finding that asserted it,
and is flagged when its only support is a superseded finding.

## Test status

**Claude Code — verified end to end.** The skill registered live, was invoked
with a realistic alert, and the protocol executed correctly: lookup before
enrichment, gaps surfaced, pivot crossing into a second case. All three gate
paths exercised (push / stage / reject), plus immutability and at-rest rollback.

**Cursor — verified structurally, not live.** No Cursor CLI exists on this
machine, so no Cursor session could be driven. What *is* confirmed: the file
lands in the directory Cursor's own 20 built-in skills occupy, the frontmatter
matches their schema exactly, and the body is identical to the Claude Code
render. The protocol issues plain shell commands with no harness-specific APIs,
so nothing in it can behave differently. **Still unproven: that Cursor loads and
triggers it.** That needs Cursor running — run `/exmemory` there once to close it.

## What is next (Phase 3)

The SSH wrapper so `exmem` targets the shared server rather than a local path,
`_pending` **reject** (`approve` is in), and a static cytoscape viewer over
`graph/graph.json`.

`approve` promotes a staged finding but records no approver in the store — the
name is printed and returned in `--json`, not persisted, because Class A is
immutable and there is nowhere else to put it yet. An `_approved/` audit stub
alongside `_rejected/` would close that.

Then: MISP/OpenCTI one-way export for approved findings.
