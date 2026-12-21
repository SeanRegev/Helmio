// @ts-check
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {tempHome, rmrf} = require('./helpers');
const {fixture}=require('./research-fixture');
const {skills}=require('../../packages/core/src/research/runner');
const {toolsFor}=require('../../packages/core/src/research/tools');
const base=path.join(__dirname,'../../packages/core/src/research/skills');
const names=['shape-question','plan-research',...new Set(Object.values(skills).flat())];
const read=(...parts)=>fs.readFileSync(path.join(base,...parts),'utf8');
test('every job kind has a skill',t=>{
 assert.deepEqual(skills,{find:['find-papers'],read:['worth-reading'],trust:['can-i-trust-it'],theory:['can-i-trust-it'],gaps:['why-they-disagree','where-is-the-opening'],directions:['where-is-the-opening']});
 const p=fixture(t).create();
 for(const n of names)assert.equal(fs.readFileSync(path.join(p.dir,'skills',n,'SKILL.md'),'utf8'),read(n,'SKILL.md'));
});
test('each skill has a name, a description and at most 150 lines',()=>{
 for(const n of names){
   const s=read(n,'SKILL.md');
   assert.ok(s.includes('name: '+n)&&s.includes('description: ')&&s.split('\n').length<=150);
   assert.match(s,/not found in what we searched/);
 }
});
test('skills name only tools that exist',()=>{
 for(const [i,n] of names.entries()){
   const allowed=toolsFor(i===0?'lead':i===1?'planner':'job',n==='where-is-the-opening'?'directions':'read').map(t=>t.name);
   for(const [,name] of read(n,'SKILL.md').matchAll(/`([a-z]+_[a-z_]+)`/g))assert.ok(allowed.includes(name),name);
 }
});
test('the ML sheet covers baselines, seeds, ablations, leaks, compute, code, proof',()=>{
 const s=read('rules','ml.md').toLowerCase();
 for(const word of ['baselines','seeds','ablations','leaks','compute','code','proof'])assert.ok(s.includes(word));
});
test('adapted skills keep their credit',()=>{
 const s=read('LICENSES.md');
 for(const source of ['K-Dense-AI','najikay','xingtaxueshu','wanshuiyin'])assert.ok(s.includes('https://github.com/'+source+'/'));
 for(const section of s.split('## Adapted from ').slice(1)){
   assert.match(section,/[0-9a-f]{40}/);
   assert.match(section,/Permission is hereby granted|Apache License/);
   assert.match(section,/Changes/);
 }
 assert.match(s,/original|Adapted from/);
});

test('both tools get the guides in the prompt and are told to follow them, never to read a file',t=>{
 for(const tool of ['claude','codex']){
   const {core,call}=fixture(t);
   const p=call('create',{spaceId:core.spacesList()[0].id,name:'Sleep',lead:tool});
   const db=core.research;
   const lead=core.agents.get(p.leadId).prompt;
   assert.ok(lead.includes(read('shape-question','SKILL.md')),tool);
   assert.match(lead,/Follow the guide above\. Help me shape a question\./);
   const planner=db.spawn(p,'planner',{tool},'Follow the guides above. Plan this question.');
   assert.ok(planner.prompt.includes(read('plan-research','SKILL.md'))&&planner.prompt.includes(read('rules','ml.md')));
   for(const [kind,word] of [['read','guide'],['gaps','guides']]){
     const j={kind,id:'g',goal:'Look',after:[],state:'waiting'};
     p.plan={jobs:[j],rules:[]};
     const text=db.runner.prompt(p,j,false);
     assert.match(text,new RegExp('^Follow the '+word+' above\\. End with finish_job\\.'));
     const agent=db.spawn(p,'job',{tool},text,j.id);
     for(const name of skills[kind])assert.ok(agent.prompt.includes(read(name,'SKILL.md')),tool+' '+name);
     for(const prompt of [lead,planner.prompt,agent.prompt])assert.doesNotMatch(prompt,/Read skills\//);
   }
 }
});
test('without a shell Codex receives the bundled guides in its prompt',t=>{
 const {core,call}=fixture(t);
 const p=call('create',{spaceId:core.spacesList()[0].id,name:'Sleep',lead:'codex'});
 const db=core.research;
 assert.ok(core.agents.get(p.leadId).prompt.includes(read('shape-question','SKILL.md')));
 const planner=db.spawn(p,'planner',{tool:'codex'},'Plan the question.');
 assert.ok(planner.prompt.includes(read('plan-research','SKILL.md')));
 assert.ok(planner.prompt.includes(read('rules','ml.md')));
 const j={kind:'gaps',id:'g',goal:'Look for gaps'};
 p.plan={jobs:[j],rules:[]};
 const agent=db.spawn(p,'job',{tool:'codex'},db.runner.prompt(p,j,false)+'x'.repeat(6000),j.id);
 for(const name of skills.gaps)assert.ok(agent.prompt.includes(read(name,'SKILL.md')));
 assert.match(agent.prompt,/Look for gaps/);
 assert.ok(agent.prompt.length<6000);
});
