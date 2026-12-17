# EXmemory — Push

Harvest findings from **this session**, show them to the analyst for approval,
then file them to team memory.

`exmem` is at `{{EXMEM_PATH}}` (or on PATH).

---

## When this fires

`/exmemory-push`, `/ecm-push`.

This is an explicit command. **Never push without being asked**, and never as a
side effect of some other task.

---

## The one rule that outranks everything else

> **Show the analyst every draft and get an explicit yes before anything is
> written.**

Filing to team memory is an outward-facing action. Whatever you file becomes
what every colleague sees when they look that indicator up next month. A wrong
finding does not stay wrong in isolation — it propagates into every
investigation that follows.

No exceptions. Not for "obvious" findings, not when the analyst seems in a
hurry, not when you are confident.

---

## Step 1 — Harvest the session

Read back over the whole conversation. Collect everything that qualifies as a
finding:

**Qualifies:**
- An indicator you enriched and reached a verdict on
- A relationship you established — domain resolves to IP, hash indicates malware
- Infrastructure you clustered or fingerprinted
- **A dead end.** "This IP is a Tor exit node, do not attribute traffic to it"
  is one of the most valuable things you can file. Negative results save the
  next analyst hours and almost nobody records them.
- A correction to something already in memory

**Does not qualify:**
- Anything with no tool evidence behind it
- Restating what a lookup already told you — that is already in memory
- Speculation, hunches, or attribution you cannot evidence
- Work in progress with no conclusion yet

Group by **case**. One finding per distinct claim — do not bundle three
unrelated conclusions into one file.

## Step 2 — Check what already exists

For every observable you are about to file on:

```bash
exmem lookup <ioc>
```

This tells you whether you are **adding**, **correcting**, or **disagreeing** —
and those need different frontmatter.

| Situation | What to set |
|---|---|
| New indicator, or new detail on a known one | nothing extra |
| An existing finding is **wrong** and you can show it | `supersedes: <id>` |
| You **disagree** but their evidence stands on its own | `contradicts: [<id>]` |

**Supersede a mistake. Contradict a disagreement.** Do not supersede another
analyst's independent judgement merely because you reached a different
conclusion — if their observation was real and only the interpretation differs,
that is `contradicts`, and the system will flag the observable as disputed.

## Step 3 — Draft

**Read `reference/FINDING-FORMAT.md` now** — it is in this skill's directory. It
carries the template, every field, the observable types, and the normalization
rules. Do not draft from memory; the details are exact and getting one wrong
means the push is rejected or, worse, silently fails to merge.

Write each finding to a temp file. Never into `findings/` directly — the CLI
assigns the path, validates, and runs the gate.

**The five people get wrong most often:**

1. `author` is **the human you are working for**. `agent` and `model` are you.
2. `retrieved` is when the **data was pulled**, not when you wrote this. Never
   invent one.
3. Observables must be **refanged** in frontmatter — `[.]` breaks merging.
   Defang freely in the prose.
4. **MITRE technique IDs go in `observables:`** as `attack:T1190`, not only in
   the body. That is what makes them pivot across cases.
5. `## Pre-empt` must say what you did **not** check. "None" is never true.

## Step 4 — Self-gate

Check every draft before showing it:

| Check | If it fails |
|---|---|
| Tool evidence, not inference? | Mark it clearly as inferential — expect it to be staged |
| TLP correct? | TLP:RED is refused. Stop and tell the analyst |
| Client name, internal IP, staff identity? | Redact before showing |
| `retrieved` on every source? | Go get it, or drop the source |
| `## Pre-empt` genuinely filled? | Write it properly |

## Step 5 — SHOW THE ANALYST. WAIT.

Present every draft in full. For each one, state plainly:

1. **The claim**, in one sentence
2. **Which case** it files under
3. **The verdict and confidence**
4. **What it will do to existing memory** — new indicator? supersedes someone?
   creates a dispute?
5. **Anything you are unsure about** — say so here, not after it is filed

Then ask, explicitly, whether to push. Offer: push all, push some, edit, or
cancel.

**Do not proceed on silence, on "ok" without context, or on your own judgement
that it is obviously fine.**

## Step 6 — Push

Once approved, one command per finding:

```bash
exmem push --file /tmp/finding.md
```

Exit `0` = filed. Exit `3` = staged or rejected — **still report it**, that is
not a failure to hide.

The gate decides:

| Decision | Meaning |
|---|---|
| `push` | Filed. Whole team sees it immediately |
| `stage` | Held in `_pending/` for human review. The reason is printed |
| `reject` | Refused. Only an audit record is kept — **the content is not stored** |

## Step 7 — Report what changed for the team

`exmem push` prints what your finding connected. **Relay this — it is the
payoff, and the analyst will not see it otherwise.**

```
NEW CROSS-CASE LINKS
 * INC-2026-0098 <-> INC-2026-0142
   via ipv4:203.0.113.45

new to team memory: ipv4:10.20.30.40

NOW DISPUTED
 ! ipv4:185.220.101.47
```

Explain what each means:

- **New cross-case links** — your finding just connected two cases that were
  unrelated a moment ago. This is often the most important thing to come out of
  an investigation, and it happens automatically.
- **New to team memory** — indicators nobody had recorded before.
- **Now disputed** — your verdict differs from an existing one. Both stand. Say
  which colleague you disagree with so they can be told.

Finish with the finding IDs, so the analyst can refer to them later.

---

## What not to do

- **Do not push without explicit approval.** This is the whole point of the skill.
- Do not write into `findings/`, `observables/`, `cases/`, `_index/` or `graph/`
  by hand. Findings are immutable once filed; the rest is generated and will be
  overwritten on the next index.
- Do not push TLP:RED. Ever.
- Do not file a claim your sources do not support. One hallucinated finding
  poisons every investigation that follows it — the next analyst will look it
  up, see it, and believe it.
- Do not invent a `retrieved` timestamp.
- Do not silently skip a finding the analyst approved. If a push fails, say so.
