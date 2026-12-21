// @ts-check
const {test,before}=require('node:test');
const assert=require('node:assert/strict');
let api;
before(async()=>{api=await import('../../packages/app/src/renderer/components/research-logic.js');});
test('findingLabel',()=>{
 for(const [status,label] of Object.entries({unchecked:'Unchecked',quote_ok:'Quote found, claim not checked',checked:'Checked by Codex',disputed:'Disputed',rejected:'Rejected'})){
   const f={status,checkedBy:'codex',round:1};
   assert.equal(api.findingLabel(f,{round:1}),label);
   assert.equal(api.findingLabel(f,{round:2}),label+' · made for an earlier question');
 }
 assert.equal(api.findingLabel({status:'checked',sameTool:true},{round:1}),'Checked by the same tool');
});
test('paperOrder',()=>assert.deepEqual(api.paperOrder(['','skip','read','skim'].map(advice=>({advice}))).map(p=>p.advice),['read','skim','skip','']));
test('steps',()=>{
 for(const [state,now] of Object.entries({question:0,planning:1,plan:1,running:2,paused:2,done:3})){
   const steps=api.steps({state});
   assert.deepEqual(steps.map(s=>s.label),['Question','Plan','Research','Results']);
   assert.equal(steps.findIndex(s=>s.state==='now'),now);
 }
});
test('modeOf: the saved switch, off when missing; a peek counts only for its own space',()=>{
 const on={id:'a',settings:{research:true}},off={id:'b'};
 assert.deepEqual([on,off,null,undefined,{id:'c',settings:{research:'yes'}}].map(s=>api.modeOf(s,null)),[true,false,false,false,false]);
 assert.equal(api.modeOf(on,{space:'a',on:false}),false);
 assert.equal(api.modeOf(off,{space:'b',on:true}),true);
 assert.equal(api.modeOf(on,{space:'b',on:false}),true);
});
test('researchPages: five pages, always there; one that is not reached says what comes first',()=>{
 const row=state=>api.researchPages(state&&{state},'plan');
 assert.deepEqual(row('question').map(p=>p.label),['Question','Plan','Research','Results','Papers']);
 assert.deepEqual(row('question').map(p=>p.state),['now','later','later','later','open']);
 assert.deepEqual(row('plan').map(p=>p.state),['done','now','later','later','open']);
 assert.deepEqual(row('paused').map(p=>p.state),['done','done','now','later','open']);
 assert.deepEqual(row('done').map(p=>p.state),['done','done','done','now','open']);
 assert.deepEqual(row('done').filter(p=>p.on).map(p=>p.id),['plan']);
 assert.match(row('question')[1].first,/Approve the question first/);
 assert.match(row('plan')[2].first,/Approve the plan first/);
 assert.match(row('running')[3].first,/finish first/);
 const none=row(null);
 assert.equal(none[0].first,'');
 assert.ok(none.slice(1).every(p=>/Start a research project first/.test(p.first)));
});
test('project names and order',()=>{
 assert.deepEqual([{name:'Sleep'},{name:' '},{}].map(api.projectName),['Sleep','Untitled','Untitled']);
 const list=[{id:1,spaceId:'a',createdAt:1},{id:2,spaceId:'b',createdAt:2},{id:3,spaceId:'a',createdAt:3}];
 assert.deepEqual(api.projectsOf(list,'a').map(p=>p.id),[3,1]);
 assert.deepEqual(api.projectsOf([{id:1,spaceId:'a'},{id:2,spaceId:'a'}],'a').map(p=>p.id),[2,1]);
 for(const state of ['question','planning','plan','running','paused','done'])assert.ok(api.projectState({state}));
});
test('a project that goes back to its question takes the user to the Question page',()=>{
 const page={project:'a',page:'results'};
 assert.equal(api.pageAfter(page,{id:'a',state:'done'},{id:'a',state:'question'}),null);
 assert.equal(api.pageAfter(page,{id:'a',state:'question'},{id:'a',state:'question'}),page,'an edit of the question moves nobody');
 assert.equal(api.pageAfter(page,{id:'b',state:'done'},{id:'b',state:'question'}),page,'another project');
 assert.equal(api.pageAfter(page,undefined,{id:'a',state:'question'}),page);
 assert.equal(api.pageAfter(page,{id:'a',state:'running'},{id:'a',state:'done'}),page);
 assert.equal(api.pageAfter(null,{id:'a',state:'done'},{id:'a',state:'question'}),null);
});

// The words shown for a pick are tested with the function that picks, so a new wording there cannot go unnoticed here.
const {levelRow,weigh}=require('../../packages/core/src/orchestrate/choose');
const ready={claude:{ok:true,why:''},codex:{ok:true,why:''}};
const pickOf=(level,{tools=ready,usage={}}={})=>{
 const row=levelRow(null,level), {pick,scores,lower}=weigh({row,tools,usage});
 return {...pick,scores,lower,fixed:row.pick!=='auto'};
};
const at=pct=>({fiveHour:{usedPct:pct,resetsAt:Date.now()+3600e3}});
test('scoreCells: both scores, the lower one marked in words',()=>{
 const p=pickOf(4);
 assert.deepEqual(api.scoreCells(p),[{tool:'claude',text:'7.5',lower:false,note:''},{tool:'codex',text:'6.7',lower:true,note:'lower'}]);
 assert.deepEqual(api.scoreCells(pickOf(1)).map(c=>[c.text,c.note]),[['0.32',''],['0.32','wins the tie']]);
 const one=pickOf(4,{tools:{...ready,codex:{ok:false,why:'not marked in Tools'}}});
 assert.deepEqual(api.scoreCells(one).map(c=>[c.text,c.note]),[['7.5',''],['–','cannot run']]);
 assert.deepEqual(api.scoreCells(null).map(c=>c.text),['…','…'],'not known yet');
 assert.deepEqual(api.scoreCells({tool:'claude',model:'sonnet'}).map(c=>c.text),['–','–'],'picked before scores were kept');
});
test('pickText: the tool, its model and the reason',()=>{
 const codex=api.pickText(pickOf(4),4);
 assert.deepEqual([codex.who,codex.model,codex.wait],['Codex','gpt-6.3-astra, medium',false]);
 assert.match(codex.why,/^Codex: score 6\.7, Claude 7\.5$/);
 const fixed=api.pickText(pickOf(5),5);
 assert.equal(fixed.who,'Claude');
 assert.equal(fixed.why,'The difficulty table always uses Claude at level 5.');
 assert.equal(api.pickText({...pickOf(4),why:''},4).why,'Only Codex can run now.');
 assert.equal(api.pickText(null,4).who,'…');
});
test('pickText: a full plan says "Waiting: usage limit", any other wait its own reason',()=>{
 const full=api.pickText(pickOf(4,{usage:{limits:at(95),codexLimits:at(96)}}),4);
 assert.deepEqual([full.who,full.wait],['Waiting: usage limit',true]);
 assert.match(full.why,/95%.*96%/);
 const single=pickOf(5,{usage:{limits:at(93)}});
 assert.equal(api.pickText(single,5).who,'Waiting: usage limit');
 const none=api.pickText(pickOf(4,{tools:{claude:{ok:false,why:''},codex:{ok:false,why:'signed out'}}}),4);
 assert.equal(none.who,'Waiting');
 assert.match(none.why,/Codex \(signed out\)/);
});
test('research agents: this round of the open project now, the rest under Earlier, never a busy one',()=>{
 const e=(id,research,state='stopped')=>({agent:{id,research},status:{state}});
 const project={id:'p',round:2,leadId:'lead'};
 const entries=[e('lead',{projectId:'p',part:'lead',round:1}),e('job2',{projectId:'p',part:'job',round:2}),
   e('job1',{projectId:'p',part:'job',round:1}),e('old',{projectId:'p',part:'job'}),e('other',{projectId:'q',part:'job',round:2}),
   e('needs',{projectId:'q',part:'job',round:1},'needs_you'),e('works',{projectId:'p',part:'job',round:1},'working')];
 const {now,earlier}=api.splitResearchAgents(entries,project);
 assert.deepEqual(now.map(x=>x.agent.id),['lead','job2','needs','works']);
 assert.deepEqual(earlier.map(x=>x.agent.id),['job1','old','other']);
 assert.deepEqual(api.splitResearchAgents(entries,null).now.map(x=>x.agent.id),['needs','works'],'no open project: only busy ones up top');
});
test('a level raised by failed tries says so',()=>{
 assert.deepEqual(api.levelText({level:2}),{short:'◆2',long:''});
 assert.deepEqual(api.levelText({level:2,planned:2}),{short:'◆2',long:''});
 const once=api.levelText({level:2,planned:1});
 assert.equal(once.short,'◆2 (was ◆1)');
 assert.match(once.long,/after a failed try/);
 const twice=api.levelText({level:3,planned:1});
 assert.match(twice.long,/Planned at ◆1\. Raised to ◆3 after 2 failed tries/);
});
test('jobs are named by number, never by raw id',()=>{
 const jobs=[{id:'a',after:[],state:'done'},{id:'b',after:['a'],state:'running'},{id:'c',after:['b','a'],state:'waiting'}];
 assert.deepEqual(jobs.map(j=>api.waitsFor(jobs,j.after)),['–','1','1, 2']);
 assert.equal(api.waitsFor(jobs,['gone']),'–');
 assert.equal(api.jobState(jobs,jobs[2],null).text,'waiting for 2','only what is still open');
 assert.equal(api.jobState(jobs,{...jobs[2],after:['a']},{wait:'the usage limit (5h 93%)'}).text,'waiting: usage limit');
 assert.equal(api.jobState(jobs,{...jobs[2],after:['a']},null).text,'waiting');
});
test('badges: every state has its own words and its own sign, not only a colour',()=>{
 const unique=list=>assert.equal(new Set(list.map(b=>b.mark+b.text)).size,list.length);
 const states=['waiting','running','checking','user','done','unresolved'].map(state=>api.jobState([],{state,after:[]},null));
 unique(states);
 assert.deepEqual(states.map(b=>b.text),['waiting','running','being checked','needs you','done','not resolved']);
 const advice=['read','skim','skip',''].map(api.adviceBadge);
 unique(advice);
 assert.deepEqual(advice.map(b=>b.text),['Read fully','Skim','Skip','Not rated']);
 const project={round:1};
 const findings=['unchecked','quote_ok','checked','disputed','rejected'].map(status=>api.findingBadge({status,checkedBy:'codex',round:1},project));
 unique(findings);
 assert.equal(new Set(findings.map(b=>b.mark)).size,5);
 assert.equal(findings[2].text,'Checked by Codex');
 assert.deepEqual(['met','weak','open'].map(state=>api.checkBadge({id:'open',state}).mark),['✓','!','○']);
 assert.equal(api.checkBadge({id:'care',state:'met'}).name,'You care about it');
 assert.equal(api.checkBadge({id:'new',state:'met'}).name,'new');
});
test('pageHead: every page and state has a heading',()=>{
 for(const state of ['question','planning','plan','running','paused','done'])for(const [page] of api.PAGES){
   const [head,lead]=api.pageHead(page,{state,round:1});
   assert.ok(head&&typeof lead==='string',page+' '+state);
 }
 assert.equal(api.pageHead('plan',{state:'question'})[0],'Plan');
 assert.equal(api.pageHead('plan',{state:'plan'})[0],'Is this the right plan?');
});
test('levelChoices lets the user change a level',()=>assert.deepEqual(api.levelChoices({level:4}),[1,2,3,4,5]));

test('a project switch drops old controls and a live update preserves edits',()=>{
 const p={id:'a',round:1,state:'plan'};
 assert.equal(api.sameForm(p,{...p,id:'b'}),false);
 assert.equal(api.sameForm(p,{...p,notices:{plan:true}}),true);
 assert.equal(api.sameForm(p,{...p,state:'running'}),false);
 assert.equal(api.sameForm(p,{...p,round:2}),false);
});
test('clipboard follows the focused terminal instead of a hidden pane',()=>{
 assert.equal(api.terminalTarget({dataset:{agent:'lead'}},'other'),'lead');
});

test('a reused agent id never opens another project terminal',()=>{
 const p={leadId:'sleep',id:'a'};
 const agent={id:'sleep',research:{part:'lead',projectId:'b'}};
 assert.equal(api.ownsLead(p,agent),false);
 agent.research.projectId='a';
 assert.equal(api.ownsLead(p,agent),true);
});
