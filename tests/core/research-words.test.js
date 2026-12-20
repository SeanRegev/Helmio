// @ts-check
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {tempHome, rmrf} = require('./helpers');
const {fixture,job}=require('./research-fixture');
const {wordOf,status}=require('../../packages/core/src/research/words');
test('only the whole message counts, however the phone writes it', () => {
 for (const t of ['approve question', 'Approve question.', ' APPROVE  QUESTION! ']) assert.equal(wordOf(t), 'approve question');
 for (const t of ["don't approve question yet", 'should I approve question?', 'approve', 'Helmio: the plan is ready. Type "approve plan".']) assert.equal(wordOf(t), '');
});
function setup(t){
 const {core,create}=fixture(t),p=create(),r=core.research.runner;
 p.question.text='Why sleep?';
 const send=(prompt,event='UserPromptSubmit',id=p.leadId,extra={})=>r.onHook(id,event,{prompt,...extra});
 return {core,p,r,send};
}
test('typing "approve question" in the lead\'s terminal approves it',t=>{
 const {core,p,send}=setup(t);
 const cmd='approve question';
 send(cmd,'PostToolUse');send(cmd,'Stop');send(cmd,'UserPromptSubmit','job');
 send(cmd,'UserPromptSubmit',p.leadId,{agent_id:'bot'});
 send('Helmio: approve question');
 assert.equal(p.state,'question');
 send('Approve question.');
 assert.equal(p.state,'planning');
});
test('a word at the wrong time changes nothing',t=>{
 const {p,send}=setup(t);
 send('approve plan');
 assert.equal(p.state,'question');
 assert.match(status(p),/cannot.*approve plan/i);
});
test('Helmio writes to the lead only for three reasons',t=>{
 const {core,p,r,send}=setup(t);
 const sent=[];
 const st=core.status.get(p.leadId);
 core.agentsSend=({text})=>sent.push(text);
 send('approve question');
 core.research.setPlan({id:p.id,jobs:[job()]});
 st.state='working';r.tick();
 assert.equal(sent.length,0);
 st.state='idle';r.tick();r.tick();
 send('approve plan');
 send('pause');r.tick();r.tick();
 assert.equal(sent.length,1);
 send('continue');
 p.plan.jobs[0].state='user';r.tick();r.tick();
 p.plan.jobs[0].state='done';
 r.tick();r.tick();
 assert.equal(sent.length,3);
 assert.ok(sent.every(s=>s.startsWith('Helmio:')));
 p.notices={};st.state='stopped';r.tick();
 assert.equal(sent.length,3);
});
test('research_status shows the whole run as text',t=>{
 const {p,core,send}=setup(t);
 send('approve question');
 core.research.setPlan({id:p.id,jobs:[job('a',[],5)]});
 Object.assign(p.plan.jobs[0],{picked:{tool:'codex'},state:'user'});
 p.results={answer:'A short answer'};
 for(const word of ['Why sleep','◆5','codex','user','20','decision','A short answer'])assert.ok(status(p).includes(word),word);
});
