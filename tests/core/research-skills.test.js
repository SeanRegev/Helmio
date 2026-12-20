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
