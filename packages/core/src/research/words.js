// @ts-check
'use strict';

const commands={'approve question':'approveQuestion','approve plan':'approvePlan',pause:'pause',continue:'continue'};
function wordOf(text){
  if(typeof text!=='string')return '';
  const word=text.trim().toLowerCase().replace(/[.!]$/,'').trim().replace(/\s+/g,' ');
  return Object.hasOwn(commands,word)?word:'';
}
/** Read-only account for the lead, including open decisions. */
function status(p){
  return [p.question.text,p.state,p.pausedWhy,p.wordError,
    ...p.question.checks.map(c=>c.id+' '+c.state+' '+c.why),
    ... (p.plan?.rules||[]).map(r=>r.text+' '+r.source),
    ... (p.plan?.jobs||[]).map(j=>[j.id,j.kind,'◆'+j.level,j.goal,j.why,'after '+j.after.join(', '),
      j.picked?.tool,j.state,j.state==='user'?'Needs your decision in Research.':''].join(' ')),
    'Budget '+p.budget+' points. Claude '+p.spent.claude+', Codex '+p.spent.codex+', jobs '+p.spent.jobs,
    'Other agents on these plans count too.',
    p.results?'Unchecked summary. '+JSON.stringify(p.results):''].filter(Boolean).join('\n');
}
function steer(db,id,payload){
  const word=wordOf(payload?.prompt);
  if(!word||payload.agent_id)return;
  const r=db.core.agents.get(id)?.research;
  if(r?.part!=='lead')return;
  const p=db.projects.get(r.projectId);
  if(p?.leadId!==id)return;
  p.wordError='';
  try{db[commands[word]]({id:p.id});}
  catch{
    p.wordError='Cannot '+word+' at this step. Check the question and plan in Research.';
    db.save(p);
  }
}
function notify(db,p){
  const st=db.core.status.get(p.leadId);
  if(st?.state!=='idle'||db.core.agents.get(p.leadId)?.research?.projectId!==p.id)return;
  const reason=p.state==='plan'?'plan':p.state==='done'?'done':
    (p.state==='paused'&&p.pausedWhy!=='Paused by you.')||p.plan?.jobs.some(j=>j.state==='user')?'user':'';
  if(!reason||p.notices?.[reason])return;
  const message={plan:'The plan is ready. Review it before you type "approve plan".',
    done:'Research ended. See results and unresolved jobs.',user:'Research needs your decision.'};
  db.core.agentsSend({id:p.leadId,text:'Helmio: '+message[reason]+' Use research_status for details.'});
  p.notices ||= {};
  p.notices[reason]=true;
  db.save(p);
}
module.exports={wordOf,status,steer,notify};
