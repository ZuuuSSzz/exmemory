# EXmemory — Flow

*Which file reads which file, start to finish. Two flows: READ and PUSH.*

---

## 0. File map — who writes what

Before the flows, understand the **two classes of file**. Everything else follows from this.

```mermaid
flowchart LR
    subgraph A["CLASS A — written by human/agent"]
        F["findings/2026/08/12/f-....md<br/>IMMUTABLE — never edited"]
    end

    subgraph TOOL["exmem-index.mjs"]
        IDX["read EVERY finding<br/>recompute"]
    end

    subgraph B["CLASS B — machine generated"]
        O["observables/ipv4/1.2.3.4.md"]
        C["cases/INC-2026-0200.md"]
        I["_index/observables.md"]
        G["graph/graph.json"]
    end

    F --> IDX
    IDX --> O
    IDX --> C
    IDX --> I
    IDX --> G
```

| | Class A | Class B |
|---|---|---|
| Example | `findings/**/*.md` | `observables/` `cases/` `_index/` `graph.json` |
| Written by | Agent (via `exmem push`) | `exmem-index.mjs` only |
| Editable? | **Never** | Delete it, regenerate whenever |
| If it is lost | Data gone forever | Run the indexer, back in a second |

**Remember one sentence:** *findings are written once, everything else is recomputed.*

---

## 1. Skill files — from source to agent

You write **one** source. The script renders it for each agent.

```mermaid
flowchart LR
    SRC1["skill/EXMEMORY-READ.md<br/>CANONICAL"] --> BUILD
    SRC2["skill/EXMEMORY-PUSH.md<br/>CANONICAL"] --> BUILD
    BUILD["exmem-build-skill.mjs"]

    BUILD --> CC1["~/.claude/skills/exmemory-read/SKILL.md"]
    BUILD --> CC2["~/.claude/skills/exmemory-push/SKILL.md"]
    BUILD --> CU1["~/.cursor/skills-cursor/exmemory-read/SKILL.md"]
    BUILD --> CU2["~/.cursor/skills-cursor/exmemory-push/SKILL.md"]
    BUILD --> AG["AGENTS-read.md / AGENTS-push.md<br/>every other agent"]
```

You **never** edit the files on the right. Edit the left, run `exmem-build-skill.mjs`.

`--check` fails if anything has drifted out of sync.

---

## 2. READ FLOW — from question to answer

### When it starts

| Use case | What the user types |
|---|---|
| An alert fires on one IP | `/exmemory-read 203.0.113.45` |
| A report hands you a list of IoCs | `/exmemory-read <paste them all>` |
| A question with no IoC in it | `/exmemory-read have we ever seen bank phishing?` |
| You want one case | `/exmemory-read INC-2026-0200` |

**Everything enters through the same door.** The agent decides which command to reach for.

### The whole flow

```mermaid
flowchart TB
    U(["User types /exmemory-read"]) --> S["Agent loads<br/>SKILL.md (read)"]
    S --> EX["Extract every IoC<br/>from the task"]

    EX --> D{"any IoC?"}
    D -->|yes| L["exmem lookup ioc"]
    D -->|no, it is a question| K["exmem ask question"]

    L --> CLI
    K --> CLI

    CLI["bin/exmem"] --> CFG["read ~/.exmem.conf<br/>local or remote?"]
    CFG --> RM{"remote?"}
    RM -->|yes| SSH["ssh to the server<br/>run the SAME exmem there"]
    RM -->|no| RD
    SSH --> RD

    RD["read files"] --> R1["observables/type/x.md<br/>rollup + consensus"]
    RD --> R2["findings/**/*.md<br/>detail + Pre-empt"]
    RD --> R3["graph/graph.json<br/>for pivoting"]

    R1 --> OUT["text output"]
    R2 --> OUT
    R3 --> OUT

    OUT --> P["exmem pivot 2 hops"]
    P --> SYN["THE AGENT writes the answer"]
    SYN --> ANS(["Answer + cited finding IDs"])
```

### What happens at each step

| Step | File read | Why |
|---|---|---|
| Agent loads the skill | `SKILL.md` (read) | Learn the protocol |
| `exmem lookup` | `~/.exmem.conf` | Which server? |
| | `observables/<type>/<x>.md` | Consensus, disputed flag, list of findings |
| | `findings/**/*.md` | Full claim + **Pre-empt** for the Known gaps block |
| `exmem pivot` | `graph/graph.json` | Edges, to walk two hops out |
| Agent writes the answer | *(none)* | Synthesis from what it has already read |

**The agent is the brain.** `exmem` only fetches material. There is no LLM in the CLI.

---

## 3. PUSH FLOW — from work to team memory

### When it starts

The user has finished investigating in a session. They type `/exmemory-push`.

**Not automatic. It must be asked for.**

```mermaid
flowchart TB
    U(["User types /exmemory-push"]) --> S["Agent loads<br/>SKILL.md (push)"]

    S --> H["STEP 1 — Harvest the session<br/>re-read the WHOLE conversation"]
    H --> Q["STEP 2 — exmem lookup<br/>every observable"]
    Q --> DEC{"what is this?"}
    DEC -->|new| N["nothing extra"]
    DEC -->|someone else is WRONG| SUP["supersedes: id"]
    DEC -->|I DISAGREE| CON["contradicts: [id]"]

    N --> DR
    SUP --> DR
    CON --> DR

    DR["STEP 3 — Draft"] --> REF["read reference/<br/>FINDING-FORMAT.md<br/>ONLY here"]
    REF --> TMP["write /tmp/finding.md"]

    TMP --> SG["STEP 4 — Self-gate<br/>evidence? TLP? PII? retrieved?"]
    SG --> SHOW["STEP 5 — SHOW THE USER"]

    SHOW --> WAIT{"THE USER DECIDES"}
    WAIT -->|cancel| STOP(["nothing is written"])
    WAIT -->|edit| DR
    WAIT -->|push| PUSH["STEP 6 — exmem push"]
```

**Step 5 is a wall.** The agent stops. No exceptions.

### What happens once the user says "push"

```mermaid
flowchart TB
    P["exmem push --file /tmp/finding.md"] --> V1["exmem-validate.mjs --as-input"]
    V1 --> LIB1["lib/finding.mjs<br/>parse frontmatter"]
    LIB1 --> OK1{"schema ok?"}
    OK1 -->|no| REJ1(["refused<br/>errors returned"])

    OK1 -->|yes| GATE["lib/gate.mjs"]
    GATE --> DEC{"decision"}

    DEC -->|reject| AUD["_rejected/id.txt<br/>AUDIT RECORD ONLY<br/>content NOT stored"]
    DEC -->|stage| PEND["_pending/id.md<br/>waits for a human"]
    DEC -->|push| WR["findings/2026/08/12/id.md"]

    PEND --> APR["exmem approve id<br/>a human releases it"]
    APR --> WR

    WR --> V2["validate AGAIN<br/>where it landed"]
    V2 --> OK2{"passes?"}
    OK2 -->|no| RB(["ROLLBACK<br/>file removed"])
    OK2 -->|yes| IDX["exmem-index.mjs"]

    IDX --> LOCK["lib/lock.mjs<br/>take the lock"]
    LOCK --> GEN["regenerate ALL of Class B"]
    GEN --> REPORT["diff the graph before/after"]
    REPORT --> OUTP(["report new links<br/>+ new observables<br/>+ new disputes"])
```

`approve` deliberately does **not** re-run the gate. The rule that staged the finding
asked for a human decision, and the approval is that decision; re-running it would hold
the same file forever. The finding is promoted byte-for-byte — Class A is immutable, so
an approval does not get to edit the claim it is approving.

### What the indexer regenerates

```mermaid
flowchart LR
    ALL["read EVERY findings/**/*.md"] --> CALC["compute consensus<br/>disputes<br/>edges<br/>open gaps"]
    CALC --> O["observables/**"]
    CALC --> C["cases/*.md"]
    CALC --> I["_index/*.md"]
    CALC --> G["graph/graph.json"]
    G --> DASH["the dashboard reads this"]
```

**On every push**, all of Class B is regenerated from scratch. Nothing is patched in place.

Open gaps are harvested here too: `lib/finding.mjs` reflows each `## Pre-empt` section and
splits it on the `NOT`/`BELUM` markers, so the CLI and the dashboard report the same gaps
from the same code.

---

## 4. Why merging happens at READ time

This is what lets ten people push at once without corruption.

```mermaid
flowchart TB
    subgraph W["AT WRITE TIME — no collisions"]
        A1["Ammar pushes<br/>f-...-ammar-a1.md"]
        A2["Siti pushes<br/>f-...-siti-b2.md"]
        A3["Nurul pushes<br/>f-...-nurul-c3.md"]
    end

    A1 --> X["3 DIFFERENT FILES<br/>unique names<br/>collision is impossible"]
    A2 --> X
    A3 --> X

    X --> IDX["indexer"]
    IDX --> M["ipv4:203.0.113.45<br/>consensus: malicious<br/>disputed: true<br/>3 findings"]
```

If the system tried to merge **at write time**, three people writing the same file would
corrupt it. Because merging happens **at read time**, three people write three files and
everyone is safe.

---

## 5. Where new changes land

Three additions that were discussed, and where they sit in this flow:

```mermaid
flowchart TB
    subgraph NEW["ADDITIONS"]
        AT["attack:T1190<br/>cwe:CWE-89<br/>new observable types<br/>DELIVERED"]
        K["kind: event/impact/technique<br/>a finding could anchor to a CASE<br/>rather than an observable"]
        OC["occurred:<br/>when it HAPPENED<br/>vs created: when it was written"]
    end

    K --> SCH["SCHEMA.md"]
    AT --> SCH
    OC --> SCH

    SCH --> VAL["exmem-validate.mjs<br/>enforces"]
    SCH --> IDXX["exmem-index.mjs<br/>uses it for rollup + timeline"]
    SCH --> REFF["skill/reference/<br/>FINDING-FORMAT.md<br/>agent reads it while drafting"]

    OC --> TL["exmem timeline INC-XXXX<br/>NEW COMMAND"]
```

`attack:` and `cwe:` are already in the schema and enforced by the validator. `kind:` and
`occurred:` are not built.

**Note: no new skills.** Every addition lands in the schema plus the reference. There are
still exactly two skills.

---

## 6. Summary — one picture

```mermaid
flowchart TB
    USER(["ANALYST"])

    USER -->|"/exmemory-read"| RS["SKILL read"]
    USER -->|"/exmemory-push"| PS["SKILL push"]

    RS --> CLI1["exmem lookup/ask/pivot"]
    PS --> APPROVE{"SHOW THE USER<br/>WAIT"}
    APPROVE -->|yes| CLI2["exmem push"]
    APPROVE -->|no| NIL(["stop"])

    CLI1 -->|READ| STORE
    CLI2 -->|WRITE| STORE

    subgraph STORE["SERVER — /srv/exmemory"]
        FA["findings/ (Class A)"]
        FB["observables/ cases/ _index/ graph.json (Class B)"]
        FA -->|indexer| FB
    end

    FB --> DASH["dashboard<br/>graph/index.html + app.css + app.js"]
    DASH --> USER2(["anyone, any time"])
```

---

## 7. Short answers to the usual questions

**How many files does the agent read each time?**
Read: 1 skill + the CLI output. Push: 1 skill + 1 reference file (only while drafting).

**Does a skill call another skill?**
No. There is no chaining. Each skill stands alone.

**What if `graph.json` is lost?**
Run `exmem-index.mjs`. It is rebuilt from the findings.

**What if `findings/` is lost?**
The data is gone forever. That is the only directory that needs backing up.

**Why validate twice during a push?**
Once before writing (schema), once after writing (the path is right). If the second one
fails the file is removed and the store is unchanged.

**A finding is stuck in `_pending/`. Now what?**
A human runs `exmem approve <id>`. It is validated, moved into `findings/`, re-validated
where it landed, and the index is rebuilt — the same path a normal push takes after the
gate.
