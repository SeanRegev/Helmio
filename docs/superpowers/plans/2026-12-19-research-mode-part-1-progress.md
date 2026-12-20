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
