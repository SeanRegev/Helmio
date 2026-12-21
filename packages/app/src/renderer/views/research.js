// @ts-check
import { h, mount } from '../dom.js';
import { PAGES, KIND_CHOICES, SCORE_LINE, CHECK_LINE, currentPage, firstThis, pageHead, projectName, steps, levelChoices, paperOrder, sameForm, ownsLead,
  kindName, scoreCells, pickText, waitsFor, levelText, jobState, adviceBadge, findingBadge, checkBadge } from '../components/research-logic.js';

const row = (...children) => h('div', {class:'rs-row'}, ...children);
const panel = (...children) => h('section', {class:'rs-panel'}, ...children);
const title = text => h('h3', null, text);
const hint = text => h('small', null, text);
const button = (text, onclick, id='') => h('button', {type:'button', class:id?'btn primary':'btn', id:id||undefined, onclick}, text);
const input = (value, label, id='') => /** @type {HTMLInputElement} */ (h('input', {value, placeholder:label, 'aria-label':label, id:id||undefined}));
/** A label above its control. */
const field = (label, control, ...more) => h('div', {class:'rs-field'}, h('label', null, h('span', null, label), control), ...more);
const badge = b => h('span', {class:('rs-badge '+b.tone).trim()}, h('span', {'aria-hidden':'true'}, b.mark), ' ', b.text);
/** Name and value pairs; pairs without a value are left out. */
const facts = pairs => h('dl', {class:'rs-facts'}, pairs.filter(([,value]) => value).map(([name,value]) => [h('dt', null, name), h('dd', null, value)]));
const count = (n, what) => n+' '+what+(n===1?'':'s');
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
  /** Job id → who would take it now, with the scores: the core's last answer (research.scores). @type {Map<string, any>} */
  const known = new Map();
  /** Job rows whose details are open. @type {Set<string>} */
  const opened = new Set();
  let asked = 0;
  /** Bring the job table on screen up to date with its fields and the core's scores. */
  let settle = () => {};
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
    const missing=h('small',{role:'alert',class:'rs-missing'});
    const lead=select('Lead tool',[['claude','Claude'],['codex','Codex']],'claude');
    const phone=hint('');
    const describe=()=>{phone.textContent=lead.value==='codex'?'Codex phone access is unverified. Try Claude for phone use.':'Use /rc in the lead terminal to try phone access. Keep this computer on.';};
    lead.onchange=describe;
    describe();
    const before=input('','Papers before');
    before.type='date';
    const submit=/** @type {HTMLButtonElement} */ (button('Start a conversation',async()=>{
      missing.textContent=name.value.trim()?'':'Give this project a name.';
      if(missing.textContent){name.focus();return;}
      submit.disabled=true;
      const p=await rpc('create',{name:name.value,spaceId,lead:lead.value,before:before.value});
      submit.disabled=false;
      if(p&&ctx.state().currentSpace===spaceId)ctx.research.open(p.id);
    },'research-create'));
    return h('div',{class:'rs-create'},h('div',{class:'rs-head'},h('h2',null,'What do you want to explore?'),
      h('p',{class:'rs-lead'},'Start with a rough idea. An agent helps you turn it into a question.')),
      panel(field('Project name',name,missing),field('Lead tool',lead,phone),field('Only papers before (optional)',before),
      hint('Search words go to paper services. Leave personal and project details out of searches.'),
      spaceId ? submit : 'Add a space to start.'));
  }
  const checkList=checks=>h('ul',{class:'rs-checks'},checks.map(c=>{
    const b=checkBadge(c);
    return h('li',null,badge(b),h('div',null,h('strong',null,b.name),c.why&&hint(c.why)));
  }));
  function question(p) {
    const text=/** @type {HTMLTextAreaElement} */ (h('textarea',{id:'research-question',rows:5,'aria-label':'Question'},p.question.text));
    const hasLead=ownsLead(p,ctx.state().entries.get(p.leadId)?.agent);
    if(!hasLead)release();
    const stopped=['stopped','exited'].includes(ctx.state().entries.get(p.leadId)?.status.state);
    const controls=panel(title('Your question so far'),text,checkList(p.question.checks),hint('A weak check does not block approval.'),
      button('Approve question',()=>act('approveQuestion',{text:text.value}),'approve-question'));
    if (hasLead && live!==p.leadId) {
      release();
      // The question must stay editable, also when its terminal cannot be drawn.
      try {
        const view=ctx.terminal(p.leadId);
        live=p.leadId;
        termHost.replaceChildren(view.el);
        observer.observe(termHost);
        requestAnimationFrame(()=>view.fit(true));
      } catch(e) { console.error(e); }
    }
    return h('div',{class:'rs-question'},hasLead&&live ? panel(row(title('Conversation with the lead'),
      stopped && button('Resume lead',()=>ctx.rpc('agents.resume',{id:p.leadId}))),termHost) :
      panel((hasLead?'The terminal of the lead could not be opened.':'Lead unavailable.')+' You can edit the question directly.'),controls);
  }

  // ---------- the job table (Plan and Research) ----------
  const td=(name,...children)=>h('td',{role:'cell',class:'c-'+name},...children);
  function jobTable(isLive,rows) {
    const names=[['num','#'],['job','Job'],['kind','Kind'],['level','Level'],isLive&&['state','State'],['who','Who does it'],['claude','Claude score'],['codex','Codex score'],!isLive&&['waits','Waits for']];
    return h('table',{role:'table',class:'rs-table '+(isLive?'live':'plan')},
      h('thead',{role:'rowgroup'},h('tr',{role:'row'},names.filter(Boolean).map(([key,name])=>h('th',{role:'columnheader',scope:'col',class:'c-'+key},name)))),
      h('tbody',{role:'rowgroup'},rows.map(r=>r.els)));
  }
  /** One job: its row, and a row with details that opens on demand. `level` is text or the control that changes it. */
  function jobRow(isLive,j,i,{level,details,extra=null}) {
    const n=i+1, key=(isLive?'live/':'plan/')+j.id;
    const goal=h('div',{class:'rs-goal'},j.goal), sub=h('small',{class:'rs-sub'}), kind=td('kind'), waits=td('waits'), state=td('state'), who=td('who');
    const scores={claude:td('claude'),codex:td('codex')};
    const more=h('tr',{role:'row',class:'rs-more',id:'job-details-'+n,hidden:!opened.has(key)},h('td',{role:'cell'},details));
    const toggle=h('button',{type:'button',class:'rs-link',id:'job-more-'+n,'aria-controls':more.id,'aria-expanded':String(opened.has(key)),'aria-label':'Details of job '+n,onclick:()=>{
      if(opened.has(key))opened.delete(key);else opened.add(key);
      more.hidden=!opened.has(key);
      toggle.setAttribute('aria-expanded',String(opened.has(key)));
    }},'Details');
    const main=h('tr',{role:'row',class:'rs-job',dataset:{job:String(n)}},td('num',n),td('job',goal,sub,toggle),kind,td('level',level),isLive&&state,who,scores.claude,scores.codex,!isLive&&waits);
    return {els:[main,more,extra],state,
      /** The plain texts. @param {{goal:string, kind:string, waits:string, level?:string}} t */
      text(t) {
        goal.textContent=t.goal;
        kind.textContent=kindName(t.kind);
        waits.textContent=t.waits;
        // Narrow windows hide those columns and show this line instead.
        sub.textContent=[t.level,kindName(t.kind),t.waits!=='–'&&'waits for '+t.waits].filter(Boolean).join(' · ');
      },
      /** @param {any} pick @param {number} lv @param {boolean} [now] the job has not started: this is who would take it */
      pick(pick,lv,now=false) {
        const t=pickText(pick,lv);
        who.classList.toggle('wait',t.wait);
        mount(who,h('strong',null,t.who),t.model&&hint(t.model),now&&pick&&!t.wait&&hint('if it started now'),t.why&&hint(t.why));
        for(const c of scoreCells(pick)){
          scores[c.tool].classList.toggle('lower',c.lower);
          mount(scores[c.tool],h('span',{class:'rs-num'},c.text),c.note&&hint(c.note));
        }
      }};
  }
  /** Ask the core who would take the jobs now, then `show`. `jobs`: levels that are not saved yet. A late answer is dropped. */
  function askScores(problem,show,jobs) {
    const mine=++asked;
    ctx.client.call('research.scores',jobs?{id,jobs}:{id}).then(list=>{
      if(!active||mine!==asked)return;
      for(const s of list)known.set(s.jobId,s);
      problem.textContent='';
      show();
    },e=>{if(active&&mine===asked)problem.textContent='The scores could not be read: '+e.message;});
  }
  const scoreNotes=problem=>[hint(SCORE_LINE),hint(CHECK_LINE),problem];
  function plan(p) {
    const all=p.plan.jobs, problem=h('small',{role:'alert',class:'rs-missing'});
    const jobs=all.map((j,i)=>{
      const n=i+1;
      const level=select('Level of job '+n,levelChoices(j).map(n=>[n,'◆'+n]),j.level,{class:'research-level'});
      const goal=input(j.goal,'Goal of job '+n);
      const why=input(j.why,'Reason for the level of job '+n);
      const kind=select('Kind of job '+n,KIND_CHOICES,j.kind);
      const waits=all.flatMap((other,k)=>other.id===j.id?[]:[{id:other.id,
        box:/** @type {HTMLInputElement} */ (h('input',{type:'checkbox',checked:j.after.includes(other.id),'aria-label':'Job '+n+' waits for job '+(k+1)})),name:(k+1)+' '+other.goal}]);
      const value=()=>({...j,level:Number(level.value),kind:kind.value,goal:goal.value,why:why.value,after:waits.filter(w=>w.box.checked).map(w=>w.id)});
      const line=jobRow(false,j,i,{level,details:[field('Goal',goal),field('Kind',kind),field('Reason for the level',why),
        waits.length>0&&h('fieldset',{class:'rs-waits'},h('legend',null,'Waits for'),waits.map(w=>h('label',null,w.box,' ',w.name)))]});
      const draw=()=>{
        const v=value(), pick=known.get(j.id);
        line.text({goal:v.goal,kind:v.kind,waits:waitsFor(all,v.after)});
        line.pick(pick?.level===v.level?pick:null,v.level);
      };
      level.onchange=kind.onchange=()=>settle();
      goal.oninput=draw;
      for(const w of waits)w.box.onchange=draw;
      return {els:line.els,value,draw};
    });
    const show=()=>jobs.forEach(j=>j.draw());
    settle=()=>{show();askScores(problem,show,jobs.map(x=>{const v=x.value();return {id:v.id,kind:v.kind,level:v.level};}));};
    const rules=p.plan.rules.map(r=>{
      const text=input(r.text,'Rule');
      return {el:h('div',{class:'rs-item'},text,link(r.source)),value:()=>({...r,text:text.value})};
    });
    const budget=select('Weekly points',[10,20,40].map(n=>[n,n+' points']),p.budget);
    const approve=button('Approve plan',async()=>{
      const project=id;
      const saved=await act('setPlan',{jobs:jobs.map(x=>x.value()),rules:rules.map(x=>x.value()),budget:Number(budget.value)});
      if(saved&&id===project)await act('approvePlan');
    },'approve-plan');
    return h('div',{class:'rs-stack'},panel(title('Jobs'),jobTable(false,jobs),scoreNotes(problem)),
      rules.length>0&&panel(title('How to judge the work'),rules.map(x=>x.el)),
      panel(field('Weekly limit per tool',budget),hint('Other agents on the same plan count too. Without a weekly limit, Helmio pauses after 40 jobs.'),approve));
  }
  function link(url) {
    return /^https:\/\//i.test(url) ? h('a',{class:'rs-link',href:url,onclick:event=>{event.preventDefault();ctx.bridge.openExternal(url);}},url) : url ? hint(url) : null;
  }
  function checkedBy(j) {
    if(j.checkPicked){
      const t=pickText(j.checkPicked,j.level);
      return t.who+' ('+t.model+'). '+t.why;
    }
    return j.level<3?'Automatic: each quote must be in its paper.':'The other tool than the one that does the work.'+(j.level>=5?' Then you decide.':'');
  }
  function run(p,findings) {
    const all=p.plan.jobs, problem=h('small',{role:'alert',class:'rs-missing'});
    const jobs=all.map((j,i)=>{
      const review=j.state==='user' && h('tr',{role:'row',class:'rs-review'},h('td',{role:'cell'},h('strong',null,'Review job '+(i+1)+' before deciding.'),j.draft && hint('Unchecked · '+j.draft.answer),
        findings.filter(f=>f.jobId===j.id && f.round===p.round && f.status!=='rejected').map(f=>hint(f.claim+' — '+f.quote)),
        row(button('Accept',()=>act('decide',{jobId:j.id,ok:true})),button('Reject',()=>act('decide',{jobId:j.id,ok:false})))));
      const waits=waitsFor(all,j.after);
      const lv=levelText(j);
      const line=jobRow(true,j,i,{level:lv.short,extra:review,details:facts([['Reason for the level',j.why],['Level',lv.long],['Waits for',waits!=='–'&&'Job '+waits],
        ['Checked by',checkedBy(j)],['Unchecked summary',j.summary]])});
      const waiting=j.state==='waiting';
      const draw=()=>{
        const pick=waiting?known.get(j.id)||null:j.picked;
        line.text({goal:j.goal,kind:j.kind,waits,level:lv.short});
        line.pick(pick,j.level,waiting);
        mount(line.state,badge(jobState(all,j,pick)));
      };
      return {els:line.els,draw};
    });
    const show=()=>jobs.forEach(j=>j.draw());
    // A started job keeps the numbers it was picked with; only a waiting one is asked for again.
    settle=()=>{show();if(all.some(j=>j.state==='waiting'))askScores(problem,show);};
    return panel(row(title('Jobs'),p.state==='running' && button('Pause',()=>act('pause')),
      p.state==='paused' && button('Continue',()=>act('continue'))),
      hint('Used: Claude '+p.spent.claude+' and Codex '+p.spent.codex+' of '+p.budget+' weekly points each, '+count(p.spent.jobs,'job')+' started. Other agents on the same plan count too.'),
      jobTable(true,jobs),scoreNotes(problem));
  }

  function passagesOf(p,papers,findings) {
    const byId=new Map(papers.map(x=>[x.id,x]));
    const passages=findings.map(f=>{
      const paper=byId.get(f.paperId);
      return h('details',{class:'research-passage',id:'finding-'+f.id},
        h('summary',null,badge(findingBadge(f,p)),h('div',null,h('strong',null,f.claim),
          hint([paper?.title,'page '+f.page,paper?.scope==='abstract'&&'Abstract only'].filter(Boolean).join(' · ')))),
        h('blockquote',null,f.quote),f.note && hint((f.sameTool?'Same tool · ':'')+f.note),link(paper?.url));
    });
    return passages.length>0 && panel(title('Findings and disagreements'),hint('Open a finding to read the passage behind it.'),passages);
  }
  function papersPage(p,papers) {
    const items=paperOrder(papers).map(x=>h('div',{class:'rs-item badged'},badge(adviceBadge(x.advice)),h('div',null,h('strong',null,x.title),
      x.scope==='abstract'&&hint('Abstract only'),x.sections.length>0&&hint('Sections: '+x.sections.join(', ')),x.why&&hint(x.why),link(x.url))));
    const file=input('','Full path to a PDF');
    return h('div',{class:'rs-stack'},
      panel(title('Reading list'),items.length>0?[hint('The advice comes from agents. Nobody checked it.'),items]:'No papers yet. The agents add what they find here.'),
      panel(title('Add your own paper'),row(file,button('Add PDF',()=>act('addPaper',{file:file.value})))),
      panel(title('Searches'),p.searches.length>0?p.searches.map(s=>h('div',{class:'rs-item'},s.query,hint(count(s.count,'paper')+(s.failed.length>0?' · Failed: '+s.failed.join(', '):'')))):'No searches yet.'));
  }
  function results(p,papers,findings) {
    const byId=new Map(papers.map(x=>[x.id,x]));
    const answer=p.results;
    const jump=fid=>{
      const node=document.getElementById('finding-'+fid);
      if(node){node.setAttribute('open','');node.scrollIntoView({block:'center'});}
    };
    const strength=answer&&{strong:{text:'Strong evidence',mark:'✓',tone:'ok'},mixed:{text:'Mixed evidence',mark:'!',tone:'warn'},weak:{text:'Weak evidence',mark:'!',tone:'warn'}}[answer.strength];
    const passages=passagesOf(p,papers,findings);
    const directions=answer&&answer.directions.length>0&&panel(title('Where you could go'),hint('Agents suggest these. Nobody checked them.'),
      answer.directions.map(d=>h('div',{class:'rs-item'},h('strong',null,d.title),
        facts([['For',d.forIt],['Risk',d.risk],['Read first',d.readFirst.map(pid=>byId.get(pid)?.title).filter(Boolean).join(', ')]]))));
    return h('div',{class:'rs-stack'},
      answer && panel(row(title('Answer'),strength&&badge(strength)),h('p',{class:'rs-answer'},answer.answer),hint('Unchecked summary. Review the passages below.'),
        row(...answer.findingIds.map((fid,i)=>h('button',{type:'button',class:'btn small',onclick:()=>jump(fid)},'Evidence '+(i+1))))),
      !answer && panel('No answer was saved. Review the findings and the jobs that are not resolved.'),
      passages&&directions?h('div',{class:'rs-two'},passages,directions):[passages,directions],
      button('Research more',()=>act('again'),'research-again'));
  }
  /** Not reached yet: what has to happen first, and the way there. */
  function notYet(p,first) {
    const now=currentPage(p);
    return panel(first,row(button('Go to '+PAGES.find(([key])=>key===now)[1],()=>ctx.research.show(now))));
  }
  const oldQuestion=p=>panel(h('p',{class:'rs-answer'},p.question.text),checkList(p.question.checks));
  const oldPlan=p=>h('div',{class:'rs-stack'},panel(title('Jobs'),p.plan.jobs.map((j,i)=>h('div',{class:'rs-item'},
    h('strong',null,(i+1)+'. '+j.goal),hint([kindName(j.kind),'◆'+j.level,j.why].filter(Boolean).join(' · '))))),
    p.plan.rules.length>0&&panel(title('How to judge the work'),p.plan.rules.map(r=>h('div',{class:'rs-item'},r.text,link(r.source)))));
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
  function forget(){release();shown=null;shownPage='';drafts.clear();known.clear();opened.clear();settle=()=>{};}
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
    if(!sameForm(shown,p)){drafts.clear();known.clear();opened.clear();}
    else drafts.set(shownPage,fields());
    const old=drafts.get(page)||[];
    shown=p;
    shownPage=page;
    const focused=document.activeElement;
    const terminalFocus=termHost.contains(focused);
    if(p.state!=='question'||page!=='question')release();
    settle=()=>{};
    const [head,lead]=pageHead(page,p);
    mount(body,h('div',{class:'rs-head'},hint(projectName(p)+' · Round '+p.round+' · Step '+(steps(p).findIndex(s=>s.state==='now')+1)+' of 4'),
      h('h2',null,head),lead&&h('p',{class:'rs-lead'},lead)),
      page!=='question'&&p.question.text&&h('p',{class:'rs-about'},p.question.text),p.pausedWhy&&panel(p.pausedWhy),pageOf(p,page,papers,findings));
    fields().forEach((field,i)=>{
      const src=old[i];
      if(!src || src.getAttribute('aria-label')!==field.getAttribute('aria-label'))return;
      if(src.dataset.edited){
        if(field.type==='checkbox')field.checked=src.checked;else field.value=src.value;
        field.dataset.edited='1';
      }
      if(src===focused){
        field.focus();
        if(src.selectionStart!=null)field.setSelectionRange(src.selectionStart,src.selectionEnd);
      }
    });
    settle();
    if(focused instanceof HTMLButtonElement&&focused.id&&!focused.isConnected){
      const again=document.getElementById(focused.id);
      if(again&&body.contains(again))again.focus();
    }
    if(terminalFocus&&live)ctx.terminal(live).focus();
  }
  ctx.client.on('research.changed',({project})=>{if(active&&project.id===id)refresh();});
  ctx.client.on('ready',()=>refresh());
  // The scores depend on how much of each plan is used and on the space's difficulty table.
  for(const event of ['usage.changed','space.changed'])ctx.client.on(event,()=>{if(active)settle();});
  ctx.client.on('agent.removed',event=>{
    if(event.id===live){release();refresh();}
  });
  return {el,show(){active=true;refresh();},hide(){active=false;generation++;release();},
    // Another space, project or page was picked, or the project moved on to its next page.
    update(){if(active&&drawn!==keyNow())refresh();}};
}
