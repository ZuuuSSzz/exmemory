# Finding format — reference

*Read this at Step 3 of `/exmemory-push`, when you are drafting. Not before.*

Authoritative spec: `{{BRAIN_ROOT}}/SCHEMA.md`. This file is the working
subset — everything you need to write a valid finding, nothing else.

---

## Template

```markdown
---
id: f-20260812-140000-ammar-a3f91c04
case: INC-2026-0200
author: ammar
agent: {{AGENT}}
model: <your model id>
created: 2026-08-12T14:00:00Z
tlp: amber
verdict: malicious
confidence: high
observables:
  - ipv4:203.0.113.45
  - domain:invoice-acme.example
relations:
  - {type: resolves-to, from: "domain:invoice-acme.example", to: "ipv4:203.0.113.45"}
sources:
  - {tool: shodan, retrieved: 2026-08-12T13:44:00Z, ref: "host/203.0.113.45"}
supersedes: null
tags: [phishing, infrastructure]
---

## Claim
One or two sentences. Testable.

## Evidence
Bullets. Name the tool behind each fact.

## Assessment
So what. What the next analyst should do.

## Pre-empt
What you did NOT check.
```

---

## Filename and id

They are the **same string**:

```
f-<YYYYMMDD>-<HHMMSS>-<author>-<hash8>
```

- Timestamp is **UTC** and must match `created` exactly
- `<hash8>` is 8 random hex characters — the uniqueness guarantee
- Write to a temp file with any name; `exmem push` assigns the real path

---

## Fields

| Field | Required | Notes |
|---|---|---|
| `id` | yes | Matches the pattern above |
| `case` | yes | `INC-2026-0200` style, or literal `ad-hoc` |
| `author` | yes | **The human.** Never you |
| `agent` | yes | `claude-code` `cursor` `copilot` `codex` `antigravity` `zed` `manual` |
| `model` | yes | Your model id. `n/a` only when `agent: manual` |
| `created` | yes | ISO 8601 UTC with `Z`. No offsets |
| `tlp` | yes | `clear` `green` `amber` `amber-strict` `red` |
| `verdict` | yes | `malicious` `suspicious` `benign` `unknown` `informational` |
| `confidence` | yes | `high` `medium` `low` |
| `observables` | yes | **Minimum 1.** Normalized `<type>:<value>` |
| `relations` | no | `{type, from, to}` |
| `sources` | yes | **Minimum 1**, each with `retrieved` |
| `supersedes` | no | A single finding id, or `null` |
| `contradicts` | no | Array of finding ids |
| `tags` | no | kebab-case. **Weighted heavily by `exmem ask` — use them** |

Arrays use **inline flow style** (`[a, b]` or `- {k: v}`). Not nested blocks.

---

## Observable types

| Type | Example | Normalize to |
|---|---|---|
| `ipv4` | `203.0.113.45` | no port, no CIDR |
| `ipv6` | `2001:db8::1` | lowercase, compressed |
| `cidr` | `203.0.113.0/24` | network address |
| `domain` | `acme.example` | lowercase, no trailing dot |
| `url` | `https://x.example/a` | lowercase scheme+host, keep path case |
| `email` | `a@x.example` | lowercase |
| `md5` `sha1` `sha256` | hex | lowercase |
| `ssdeep` | fuzzy hash | as-is |
| `asn` | `13335` | number only, **no `AS` prefix** |
| `jarm` | 62 hex | lowercase |
| `ja3` `ja4` | fingerprint | lowercase |
| `cert-sha1` | 40 hex | lowercase |
| `cve` | `CVE-2026-1234` | **uppercase** |
| `attack` | `T1190` `T1566.001` `TA0001` | **uppercase** — MITRE ATT&CK |
| `cwe` | `CWE-89` | **uppercase** |
| `mutex` `regkey` `filename` `useragent` `wallet` | string | as-is |

### Record MITRE techniques as observables, not prose

`attack:T1190` behaves exactly like an IP — a canonical identifier that recurs
across cases. Putting it in `observables:` rather than describing it in the body
means `exmem lookup attack:T1190` can answer *"which other cases used this
technique?"* — cross-case campaign detection, for free.

If you map TTPs during an investigation, **always** put the IDs in
`observables:`.

### Refanging is mandatory in frontmatter

`domain:acme[.]example` and `domain:acme.example` will not merge. Refang before
storing.

| Defanged | Store as |
|---|---|
| `hxxp://` | `http://` |
| `[.]` `(.)` `{.}` | `.` |
| `[:]` | `:` |
| `[@]` `(at)` | `@` |

**In the body prose, defang freely** — it prevents accidental clicks. The rule
applies only to `observables:` and `relations:`.

---

## Relation types

`resolves-to` · `communicates-with` · `hosts` · `indicates` · `uses` ·
`attributed-to` · `targets` · `downloads` · `drops` · `same-as` · `related-to`

`from` and `to` must both be valid normalized observable references.

Use `related-to` sparingly — it is the fallback. If most of your edges are
`related-to`, you are not saying anything the graph can use.

---

## Sources

```yaml
sources:
  - {tool: shodan, retrieved: 2026-08-12T13:44:00Z, ref: "host/203.0.113.45"}
  - {tool: manual, retrieved: 2026-08-12T13:50:00Z, note: "cross-checked exit list"}
```

**Tools:** `shodan` `virustotal` `abuseipdb` `urlscan` `whois` `crtsh`
`passivedns` `misp` `opencti` `siem` `sandbox` `manual` `osint`

**`retrieved` is when the DATA was pulled**, not when you wrote the finding. It
must not be later than `created`.

Never invent one. If you did not pull it, you do not have it. A finding nobody
can re-check is worthless within weeks.

`sources: []` is invalid — the schema rejects it. That is the anti-hallucination
gate, and it is not negotiable.

---

## The four body sections

All four required, exact headings, this order.

**`## Claim`** — one or two sentences, testable. Not a summary of your process.

**`## Evidence`** — bullets, each naming the tool behind it. If a line has no
tool behind it, it is assessment, not evidence.

**`## Assessment`** — what it means and what the next analyst should do. This is
where you say "block it", "monitor it", "this is where I would look next".

**`## Pre-empt`** — what you did **not** check.

### Pre-empt is the one people get wrong

It feeds the **Known gaps** block on every future lookup of these observables.
It is how the next analyst knows where to start.

Bad:
```markdown
## Pre-empt
None.
```

Good:
```markdown
## Pre-empt
NOT checked whether this IP was a Tor exit node on the incident date. Nodes
enter and leave the exit list; today's membership does not prove membership
then. Historical snapshots exist and should be checked before closing.
NOT checked passive DNS for domains that previously pointed here.
```

Start each line with `NOT` so it is picked up by the gaps aggregator.

"None" is never true. If you genuinely checked everything, say what you checked
and why nothing remains.

---

## Correcting a colleague

| Use | When | Effect |
|---|---|---|
| `supersedes: <id>` | Their finding was **wrong** | Drops from consensus, stays on disk |
| `contradicts: [<id>]` | You **disagree**, both evidenced | Both stand, observable flagged disputed |

**Supersede a mistake. Contradict a disagreement.**

If their observation was real and only the interpretation differs, that is
`contradicts`. Do not supersede someone's independent judgement because you
reached a different conclusion — the dispute flag is the correct outcome, not a
problem to avoid.

Superseding is appropriate when the original author themselves flagged it as
unconfirmed, or when new evidence plainly refutes it.

---

## Confidence

For **your verdict**, not your enthusiasm.

An observable's aggregate confidence is the **lowest** among the findings that
agree with it. Filing `high` on something a colleague marked `medium` leaves the
rollup at `medium` — a conclusion is only as strong as its weakest support, and
inflating your own number changes nothing except how you look.

---

## Before you show the analyst

- [ ] Every source has a real `retrieved` timestamp
- [ ] `author` is the human, `agent`/`model` are you
- [ ] Observables refanged and normalized
- [ ] MITRE technique IDs in `observables:`, not only in prose
- [ ] `## Pre-empt` says something true
- [ ] TLP correct — **RED is refused outright**
- [ ] No client names, internal addressing, or staff identity
- [ ] `supersedes` vs `contradicts` chosen deliberately
