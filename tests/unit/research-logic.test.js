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
