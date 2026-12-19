// @ts-check
'use strict';
/**
 * The pure rules of research mode: no files, no core, no clock. Error texts are shown to users and agents.
 */

/** The kinds of job a plan may hold. */
const KINDS = Object.freeze(['find', 'read', 'trust', 'theory', 'gaps', 'directions']);

/** Without a weekly limit to measure against, a research project may run this many jobs. */
const MAX_JOBS = 40;

/** @param {any} v */
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Is this plan one the core can run? Never throws.
 * @param {any} plan  { jobs: ResearchJob[], rules }
 * @returns {string}  '' when valid, else the reason
 */
function planError(plan) {
  if (!isObject(plan) || !Array.isArray(plan.jobs) || plan.jobs.length === 0) return 'The plan has no jobs.';
  /** @type {Map<string, string[]>} */
  const after = new Map();
  for (const job of plan.jobs) {
    if (!isObject(job)) return 'The plan has a job that is not a job.';
    if (typeof job.id !== 'string' || !job.id) return 'A job in the plan has no id.';
    if (after.has(job.id)) return `Job ${job.id} appears twice.`;
    if (!KINDS.includes(job.kind)) return `Job ${job.id} has an unknown kind (${String(job.kind)}).`;
    if (!Number.isInteger(job.level) || job.level < 1 || job.level > 5) return `Job ${job.id} has a level that is not 1 to 5.`;
    if (!Array.isArray(job.after) || job.after.some((/** @type {any} */ x) => typeof x !== 'string')) return `Job ${job.id} has a bad list of jobs to wait for.`;
    after.set(job.id, job.after);
  }
  for (const [id, list] of after) {
    for (const x of list) if (!after.has(x)) return `Job ${id} waits for unknown job ${x}.`;
  }
  // Depth-first walk: meeting a job that is still on the path means a circle.
  /** @type {Set<string>} */ const done = new Set();
  /** @type {Set<string>} */ const path = new Set();
  /** @param {string} id @returns {boolean} */
  const circular = (id) => {
    if (done.has(id)) return false;
    if (path.has(id)) return true;
    path.add(id);
    for (const x of /** @type {string[]} */ (after.get(id))) if (circular(x)) return true;
    path.delete(id);
    done.add(id);
    return false;
  };
  for (const id of after.keys()) if (circular(id)) return `The jobs wait for each other in a circle (around job ${id}).`;
  return '';
}

/**
 * Who checks a job's findings, by its level.
 * @param {number} level 1..5
 * @returns {{ agent: boolean, user: boolean }}
 */
function checksFor(level) {
  return { agent: level >= 3, user: level >= 5 };
}

/**
 * The chance a job passes: the guess counts as 10 checks. Whole percent.
 * @param {number} guess   percent, 0..100
 * @param {number} passed  checks passed so far
 * @param {number} done    checks done so far
 */
function chance(guess, passed, done) {
  return Math.round(((guess / 100) * 10 + passed) / (10 + done) * 100);
}

/**
 * A job passes with at least one finding kept (quote found, checked or disputed) and at most a third rejected.
 * @param {Array<{ status: string }>} findings
 * @returns {'pass'|'fail'}
 */
function verdictOf(findings) {
  const kept = findings.filter((f) => f.status === 'quote_ok' || f.status === 'checked' || f.status === 'disputed').length;
  const rejected = findings.filter((f) => f.status === 'rejected').length;
  return kept >= 1 && rejected * 3 <= findings.length ? 'pass' : 'fail';
}

/**
 * Weekly use only counts up; when the weekly limit resets the number falls, and that is not negative use.
 * @param {number} last  the weekly percent when we last looked
 * @param {number} now   the weekly percent now
 * @returns {{ last: number, add: number }}
 */
function addSpent(last, now) {
  return { last: now, add: now >= last ? now - last : 0 };
}

/**
 * Has this project used its budget?
 * @param {{ budget: number, spent: { claude: number, codex: number, jobs: number } }} project
 * @param {{ claude: boolean, codex: boolean }} weeklyKnown  whether each tool's weekly limit is known
 * @returns {string}  the reason, or ''
 */
function overBudget(project, weeklyKnown) {
  const { budget, spent } = project;
  if (weeklyKnown.claude && spent.claude >= budget) return `Claude has used the ${budget} points of its weekly limit set for this research.`;
  if (weeklyKnown.codex && spent.codex >= budget) return `Codex has used the ${budget} points of its weekly limit set for this research.`;
  if (!(weeklyKnown.claude && weeklyKnown.codex) && spent.jobs >= MAX_JOBS) return `This research has run ${MAX_JOBS} jobs, the most allowed without a weekly limit to measure against.`;
  return '';
}

module.exports = { KINDS, MAX_JOBS, planError, checksFor, chance, verdictOf, addSpent, overBudget };
