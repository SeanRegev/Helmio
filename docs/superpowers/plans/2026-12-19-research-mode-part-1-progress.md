---
type: note
status: active
tags: [research-mode, progress]
relatedTo: [docs/superpowers/plans/2026-12-19-research-mode-part-1.md]
---
# Research mode part 1 progress

Started at 69ceacd after Task 2 and fix round 3. The earlier ledger's rulings 1–22 apply. Tasks 1 and 12 need the user. The latest handoff asks for local commits only where allowed. No elevation.

## Task 3

Independent review of e50dfcc..69ceacd and the follow-up fixes. The four round 3 changes stand. Reproduced a 2.5 second delay before a superscript in only 50,000 spaces. Replaced the suffix regex, preserved script boundaries through inline tags and refused cuts on both sides of a Chinese multiplier across a newline. Refuse oversized HTML to avoid a false end. A malformed PDF with 30,000 bad streams returned no pages.
`node --test tests/core/research-paper-text.test.js` passed 46 of 46. Full suite NOT VERIFIED. The interrupted sandbox run failed on loopback. `node --test --test-force-exit --test-name-pattern="create agent: starting|number stays" tests/core/agents.test.js tests/core/research-paper-text.test.js` gave `Error: connect EACCES 127.0.0.1:50113`. No real paper probe or packaged build repeated. Rare hard cuts inside a token longer than 6,000 characters and a PDF cut at the character limit can still create an artificial edge.

## Worktree constraints

No commits for Tasks 3 onward. `git add -- docs/superpowers/plans/2026-12-19-research-mode-part-1-progress.md packages/core/src/research/paper-text.js packages/core/src/research/quote.js tests/core/research-paper-text.test.js` failed with `fatal: Unable to create 'C:/Users/seanr/MyProjects/CC-Dashboard/.git/worktrees/research-mode-tasks-3-11/index.lock': Permission denied`. The index lives outside the writable tree. Do not request elevation.

## Task 4

Independent review. Fixed unpacked version loading, mixed service order and date filters, HTML notice fallback and unreadable imports. Restricted automatic PDF hosts and disabled redirects for safety. Other hosts require manual import. No live services tried. OpenAlex key storage is local plain text. `node --test tests/core/research-papers.test.js` 9 passed, local HTTP NOT VERIFIED, `connect EACCES 127.0.0.1:54469`. `npm.cmd test` and settings suite NOT VERIFIED, failed local connections and hung before totals. `node --test tests/core/external.test.js` failed alone too. With --test-force-exit 0 passed, 5 failed, 1 skipped, `Error: connect EACCES 127.0.0.1:54406`.

## Task 5

Independent review. Added checks for lost folders and bad index entries, fixed archived links. `node --test tests/core/research-projects.test.js` 10 passed. `npm.cmd test` NOT VERIFIED, same loopback failures and stall before totals. Updated the temporary server test from a stub error to live list and missing-project assertions as ruling 6 requires. Keep protocol.js unchanged. Support both plan shapes. The v9 comment lacks lead, before and file. Local import takes a file. Zero approval times until approval. Multi-file writes are individually atomic, not a transaction.

## Task 6

Independent review. Removed research agents from task routing and Main promotion. Task 7 must reject old attempts. `node --test tests/core/research-tools.test.js` 12 passed. `npm.cmd test` NOT VERIFIED, same blocked sockets and no totals. Tests use real core objects with terminal launch replaced and local fake tools configured. Live permissions remain Task 1.

## Task 7

Independent review. Fixed pending tool checks, planner exit and shared capacity with coding tasks. Failed attempts reject their findings. Ruling 4 applies to find and directions jobs without findings. Missing weekly readings do not overwrite the baseline. A budget continuation resets the counters for a fresh allowance. `node --test tests/core/research-runner.test.js` 15 passed. Choose and task queue 23 passed. `npm.cmd test` NOT VERIFIED, same loopback failures and stall.

## Task 8

Independent review. A manual pause leaves the one decision alert available. Hook errors cannot break status updates. Fixed planner retry from Task 7 review. `node --test tests/core/research-words.test.js tests/core/research-runner.test.js` 20 passed. `npm.cmd test` NOT VERIFIED, same blocked sockets and no totals. Phone delivery is untested.

## Task 9

Independent review. Corrected tool scope in the guide tests. All seven guides and ML sheet are original. No third-party text copied or adapted. The GitHub commit API and history links returned “Internal Error” or “URL ... is not accessible via this tool”. Pinned source reading and adaptations NOT VERIFIED. Reference links only in LICENSES.md. `node --test tests/core/research-skills.test.js` 5 passed. `npm.cmd test` NOT VERIFIED, same loopback failures and stall.

## Task 10

Independent review. Protected edits during broadcasts, removed stale controls during project switches, routed paste to the focused terminal. Sidebar can wrap. PDF input uses an absolute path. Codex phone support is unverified. `node --test tests/unit/research-logic.test.js tests/unit/nav-logic.test.js tests/unit/readme.test.js` 16 passed. `npm.cmd test` NOT VERIFIED, same loopback failures and stall. `node --test --test-concurrency=1 tests/e2e/research.test.js` blocked before Electron, `Error: connect EACCES 127.0.0.1:53649` and `:53651`, both themes NOT VERIFIED.

## Task 11

Manager saved Tasks 3 through 11 together in bb5b01d. The initial independent Task 11 and branch
reviews covered the fake-agent run, the results view, restart and citation checks. The test follows
a vague question, typed approvals, a failed attempt, restart, retry and results. It checks rejected
findings and resolves every exported link to stored text. README covers the steps, phone caveats
and search privacy. ARCHITECTURE covers the core and v9. Manager asked to defer the changelog
section until release and leave the version at 0.9.0.

Manager reported 771 tests in `npm test` on bb5b01d, 762 passed, 3 failed, 6 skipped.
Manager also reported 11 of 11 passed across research.test.js, research-real-core.test.js and
topbar.test.js under tests/e2e. I did not rerun the full suites or commit after the latest handoff.
Current `npm test` and `npm run test:e2e` NOT VERIFIED. Tasks 1 and 12, live tools, phone delivery,
real searches and packaged operation remain untested here.

## Follow-up after bb5b01d

The two failing service tests mock fetch and time. The 16.5 seconds were CPU time from scanning
the same malformed Atom suffix at each entry start. A real response could stall the core too.
There is no retry. The parser now bounds each entry and requires closing tags. The original case
took about 4 ms here. OpenAlex now checks positions and total output before it joins words.
The third failure was the Unreleased heading. The existing test and app version are unchanged.

Checked `claude --help`, `codex.cmd --help`, `codex.cmd resume --help`, the
[Codex 0.179 feature keys](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/features/src/lib.rs)
and [configuration reference](https://developers.openai.com/codex/config-reference/).
Plain `codex --help` and `codex features list` failed with `cannot be loaded because running scripts is disabled on this system.`
`codex.cmd features list` NOT VERIFIED, `Error: failed to resolve CODEX_HOME`, `Could not find home directory`.
The tested arguments cover start and resume of all four parts, both job tool lists and ordinary agents.
Claude uses an explicit list and strict MCP. Old redundant deny rules remain for compatibility.
Codex has no exact equivalent. Its isolated home may require sign-in and hook trust.
No login files are copied. Admin policy and changes inside that home can still affect tools.
Codex gets the app's guide text directly because the shell is disabled. Actual tool availability NOT VERIFIED.

### Six findings checked in bb5b01d

Line numbers below refer to that commit. Core paths are under packages/core/src/research.

1. Evidence integrity was fixed in projects.js 82–97 and 134, papers.js 144–161 and tools.js 74.
   The private index holds verdicts and paper digests. This follow-up also hides the entire answer
   from status, list, broadcasts and the next export if any citation breaks. Files on disk are snapshots.
2. Restart recovery was fixed in runner.js 45–57, 180 and 203–210 and projects.js 37.
   An interrupted attempt cannot count against its replacement. A missing papers folder pauses work.
3. Budget resets were fixed in projects.js 180 and 203–204. A new round clears the extension and baseline.
4. Junction writes were blocked in projects.js 104–107 and 198 and papers.js 158–159.
   Added a direct junction test for paper writes and the round archive.
5. Wrong-project approvals were fixed in packages/app/src/renderer/components/research-logic.js 21–22,
   views/research.js 69–82 and 186–187, and words.js 22–28. The ID, role and project must match.
6. The restart test was fixed in tests/e2e/research-real-core.test.js 104–109.
   It waits for a running replacement with a nonempty, different ID.

### Focused checks after bb5b01d

Each file ran separately with `node --test`. Counts are from the latest run per file.

- `tests/core/research-records.test.js` 2 passed, `tests/unit/docs.test.js` 4 passed, `tests/unit/readme.test.js` 5 passed.
- `node --test tests/core/research-papers.test.js` 12 passed including both previous failures.
  Local HTTP NOT VERIFIED, `TypeError: fetch failed`, `Error: connect EACCES 127.0.0.1:50978`.
- Under tests/core, research-launch.test.js 5 passed, research-tools.test.js 17 passed,
  research-skills.test.js 6 passed, research-projects.test.js 12 passed, research-runner.test.js 19 passed
  and research-words.test.js 5 passed. `tests/unit/research-logic.test.js` 7 passed.
- `node --test tests/e2e/research-real-core.test.js` 1 passed in process. Desktop restart NOT VERIFIED,
  `TypeError: fetch failed`, `Error: connect EACCES 127.0.0.1:56472`. After review the same command
  passed the in-process test again and hit `Error: connect EACCES 127.0.0.1:61582` on the desktop test.

### Independent review of the changes since bb5b01d

The read-only reviewer found two important gaps and a list performance problem. Fixed all three.
Three new tests failed before the fixes and passed afterwards. No second review requested.

- Codex cannot use the shell to read findings beyond the prompt preview. The existing `get_paper`
  arguments now also accept the reserved ID `findings`. A page is one full record. A checker sees
  pending records from its attempt only. Jobs see usable evidence from completed jobs this round.
- Changed citations could leave a second copy in a draft. Recheck drafts before approval and
  publication, remove them after resolution and suppress invalid copies in events and plan.json.
- `research.list` now leaves results and drafts empty. The picker needs only names and IDs.
  `research.get` checks evidence for the selected project. The runner still gets live projects.
  This avoids synchronous paper reads across all projects on every refresh. No v9 file changes.

Latest runs of the 12 focused files above total 95 passed and 2 blocked by loopback.
No full run since the handoff. Manager will rerun outside the sandbox and handle the commit.

## Changelog text for the next release

- **Research** helps you shape a question, approve a plan and follow jobs from the desktop. Check quotes,
  compare findings and start another round. The core keeps the files in your space and resumes interrupted work.
- Added optional OpenAlex searches and local PDF import. The desktop and core use contract v9.
