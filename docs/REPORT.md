# EXmemory — Shared Working Memory for AI-Assisted Threat Investigation

**Design and Implementation Report**

| | |
|---|---|
| **Version** | 0.1 — working prototype |
| **Date** | 2026-08-07 |
| **Status** | Phases 0–3 implemented and tested locally; server deployment pending |
| **Covers** | schema, indexer, CLI, split skills, question retrieval, dashboard, SSH transport |
| **Classification** | Internal |
| **Repository** | `/home/user/exmemory` |

---

## Table of contents

1. [Executive summary](#1-executive-summary)
2. [Problem statement](#2-problem-statement)
3. [Objectives](#3-objectives)
4. [Why existing tools do not close this gap](#4-why-existing-tools-do-not-close-this-gap)
5. [Design principles](#5-design-principles)
6. [System architecture](#6-system-architecture)
7. [Data model](#7-data-model)
8. [Operational flow](#8-operational-flow)
9. [Worked example](#9-worked-example)
10. [Security considerations](#10-security-considerations)
11. [Implementation status](#11-implementation-status)
12. [Deployment model](#12-deployment-model)
13. [Limitations and open questions](#13-limitations-and-open-questions)
14. [Roadmap](#14-roadmap)
15. [Appendix](#15-appendix)

---

## 1. Executive summary

EXmemory is a shared memory layer for a threat-intelligence team whose analysts
each use a different AI coding agent.

The team investigates incidents — phishing, scanning, infrastructure hunting,
OSINT enrichment. Every analyst now does that work with an AI assistant, but not
the same one: some use Claude Code, some Cursor, some Copilot, some Codex,
some Antigravity. Each agent keeps its own conversation history. When the session
closes, the reasoning goes with it.

The result is that **investigative findings are scattered across a dozen private
chat logs**, invisible to everyone but the analyst who produced them. Work gets
repeated. Contradictory conclusions get reached independently. Connections
between cases go unnoticed.

EXmemory gives every agent one shared place to write findings to and read
findings from, using a format that survives the agent that produced it. It is
built from plain Markdown files, a small set of zero-dependency Node scripts, and
SSH. There is no database, no vector index, and no external service.

**The core insight:** an observable — an IP, a hash, a TLS fingerprint — is one
node forever, but the assertions analysts make about it are many, and they will
sometimes disagree. So observables are deduplicated and findings never are.
Merging happens when you read, not when you write. That single decision makes
concurrent writes collision-free and makes analyst disagreement a first-class
output rather than a data-integrity problem.

**Status:** working prototype. Schema locked, validator enforcing, indexer
building a graph, CLI operational with question retrieval, two agent skills
installed and tested on Claude Code, static dashboard over the generated graph.
Not yet deployed to a shared server.

---

## 2. Problem statement

### 2.1 The situation

A threat-intelligence task typically looks like this:

> An alert fires on an IP address. The analyst enriches it — Shodan, VirusTotal,
> AbuseIPDB, WHOIS, passive DNS, certificate transparency. They pivot to related
> infrastructure. They form a judgement. They write a report. The case closes.

Every analyst on the team now runs that loop with an AI agent, and the agent does
most of the mechanical work. This is a genuine productivity gain, and it is not
the problem.

### 2.2 The problem

The problem is what happens to the output.

```mermaid
flowchart TB
    subgraph today["TODAY — findings die with the session"]
        direction TB
        A1[Analyst A] --> AG1[Claude Code]
        A2[Analyst B] --> AG2[Cursor]
        A3[Analyst C] --> AG3[Copilot]
        A4[Analyst D] --> AG4[Codex]

        AG1 -.-> H1[["chat history<br/>private, unsearchable"]]
        AG2 -.-> H2[["chat history<br/>private, unsearchable"]]
        AG3 -.-> H3[["chat history<br/>private, unsearchable"]]
        AG4 -.-> H4[["chat history<br/>private, unsearchable"]]
    end

    style H1 stroke-dasharray: 4 4
    style H2 stroke-dasharray: 4 4
    style H3 stroke-dasharray: 4 4
    style H4 stroke-dasharray: 4 4
```

Four analysts, four silos, no path between them. Concretely, this produces four
distinct failures:

| # | Failure | What it costs |
|---|---|---|
| 1 | **Repeated work** | Analyst B spends two hours enriching an IP that Analyst A already resolved last month |
| 2 | **Silent contradiction** | Two analysts reach opposite verdicts on the same indicator; neither knows the other exists |
| 3 | **Missed pivots** | Two separate cases share an artifact. Nobody notices, so a campaign reads as two unrelated incidents |
| 4 | **Lost negative results** | "I checked this, it's a dead end" is the single most useful thing to inherit — and it is never written down anywhere |

Failure 4 is the least obvious and arguably the most expensive. A finding that
says *"this IP is a Tor exit node, do not attribute traffic to it"* saves the next
analyst hours. It is also exactly the kind of conclusion nobody bothers to file,
because it feels like a non-result.

### 2.3 Why it is getting worse, not better

Before AI assistants, findings at least passed through a human writing a report.
The reasoning was compressed, but it was compressed *into a document*.

Now the reasoning happens in a conversation, the report captures only the
conclusion, and the intermediate work — the dead ends, the tools tried, the
things ruled out — evaporates. The volume of investigation has gone up and the
volume of retained knowledge has gone down.

### 2.4 The constraint that shapes everything

**We cannot standardise on one agent.** Analysts have preferences, licences
differ, and mandating a single tool would be both unpopular and fragile. Any
solution must work identically across agents that share no API, no plugin
format, and no configuration convention.

This constraint is the reason EXmemory looks the way it does.

---

## 3. Objectives

| ID | Objective | Success criterion |
|---|---|---|
| **O1** | One shared store, any agent | An analyst on Cursor can read a finding written by an analyst on Claude Code, with no conversion step |
| **O2** | Lookup before investigation | Agents check team memory before enriching, and report what is already known first |
| **O3** | Safe concurrent writes | Ten analysts pushing simultaneously cannot corrupt the store or lose a finding |
| **O4** | Disagreement preserved | Two analysts reaching different verdicts produces a visible dispute, not a silent overwrite |
| **O5** | Cross-case linking | Two cases sharing an artifact are connected automatically, without anyone noticing manually |
| **O6** | Nothing unverified enters | A claim with no tool evidence cannot silently become team knowledge |
| **O7** | Classification respected | TLP:RED never enters the shared store |
| **O8** | Human-readable at rest | Any analyst can open the store in a text editor and understand it without the tooling |
| **O9** | Minimal operational burden | No database to administer, no service to monitor, no vendor account |

Objective **O8** deserves emphasis. If the store is only legible through a tool,
the tool becomes a dependency the data cannot survive. Plain Markdown means the
findings outlive any decision we make about the software.

---

## 4. Why existing tools do not close this gap

EXmemory was not designed in a vacuum. Four existing systems were evaluated, and
the design borrows heavily from one of them.

> **A note on the SIEM.** The team's SIEM is deliberately *not* in the comparison
> below. It stores log events, not analyst assertions, and answers a different
> question — "what happened on the wire" rather than "what do we believe about
> this indicator". The two are complementary: an EXmemory finding should
> *reference* the SIEM query that produced its evidence, never replace it.

### 4.1 Comparison

| | **Mavis** | **MISP / OpenCTI** | **gbrain / supermemory** | **OKF** | **EXmemory** |
|---|---|---|---|---|---|
| Purpose | Personal coding memory | Mature indicator sharing | General agent memory | Portable knowledge format | Team investigative memory |
| Users | One | Many orgs | One or team | — (a spec) | One small team |
| Unit of record | Distilled entry | Confirmed indicator | Page / extracted fact | Concept document | Analyst assertion |
| Storage | Markdown files | Database | DB + Markdown repo | Markdown files | Markdown files |
| Written by | The agent, per contract | Human analysts, feeds | Automatic extraction | Human or agent | **AI agents mid-investigation** |
| Concurrent writers | No — single user | Yes | Yes | Not specified | **Yes, by design** |
| Domain ontology | No | Yes — STIX | No | No | Yes — CTI-specific |
| Disagreement model | Supersede only | Weak | Converges to one truth | None in v0.1 | **First-class** |
| Gate on AI output | Leak guard only | No | No | No | **Yes — evidence + TLP + PII** |
| Retrieval | Grep on triggers | Exact + tags | Embeddings | Consumer's choice | Exact-first + graph |

### 4.2 The specific gaps

**MISP and OpenCTI hold conclusions, not process.** They are repositories of
*mature* indicators intended for cross-organisation sharing. They have no natural
place for a half-finished note, a ruled-out hypothesis, or "I checked this, don't
bother". An analyst mid-investigation will not open the OpenCTI UI to record a
dead end.

**gbrain and supermemory are the right shape but the wrong domain.** Both are
capable general memory substrates — and gbrain in particular arrived
independently at the same "Markdown repo is the system of record, index is
derived" architecture EXmemory uses. But neither models TLP classification,
analyst confidence, verdicts, source retrieval timestamps, or disagreement. Both
are embedding-first, which is the wrong default here (see §7.4).

**OKF is the closest format match, and is worth tracking.** Google Cloud's Open
Knowledge Format v0.1 (June 2026) specifies knowledge as a directory of Markdown
files with YAML frontmatter, linked into a graph, with optional `index.md` files
for progressive disclosure. That is very nearly the EXmemory store described in
§7. OKF v0.1 has no supersession or dispute model, so it cannot express what this
system needs today — but EXmemory findings could plausibly be made
OKF-compliant with minor changes, which would make the store readable by any
OKF tool. *Recommended: revisit when OKF stabilises.*

**Mavis is single-user, and that is the decisive difference.** Mavis assumes one
person, one machine, one writer. Its whole design economy — hand-maintained
trigger indexes, files edited in place, `git` as the sync mechanism — depends on
never having two writers. EXmemory's central problem is exactly the one Mavis
never has to solve.

**None of them gate AI-generated content.** This matters more than it sounds.
See §10.2.

### 4.3 What EXmemory takes from Mavis

Design lineage is worth stating plainly: **more of EXmemory came from Mavis than
from any other system evaluated.** Six ideas were adopted more or less directly.

| Mavis idea | How it appears in EXmemory |
|---|---|
| **Two-tier recall** — lean index of triggers, substance in detail files | `_index/observables.md` is the grep surface; the node file holds the detail |
| **`## Pre-empt`** — state what you did *not* establish | Adopted verbatim as a mandatory finding section, and aggregated into the **Known gaps** block on every lookup |
| **One canonical source, N harness renders** — `AGENTS.md` → `CLAUDE.md` | `skill/EXMEMORY.md` → Claude Code / Cursor / `AGENTS.md`, with `--check` failing on drift |
| **Structure follows read-pattern** — rotate chronological files, shard keyword files | Findings are chronological and immutable; observables are keyword-accessed and generated |
| **Leak guard** — assume the *assistant* leaks private data, not the user | The policy gate's PII and client-identity rules, applied to a higher-stakes payload |
| **Linter as rot detector** — size, links, drift; FAIL means fix now | `exmem-validate.mjs`, plus generated-link integrity checking |

Two Mavis ideas were deliberately **rejected**:

- **Hand-maintained indexes.** Mavis expects the author to write trigger keywords
  by hand. With ten analysts that guarantees drift, so every index in EXmemory is
  generated.
- **Supersession as the only correction mechanism.** Mavis has `superseded_by`
  and nothing else, because a single user does not disagree with themselves.
  EXmemory needed `contradicts` as well (§5, Principle 3).

### 4.4 Positioning

EXmemory is not a replacement for a threat-intelligence platform. It is the
layer that sits *before* one.

```mermaid
flowchart LR
    A["Investigation<br/>in progress"] --> B["EXmemory<br/>team working memory"]
    B -->|"approved findings<br/>(future)"| C["MISP / OpenCTI<br/>system of record"]
    C -->|"external feeds"| D["Community sharing"]

    style B stroke-width:3px
```

Working memory feeds the system of record. It does not compete with it.

---

## 5. Design principles

Three rules govern the whole design. Everything else follows from them.

### Principle 1 — Two classes of file

| Class | Path | Written by | Mutable? |
|---|---|---|---|
| **A** | `findings/**/*.md` | Agents and analysts | **Never.** Immutable once written |
| **B** | everything else | `exmem-index.mjs` | Regenerated wholesale, never hand-edited |

Every push creates **one new file with a unique name**. Two analysts pushing at
the same instant write two different files.

**Write collisions are therefore impossible, not merely managed.** There is no
locking on the write path, no merge strategy, no conflict resolution — because
there is no shared mutable state to contend over.

### Principle 2 — Observables deduplicate; findings never do

One IP is one node, forever. But three analysts asserting three different things
about that IP produces **three findings, all retained**.

Reconciliation happens in the indexer, at read time.

```mermaid
flowchart LR
    F1["finding<br/>faiz · malicious"] --> N
    F2["finding<br/>siti · suspicious"] --> N
    F3["finding<br/>ammar · benign"] --> N
    N["observable node<br/>ipv4:185.220.101.47"] --> R["rollup<br/>consensus: benign<br/>disputed: true"]

    style N stroke-width:3px
```

This is the load-bearing decision. It delivers three properties at once:

- **Concurrency safety** — writers never touch the same file
- **Automatic merging** — the observable is the join point
- **Preserved disagreement** — nothing is overwritten

### Principle 3 — Disagreement is information, not error

Two analysts can read the same evidence and reach different conclusions. In
threat intelligence this is normal and frequently important.

Most memory systems assume knowledge converges on one truth — supermemory has an
`updates` edge, gbrain consolidates overnight. EXmemory does not force
convergence. When active verdicts on an observable differ, the node is flagged
`disputed: true` and both sides are shown.

An analyst reading a disputed node is told, explicitly, that the consensus is a
majority call and not a settled fact.

---

## 6. System architecture

### 6.1 Layers

```mermaid
flowchart TB
    subgraph clients["ANALYST WORKSTATIONS"]
        CC["Claude Code"]
        CU["Cursor"]
        CP["Copilot"]
        CX["Codex"]
        AG["Antigravity"]
    end

    SK["/exmemory skill<br/>one canonical protocol,<br/>rendered per harness"]

    CLI["exmem CLI<br/>lookup · pivot · case<br/>search · push"]

    SSH{{"SSH transport"}}

    subgraph server["SHARED SERVER"]
        RCLI["exmem<br/>same binary"]
        GATE["policy gate"]
        VAL["schema validator"]
        IDX["indexer + lock"]
        FS[("Markdown store<br/>findings/ + generated")]
    end

    CC --> SK
    CU --> SK
    CP --> SK
    CX --> SK
    AG --> SK
    SK --> CLI
    CLI --> SSH
    SSH --> RCLI
    RCLI --> VAL
    VAL --> GATE
    GATE --> IDX
    IDX --> FS
    FS -.->|reads| RCLI
```

### 6.2 Why this shape

**Why a CLI rather than MCP.** MCP support varies by agent and by version.
*Every* coding agent can run a shell command. A CLI invoked over SSH is the only
integration surface all five agents share today, and it needs no per-agent
plugin.

**Why the client is only a transport.** In remote mode the local `exmem` does no
work — it re-invokes the identical binary on the server. One implementation, one
schema, one index. There is no client-side logic that can drift from the server.

**Why Markdown rather than a database.** At the team's scale — 4 to 10 analysts,
roughly 12,000 findings per year — a database buys nothing and costs
administration. Markdown gives free auditability, trivial backup, and survives
the tooling (objective **O8**). Migration to Postgres later is a day's work
because the frontmatter is already structured.

### 6.3 Component inventory

| Component | File | Responsibility |
|---|---|---|
| Schema | `SCHEMA.md` | The finding format. Source of truth; code conforms to it |
| Parser | `bin/lib/finding.mjs` | The **only** frontmatter parser |
| Gate | `bin/lib/gate.mjs` | The **only** policy-gate implementation |
| Lock | `bin/lib/lock.mjs` | Atomic advisory lock for the indexer |
| Validator | `bin/exmem-validate.mjs` | Enforces the schema; reports the gate decision |
| Indexer | `bin/exmem-index.mjs` | Rebuilds all Class B from Class A |
| CLI | `bin/exmem` | The one command agents call |
| Skill builder | `bin/exmem-build-skill.mjs` | Renders both protocols per harness |
| Deploy | `bin/exmem-deploy.mjs` | Provisions the server, idempotently |
| Read protocol | `skill/EXMEMORY-READ.md` | Canonical instructions for lookup |
| Push protocol | `skill/EXMEMORY-PUSH.md` | Canonical instructions for filing |
| Field reference | `skill/reference/FINDING-FORMAT.md` | Exact spec, opened at draft time only |
| Dashboard | `graph/index.html` | Static viewer over `graph.json` |

**Two modules are shared on purpose.** If the validator and indexer parsed
differently, the validator would pass files the indexer silently misreads — a
corruption bug. If they computed the gate differently, the dashboard would show
a different reason than the one that actually held a finding back. One parser,
one gate, imported everywhere.

---

## 7. Data model

### 7.1 Two entity types

**Observable** — an objective artifact. Deduplicated by normalised value.

```
ipv4:185.220.101.47
domain:invoice-acme.example
sha256:7d5a8c3f...
jarm:2ad2ad0002ad...
```

**Finding** — a subjective assertion by one analyst at one moment.

```yaml
---
id: f-20260807-102400-ammar-a3f91c04
case: INC-2026-0142
author: ammar              # the human, always
agent: claude-code         # which tool
model: claude-opus-5       # which model
created: 2026-08-07T10:24:00Z
tlp: amber
verdict: benign            # malicious | suspicious | benign | unknown | informational
confidence: high           # high | medium | low
observables:
  - ipv4:185.220.101.47
sources:
  - {tool: shodan, retrieved: 2026-08-07T10:12:00Z, ref: "host/185.220.101.47"}
supersedes: f-20260702-103000-siti-b2c1e990
contradicts: [f-20260614-083000-faiz-c4d8a721]
---

## Claim
## Evidence
## Assessment
## Pre-empt
```

### 7.2 Four fields that do the heavy lifting

**`sources[].retrieved`** — when the data was *pulled*, not when the finding was
written. IP reputation changes; domains move; Tor nodes enter and leave the exit
list. A finding without a retrieval timestamp cannot be re-checked and is
worthless within weeks. **A finding with zero sources is rejected outright.**

**`## Pre-empt`** — a mandatory body section stating what the analyst did *not*
check. Without it, the next reader assumes thoroughness that never happened. The
validator warns on stubs like "None".

This section produces an emergent capability: every lookup aggregates the
`Pre-empt` text across all findings on a node into a **Known gaps** block — a
generated list of what nobody has checked. It tells the next analyst where to
start rather than where to repeat.

**`author` vs `agent` vs `model`** — accountability attaches to a human; the
agent and model are provenance. Because these are recorded, quality becomes
measurable per source:

```sql
SELECT model, agent, COUNT(*), AVG(approved) FROM findings GROUP BY model, agent;
```

After a few months this answers "which model can we trust for which work" — data
no team currently has.

**`tlp`** — Traffic Light Protocol 2.0. Drives the gate. Non-negotiable in a
security context.

**MITRE technique IDs are observables.** `attack:T1190`, `attack:T1566.001` and
`cwe:CWE-89` are recorded in `observables:` rather than described in prose,
because a technique ID behaves exactly like a TLS fingerprint: a canonical
identifier that recurs across cases and deduplicates by value. The existing
pivot engine then answers *"which other cases used this technique?"* with no
additional machinery — cross-case campaign detection for the cost of two
validator lines.

### 7.3 Relations

Eleven edge types, deliberately few:

`resolves-to` · `communicates-with` · `hosts` · `indicates` · `uses` ·
`attributed-to` · `targets` · `downloads` · `drops` · `same-as` · `related-to`

The indexer derives a second edge kind — **co-occurrence**, between observables
named by the same finding. Where a typed edge already exists, the weaker
co-occurrence duplicate is dropped so the graph never double-draws a connection.

Co-occurrence is what surfaces unplanned links. Nobody declares "this JARM
relates to that case"; it emerges from two findings naming the same artifact.

### 7.4 Retrieval strategy

Deliberately **exact-match first**, which is the opposite of general-purpose
memory systems.

| Tier | Mechanism | Command | Share of queries |
|---|---|---|---|
| 1 | Exact match on normalised observable value | `lookup` | ~90% |
| 2 | Graph traversal — pivoting | `pivot` | ~9% |
| 3 | Weighted term match + expansion | `ask` | ~1% |
| — | Literal substring | `search` | fallback |

**Tier 3 does retrieval, not synthesis.** `ask` scores findings across
observables (40), claims (10), tags (8), case (6), author (4) and body (3),
then expands twice — case siblings for context, and the observables those
findings name — and returns the bundle. **The agent writes the answer.**

That split is deliberate. The analyst already pays for a model in their editor,
so an LLM in the CLI would duplicate a capability we have, put an API key on a
server holding CTI data, and create a second place answers are generated from
that can disagree with the first. Term matching plus expansion recovers most of
what embeddings would give here at zero infrastructure and **zero data egress**.

**Rationale:** CTI lookups are exact strings. "Is `185.220.101.47` known?" wants
a hash lookup, not a nearest-neighbour search. Semantic similarity to an IP
address is meaningless. Embeddings would add infrastructure, cost, and a data
egress question to solve a problem the team does not have.

### 7.5 Normalisation

Deduplication depends entirely on it, so it is mandatory and enforced.

| Rule | Example |
|---|---|
| Refang | `acme[.]example` → `acme.example`; `hxxp` → `http` |
| Lowercase | domains, hashes, JARM, emails |
| Uppercase | CVE identifiers |
| Strip | `AS` prefix on ASN; port on IP; trailing dot on domain |

Defanging remains **encouraged in prose** — it prevents accidental clicks. It is
forbidden only in the frontmatter, where it would break merging.

### 7.6 Lifecycle

| State | Marked by | Effect on consensus |
|---|---|---|
| Active | default | counted |
| Superseded | another finding's `supersedes:` | dropped; file retained |
| Disputed | verdicts collide | both counted; node flagged |

**No finding is ever deleted.** History is the audit record.

Consensus is the majority verdict among active findings. Ties break by
confidence, then recency; a genuine tie yields `unknown` + `disputed`.
`informational` abstains. Aggregate confidence is the **lowest** in the winning
group — a rollup is only as strong as its weakest supporting finding.

**Supersede a mistake; contradict a disagreement.** The distinction is
deliberate and analysts are instructed on it.

---

## 8. Operational flow

### 8.1 Two skills, not one

The agent protocol is split, because reading and writing carry different risk.

| Skill | Triggers | Job |
|---|---|---|
| `exmemory-read` | `/exmemory-read` `/ecm-read` `/exmemory` | Look up, pivot, ask. **Read-only** |
| `exmemory-push` | `/exmemory-push` `/ecm-push` | Harvest the session, draft, **get approval**, file |

Reading should happen constantly and needs no ceremony. Writing is
outward-facing and must be asked for. One combined skill made the safe operation
carry the weight of the dangerous one; splitting them keeps lookup frictionless
without making filing casual.

`/exmemory` maps to **read**, because read-first is the safe default.

Both are rendered from canonical sources by `exmem-build-skill.mjs`. The body is
identical across harnesses except the `{{AGENT}}` stamp — which must differ, as
it is what each agent writes into its own findings' `agent:` field.

**Protocol is separated from reference.** The push skill carries the seven steps
and the five field rules people get wrong most often; the complete field spec
ships beside it as `reference/FINDING-FORMAT.md` and is opened at Step 3 only.

The split is not about token cost — it is about what the agent must hold while
deciding *what to do next* versus what it needs while *writing a specific
field*. Inlining the full spec made every protocol read carry 60 lines of
reference. `--check` covers the reference file too, so it cannot drift from the
skill that points at it.

**Read carries a citation rule.** Every assertion made from team memory must
carry the finding ID supporting it. An uncited claim from an AI is
indistinguishable from a hallucination, and in this domain the two have very
different costs.

### 8.2 The read protocol

```mermaid
flowchart TB
    START(["Task naming an indicator"]) --> P1

    subgraph P1["PHASE 1 — LOOKUP FIRST"]
        L1["extract every IoC"] --> L2["exmem lookup each"]
        L2 --> L3{"known?"}
        L3 -->|yes| L4["report consensus,<br/>disputes, and KNOWN GAPS<br/>before any new work"]
        L3 -->|no| L5["note as new"]
        L4 --> L6["exmem pivot --hops 2"]
        L5 --> L6
        L6 --> L7{"crosses<br/>another case?"}
        L7 -->|yes| L8["flag explicitly"]
    end

    P1 --> P2["PHASE 2 — investigate<br/>prefer filling known gaps<br/>over repeating work"]
    P2 --> P3

    subgraph P3["PHASE 3 — SELF-GATE"]
        G1{"tool evidence?"}
        G2{"TLP correct?"}
        G3{"PII / client data?"}
        G4{"retrieved set?"}
        G5{"Pre-empt written?"}
    end

    P3 --> P4["PHASE 4 — exmem push"]
    P4 --> GATE{"policy gate"}
    GATE -->|push| OK(["findings/ + reindex"])
    GATE -->|stage| PEND(["_pending/ — human review"])
    GATE -->|reject| REJ(["audit record only,<br/>content NOT stored"])
```

**Phase 1 is the highest-value step and the one most likely to be skipped**,
which is why the protocol states it in imperative terms and repeats the rule:
*never investigate from scratch when the team already has the answer.*

### 8.3 Push pipeline

```mermaid
flowchart LR
    A["finding.md"] --> B["schema validation<br/>--as-input"]
    B -->|fail| X(["rejected<br/>errors returned"])
    B -->|pass| C["policy gate"]
    C -->|reject| Y(["audit stub only"])
    C -->|stage| D["_pending/"]
    C -->|push| E["write to<br/>findings/Y/M/D/"]
    E --> F["re-validate<br/>at rest"]
    F -->|fail| G(["ROLLBACK<br/>file removed"])
    F -->|pass| H["reindex<br/>under lock"]
    H --> I(["visible to<br/>whole team"])
```

**Before any of this runs, the push skill requires explicit human approval.**
The agent harvests the session, checks each observable against existing memory
to decide whether it is adding, correcting or disagreeing, drafts, self-gates,
then **presents every draft and stops**. It states the claim, the case, the
verdict, what the finding will do to existing memory, and anything it is unsure
about — then waits. Push-all, push-some, edit, or cancel.

That rule outranks everything else in the skill. It is not conditional on
confidence.

After a successful push the CLI diffs the graph and reports what changed for the
team: new cross-case links, observables new to memory, and observables that just
became disputed. The skill is instructed to relay this, because it is the payoff
and the analyst would not otherwise see it.

Two further safeguards:

**At-rest re-validation.** Path-derived invariants — `id` equals filename, path
date equals `id` date — only become checkable once the file has landed. If they
fail after the write, the file is removed and the store is unchanged.

**Immutability.** Pushing an `id` that already exists is refused. Findings cannot
be edited, only superseded.

### 8.4 Concurrency

Writes to `findings/` need no lock — filenames are unique by construction. The
**indexer** is the only component that cannot run concurrently, because it
rewrites all of Class B.

An advisory lock using atomic `O_EXCL` create protects the write window.
Rendering happens outside the lock; only the flush is serialised. Stale locks
older than 60 seconds are broken automatically so a crashed run cannot wedge the
store.

*Verified: five concurrent indexer runs completed with no corruption and a clean
lock release.*

---

## 9. Worked example

The prototype ships an eight-finding corpus spanning three cases, four analysts,
and four agent/model combinations. It is one continuous story built to exercise
every mechanism. All data is fictional — RFC 5737 documentation IPs, RFC 2606
`.example` domains, synthetic hashes.

### 9.1 The narrative

| Date | Analyst | Agent | Case | Event |
|---|---|---|---|---|
| 06-14 | faiz | cursor | INC-2026-0098 | Perimeter scan from `185.220.101.47`. VT 3/94. Verdict **malicious**, confidence *low* |
| 07-02 | siti | manual | INC-2026-0142 | Phishing email reported. Burner domain, HTML credential harvester |
| 07-02 | siti | claude-code | INC-2026-0142 | Same IP appears as a mail relay hop. Verdict **suspicious**, flagged as needing confirmation |
| 07-03 | ammar | antigravity | INC-2026-0142 | Phishing host fingerprinted. **JARM captured.** Assessment recommends JARM-pivoting any future wave |
| 07-03 | ammar | claude-code | INC-2026-0142 | Payload analysed — credential theft, no malware |
| 08-07 | ammar | claude-code | INC-2026-0142 | **Correction:** the IP is a Tor exit node. Ports 9001/9030 open, present in the exit list |
| 08-07 | nurul | antigravity | INC-2026-0151 | Second phishing wave. **Same JARM as 07-03** |
| 08-07 | nurul | claude-code | INC-2026-0151 | JARM sweep — four-host cluster. Confidence deliberately *medium* |

### 9.2 Mechanism 1 — Dispute

Three findings touch `ipv4:185.220.101.47` and they do not agree.

Ammar's August finding **supersedes** Siti's — she had explicitly flagged hers as
unconfirmed. It only **contradicts** Faiz's, because the scanning Faiz recorded
genuinely occurred; only the attribution was wrong. Nothing is deleted.

```
ipv4:185.220.101.47
  consensus: benign  confidence: high  3 finding(s), 2 active  [DISPUTED]
  seen: 2026-06-14 .. 2026-08-07   cases: INC-2026-0098, INC-2026-0142
  ! active findings do not agree — read both sides before acting
```

Consensus resolved to `benign` on the tie-break: equal counts, so confidence
decided it.

**The reusable lesson**, captured in the finding itself: a low VirusTotal score
combined with inconsistent abuse-report categories is the signature of *shared
infrastructure*, not attacker infrastructure. Check ports 9001/9030 before
treating a repeat-offender IP as attacker-owned.

That lesson would have lived in one analyst's chat history. It is now team
knowledge.

### 9.3 Mechanism 2 — Cross-case pivot

```mermaid
flowchart TB
    subgraph c1["INC-2026-0142 · July"]
        D1["domain:invoice-acme.example"]
        I1["ipv4:203.0.113.45"]
        D1 -->|resolves-to| I1
    end

    J["jarm:2ad2ad0002ad...c7d8"]

    subgraph c2["INC-2026-0151 · August"]
        D2["domain:secure-acme-portal.example"]
        I2["ipv4:198.51.100.22"]
        D2 -->|resolves-to| I2
    end

    I1 -.->|co-occurs| J
    I2 -.->|co-occurs| J

    style J stroke-width:4px
```

Different domain, different IP, different hosting provider, different pretext,
different case, different analyst, **36 days apart**. The only connection is the
shared TLS fingerprint.

```
cross-case links:
  * INC-2026-0142 <-> INC-2026-0151 via ipv4:203.0.113.45, jarm:2ad2ad...c7d8
```

Nobody wrote that line. The indexer derived it.

This is the clearest statement of what EXmemory is for. Without it, Ammar's July
finding sits in a closed Claude Code session and Nurul works the August wave as
an unrelated incident.

### 9.4 Mechanism 3 — The gate

A ninth finding claims actor attribution — a financially motivated regional
group. Its only source is `tool: manual`, its confidence is `high`, and its
listed "evidence" restates other findings rather than adding new observation.

```
STAGE  _pending/f-20260807-151200-faiz-d9c30e14.md
       sources_all: manual, confidence: high — High confidence with no tool corroboration
```

The claim may even be correct. It is staged because **nothing in the finding
supports it**. It also trips the `Pre-empt` stub warning, for saying "None".

---

## 10. Security considerations

### 10.1 Classification handling

TLP 2.0 is enforced at the gate. `TLP:RED` is rejected unconditionally.

A defect was found and fixed during testing that is worth recording, because it
illustrates the class of error this system must guard against: the original
implementation printed *"TLP:RED never enters the shared store"* and then wrote
the complete finding — observables included — into `_rejected/`, which **is** the
shared store. The rejection rejected nothing.

Rejections now persist an audit record only:

```
id: f-20260807-164500-...
rule: tlp: red — TLP:RED never enters the shared store

Content deliberately NOT stored. The rejected finding never enters the
shared store; only this audit record does.
```

### 10.2 Memory poisoning — the principal risk

**This is the most serious threat to the system, and it is self-inflicted.**

If an agent pushes a hallucinated finding, it does not stay wrong in isolation.
Every subsequent investigation runs `exmem lookup`, sees the finding, and treats
it as team knowledge. A single fabricated assertion propagates into every
downstream conclusion.

This is supply-chain poisoning where the team is both attacker and victim.

Three layers of defence:

| Layer | Control |
|---|---|
| Schema | `sources: []` is invalid. A finding with no evidence cannot exist |
| Gate | Manual-only sourcing at high confidence is staged for human review |
| Protocol | The skill instructs the agent to self-check before writing, and to show a draft rather than push when inferring |

**The rule that must never be relaxed:** a finding with no tool evidence never
auto-pushes.

### 10.3 Data exposure

Findings may contain client identities, internal addressing, or unreleased
breach detail. Pushing to a shared store is an outward-facing action.

The gate stages anything matching client-name, internal-CIDR, or staff-identity
patterns for redaction — the same principle as the write-time leak guard in
Mavis, applied to a higher-stakes payload.

### 10.4 Transport and access

SSH with key authentication. Analysts already hold server accounts. Findings
directories are group-writable with the setgid bit, so any analyst can push;
the sticky bit prevents one analyst deleting another's file.

**A recursion hazard was found and fixed during testing.** In remote mode the
client re-invokes `exmem` on the server. If the server's own environment
contained `EXMEM_REMOTE`, it would delegate onward and recurse without bound —
in effect a fork bomb. The remote invocation now always appends `--local`,
forcing the far end to be the endpoint.

### 10.5 Residual risks

| Risk | Current state |
|---|---|
| `author` is self-declared and could be spoofed | Not bound to SSH identity — see §13 |
| Any analyst can read everything | Acceptable at 10 people on one team; not at scale |
| No encryption at rest | Relies on server disk controls |
| Stale finding read as current | Mitigated by `retrieved`, not eliminated |

---

## 11. Implementation status

### 11.1 Delivered

| Phase | Component | State |
|---|---|---|
| 0 | Schema, example corpus, validator | Complete |
| 1 | Indexer, observable rollups, graph | Complete |
| 2 | CLI, agent skill, multi-harness rendering | Complete |
| 3 | Lock, SSH transport, deploy script | Complete, server deployment pending |
| 4 | Split skills, citation rule, `ask` retrieval, dashboard | Complete |

### 11.2 Verification performed

| Test | Result |
|---|---|
| Schema validation, 9 findings | 0 fail, 1 warn (intentional) |
| Negative test, 19 deliberate defects | All 19 detected |
| Generated link integrity | 175 links checked, 0 broken |
| Indexer idempotency | Byte-identical across runs |
| Graph integrity | 18 nodes, 52 edges, 0 dangling |
| Concurrent indexer runs | 5 simultaneous, no corruption |
| Gate paths | push / stage / reject all correct |
| Immutability | Duplicate push refused |
| At-rest rollback | Invalid landing removed, store unchanged |
| Skill on Claude Code | Registered live, protocol executed end to end |
| Skill on Cursor | Structurally verified; **not driven live** |
| Deploy to target directory | Toolchain shipped, seeded, validated, indexed |
| Remote lookup over transport | Correct output, disputes preserved |
| `ask` retrieval | Recovers findings literal search misses; honest exit 2 on miss |
| Mixed-language queries | Bahasa Malaysia stopwords stripped correctly |
| `/exmemory-push` end to end | Harvested session, drafted, **stopped for approval**, filed, reported |
| Cross-case link reporting | Correctly detected a push connecting two cases |
| Dashboard | Serves over HTTP, JS parses, survives reindex |
| `attack:` / `cwe:` types | Valid forms accepted, malformed rejected, case normalized |
| Reference drift detection | Tampered reference copy caught by `--check` |

### 11.3 Not yet verified

- **Cursor live execution.** The file is placed correctly and the frontmatter
  matches Cursor's own skill schema, but no Cursor session was driven. Running
  `/exmemory` in Cursor once closes this.
- **Remote push.** The push path is verified **locally** end to end, including
  the approval stop and link reporting. It has not been exercised **over SSH**.
- **Real SSH.** Testing used a local shim. Real SSH behaviour is expected to be
  identical, and is in fact safer, since it does not propagate environment.
- **Multi-user in production.** No test with genuinely concurrent human analysts.

### 11.4 Scale

| Corpus size | Assessment |
|---|---|
| < 5,000 findings | Comfortable. Grep in milliseconds |
| 5,000 – 20,000 | Workable. Index tuning advisable |
| > 50,000 | Requires a real database |

At 10 analysts × 5 findings/day ≈ 12,000 per year, the current design is viable
for **two to three years**. Migration is straightforward because the frontmatter
is already structured.

---

## 12. Deployment model

```mermaid
flowchart TB
    subgraph laptops["ANALYST LAPTOPS"]
        L1["ammar<br/>~/.exmem.conf"]
        L2["siti<br/>~/.exmem.conf"]
        L3["nurul<br/>~/.exmem.conf"]
        L4["faiz<br/>~/.exmem.conf"]
    end

    SSHNODE{{"ssh · key auth"}}

    subgraph srv["OFFICE SERVER — /srv/exmemory"]
        BIN["bin/ · skill/ · SCHEMA.md"]
        DATA[("findings/ — group-writable, setgid<br/>generated Class B")]
    end

    L1 --> SSHNODE
    L2 --> SSHNODE
    L3 --> SSHNODE
    L4 --> SSHNODE
    SSHNODE --> BIN
    BIN --> DATA
```

Deployment is one idempotent command. It ships the toolchain only and **never
touches `findings/`** — a deploy that could clobber team data is a deploy nobody
runs twice.

```bash
node bin/exmem-deploy.mjs --remote you@server --root /srv/exmemory --dry-run
```

Each analyst configures once:

```
remote = you@server
root   = /srv/exmemory
author = their-username
```

Then installs the skill for whichever agent they use:

```bash
node bin/exmem-build-skill.mjs
```

**Requirements:** Node 18+ on the server, SSH access, nothing else. No database,
no service, no external account.

### 12.1 Dashboard

`graph/index.html` is a static page served by nginx from the same directory. It
reads `graph.json`, which the indexer regenerates on every push. **No process, no
backend, no API key.**

Panels, in priority order: **awaiting review**, **disputed**, recent findings,
cases, and a search box. The graph renders only the neighbourhood of a selected
node — never the whole corpus, which becomes unreadable past a few hundred nodes.

The queue panels lead deliberately. A dashboard is opened when it carries
someone's work; a graph alone gets opened once at launch and never again.

**Deliberately absent: a chat box.** Adding one would require an LLM API key on a
server holding CTI data, a backend process, per-query cost, and a second place
answers are generated from that can drift from what the agent says. Analysts
already have an AI in their editor — that is the chat.

---

## 13. Limitations and open questions

*This section exists to be argued with. Every item is a real decision that could
reasonably go the other way.*

### 13.1 Design questions

**Q1 — Should `author` be bound to SSH identity?**
Currently self-declared in frontmatter. An analyst could file a finding under
someone else's name. Binding it to the SSH principal would prevent that, but
breaks the legitimate case where an agent files on behalf of a named colleague.
*Current position: leave self-declared, revisit if it is ever abused.*

**Q2 — Is three-level confidence enough?**
`high/medium/low` is simple and analysts will actually use it. The Admiralty
Code (A1–F6) separates source reliability from information credibility, which is
more expressive and more work. *Current position: start simple.*

**Q3 — Who approves staged findings?**
Undecided. At 4–10 people, options are a designated senior analyst, peer review
requiring one endorsement, or anyone-approves with an audit trail.
*Recommendation: anyone-approves with logging, then review the `_rejected/` data
after two months and tighten based on evidence.*

**Q4 — Will `related-to` be overused?**
It is the generic fallback. If it exceeds ~20% of edges the ontology has gone
soft. The validator warns per-finding but there is no corpus-wide check yet.

**Q5 — What happens when a whole cluster turns out wrong?**
Finding #8 honestly admits the JARM baseline was never established. If that JARM
is a common default, the four-host cluster is meaningless. There is currently no
mechanism to cascade a retraction through everything that depended on it.
**This is the most significant unsolved modelling problem.**

**Q6 — Should TLP:RED have a separate restricted store?**
Today it is simply refused. That is safe but unhelpful — the analyst still needs
somewhere to put it. A separate directory with tighter Unix permissions is the
obvious answer; whether it is worth the complexity is open.

### 13.2 Technical limitations

| Limitation | Impact | Possible mitigation |
|---|---|---|
| No semantic search | "Have we seen phishing targeting Malaysian banks?" only works if wording matches | Add a local embedding tier, or evaluate gbrain as a backend |
| No retention policy | Findings accumulate forever | Archive by year, mirroring `progress.md` rotation |
| Server is a single point of failure | Nobody can look anything up if it is down | Findings are plain files — `rsync` a read-only mirror |
| No MISP/OpenCTI integration | Approved findings do not reach the system of record | One-way STIX export. **Never two-way** |
| Normalisation edge cases | IDN domains, IPv6 forms, URL casing | Expand the normaliser as real cases appear |
| `graph.json` growth | Now carries findings and pending queue; ~29 KB at 9 findings, projected 15–25 MB per year | Split into a small `summary.json` for the queues and load the graph on demand |
| `ask` misses unshared vocabulary | A question using words absent from every finding still returns nothing | **Try tagging discipline first** — tags weigh 8, nearly as much as claims. Only evaluate local embeddings if good tags prove insufficient |

### 13.3 Adoption risk

**The real risk is not technical.** The system only works if analysts actually
push. If pushing feels like extra work, nobody will.

The strongest available mitigation is to make findings the *source* of the
report an analyst already has to write. If `exmem` can generate a report draft
from a case's findings, pushing stops being overhead and becomes a shortcut.

*That is the single highest-leverage feature not yet built.*

---

## 14. Roadmap

| Priority | Item | Rationale |
|---|---|---|
| 1 | Deploy to office server; verify remote push over SSH | Completes the core promise |
| 2 | Run `/exmemory-read` in Cursor once | Closes the last verification gap |
| 3 | Two-week single-analyst trial | Validate the schema before the format is expensive to change |
| 4 | `_pending` reject verb, and an approver audit record | `approve` is implemented; rejection and provenance are not |
| 5 | **Report generation from a case** | The adoption lever — see §13.3 |
| 6 | Corpus-wide ontology checks | Detect `related-to` drift before it sets |
| 7 | One-way STIX export to MISP | Connects working memory to the system of record |
| 8 | Split `graph.json` if it exceeds ~10 MB | See §13.2 |

~~Static graph viewer~~ — **delivered**, see §12.1.

**Recommended immediate action:** run a single-analyst trial for two weeks
before onboarding the team. Once ten people have pushed findings, changing the
schema becomes expensive. Right now it is nearly free.

---

## 15. Appendix

### 15.1 Command reference

```bash
exmem lookup <ioc>            # what the team already knows
exmem pivot <ioc> --hops 2    # walk the graph outward
exmem ask "<question>"        # assemble the material a question needs
exmem case <CASE-ID>          # case timeline and linked cases
exmem search <text>           # literal substring, when you know the wording
exmem recent --limit 10       # newest findings
exmem stats                   # corpus summary
exmem config                  # resolved configuration
exmem push --file <path>      # validate, gate, write, reindex
```

All commands accept `--json`. Input is refanged automatically:
`185.220.101[.]47`, `185.220.101.47` and `ipv4:185.220.101.47` all resolve to
the same node. Exit code `2` means *no result*, not an error.

### 15.2 Maintenance

```bash
node bin/exmem-validate.mjs         # schema check, exit 1 on FAIL
node bin/exmem-index.mjs            # rebuild all generated files
node bin/exmem-build-skill.mjs      # render the skill per harness
node bin/exmem-build-skill.mjs --check   # exit 1 on skill drift
```

### 15.3 Observable types

`ipv4` `ipv6` `cidr` `domain` `url` `email` `md5` `sha1` `sha256` `ssdeep`
`asn` `jarm` `ja3` `ja4` `cert-sha1` `cve` `mutex` `regkey` `filename`
`useragent` `wallet`

### 15.4 Glossary

| Term | Meaning |
|---|---|
| **Observable** | An objective artifact — IP, domain, hash, fingerprint. One node forever |
| **Finding** | One analyst's assertion about one or more observables at one moment |
| **Consensus** | Majority verdict among active findings on an observable |
| **Disputed** | Active findings on an observable disagree |
| **Superseded** | A finding another finding declared wrong. Retained, excluded from consensus |
| **JARM** | Active TLS-stack fingerprint. Survives domain and IP rotation — a durable pivot |
| **TLP** | Traffic Light Protocol. Sharing classification: CLEAR / GREEN / AMBER / AMBER+STRICT / RED |
| **Class A / Class B** | Agent-written immutable findings / machine-generated derived files |
| **Pre-empt** | Mandatory finding section stating what was *not* checked |

### 15.5 Reference material

- `SCHEMA.md` — full finding specification
- `skill/EXMEMORY-READ.md` / `skill/EXMEMORY-PUSH.md` — canonical agent protocols
- `docs/LAB.md` — hands-on onboarding guide for analysts
- `README.md` — repository guide and test status

---

*Prepared for internal review. All example data is fictional: RFC 5737
documentation address ranges, RFC 2606 reserved domains, synthetic hashes. The
one real value used is a publicly documented Tor exit range, included
deliberately because the false-positive lesson only lands with a genuine
example.*
