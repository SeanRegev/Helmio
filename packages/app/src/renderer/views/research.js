// @ts-check
import { h, mount } from '../dom.js';
import { PAGES, currentPage, firstThis, projectName, steps, findingLabel, levelChoices, paperOrder, sameForm, ownsLead } from '../components/research-logic.js';

const row = (...children) => h('div', {class:'rs-row'}, ...children);
const panel = (...children) => h('section', {class:'rs-panel'}, ...children);
const title = text => h('h3', null, text);
const hint = text => h('small', null, text);
const button = (text, onclick, id='') => h('button', {type:'button', class:id?'btn primary':'btn', id:id||undefined, onclick}, text);
const input = (value, label, id='') => /** @type {HTMLInputElement} */ (h('input', {value, placeholder:label, 'aria-label':label, id:id||undefined}));
function select(label, options, value, props={}) {
  const el = /** @type {HTMLSelectElement} */ (h('select', {'aria-label':label,...props},
    options.map(([key,name]) => h('option', {value:key, selected:key===value}, name))));
  return el;
}

/** @param {import('../context.js').ViewContext} ctx */
export function createResearchView(ctx) {
  const body = h('div', {class:'rs-body'});
  const el = h('section', {class:'view research-view', 'aria-label':'Research', dataset:{view:'research'}}, body);
  // The app (ctx.research) knows which project and page are on screen; this view draws them.
  let active = false, id = '', generation = 0, live = '', drawn = '';
  let shown = null, shownPage = '';
  /** Edits on a page the user left, so that looking at another page does not lose them. @type {Map<string, any[]>} */
  const drafts = new Map();
  body.addEventListener('input',event=>{
    const field=/** @type {HTMLElement} */ (event.target);
    if (!field.closest('.rs-term')) field.dataset.edited='1';
  });
  const rpc = (name,args={}) => ctx.rpc('research.'+name, args);
  const act = (name,args={}) => rpc(name,{id,...args});
  const termHost = h('div',{class:'rs-term'});
  const observer = new ResizeObserver(()=>{ if (live) ctx.terminal(live).fit(); });
  function release() {
    observer.disconnect();
    if (live) { termHost.replaceChildren(); ctx.releaseTerminal(live); live=''; }
  }
  function createForm() {
    const spaceId=ctx.state().currentSpace;
    const name=input('','Project name','research-name');
    const lead=select('Lead tool',[['claude','Claude'],['codex','Codex']],'claude');
    const phone=hint('');
    const describe=()=>{phone.textContent=lead.value==='codex'?'Codex phone access is unverified. Try Claude for phone use.':'Use /rc in the lead terminal to try phone access. Keep this computer on.';};
    lead.onchange=describe;
    describe();
    const before=input('','Papers before');
    before.type='date';
    const submit=button('Start a conversation',async()=>{
      submit.disabled=true;
      const p=await rpc('create',{name:name.value,spaceId,lead:lead.value,before:before.value});
      submit.disabled=false;
      if(p&&ctx.state().currentSpace===spaceId)ctx.research.open(p.id);
    },'research-create');
    return h('div',{class:'rs-create'},panel(title('What do you want to explore?'),
      'Project name',name,'Lead tool',lead,phone,
      'Only papers before (optional)',before,
      hint('Search words go to paper services. Leave personal and project details out of searches.'),
      spaceId ? submit : 'Add a space to start.'));
  }
  function question(p) {
    const text=/** @type {HTMLTextAreaElement} */ (h('textarea',{id:'research-question',rows:5,'aria-label':'Question'},p.question.text));
    const checks=p.question.checks.map(c=>row(h('strong',null,c.id),hint(c.state),c.why));
    const hasLead=ownsLead(p,ctx.state().entries.get(p.leadId)?.agent);
    if(!hasLead)release();
    const stopped=['stopped','exited'].includes(ctx.state().entries.get(p.leadId)?.status.state);
    const controls=panel(title('Draft question'),text,...checks,hint('A weak check does not block approval.'),
      button('Approve question',()=>act('approveQuestion',{text:text.value}),'approve-question'));
    if (hasLead && live!==p.leadId) {
      release();
      live=p.leadId;
      const view=ctx.terminal(live);
      termHost.replaceChildren(view.el);
      observer.observe(termHost);
      requestAnimationFrame(()=>view.fit(true));
    }
    return h('div',{class:'rs-question'},hasLead ? panel(row(title('Lead conversation'),
      stopped && button('Resume lead',()=>ctx.rpc('agents.resume',{id:p.leadId}))),termHost) :
      panel('Lead unavailable. You can edit the question directly.'),controls);
  }
  function plan(p) {
    const jobs=p.plan.jobs.map(j=>{
      const level=select('Level for '+j.id,levelChoices(j).map(n=>[n,'◆'+n]),j.level,{class:'research-level'});
      const goal=input(j.goal,'Job goal');
      const why=input(j.why,'Level reason');
      const after=input(j.after.join(', '),'Wait for job IDs');
      const kind=select('Job kind',['find','read','trust','theory','gaps','directions'].map(s=>[s,s]),j.kind);
      return {el:panel(row(title(j.id),kind,level),goal,why,row('Wait for',after)),
        value:()=>({...j,level:Number(level.value),kind:kind.value,goal:goal.value,why:why.value,after:after.value.split(',').map(s=>s.trim()).filter(Boolean)})};
    });
    const rules=p.plan.rules.map(r=>{
      const text=input(r.text,'Rule');
      return {el:row(text,link(r.source)),value:()=>({...r,text:text.value})};
    });
    const budget=select('Weekly points',[10,20,40].map(n=>[n,n+' points']),p.budget);
    const approve=button('Approve plan',async()=>{
      const project=id;
      const saved=await act('setPlan',{jobs:jobs.map(x=>x.value()),rules:rules.map(x=>x.value()),budget:Number(budget.value)});
      if(saved&&id===project)await act('approvePlan');
    },'approve-plan');
    return h('div',{class:'rs-stack'}, jobs.map(x=>x.el),panel(title('How to judge the work'),rules.map(x=>x.el),
      row('Weekly limit per tool',budget,approve),hint('Other agents on the same plan count too. Without a weekly limit, Helmio pauses after 40 jobs.')));
  }
  function link(url) {
    return /^https:\/\//i.test(url) ? button(url,()=>ctx.bridge.openExternal(url)) : hint(url||'');
  }
  function run(p,findings) {
    return panel(row(title('Jobs'),p.state==='running' && button('Pause',()=>act('pause')),
      p.state==='paused' && button('Continue',()=>act('continue'))),
      hint('Claude '+p.spent.claude+' · Codex '+p.spent.codex+' of '+p.budget+' weekly points each · '+p.spent.jobs+' jobs. Other agents on the same plan count too.'),
      p.plan.jobs.map(j=>h('div',{class:'rs-job'},row(h('strong',null,'◆'+j.level+' '+j.goal),j.state,j.picked?.tool,j.picked?.model),
        hint(j.picked?.why||j.why),j.summary && hint('Unchecked summary · '+j.summary),
        j.state==='user' && panel('Review this job before deciding.',j.draft && hint('Unchecked · '+j.draft.answer),
          findings.filter(f=>f.jobId===j.id && f.round===p.round && f.status!=='rejected').map(f=>hint(f.claim+' — '+f.quote)),
          row(button('Accept',()=>act('decide',{jobId:j.id,ok:true})),button('Reject',()=>act('decide',{jobId:j.id,ok:false})))))));
  }
  function passagesOf(p,papers,findings) {
    const byId=new Map(papers.map(x=>[x.id,x]));
    const passages=findings.map(f=>{
      const paper=byId.get(f.paperId);
      return h('details',{class:'research-passage',id:'finding-'+f.id},
        h('summary',null,h('strong',null,findingLabel(f,p)), ' · ',f.claim,' · ',paper?.title,' · p. ',f.page,
          paper?.scope==='abstract' && ' · Abstract only'),
        h('blockquote',null,f.quote),f.note && hint((f.sameTool?'Same tool · ':'')+f.note),link(paper?.url));
    });
    return passages.length>0 && panel(title('Findings and disagreements'),passages);
  }
  function papersPage(p,papers) {
    const items=paperOrder(papers).map(x=>h('div',{class:'rs-job'},row(h('strong',null,x.advice||'Unrated'),x.title,
      x.scope==='abstract'&&hint('Abstract only')),hint('Unchecked advice · '+[x.sections.join(', '),x.why].filter(Boolean).join(' · ')),link(x.url)));
    const file=input('','Full path to a PDF');
    return h('div',{class:'rs-stack'},
      panel(title('Reading list'),items.length>0?items:'No papers yet. The agents add what they find here.'),
      row(file,button('Add PDF',()=>act('addPaper',{file:file.value}))),
      panel(title('Searches'),p.searches.length>0?p.searches.map(s=>row(s.query,hint(s.count+' papers'),s.failed.length>0&&hint('Failed · '+s.failed.join(', ')))):'No searches yet.'));
  }
  function results(p,papers,findings) {
    const byId=new Map(papers.map(x=>[x.id,x]));
    const answer=p.results;
    const jump=fid=>{
      const node=document.getElementById('finding-'+fid);
      if(node){node.setAttribute('open','');node.scrollIntoView({block:'center'});}
    };
    return h('div',{class:'rs-stack'},
      answer && panel(title('Answer · '+answer.strength),hint('Unchecked summary. Review the passages below.'),answer.answer,
        row(...answer.findingIds.map((fid,i)=>button('Evidence '+(i+1),()=>jump(fid))))),
      !answer && panel('No answer was saved. Review the findings and the jobs that are not resolved.'),
      passagesOf(p,papers,findings),
      answer && answer.directions.map(d=>panel(title(d.title),hint('Unchecked direction'),d.forIt,'Risk · '+d.risk,
        'Read first · '+d.readFirst.map(pid=>byId.get(pid)?.title).join(', '))),
      button('Research more',()=>act('again'),'research-again'));
  }
  /** Not reached yet: what has to happen first, and the way there. */
  function notYet(p,first) {
    const now=currentPage(p);
    return panel(first,row(button('Go to '+PAGES.find(([key])=>key===now)[1],()=>ctx.research.show(now))));
  }
  const oldQuestion=p=>panel(title('The question'),p.question.text,
    p.question.checks.map(c=>row(h('strong',null,c.id),hint(c.state),c.why)),
    hint('You approved this question. To ask a new one, use Research more on the Results page.'));
  const oldPlan=p=>h('div',{class:'rs-stack'},panel(title('The approved plan'),p.plan.jobs.map(j=>h('div',{class:'rs-job'},
    row(h('strong',null,'◆'+j.level+' '+j.goal),hint(j.kind)),hint(j.why)))),
    p.plan.rules.length>0&&panel(title('How to judge the work'),p.plan.rules.map(r=>row(r.text,link(r.source)))));
  function pageOf(p,page,papers,findings) {
    const first=firstThis(page,p);
    if(first)return notYet(p,first);
    if(page==='papers')return papersPage(p,papers);
    if(page==='question')return p.state==='question'?question(p):oldQuestion(p);
    if(p.state==='planning')return panel('Preparing a plan…');
    if(page==='results')return results(p,papers,findings);
    if(!p.plan)return panel('There is no plan yet.');
    if(page==='plan')return p.state==='plan'?plan(p):oldPlan(p);
    return h('div',{class:'rs-stack'},run(p,findings),p.state!=='done'&&passagesOf(p,papers,findings));
  }
  const fields=()=>Array.from(body.querySelectorAll('input, select, textarea:not(.xterm-helper-textarea)'));
  function forget(){release();shown=null;shownPage='';drafts.clear();}
  const keyNow=()=>{
    const p=ctx.research.project();
    return [ctx.state().currentSpace,p===undefined?'?':p?.id||'',ctx.research.page()].join('/');
  };
  async function refresh() {
    if(!active)return;
    const seq=++generation;
    drawn=keyNow();
    const current=ctx.research.project(), page=ctx.research.page();
    id=current?.id||'';
    if(!current){
      forget();
      const first=current===null&&firstThis(page,null);
      mount(body,current===undefined?hint('Loading…'):[first&&panel(first),createForm()]);
      return;
    }
    if(shown && shown.id!==id){forget();mount(body);}
    const result=await act('get');
    if(!active||seq!==generation||!result)return;
    const {project:p,papers,findings}=result;
    if(!sameForm(shown,p))drafts.clear();
    else drafts.set(shownPage,fields());
    const old=drafts.get(page)||[];
    shown=p;
    shownPage=page;
    const focused=document.activeElement;
    const terminalFocus=termHost.contains(focused);
    if(p.state!=='question'||page!=='question')release();
    mount(body,h('h2',null,projectName(p)),
      row(...steps(p).map(s=>h('span',{class:'rs-step '+s.state},s.label)),hint('Round '+p.round)),
      page!=='question'&&p.question.text&&title(p.question.text),p.pausedWhy&&panel(p.pausedWhy),pageOf(p,page,papers,findings));
    fields().forEach((field,i)=>{
      const src=old[i];
      if(!src || src.getAttribute('aria-label')!==field.getAttribute('aria-label'))return;
      if(src.dataset.edited){field.value=src.value;field.dataset.edited='1';}
      if(src===focused){
        field.focus();
        if(src.selectionStart!=null)field.setSelectionRange(src.selectionStart,src.selectionEnd);
      }
    });
    if(terminalFocus&&live)ctx.terminal(live).focus();
  }
  ctx.client.on('research.changed',({project})=>{if(active&&project.id===id)refresh();});
  ctx.client.on('ready',()=>refresh());
  ctx.client.on('agent.removed',event=>{
    if(event.id===live){release();refresh();}
  });
  return {el,show(){active=true;refresh();},hide(){active=false;generation++;release();},
    // Another space, project or page was picked, or the project moved on to its next page.
    update(){if(active&&drawn!==keyNow())refresh();}};
}
