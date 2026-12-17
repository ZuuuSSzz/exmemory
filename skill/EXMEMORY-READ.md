# EXmemory — Read

Look up what the team already knows, before doing any new work.

This skill is **read-only**. It never writes to team memory. To file a finding,
use `/exmemory-push`.

`exmem` is at `{{EXMEM_PATH}}` (or on PATH).

---

## When this fires

`/exmemory-read`, `/ecm-read`, `/exmemory` — or automatically whenever a task
names an indicator: an IP, domain, URL, file hash, email address, ASN, CVE, TLS
fingerprint, or certificate.

**Run this before any enrichment, any external API call, and any answer.**

---

## What to do

### 1. Extract every indicator in the task

IPs, domains, URLs, hashes, emails, ASNs, CVEs, JARM/JA3 fingerprints,
certificate thumbprints. Include ones the user mentioned in passing.

### 2. Look each one up

```bash
exmem lookup <ioc>
```

Input is refanged automatically — `185.220.101[.]47`, `185.220.101.47` and
`ipv4:185.220.101.47` all resolve to the same node.

Exit `0` = known. Exit `2` = no record, which is **not an error** — it means the
indicator is new to the team and worth investigating properly.

### 3. Report what came back, in this order

**a. DISPUTED first, if present.** A disputed observable means analysts reached
different conclusions and both findings still stand. Say so before anything
else, name both sides, and never present the consensus as settled fact.

> "Two analysts disagree on this IP. Majority says benign — Ammar found it is a
> Tor exit node on 2026-08-07. But Faiz recorded it as malicious in June after
> it scanned our perimeter. Both findings are active."

**b. The consensus verdict and confidence.**

**c. Who looked, when, and with which tool.** Sourcing and recency matter more
than the verdict — a `high` confidence call from six months ago on volatile data
is weaker than a `medium` from yesterday.

**d. The Known gaps block.** This is the highest-value output. It aggregates the
`## Pre-empt` section from every finding on that node — a list of what **nobody**
has checked yet. Report it, and treat it as the recommended starting point.

### 4. Pivot

A single indicator is rarely the whole picture.

```bash
exmem pivot <ioc> --hops 2
```

**If the pivot reaches a different case, say so explicitly and prominently.**
Two cases sharing an artifact is the single most valuable signal this system
produces — it is often the difference between "an incident" and "a campaign".

### 5. For a question rather than an indicator

When the task is a question — *"what phishing campaigns have we seen targeting
finance?"*, *"has anyone looked at burner domains?"* — use `ask` instead of
`search`.

```bash
exmem ask "phishing campaigns targeting finance"
```

`search` is a literal substring match and will miss anything not phrased the
way the finding was written. `ask` scores across claims, tags, cases, authors
and observables, then expands twice: it pulls in the rest of each matching
case for context, and the observables those findings name.

**`ask` returns material, not an answer. You write the answer.** That is the
division of labour: the CLI does retrieval, you do synthesis. Read the bundle,
weigh it, and write prose — do not paste the tool output at the user.

Other reads:

```bash
exmem case INC-2026-0142      # full case timeline + linked cases
exmem search "exact phrase"   # literal substring, when you know the wording
exmem recent --limit 10       # what the team has been working on
exmem stats                   # corpus summary
```

Add `--json` to any command when you need to process the output rather than
read it.

---

## Cite every claim

**Every assertion you make from team memory must carry the finding ID that
supports it.** If you cannot cite it, you may not claim it.

> "185.220.101.47 is a Tor exit node — ports 9001/9030 open, present in the
> official exit list (`f-20260807-102400-ammar-a3f91c04`, ammar, 2026-08-07).
> Faiz recorded it as malicious in June after perimeter scanning
> (`f-20260614-083000-faiz-c4d8a721`); that finding is still active."

This is not bureaucracy. An analyst acting on what you tell them needs to know
**which colleague, on what date, using which tool** stood behind each statement
— because that is what they will re-check when it matters, and what they will
need if it turns out to be wrong.

It also makes you falsifiable. An uncited claim from an AI is indistinguishable
from a hallucination, and in this domain the two have very different costs.

When you state something from your own knowledge rather than from memory, say
so explicitly and mark it as uncited.

---

## The rule

**Never investigate from scratch when the team already has the answer.**

An analyst repeating work someone finished last month is the exact failure this
system exists to prevent. If a lookup hits, your job starts at the gaps, not at
the beginning.

Equally: **do not answer from your own knowledge when `exmem lookup` has an
entry.** The team's record wins over your priors. If you disagree with a
recorded finding, say so — that is a legitimate contribution — but file it
through `/exmemory-push`, do not silently substitute your own view.

---

## What not to do

- Do not enrich before looking up.
- Do not present a `disputed` consensus as settled.
- Do not write anything. This skill reads only.
- Do not report "nothing found" as a failure — it is a useful result and it
  tells the user this indicator is genuinely new.
