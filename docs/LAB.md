# EXmemory — Analyst Lab

**A hands-on guide. Read the first two pages, then work through the labs.**

| | |
|---|---|
| **Audience** | Analysts joining the team, or anyone who will file findings |
| **Time** | ~35 minutes for all seven labs |
| **You need** | A terminal, an AI coding agent, and server access |
| **Version** | 0.1 |

---

## Contents

- [Part 1 — What this is](#part-1--what-this-is)
- [Part 2 — Prerequisites](#part-2--prerequisites)
- [Part 3 — Installation](#part-3--installation)
- [Part 4 — The labs](#part-4--the-labs)
- [Part 5 — Daily workflow](#part-5--daily-workflow)
- [Part 6 — Writing findings people can use](#part-6--writing-findings-people-can-use)
- [Part 7 — Troubleshooting](#part-7--troubleshooting)
- [Part 8 — FAQ](#part-8--faq)

---

# Part 1 — What this is

## The one-line version

EXmemory is where the team's investigative findings live, so your AI agent can
read what colleagues already worked out — and file what you work out — no matter
which agent anyone uses.

## The problem it exists for

You get an alert on an IP. You enrich it: Shodan, VirusTotal, passive DNS. You
reach a conclusion. You write your report. You close the case.

**Where did the reasoning go?** Into a chat log only you can see.

Six weeks later a colleague gets an alert on the same IP and starts from zero.
Or worse — reaches the opposite conclusion, and neither of you ever finds out.

That happens four ways:

| | What goes wrong |
|---|---|
| **Repeated work** | You spend two hours on something a colleague finished last month |
| **Silent contradiction** | Two analysts, opposite verdicts, neither knows |
| **Missed pivots** | Two cases share an artifact. Nobody notices. A campaign reads as two unrelated incidents |
| **Lost dead ends** | *"I checked, it's nothing"* is the most useful thing to inherit — and nobody writes it down |

The last one is the expensive one. A note saying *"this IP is a Tor exit node,
don't attribute traffic to it"* saves the next person hours. It also feels like a
non-result, so it never gets filed.

## How it works, in 60 seconds

Two kinds of thing.

**Observables** are objective — an IP, a hash, a domain, a TLS fingerprint. One
IP is **one node, forever**, no matter how many people look at it.

**Findings** are your assertion about an observable, at one moment, with your
evidence. Three analysts examining the same IP produce **three findings, all
kept**.

```
finding: faiz   says malicious  ─┐
finding: siti   says suspicious ─┼─→  ipv4:185.220.101.47
finding: ammar  says benign     ─┘    consensus: benign
                                       disputed: true
```

Findings are never merged or overwritten. The system combines them **when you
read**, and if analysts disagree it says so instead of picking a winner.

That is the part most memory systems get wrong. In threat intel, two people can
read the same evidence and reach different conclusions, and **both can be
defensible**. EXmemory shows you both and lets you decide.

## What you actually do with it

Two commands in your AI agent:

| Command | When |
|---|---|
| `/exmemory-read` | **Before** you investigate anything |
| `/exmemory-push` | **After** you've concluded something worth keeping |

Everything else is detail.

---

# Part 2 — Prerequisites

## Check these first

```bash
node --version
```

Need **v18 or higher**. If missing, install from nodejs.org or via your package
manager.

```bash
ssh <server> echo ok
```

Should print `ok` without asking for a password. If it prompts, your SSH key is
not set up — ask the team lead.

## You also need

- **An AI coding agent** — Claude Code, Cursor, Copilot, Codex, Antigravity, or
  Zed. Any of them. Which one is genuinely your choice.
- **Your server username** — this becomes the `author` on everything you file.

## What you do *not* need

No database, no Docker, no vendor account, no API key, no browser extension.

---

# Part 3 — Installation

Three steps. Under five minutes.

## Step 1 — Get the toolchain

```bash
git clone <repo-url> ~/exmemory && cd ~/exmemory
```

Or copy the directory from the server. There is nothing to build and nothing to
install — the scripts have zero dependencies.

Then build the lab index once:

```bash
node ~/exmemory/bin/exmem-index.mjs --root ~/exmemory/lab
```

A fresh clone ships the lab findings but not the index built from them —
derived files are not kept in version control. Takes under a second, and you
only do it after cloning or pulling.

```
8 findings · 15 observables · 3 cases
```

## Step 2 — Point at the team server

The server address already ships in the repo, in `exmem.conf`. You only add
your own name:

```bash
echo "author = your-username" > ~/.exmem.conf
```

**`author` matters.** It is the name attached to every finding you file, and
accountability attaches to a person, not to a tool. Use the same name your
colleagues would recognise — and never put it in the tracked `exmem.conf`, or
every colleague's findings would carry it.

Config files **layer**, later wins: `exmem.conf` (team) → `~/.exmem.conf`
(you) → environment → flags.

Verify:

```bash
~/exmemory/bin/exmem config
```

You want:

```
  mode         remote
  remote       exmem@your-server
  root         /srv/exmemory
  author       your-username
  config_file  repo + home
```

If `mode` says `local`, the repo's `exmem.conf` is missing or has no `remote` —
`git pull` and check. If `author` is null, your `~/.exmem.conf` did not get
written.

## Step 3 — Put `exmem` on PATH and install the skills

```bash
sudo ln -s ~/exmemory/bin/exmem /usr/local/bin/exmem
```

```bash
node ~/exmemory/bin/exmem-build-skill.mjs
```

That writes the skill for **every agent it finds on your machine**:

```
wrote  exmemory-read -> Claude Code   ~/.claude/skills/exmemory-read/SKILL.md
wrote  exmemory-read -> Cursor        ~/.cursor/skills-cursor/exmemory-read/SKILL.md
wrote  exmemory-push -> Claude Code   ~/.claude/skills/exmemory-push/SKILL.md
wrote  exmemory-push -> Cursor        ~/.cursor/skills-cursor/exmemory-push/SKILL.md
```

Open your agent. Type `/exmemory-read`. If it appears, you are done.

> **Using an agent not listed?** Any agent honouring the `AGENTS.md` convention
> can read `AGENTS-read.md` and `AGENTS-push.md` from the repo root. Point it
> there.

---

# Part 4 — The labs

Work through these in order. Every command is safe — labs 1 to 4 are read-only.
Only lab 5 writes, and only after you approve.

**Add `--lab` to every command in this Part.** It points at the fictional
training corpus in `lab/` instead of the team server:

```bash
exmem --lab lookup 185.220.101.47
```

The corpus has 8 findings across 3 cases by 4 analysts. **All data is
fictional** (RFC 5737 documentation IPs, RFC 2606 `.example` domains) except one
genuinely public Tor exit range, used deliberately because the lesson only lands
with a real example. See [`lab/README.md`](../lab/README.md).

> **Why a separate directory.** The real store keeps findings in `findings/`.
> If the lab used the same path there would be nothing in the layout telling a
> fictional finding from a real one — same directory, same filename pattern,
> same author names. The repository root has no `findings/` at all, and
> `.gitignore` blocks one from appearing.
>
> Drop `--lab` and you are talking to the team server, which starts empty and
> only ever holds real work.

---

## Lab 1 — Your first lookup, and your first disagreement

```bash
exmem --lab lookup 185.220.101.47
```

You should see:

```
ipv4:185.220.101.47
  consensus: benign  confidence: high  3 finding(s), 2 active  [DISPUTED]
  seen: 2026-06-14 .. 2026-08-07   cases: INC-2026-0098, INC-2026-0142
  ! active findings do not agree — read both sides before acting
```

### What you are looking at

**`[DISPUTED]`** — two analysts reached opposite conclusions and both findings
still stand.

- **Faiz, June:** the IP scanned our perimeter, VirusTotal 3/94 → `malicious`
- **Ammar, August:** ports 9001/9030 open, on the official Tor exit list → `benign`

**Both observations are real.** The scanning genuinely happened. Only the
*attribution* was wrong.

**`3 finding(s), 2 active`** — the third, by Siti, was **superseded**. She wrote
that the IP looked suspicious but explicitly flagged it as needing confirmation.
Ammar confirmed it, so hers dropped out of the vote.

**`consensus: benign`** — but read the warning line. This is a majority call, not
a settled fact.

### The part that saves you time

Scroll to the bottom:

```
  Known gaps (what nobody checked)
   - NOT checked whether this IP was a Tor exit node on the actual incident dates
   - NOT re-examined the `Received` header chain
   - NOT checked passive DNS.
```

That is assembled automatically from every finding on this node. It tells you
**where to start** instead of where someone already finished.

> **Try it:** `exmem lookup '185.220.101[.]47'` — defanged input resolves to the
> same node. Paste IoCs straight out of a report; you never need to clean them.

---

## Lab 2 — Pivoting across cases

```bash
exmem --lab pivot 185.220.101.47 --hops 2
```

Look at the last line:

```
9 node(s) reached across 3 case(s): INC-2026-0098, INC-2026-0142, INC-2026-0151
```

**Three cases** — but this IP only appears in two of them. Two hops out reaches a
third through shared infrastructure.

Now the important one:

```bash
exmem --lab lookup jarm:2ad2ad0002ad2ad00042d42d0000009f2c4a1b8e3d5f7061928374a5b6c7d8
```

```
cases: INC-2026-0142, INC-2026-0151
```

That TLS fingerprint appears in a July phishing case and an August one. **Different
domain, different IP, different hosting provider, different pretext, 36 days
apart, different analyst.**

Nobody linked those cases by hand. They share one artifact, so the system
connected them.

**This is what EXmemory is for.** Without it, the July analyst's work sits in a
closed session and the August wave reads as an unrelated incident.

---

## Lab 3 — Asking a question

`lookup` needs an indicator. When you have a *question*, use `ask`.

First see the limitation of literal search:

```bash
exmem --lab search "phishing targeting finance"
```

```
no findings matching "phishing targeting finance"
```

Zero — even though several findings are exactly about that. Substring matching
only finds your literal wording.

Now:

```bash
exmem --lab ask "phishing campaigns targeting finance"
```

```
MATCHED 7 finding(s) across 2 case(s)

 [ 37] 2026-07-02  siti/manual  INC-2026-0142  malicious/high
       f-20260702-091500-siti-4b1e2f08
       A credential-phishing email impersonating our finance vendor...
       matched: phishing, targeting, finance
```

`ask` scores across claims, tags, cases, authors and observables, then pulls in
the rest of each matching case for context, and the observables they name. It
ends with the **open gaps** across everything it matched.

Mixed English and Bahasa works — filler words are stripped:

```bash
exmem --lab ask "ada tak kita pernah check Tor exit node"
```

```
terms: check, tor, exit, node
MATCHED 9 finding(s)
```

> **Important:** `ask` returns **material, not an answer**. Your AI agent reads it
> and writes the answer. That is why there is no LLM in the CLI — you already have
> one in your editor, and putting a second one on a server holding CTI data would
> be a cost and a risk for no benefit.

---

## Lab 3b — MITRE techniques are observables too

If your team maps TTPs, record the technique IDs in `observables:` — not only in
the prose.

```yaml
observables:
  - attack:T1190        # Exploit Public-Facing Application
  - attack:T1566.001    # Spearphishing Attachment
  - attack:TA0001       # Initial Access (tactic)
  - cwe:CWE-89          # SQL Injection
```

A technique ID behaves exactly like a TLS fingerprint: a canonical identifier
that recurs across cases. Recorded as an observable, it pivots:

```bash
exmem --lab lookup attack:T1190
```

> *"This technique appears in 4 cases. Three are government portals. Two share
> the same JARM."*

That is cross-case campaign detection, and it costs nothing extra — the same
dedup and pivot engine that handles IPs handles techniques.

**Format is strict and case matters:** `T1190` not `t1190`, `CWE-89` not `89`.
Lowercase input is normalized on lookup, but the validator rejects malformed IDs
outright.

*(The example corpus has no `attack:` findings yet — it predates the feature.
Yours will be the first.)*

---

## Lab 4 — Using it through your agent

Everything so far was the raw CLI. In practice you use your agent.

Open your AI agent and type:

```
/exmemory-read what do we know about 185.220.101.47
```

Instead of raw output you get a written answer: the disagreement stated first,
both sides named, the reusable lesson, the cross-case link, and the gaps ranked
by which would actually change the assessment.

**Every claim carries a finding ID.** That is a rule in the skill:

> Every assertion you make from team memory must carry the finding ID that
> supports it. If you cannot cite it, you may not claim it.

An uncited claim from an AI is indistinguishable from a hallucination. Citations
make it checkable.

### Also try

```
/exmemory-read have we seen any burner domains registered days before use
```

The agent decides between `lookup`, `ask` and `pivot` on its own.

---

## Lab 5 — Filing your first finding

Now the write path. **Nothing gets filed without your explicit approval** — the
lab is safe.

In a fresh agent session, do a small piece of real work. Then:

```
/exmemory-push
```

The agent will:

1. **Read back over the session** and collect what qualifies as a finding
2. **Check existing memory** for each observable — are you *adding*, *correcting*,
   or *disagreeing*?
3. **Draft** each finding in the required format
4. **Self-check** — tool evidence? TLP correct? client data? timestamps?
5. **Show you every draft and stop**

At step 5 it tells you the claim, the case, the verdict, **what it will do to
existing memory**, and anything it is unsure about. Then it waits.

Your options: **push all**, **push some**, **edit**, or **cancel**.

> The stop is unconditional. Not for "obvious" findings, not when you are in a
> hurry, not when the agent is confident. If it ever files without asking, that
> is a bug — report it.

### What happens after you approve

```
PUSH  f-20260809-090000-ammar-3c7f2a91
  -> findings/2026/08/09/f-20260809-090000-ammar-3c7f2a91.md
  index rebuilt

  NEW CROSS-CASE LINKS
   * INC-2026-0098 <-> INC-2026-0142
     via ipv4:203.0.113.45

  new to team memory: domain:billing-verify-acme.example
```

Three things to read:

- **New cross-case links** — your finding just connected two cases that were
  unrelated a second ago. Often the most valuable output of an investigation.
- **New to team memory** — indicators nobody had recorded.
- **Now disputed** — your verdict differs from a colleague's. Both stand. Tell them.

### If it gets held

```
STAGE  _pending/f-...
       sources_all: manual, confidence: high — High confidence with no tool corroboration
```

Not a failure. The gate holds findings that assert more than their sources
support, for a human to review. Add tool evidence or lower your confidence.

**TLP:RED is refused outright** and its content is never stored — only an audit
record.

---

## Lab 6 — The dashboard

The CLI answers questions. The dashboard shows the shape of things.

```
http://intel-server/exmemory/
```

| Panel | What it is for |
|---|---|
| **Awaiting review** | Findings the gate held. **Someone has to action these** |
| **Disputed** | Observables where analysts disagree. Needs a human call |
| **Recent findings** | What the team has been working on |
| **Cases** | Each case, and which others it links to |
| **Search** | Same defanging as the CLI |

Click a disputed observable → both sides, plus a radial map of what connects to
it. Click a case → a hub view of every observable its findings name, with
**amber rings** on anything that also appears in another case.

The graph shows the neighbourhood of one node, never the whole corpus. A
500-node hairball is unreadable; a neighbourhood stays legible forever.

There is **no chat box** here on purpose. Your agent is the chat.

---

# Part 5 — Daily workflow

## Starting an investigation

**Always begin with a lookup.** Every indicator in the ticket, before any
enrichment.

```
/exmemory-read <paste the indicators>
```

If there is a hit, your work starts at the **gaps**, not the beginning.

## During

Note which tool produced each fact **and when you pulled it**. You will need the
retrieval timestamp when filing, and reconstructing it later is guesswork.

## Finishing

```
/exmemory-push
```

Review the drafts. Approve, edit, or cancel.

## What is worth filing

**File these:**

- A verdict you reached on an indicator
- A relationship you established
- Infrastructure you clustered or fingerprinted
- **A dead end** — the most valuable and least filed thing
- A correction to something already in memory

**Do not file:**

- Anything with no tool evidence
- A restatement of what a lookup already told you
- Speculation or attribution you cannot evidence
- Work in progress with no conclusion

---

# Part 6 — Writing findings people can use

The agent drafts for you, but you approve — so know what good looks like.

> **The agent reads the full field spec from
> `reference/FINDING-FORMAT.md`**, shipped inside the skill directory. It opens
> that file only when drafting, which is why the protocol itself stays short.
> You do not need to memorise the format — but you do need to know what good
> looks like, because you are the one approving it.

## The four sections

```markdown
## Claim
One or two sentences. Testable.

## Evidence
Bullets. Name the tool behind each fact.

## Assessment
So what. What the next analyst should do.

## Pre-empt
What you did NOT check.
```

## `Pre-empt` is the one that matters

It is the easiest to skip and the most expensive to lose. It is also what feeds
the **Known gaps** block on every lookup.

**Bad:**
```markdown
## Pre-empt
None.
```

**Good:**
```markdown
## Pre-empt
NOT checked whether this IP was a Tor exit node on the actual incident date.
Nodes enter and leave the exit list; today's membership does not prove
membership then. Historical snapshots exist and should be checked before
INC-2026-0098 is formally closed.
NOT checked passive DNS for domains that previously pointed here.
```

Same length. Only one is useful.

Without it, the next analyst assumes you were thorough — and that coverage never
happened.

## Correcting a colleague

Two mechanisms. Choose deliberately.

| | Use when | Effect |
|---|---|---|
| **`supersedes`** | Their finding was **wrong** | Drops from consensus, stays on disk |
| **`contradicts`** | You **disagree**, both evidenced | Both stand, observable flagged disputed |

**Supersede a mistake. Contradict a disagreement.**

Do not supersede someone's independent judgement just because you reached a
different conclusion. If their observation was real and only the interpretation
differs, that is `contradicts` — and the dispute flag is the correct outcome,
not a problem to avoid.

## Confidence, honestly

`high` / `medium` / `low` — for **your verdict**, not your enthusiasm.

Note that an observable's aggregate confidence is the **lowest** among the
findings that agree with it. If you file `high` on something a colleague marked
`medium`, the rollup stays `medium`. A conclusion is only as strong as its
weakest support, and inflating your own number will not change that.

## Timestamps

`retrieved` is when the **data was pulled**, not when you wrote the finding.

**Never invent one.** If you did not pull it, you do not have it. A finding
nobody can re-check is worthless within weeks.

---

# Part 7 — Troubleshooting

**`unknown command: 1.2.3.4`**
You are on an old build where a value-less flag swallowed the next word. Update
your clone — flags now work in any position.

**Lookups return nothing after I configured the server**
Expected: the server starts empty. Use `--local` for the lab corpus, or file
some real findings.

**`no observables/` after adding a server config**
You used `--local` on an old build, which kept the server's `root` and looked
for `/srv/exmemory` on your laptop. Update your clone; `--local` now falls back
to your own repo.

**`no observables/ — run: node bin/exmem-index.mjs`**
A fresh clone has no index. Run that command once. Derived files are not in git
because they are rebuilt from `findings/` in under a second.

**`exmem: command not found`**
The symlink is missing. Use the full path `~/exmemory/bin/exmem`, or redo Step 3.

**`exmem config` says `mode local` when it should be remote**
`~/.exmem.conf` was not found or has a typo. Check with `cat ~/.exmem.conf`.

**`ssh could not reach <host>`**
Test directly: `ssh <host> echo ok`. If that prompts for a password, your key is
not installed on the server.

**Exit code 2 from `lookup` or `ask`**
Not an error. It means **no record** — the indicator is new to the team. That is
useful information.

**`author mismatch` when pushing**
The `author` in your config does not match the one in the draft. Fix whichever is
wrong; the CLI will not silently rewrite it.

**Push says `already exists`**
Findings are immutable. You cannot re-file an ID. If you need to change
something, file a new finding that `supersedes` the old one.

**Dashboard shows "graph.json not loaded"**
The page is being opened as a file. It must be served over HTTP.

**My finding was staged, not pushed**
Read the reason line. Usually: high confidence with no tool corroboration. Add
evidence or lower the confidence.

---

# Part 8 — FAQ

**Does this replace MISP / OpenCTI?**
No. Those hold *mature, confirmed* indicators for cross-organisation sharing.
This holds **working memory** — half-finished notes, dead ends, "I checked this,
don't bother". Different job. An EXmemory finding should *reference* a MISP entry,
not duplicate it.

**Do I have to switch agents?**
No. That is the entire point. The findings are plain Markdown with a fixed
schema, so a finding written by Cursor reads identically to one written by Claude
Code.

**What if I disagree with something in memory?**
File a finding that `contradicts` it. Both stand, the observable is flagged
disputed, and the next reader sees both sides. Disagreement is a contribution,
not a problem.

**Can I delete a finding?**
No. Findings are immutable and nothing is ever deleted — that is the audit
record. Supersede it instead.

**Can I read another team's findings?**
Everyone with server access reads everything. There is no per-analyst scoping
today. **TLP:RED never enters the store at all** — keep it out.

**What if the server goes down?**
The store is plain Markdown files. `rsync` a read-only copy anywhere and you can
still read everything with a text editor.

**Why is there no chat box on the dashboard?**
Your agent is the chat. Adding one would need an LLM API key on a server holding
CTI data, a backend process, per-query cost, and a second place answers get
generated from — which can then disagree with what your agent tells you.

**Why does the agent stop and ask before pushing?**
Because what you file is what every colleague sees when they look that indicator
up next month. One wrong finding does not stay wrong in isolation — the next
analyst looks it up, sees it, and believes it.

**How big can this get?**
Comfortable to about 5,000 findings, workable to 20,000. At roughly 12,000 a year
for a ten-person team, that is two to three years before a real database is
needed. The frontmatter is already structured, so migration is a day's work.

---

## Where to go next

| Document | For |
|---|---|
| `SCHEMA.md` | The full finding format specification |
| `docs/REPORT.md` | Design rationale, architecture, open questions |
| `README.md` | Repository layout and test status |

Questions, or something behaving oddly? Raise it with the team — especially if
an agent ever files without asking you first.
