// @ts-check
export function steps(project) {
  const at = { question: 0, planning: 1, plan: 1, running: 2, paused: 2, done: 3 }[project.state];
  return ['Question','Plan','Research','Results'].map((label,i) => ({
    id: label.toLowerCase(), label, state: i < at ? 'done' : i === at ? 'now' : 'later',
  }));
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
