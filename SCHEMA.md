# EXmemory — Finding Schema

*Single source of truth for the finding format. If code and this document disagree, **this document is right** — fix the code.*

Version: `0.1.0`

---

## 0. Founding principles

Three rules govern the entire design. Change one and you change the system.

**1. Two classes of file.**

| Class | Written by | Editable? |
|---|---|---|
| **A — `findings/**/*.md`** | Agent / analyst | **No.** Once written, immutable |
| **B — everything else** | `exmem-index.mjs` | Never by hand. Regenerated at will |

Every push creates **one new file** with a unique name. Two people pushing at the same instant never touch the same file. Conflict is **impossible**, not managed.

**2. Observables are deduplicated. Findings never are.**

One IP = one node, forever. But three analysts claiming different things about that IP = **three findings**, all kept.

Merging happens at **read** time (in the indexer), not at **write** time.

**3. Disagreement is information, not an error.**

Two analysts can read the same evidence and reach different conclusions. This system does not force a single truth. It flags the observable as `disputed` and shows both sides.

---

## 1. Location and filename

```
findings/<YYYY>/<MM>/<DD>/<id>.md
```

The `id` format — **must equal the filename without `.md`**:

```
f-<YYYYMMDD>-<HHMMSS>-<author>-<hash8>
```

Example:

```
findings/2026/08/07/f-20260807-102400-ammar-a3f91c04.md
```

| Part | Rule |
|---|---|
| `f-` | Fixed prefix |
| `<YYYYMMDD>-<HHMMSS>` | UTC. **Must match** the `created` field and the directory path |
| `<author>` | Username, kebab-case, `[a-z0-9-]+` |
| `<hash8>` | 8 random hex characters. The uniqueness guarantee |

The date in the path (`2026/08/07`) must match the date in the `id`. The validator enforces this.

---

## 2. Frontmatter

YAML between two `---`. Fields appear **in the order below**.

**Arrays must use inline flow style** (`[a, b]` or `- {k: v}`). This keeps parsing trivial and round-trips stable. Do not use nested block style.

```yaml
---
id: f-20260807-102400-ammar-a3f91c04
case: INC-2026-0142
author: ammar
agent: claude-code
model: claude-opus-5
created: 2026-08-07T10:24:00Z
tlp: amber
verdict: benign
confidence: high
observables:
  - ipv4:185.220.101.47
  - jarm:2ad2ad0002ad2ad00042d42d000000
relations:
  - {type: resolves-to, from: "domain:invoice-acme.example", to: "ipv4:203.0.113.45"}
sources:
  - {tool: shodan, retrieved: 2026-08-07T10:22:00Z, ref: "host/185.220.101.47"}
  - {tool: manual, retrieved: 2026-08-07T10:23:00Z, note: "cross-checked Tor exit list"}
supersedes: f-20260702-103000-siti-b2c1e990
contradicts: [f-20260614-083000-faiz-c4d8a721]
tags: [tor, infrastructure]
---
```

### 2.1 Field specification

| Field | Required | Type | Meaning | Allowed values |
|---|---|---|---|---|
| `id` | yes | string | Stable identifier. **Must equal the filename** | See §1 |
| `case` | yes | string | The case this finding belongs to | `[A-Z]+-[0-9]{4}-[0-9]+` or the literal `ad-hoc` |
| `author` | yes | string | The human accountable. **Not the agent** | kebab-case |
| `agent` | yes | enum | Tool that produced the finding | `claude-code` \| `antigravity` \| `cursor` \| `copilot` \| `codex` \| `zed` \| `manual` |
| `model` | yes | string | Model behind the agent. `n/a` when `agent: manual` | e.g. `claude-opus-5`, `gemini-3-pro`, `n/a` |
| `created` | yes | datetime | When the finding was written | ISO 8601 UTC, `YYYY-MM-DDTHH:MM:SSZ` |
| `tlp` | yes | enum | Traffic Light Protocol 2.0 | `clear` \| `green` \| `amber` \| `amber-strict` \| `red` |
| `verdict` | yes | enum | The actionable call | `malicious` \| `suspicious` \| `benign` \| `unknown` \| `informational` |
| `confidence` | yes | enum | Analyst confidence in the verdict | `high` \| `medium` \| `low` |
| `observables` | yes | array | IoCs this finding touches. **Minimum 1** | Normalized `<type>:<value>` — see §3 |
| `relations` | no | array | Graph edges this finding asserts | `{type, from, to}` — see §4 |
| `sources` | yes | array | Where the evidence came from. **Minimum 1** | `{tool, retrieved, ref?, note?}` — see §5 |
| `supersedes` | no | string\|null | Finding this one replaces | A single `id` |
| `contradicts` | no | array | Findings this one disagrees with | Array of `id` |
| `tags` | no | array | Free tags for filtering | kebab-case |

**Authoring notes:**

- `author` is the **human**, not the agent. If Claude Code writes a finding for Ammar, then `author: ammar`, `agent: claude-code`. Accountability attaches to a person.
- `created` must be UTC with `Z`. No timezone offsets.
- `supersedes` is for **correction** — you (or the team) realized an earlier finding was wrong. The old finding stays on disk but drops out of the consensus rollup.
- `contradicts` is for **disagreement** — two analysts differ and both stand. The indexer also **derives** this automatically when verdicts collide on the same observable; state it explicitly when you know.

---

## 3. Observables — types and normalization

Format: `<type>:<value>`

**Normalization is mandatory.** Deduplication depends entirely on it. `Domain:Example.COM` and `domain:example.com` must become the same node, so only one form is legal.

### 3.1 Allowed types

| Type | Value format | Normalization rule |
|---|---|---|
| `ipv4` | `185.220.101.47` | No port, no CIDR, no leading zeros |
| `ipv6` | `2001:db8::1` | Lowercase, compressed form |
| `cidr` | `203.0.113.0/24` | Network address, not a host address |
| `domain` | `invoice-acme.example` | Lowercase, no trailing dot, punycode for IDN |
| `url` | `https://x.example/a` | Lowercase scheme + host; **preserve path case** |
| `email` | `invoice@x.example` | Lowercase |
| `md5` | 32 hex | Lowercase |
| `sha1` | 40 hex | Lowercase |
| `sha256` | 64 hex | Lowercase |
| `ssdeep` | fuzzy hash | As-is |
| `asn` | `13335` | Number only. **No `AS` prefix** |
| `jarm` | 62 hex | Lowercase |
| `ja3` / `ja4` | fingerprint | Lowercase |
| `cert-sha1` | 40 hex | Lowercase. Certificate fingerprint |
| `cve` | `CVE-2026-1234` | **Uppercase** |
| `attack` | `T1190`, `T1566.001`, `TA0001` | **Uppercase**. MITRE ATT&CK tactic, technique or sub-technique |
| `cwe` | `CWE-89` | **Uppercase** |
| `mutex` | string | As-is |
| `regkey` | string | As-is |
| `filename` | string | As-is |
| `useragent` | string | As-is |
| `wallet` | string | As-is |

**Why technique IDs are observables.** `attack:T1190` behaves exactly like
`jarm:2ad2ad...` — a canonical identifier that recurs across cases and
deduplicates by value. Recording it as an observable rather than prose means the
existing pivot engine answers *"which other cases used this technique?"* with no
additional machinery.

### 3.2 Refanging is mandatory

Defanged IoCs **must** be refanged before storage. This is not a style preference — `domain:acme[.]example` and `domain:acme.example` will fail to merge.

| Defanged form | Store as |
|---|---|
| `hxxp://` / `hXXp://` | `http://` |
| `[.]` `(.)` `{.}` | `.` |
| `[:]` | `:` |
| `[@]` `(at)` | `@` |
| `[//]` | `//` |

**In body prose, defanging is allowed and encouraged** — it prevents accidental clicks. Only the frontmatter `observables:` must be refanged.

---

## 4. Relations — edge types

Keep this list small. Eleven types. If you need a twelfth, think twice first.

| Type | Direction | Example |
|---|---|---|
| `resolves-to` | domain → ip | DNS A record |
| `communicates-with` | ip ↔ ip | Observed traffic |
| `hosts` | ip → domain | Shared hosting |
| `indicates` | observable → malware/actor | Hash indicates a malware family |
| `uses` | actor → tool/technique | Actor uses an ATT&CK technique |
| `attributed-to` | campaign → actor | Attribution |
| `targets` | actor → sector/org | Target selection |
| `downloads` | url → hash | Delivery chain |
| `drops` | hash → hash | Second-stage payload |
| `same-as` | observable ↔ observable | Alias / cross-type dedup |
| `related-to` | any ↔ any | Fallback. **Use sparingly** |

`from` and `to` must be valid observable references (normalized `<type>:<value>`).

If `related-to` exceeds ~20% of your edges, your ontology is too loose — add the right type.

---

## 5. Sources — and why `retrieved` is mandatory

```yaml
sources:
  - {tool: shodan, retrieved: 2026-08-07T10:22:00Z, ref: "host/185.220.101.47"}
  - {tool: manual, retrieved: 2026-08-07T10:23:00Z, note: "cross-checked Tor exit list"}
```

| Field | Required | Meaning |
|---|---|---|
| `tool` | yes | `shodan` \| `virustotal` \| `abuseipdb` \| `urlscan` \| `whois` \| `crtsh` \| `passivedns` \| `misp` \| `opencti` \| `siem` \| `sandbox` \| `manual` \| `osint` |
| `retrieved` | yes | ISO 8601 UTC. **When the data was pulled**, not when the finding was written |
| `ref` | no | Query, URL path, or reference ID |
| `note` | no | One-line context |

**`retrieved` is the single most important field in the whole schema.**

IP reputation changes. Domains move hosts. Tor nodes enter and leave the exit list. A finding without a retrieval timestamp **cannot be re-checked** and becomes worthless within weeks.

`tool: manual` still requires `retrieved` — it records when the human looked.

**A finding with `sources: []` is invalid.** The validator rejects it. This is the anti-hallucination gate at the schema level.

---

## 6. Body — four fixed sections

Headings are **exact text, `##` level, in this order**. All four are required and must be non-empty.

```markdown
## Claim
<One or two sentences. The assertion itself. Testable.>

## Evidence
<What supports it. Bullets. Reference sources by tool name.>

## Assessment
<So what. What the next analyst should do with this.>

## Pre-empt
<What you did NOT check. The honest scope.>
```

### Why `## Pre-empt` is mandatory

This is the anti-overclaim mechanism, and it is the easiest part of the schema to cut and the most expensive to lose.

A finding tells the next analyst what you **found**. Without `Pre-empt`, they don't know what you **didn't look for** — so they assume you were thorough, and that coverage never happened.

Bad:
```markdown
## Pre-empt
None.
```

Good:
```markdown
## Pre-empt
NOT checked whether this IP was a Tor exit node on the actual incident date
(2026-07-02). Nodes enter and leave the exit list; today's membership does not
prove membership then.
NOT checked passive DNS for domains that previously pointed here.
```

Both are one paragraph. Only one is useful.

---

## 7. Lifecycle

| State | How it is marked | Effect on rollup |
|---|---|---|
| **Active** | Default. No marker | Counted in consensus |
| **Superseded** | Another finding lists `supersedes: <id>` | Dropped from consensus. Stays on disk |
| **Disputed** | Verdicts collide on one observable | Both counted. Observable flagged `disputed: true` |

**No finding is ever deleted.** History is the audit record.

The observable node computes a rollup from its active findings:

```yaml
consensus: benign        # majority verdict among active findings
disputed: true           # active verdicts are not unanimous
confidence_agg: medium   # lowest among the majority findings
```

Ties break by `confidence`, then by `created` (newest wins). A true tie → `consensus: unknown`, `disputed: true`.

---

## 8. Policy gate

The gate runs on `exmem push`, before any file is touched. It decides **one of three**:

| Decision | Where it goes |
|---|---|
| `push` | `findings/<Y>/<M>/<D>/` |
| `stage` | `_pending/` — needs human approval |
| `reject` | `_rejected/` — with a reason |

```yaml
# exmem-policy.yml
rules:
  - if: {tlp: red}
    then: reject
    reason: "TLP:RED never enters the shared store"

  - if: {sources: empty}
    then: reject
    reason: "No tool evidence — anti-hallucination gate"

  - if: {sources_all: manual, confidence: high}
    then: stage
    reason: "High confidence with no tool corroboration"

  - if: {matches: [client_names, internal_cidr, staff_emails]}
    then: stage
    reason: "Possible personal data — needs redaction"

  - default: push
```

**The rule that must never be loosened:** a finding with no tool evidence never auto-pushes.

One pushed LLM hallucination poisons every investigation after it. An analyst will `exmem lookup`, see the finding, and believe it. That is supply-chain poisoning you did to yourself.

---

## 9. What this schema is NOT

- **Not a replacement for MISP/OpenCTI.** Those are mature indicator repositories for cross-org sharing. This is **team working memory** — half-finished notes, dead ends, "I already checked this, don't waste your time".
- **Not a ticketing system.** No status, priority, or assignee. Cases exist as collectors, not as workflow.
- **Not thoughtlessly append-only.** Findings can be superseded. But never deleted.
- **Not a single truth.** If two analysts disagree, the system shows both and flags it. That is a feature.

---

*Lock this format before writing the CLI. The substrate can be swapped later. The ontology cannot.*
