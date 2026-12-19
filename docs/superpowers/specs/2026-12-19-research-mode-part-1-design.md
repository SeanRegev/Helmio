---
ontology: true
type: design
domain: helmio
summary: Research mode part 1 takes the user from a vague idea to an approved question, a rated job plan, checked findings and a results page
status: active
tags: [research-mode, design, agents, skills, scoring]
relatedTo: [docs/ARCHITECTURE.md, packages/shared/protocol.js, packages/core/src/delegate.js, packages/core/src/orchestrate/choose.js]
---

# Research mode, part 1: from a vague idea to checked results

Status: approved by the user on 2026-12-19, with following a run from the phone added. Nothing is built yet.
Mockup of the whole flow: https://claude.ai/artifact/JXKrFfPAGjQqYbQFXpn7Ad (private to the user)

**(My call)** marks a choice the user has not made. Everything without it came from the conversation.

## Why

The user starts a machine learning thesis soon. They find it hard to judge papers, to know which are worth reading, and
to choose a direction. They want to start with a vague idea, talk until it is a clear research question, approve it, and
have agents do the work. In the end agents and user write the whole paper.

It must work for every subject, including advanced ones such as current ML research.

## The three parts

1. **Question, plan, research, results.** This document.
2. **Code experiments.** Agents write and run code, from the cheapest test up. Own design.
3. **Outline, writing, final review.** Agents draft each section; the user edits and approves. Own design.

## What part 1 does

| Step | The user | Helmio |
|---|---|---|
| Question | Talks, however vaguely. Approves the question. | A lead agent asks one thing at a time, makes quick searches, and keeps a draft question up to date |
| Plan | Looks at the jobs and levels, changes any, approves | A planning agent lists the jobs the question needs and rates each ◆1 to ◆5 |
| Research | Can close the window | Runs the jobs, picks the model for each, checks every finding |
| Results | Reads, then researches more or stops | Shows the answer, the papers to read, the disagreements and possible directions |

### Question

The draft shows four checks: narrow enough, can be answered with evidence the user can get, not clearly answered already,
and the user cares about it. Each is met, weak or open, with one line saying why. A weak check never blocks approval:
the user decides. No research job starts before approval.

### Plan

Each job has a kind, a goal, a level with a reason, and the jobs it waits for.

Kinds in part 1: find papers, read and extract, judge trust, check the theory, compare and find gaps, suggest directions.

A level goes up for hard theory or maths, papers that disagree, very new work with little to compare against, and costly
mistakes.

The plan also shows **how good work is judged in this field**. Known fields have a rule sheet that ships with Helmio; ML
is the first. For other fields the planning agent looks the rules up and links its sources. The user approves the rules
together with the plan.

The ML rule sheet covers fair and tuned baselines, several seeds and the spread, ablations, leaks between training and
test data, compute used, whether code is available, and whether a maths claim is proved or only argued.

### Research

**Choosing the model.** The existing difficulty table and score (`choose.js`): usage per try ÷ chance it passes × 100 ÷ %
of the plan left; the lower score wins. The chance now learns from this user's results, per job kind, level and tool:

    chance = (guess × 10 + checks passed) ÷ (10 + checks done)

So the guess counts as ten checks and fades as real ones come in. **(My call)** Usage per try stays an estimate in part
1, because other agents move the same numbers. Coding tasks keep their own estimates.

**Checking.**

| Level | Check |
|---|---|
| ◆1, ◆2 | Automatic: the paper exists, and the quote is in its text |
| ◆3, ◆4 | Automatic, then an agent of the other tool |
| ◆5 | All of the above, then the user |

With only one tool available, a fresh agent of that tool checks, and the finding says so. A job that fails goes up one
level and tries again, at most twice **(my call)**. After that it is shown as unresolved, never hidden.

**Budget.** Before the start the user sets how much of each plan's weekly limit the run may use: 10, 20 (default) or 40
points. At the limit Helmio starts no new job, lets running ones finish, and asks. Other agents on the same plan count
too, and the screen says so. If a plan reports no weekly limit, the run stops after 40 jobs. **(My call)**

### Results

From top to bottom: the short answer and how strong the evidence is; papers as read fully, skim or skip, with the
sections worth reading; where papers or checkers disagree, with both sides; two or three directions, each with its case, its
main risk and what to read first.

"Nobody has studied this" is always written as "not found in what we searched", with the list of searches.

**Research more** starts another round and keeps everything. If the question changes, papers stay and older findings are
marked "made for an earlier question".

## The trust rule

Nothing is shown as a fact without a link to the passage behind it. Anything unchecked is marked unchecked.

An agent could invent both a quote and its source. So **the core fetches the papers itself** and compares each quote with
its own copy of the text. An agent cannot mark its own finding as checked. If only the abstract was available, the
finding says "abstract only" and the paper's methods are not judged.

The automatic check proves that a quote is there, not that it supports the claim. The second agent judges that.

## Approaches

**How the plan adapts to a subject** (the user chose B)

- A. A template per subject: reliable, but every field needs one and mixed topics do not fit.
- **B. An agent builds the plan from the question, plus rule sheets for known fields.** Works for any subject; the plan
  can be wrong, so the user sees it first.

**Who runs the jobs** (my call: the core)

- The lead agent runs everything with `create_agent`. Least code, but the run depends on one long conversation and
  stops with it.
- **The core runs an approved plan.** More code, but it survives a closed window and a restart, and the checks and the
  budget are enforced by code, not by a request to a model.
- A separate program. Would copy what Helmio has.

**How agents get the skills** (my call: files in the project)

- Claude's `--plugin-dir`: clean, but we found no equivalent start option for Codex.
- **The core copies the skills into the research folder, and each job's prompt names the one to read first.** The same for
  both tools, and nothing is installed in the user's own setup.

## How it is built

**Core, new folder `packages/core/src/research/`**

- `projects.js`: projects, their states, saving, and continuing after a restart.
- `runner.js`: which job can start, the check, the retry, the budget. Uses `agentsCreate`, `choose.js` and the space's
  `maxAgents`, as the task queue does.
- `papers.js`: search, download, text with page numbers, the quote check. Starts with arXiv, Semantic Scholar and
  Crossref. OpenAlex is added when the user enters their own key. The user can also add a PDF. Plain JavaScript, so no
  Python is needed. Reading PDFs needs one new package.
- `tools.js`: the agents' tools, on the `helmio` MCP server that `delegate.js` already runs.

**Agents' tools.** Lead: `search_papers`, `update_question`, `research_status`. Planner: `search_papers`, `save_plan`. Jobs: `search_papers`,
`get_paper`, `save_finding`, `finish_job`. Checkers: `get_paper`, `save_verdict`. Each agent gets only its own.

**Files** live in the user's project, in `research/<name>/`: `question.md`, `plan.json`, `papers/`, `findings.jsonl` and
`results.md`. The core writes them. The user can read them without Helmio.

**App.** A **Research** page in the sidebar row with the four steps, in the look of the mockup. Research agents also
appear as normal agents, and their permission requests go to the Inbox as usual.

**The conversation is the lead agent's real terminal** (approved). The mockup shows chat bubbles. Helmio's agents are real
terminal programs, so part 1 shows that terminal beside the live question panel. A chat view can come later.

### From the phone

The user asked for this: follow and steer a run away from the computer, with `/rc` in Claude and the Codex equivalent.

- **Claude:** `/rc` in the lead agent's terminal, as in Helmio's other Claude agents today. The computer stays on.
- **Codex:** `codex remote-control` (experimental) pairs a phone, but it works through Codex's daemon and Helmio starts Codex
  with `--no-daemon`. Whether a session started by Helmio can appear on the phone is unknown. It is tested first. If it
  cannot, the app says so, and suggests a Claude lead for runs the user wants to follow by phone.
- **The lead agent is the window on the whole run.** The phone shows one conversation, not the Research page. So the lead
  gets a read-only tool, `research_status`: the question, the plan, each job's state, the budget and the results. The core
  sends the lead a short message when the plan is ready, when something needs the user, and when the run ends. No more than
  that, because each message uses the plan.
- **Approving by text.** The user can type `approve question`, `approve plan`, `pause` or `continue` in the conversation. The
  core reads this from the prompt hook, which carries what the user typed, so an agent cannot approve for the user. Messages
  the core sends itself never count. The buttons in the app do the same.

**Contract.** `packages/shared/protocol.js` needs a new version: `research.*` methods (list, create, read, approve the
question, change and approve the plan, pause, continue, decide a ◆5 finding, start another round), the event
`research.changed`, and the types. Approving this design approves that change.

## Skills in part 1

| Skill | Based on |
|---|---|
| Shape the question | our own |
| Plan the research | our own, with the rule sheets |
| Find papers | our own short guide to `search_papers`, with ideas from K-Dense `paper-lookup` (MIT) |
| Worth reading? | our own |
| Can I trust it? | K-Dense `scientific-critical-thinking` (MIT), najikay `paper-critique` (Apache 2.0) |
| Why do they disagree? | xingtaxueshu `map-literature-contradictions` (MIT) |
| Where is the opening? | xingtaxueshu `locate-review-research-gap` (MIT), wanshuiyin `novelty-check` (MIT) |

Adapted skills keep the licence text and credit of their source. Each skill is tried on the same papers with and
without it, on Claude and on Codex. One that is not clearly better is changed or dropped. Checking the citations of a
finished draft belongs to part 3.

## Safety and limits

- Text from papers and websites is data, never instructions. Research agents cannot edit the project's files.
- Searches send search words to the paper services. Helmio never sends the user's name or email.
- Only open-access text is downloaded. For the rest, the user can add the PDF.
- Agents can be confidently wrong, above all on frontier topics. Helmio shows the evidence and the disagreements; the user
  decides.

## Not in part 1

Running experiments, writing the paper, Word or PDF export, Zotero, a chat view, sharing with others.

**It fails if** a made-up source reaches the results as checked, if the user cannot tell checked from unchecked, or if a
run uses much more of a plan than the user allowed.

## How we know it works

1. **Automatic tests** with the fake Claude and stored search answers: an invented paper and a changed quote are
   rejected, a failed job goes up a level, the budget stops new jobs, a run continues after a core restart, and only
   words the user typed can approve.
2. **The LoRA story**, using only papers from before June 2021. The results should include adapters and prefix tuning as
   the work to beat. This shows that the flow works, not that it discovers things: the models already know LoRA.
3. **A newer idea**, published after the models' training ended, for a fairer test.
4. **A question from another field**, to check that the plan really changes with the subject.
5. **The user's own thesis idea.** They judge whether the reading advice and the directions helped.

## To settle early in the plan

- Does text typed on the phone through `/rc` reach the prompt hook like text typed in the terminal?
- Can a Codex session started by Helmio be followed from a phone?
- Can read-only research agents call the Helmio tools without asking each time, in both tools?
- How well does text come out of two-column PDFs with formulas? arXiv's HTML version is preferred where it exists.
- The current limits and terms of each paper service.

## Left to the builder

Names, the exact fields of the saved files, the layout details, and how the work is split into steps.
