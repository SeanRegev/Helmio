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
