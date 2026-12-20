// @ts-check
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {tempHome, rmrf} = require('./helpers');
const {fixture,job}=require('./research-fixture');
test('names become safe, separate folders',t=>{
 const {home,create}=fixture(t);
 const names=['CON','a/b','שינה','sleep','sleep'];
 const projects=names.map(create);
 assert.deepEqual(projects.map(p=>p.name),names);
 assert.equal(new Set(projects.map(p=>p.dir)).size,5);
 for(const p of projects){
   assert.equal(path.dirname(p.dir),path.join(home,'research'));
   assert.ok(fs.statSync(p.dir).isDirectory());
 }
});
test('nothing starts before approval',t=>{
 const {call,create}=fixture(t), p=create(), id=p.id;
 assert.equal(p.state,'question');
 assert.equal(p.question.approvedAt,0);
 assert.throws(()=>call('approvePlan',{id}),{code:'bad_request'});
 assert.equal(call('approveQuestion',{id,text:'Why?'}).state,'planning');
});
test('an empty question cannot be approved',t=>{
 const {call,create}=fixture(t);
 assert.throws(()=>call('approveQuestion',{id:create().id,text:' '}),{code:'bad_request'});
});
test('a changed plan is checked',t=>{
 const {call,create}=fixture(t), {id}=create();
 call('approveQuestion',{id,text:'Why?'});
 const p=call('setPlan',{id,jobs:[job()],rules:[]});
 const old=structuredClone(p.plan);
 assert.equal(old.approvedAt,0);
 assert.throws(()=>call('setPlan',{id,jobs:[job('a',['a'])],rules:[]}),/circle/);
 assert.deepEqual(p.plan,old);
});
test('a project survives a restart',t=>{
 const {call,create,restart}=fixture(t),p=create();
 restart();
 assert.deepEqual(call('get',{id:p.id}).project,p);
});
test('a half-written last line in findings.jsonl is ignored',t=>{
 const {core,create}=fixture(t),p=create();
 core.research.saveFinding(p,{id:'one'});
 fs.appendFileSync(path.join(p.dir,'findings.jsonl'),'{');
 assert.deepEqual(core.research.findings(p),[{id:'one'}]);
});
test('another round keeps papers and findings',async t=>{
 const {core,call,create}=fixture(t),p=create();
 await call('addPaper',{id:p.id,file:path.join(__dirname,'../fixtures/papers/two-pages.pdf')});
 core.research.saveFinding(p,{id:'one',round:1});
 p.state='done';
 assert.equal(call('again',{id:p.id,text:'New?'}).round,2);
 const result=call('get',{id:p.id});
 assert.equal(result.findings[0].round,1);
 assert.equal(result.papers.length,1);
});
test('a deleted research folder does not stop the core',t=>{
 const {call,create,restart}=fixture(t),p=create();
 rmrf(p.dir);
 restart();
 assert.match(call('list')[0].pausedWhy,/missing/);
});

test('a lost folder cannot accept a plan or be recreated by a finding',t=>{
 const {call,core,create}=fixture(t),p=create(),id=p.id;
 call('approveQuestion',{id,text:'Why?'});
 call('setPlan',{id,jobs:[job()]});
 rmrf(p.dir);
 assert.throws(()=>call('approvePlan',{id}));
 assert.equal(p.plan.approvedAt,0);
 assert.throws(()=>core.research.saveFinding(p,{id:'x'}));
 assert.equal(fs.existsSync(p.dir),false);
});

test('bad index entries cannot break startup',t=>{
 const {home,restart}=fixture(t);
 fs.writeFileSync(path.join(home,'research.json'),'[null]');
 assert.doesNotThrow(restart);
});

test('a round archive cannot redirect writes or overwrite an existing folder',t=>{
 const {create,call}=fixture(t),p=create();
 p.state='done';
 const dir=path.join(p.dir,'round-1');
 fs.mkdirSync(dir);
 assert.throws(()=>call('again',{id:p.id}));
 assert.deepEqual(fs.readdirSync(dir),[]);
});

test('a junction cannot redirect round exports or paper writes',t=>{
 const {home,core,create,call}=fixture(t),p=create();
 const outside=path.join(home,'other');
 fs.mkdirSync(outside);
 p.state='done';
 fs.symlinkSync(outside,path.join(p.dir,'round-1'),'junction');
 assert.throws(()=>call('again',{id:p.id}));
 fs.renameSync(path.join(p.dir,'papers'),path.join(p.dir,'saved-papers'));
 fs.symlinkSync(outside,path.join(p.dir,'papers'),'junction');
 assert.throws(()=>core.research.save(p));
 assert.throws(()=>core.research.library.store(p.dir,{id:'arxiv-123'},['Paper']));
 assert.deepEqual(fs.readdirSync(outside),[]);
});
