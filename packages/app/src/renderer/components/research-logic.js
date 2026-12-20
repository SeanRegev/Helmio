// @ts-check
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
