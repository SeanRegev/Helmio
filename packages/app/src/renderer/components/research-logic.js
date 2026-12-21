// @ts-check
import { modelLabel } from '../logic.js';

export function steps(project) {
  const at = { question: 0, planning: 1, plan: 1, running: 2, paused: 2, done: 3 }[project.state];
  return ['Question','Plan','Research','Results'].map((label,i) => ({
    id: label.toLowerCase(), label, state: i < at ? 'done' : i === at ? 'now' : 'later',
  }));
}
/** The pages of research mode, in the order of the work. */
export const PAGES = Object.freeze([['question','Question'],['plan','Plan'],['research','Research'],['results','Results'],['papers','Papers']]);
/** What can be on screen while the Research switch is on. Every other view belongs to coding. */
export const RESEARCH_VIEWS = Object.freeze(['research','terminals','tools','dashboards']);

/**
 * Is this space shown for research? The saved switch decides, unless the user was just taken to something of the
 * other kind there (a "peek": it lasts until the space is left or picked again, and is never saved).
 * @param {any} space @param {{space:string, on:boolean}|null} [peek]
 */
export function modeOf(space, peek) {
  if (!space) return false;
  return peek && peek.space === space.id ? peek.on : space.settings?.research === true;
}
/** The page where this project's work is now. */
export function currentPage(project) {
  return {planning:'plan',plan:'plan',running:'research',paused:'research',done:'results'}[project?.state] || 'question';
}
/** What has to happen before a page has something to show; '' when the project has come that far. */
export function firstThis(page, project) {
  if (page === 'question' || page === 'papers' && project) return '';
  if (!project) return 'Start a research project first.';
  const at = PAGES.findIndex(([id]) => id === currentPage(project));
  if (PAGES.findIndex(([id]) => id === page) <= at) return '';
  return {plan:'Approve the question first. Then an agent writes a plan.',
    research:'Approve the plan first. Then the jobs start here.',
    results:'All jobs must finish first. Then the answer appears here.'}[page];
}
/** The page row: every page is there from the start. @returns {Array<{id:string,label:string,on:boolean,state:string,first:string}>} */
export function researchPages(project, page) {
  const now = currentPage(project);
  return PAGES.map(([id,label]) => {
    const first = firstThis(id, project);
    return {id, label, on: id === page, first, state: first ? 'later' : id === now ? 'now' : id === 'papers' ? 'open' : 'done'};
  });
}
export function projectName(project) { return String(project?.name || '').trim() || 'Untitled'; }
export function projectState(project) {
  return {question:'Shaping the question',planning:'Writing the plan',plan:'Plan ready for you',running:'Agents at work',
    paused:'Paused',done:'Done'}[project.state] || '';
}
/** A space's projects, newest first. The first one is shown when none was picked. */
export function projectsOf(projects, spaceId) {
  return [...projects].filter(p => p.spaceId === spaceId).reverse().sort((a,b) => (b.createdAt||0)-(a.createdAt||0));
}
export function findingLabel(f, project) {
  const checker = f.sameTool ? 'the same tool' : f.checkedBy === 'codex' ? 'Codex' : 'Claude';
  const label = { unchecked:'Unchecked', quote_ok:'Quote found, claim not checked',
    checked:'Checked by '+checker, disputed:'Disputed', rejected:'Rejected' }[f.status] || 'Unchecked';
  return label + (f.round < project.round ? ' · made for an earlier question' : '');
}
/**
 * The page the user picked, after a project changed. A project that goes back to its question needs the user there,
 * so the pick is dropped and the page follows the work again.
 * @param {{project:string, page:string}|null} page @param {any} old @param {any} now
 */
export function pageAfter(page, old, now) {
  return page && page.project === now.id && old && old.state !== 'question' && now.state === 'question' ? null : page;
}

/** The heading of a page and the line under it. @returns {[string, string]} */
export function pageHead(page, project) {
  if (firstThis(page, project)) return [PAGES.find(([id]) => id === page)[1], ''];
  const s = project.state;
  if (page === 'question') return s === 'question'
    ? ['What do you want to find out?', 'Start vague. Nothing big runs until you approve the question.']
    : ['Your research question', 'You approved it. To ask a new one, use Research more on the Results page.'];
  if (page === 'plan') return s === 'planning' ? ['An agent is writing the plan', 'It appears here when it is ready. Nothing else runs before you approve it.']
    : s === 'plan' ? ['Is this the right plan?', 'Change a level to see who would do the job. The agents start when you approve.']
    : ['The approved plan', 'To change the plan, use Research more when the jobs are done.'];
  if (page === 'research') return s === 'running' ? ['Your agents are researching', 'You can close the window. They keep working until they finish or reach your limit.']
    : s === 'paused' ? ['The research is paused', 'Nothing new starts until you press Continue.'] : ['The research is done', 'The answer is on the Results page.'];
  if (page === 'results') return ['What the research found', 'Agents wrote this. Open the passages before you rely on it.'];
  return ['Papers', 'What to read, best first.'];
}

// ---------- jobs: who does them, and the scores behind it. The numbers come from the core (research.scores, job.picked). ----------
export const SCORE_LINE = 'The lower score wins: how much of your plan one try uses, divided by the chance it passes and by how much of your plan is left.';
export const CHECK_LINE = 'From level 3, another agent checks the work. The check goes to the other tool than the one that did the work, whatever the scores say.';
const TOOLS = {claude:'Claude',codex:'Codex'};
const KINDS = {find:'Find papers',read:'Read papers',trust:'Judge trust',theory:'Check the theory',gaps:'Find gaps',directions:'Suggest directions'};
export const KIND_CHOICES = Object.freeze(Object.entries(KINDS));
export function kindName(kind) { return KINDS[kind] || String(kind || ''); }

/** Like the core's own text: two digits for small scores. @param {number} n */
const scoreText = n => n < 1 ? n.toFixed(2) : n.toFixed(1);
/** Claude's and Codex's score for the table. @param {any} pick a ResearchPick; null: not known yet */
export function scoreCells(pick) {
  const s = pick?.scores;
  return ['claude','codex'].map(tool => {
    const n = s?.[tool], lower = pick?.lower === tool;
    if (!pick) return {tool, text:'…', lower:false, note:''};
    if (typeof n !== 'number') return {tool, text:'–', lower:false, note: s ? 'cannot run' : ''};
    return {tool, text:scoreText(n), lower, note: !lower ? '' : s.claude === s.codex ? 'wins the tie' : 'lower'};
  });
}
const isLimit = pick => /usage limit/.test(pick?.wait || '');
/** Who takes a job, in words. @param {any} pick a ResearchPick; null: not known yet @param {number} level */
export function pickText(pick, level) {
  if (!pick) return {who:'…', model:'', why:'', wait:false};
  if (pick.wait) return {who: isLimit(pick) ? 'Waiting: usage limit' : 'Waiting', model:'', why:'Waits for '+pick.wait+'.', wait:true};
  const who = TOOLS[pick.tool];
  return {who, model:[modelLabel(pick.model),pick.effort].filter(Boolean).join(', '), wait:false,
    why: pick.why || (pick.fixed ? `The difficulty table always uses ${who} at level ${level}.` : `Only ${who} can run now.`)};
}
/**
 * The research agents to list now, and the earlier ones to fold away: the open project's lead and the agents of
 * its current round stay, and so does any agent that is working or needs you (never hide those). Agents of earlier
 * rounds, of other projects and from before rounds were recorded go under "Earlier".
 * @param {{agent: any, status?: any}[]} entries @param {{id: string, round?: number, leadId?: string}|null|undefined} project
 * @returns {{now: any[], earlier: any[]}}
 */
export function splitResearchAgents(entries, project) {
  /** @type {any[]} */ const now = [];
  /** @type {any[]} */ const earlier = [];
  for (const e of entries) {
    const r = e.agent.research || {};
    const busy = ['working', 'needs_you', 'starting'].includes(e.status?.state);
    const current = Boolean(project) && r.projectId === project?.id && (e.agent.id === project?.leadId || r.round === project?.round);
    (current || busy ? now : earlier).push(e);
  }
  return { now, earlier };
}
/**
 * A job's level, and why it is not the planned one: each failed try is tried again one level higher (research/runner.js).
 * @param {{level: number, planned?: number}} j @returns {{short: string, long: string}}
 */
export function levelText(j) {
  const up = Number.isInteger(j.planned) && j.level > /** @type {number} */ (j.planned) ? j.level - /** @type {number} */ (j.planned) : 0;
  if (!up) return { short: `◆${j.level}`, long: '' };
  return { short: `◆${j.level} (was ◆${j.planned})`,
    long: `Planned at ◆${j.planned}. Raised to ◆${j.level} after ${up === 1 ? 'a failed try' : `${up} failed tries`}: a failed try is tried again one level higher, so the pick can change.` };
}
/** The numbers of the jobs this one waits for. Users never see raw job ids. @param {any[]} jobs @param {string[]} after */
export function waitsFor(jobs, after) {
  return jobs.flatMap((j,i) => after.includes(j.id) ? [i+1] : []).join(', ') || '–';
}
/** @param {any[]} jobs @param {any} job @param {any} pick who would take a waiting job now */
export function jobState(jobs, job, pick) {
  const open = job.after.filter(id => jobs.some(j => j.id === id && !['done','unresolved'].includes(j.state)));
  const waiting = open.length ? 'waiting for '+waitsFor(jobs, open) : isLimit(pick) ? 'waiting: usage limit' : 'waiting';
  return {running:{text:'running',mark:'●',tone:'info'}, checking:{text:'being checked',mark:'◐',tone:'info'},
    user:{text:'needs you',mark:'!',tone:'warn'}, done:{text:'done',mark:'✓',tone:'ok'},
    unresolved:{text:'not resolved',mark:'✕',tone:'bad'}}[job.state] || {text:waiting,mark:'○',tone:''};
}

// ---------- badges: a sign and words, so that the colour is never the only difference ----------
export function adviceBadge(advice) {
  return {read:{text:'Read fully',mark:'✓',tone:'ok'}, skim:{text:'Skim',mark:'◐',tone:'info'},
    skip:{text:'Skip',mark:'✕',tone:'bad'}}[advice] || {text:'Not rated',mark:'○',tone:''};
}
export function findingBadge(f, project) {
  const [mark,tone] = {quote_ok:['◐','info'], checked:['✓','ok'], disputed:['!','warn'], rejected:['✕','bad']}[f.status] || ['○',''];
  return {text:findingLabel(f, project), mark, tone};
}
/** One of the four checks of a question. */
export function checkBadge(check) {
  const name = {narrow:'Narrow enough',evidence:'You can get the evidence',open:'Not clearly answered already',care:'You care about it'}[check.id] || check.id;
  return {name, ...({met:{text:'Good',mark:'✓',tone:'ok'}, weak:{text:'Weak',mark:'!',tone:'warn'}}[check.state] || {text:'Still open',mark:'○',tone:''})};
}

export function levelChoices(job) { return [1,2,3,4,5]; }
export function sameForm(a,b) {
  return a?.id === b.id && a.round === b.round && a.state === b.state;
}
export function terminalTarget(slot, fallback) {
  return slot?.dataset.agent || fallback;
}
export function ownsLead(project, agent) {
  return agent?.id === project.leadId && agent?.research?.part === 'lead' && agent.research.projectId === project.id;
}
export function paperOrder(papers) {
  const rank = p => ({read:1,skim:2,skip:3}[p.advice] || 4);
  return [...papers].sort((a,b) => rank(a)-rank(b));
}
