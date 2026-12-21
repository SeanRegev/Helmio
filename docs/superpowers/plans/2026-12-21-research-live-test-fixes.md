---
type: plan
status: active
tags: [helmio, research-mode, security, codex, live-test]
relatedTo: [research-mode-part-1]
---

# Research mode: fixes from the first live test (2026-12-21)

Found in a real run: real Claude and Codex agents, real papers. Branch `cc/research-switch-and-look`.
Rules: CLAUDE.md (CodeGraph first, find every caller, tests for every behaviour, `npm test` passes, tests never call the real Claude or Codex).

## 1. Codex research agents run without the screen (security, most important)
- In screen mode Codex 0.179 adds tools that no setting removes: `mcp__codex_tui__*` (create_thread,
  send_message_to_thread, fork_thread, create_worktree ...), and in code mode also `read_mcp_resource`,
  `list_mcp_resources`, `list_mcp_resource_templates`, `view_image`, `message_user__request_user_input`.
  The thread tools can start or message other Codex sessions, which may have more rights.
- `codex exec --json` has no `codex_tui` tools (tested). Run every Codex agent that has `agent.research`
  with `codex exec --json` plus the same `--disable` list as now (delegate.js launchFor), `-c web_search="disabled"`,
  `--disable goals`, `--sandbox read-only`, `--skip-git-repo-check`, prompt as the last argument.
  Keep `code_mode_host` on: Codex calls MCP tools through it.
- Follow the job from the JSON lines on stdout: working, tool calls (name and short detail), turn end with the
  last message, errors, exit. Feed the same status and activity events Helmio already uses (`core.status`,
  activity log, `agent.status`), so the runner (`research/runner.js`), the cards and the log work unchanged.
- The agent card opens a read-only log view instead of a terminal. Stop ends the process. Resume uses
  `codex exec resume <session id> --json`.
- Non-research Codex agents stay in screen mode, unchanged.
- Tests: a fake `codex exec` in tests/ that prints JSON lines (never the real Codex). Cover start, a tool call,
  a turn end, an error, stop, resume, and that the launch arguments contain no screen-only flags.

## 2. Check every paper search (both tools)
- In the `search_papers` handler (research/tools.js): at most 200 characters and 12 words; letters, digits,
  spaces and `- ' . , : ( ) /` only. Refuse, with a short reason the agent can act on, anything that looks
  like a file path (`\`, `:\`, `~/`, `/Users/`), a key or token (a run of 20+ letters/digits without spaces,
  `sk-`, `ghp_`, `-----BEGIN`), an email, base64, or a number longer than 8 digits.
- Unit tests: each refused kind, and that normal searches like "low-rank adaptation 7B single GPU" pass.

## 3. Job instructions say "Read skills/...SKILL.md"
- projects.js:79 (lead) and runner.js:134 (planner), and the job prompts: the guides are already inside the
  prompt. Say "Follow the guide above." instead, so agents stop looking for files (a Codex job tried
  `read_mcp_resource` for `skills/can-i-trust-it/SKILL.md`). Update the tests that match the old text.

## 4. A stopped job must not count as done
- After the user (or a watcher) stopped a job agent, the runner went on to its check. Look at runner.js
  around line 151 (`resolve(p,j,false)`) and the checking path; a stopped job is a failed attempt: retry
  within the budget or pause with a clear reason. Test it.

## 5. The level shown on the plan page vs the level that ran
- The plan page showed job 1 as level 1 for Claude; it ran as level 3 on Codex. Find out why (a second
  plan saved over the first? level not stored?). Fix and test, or explain in the report if it was correct.

## 6. Small things
- The question on the plan page starts with "Draft:": the lead saves its draft label. Tell the lead (shape-question
  guide) to save only the question text, and strip a leading "Draft:" when it is saved.
- Old stopped agents of finished or earlier rounds still show under "Research agents": show only agents of
  the open project's current round, and the rest under a folded "Earlier (N)".
- Semantic Scholar failed in 41 of 44 searches (no API key, rate limit). Space requests to at most one a second
  and back off on 429, or skip it for 10 minutes after a 429. Test with a mocked fetch.

## Done when
- `npm test` passes, and the research e2e tests pass. Docs: README research section and docs/ARCHITECTURE.md
  updated for exec mode and the search check.
