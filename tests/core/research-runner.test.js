// @ts-check
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {tempHome, rmrf} = require('./helpers');
const {fixture,job}=require('./research-fixture');
const {Runner}=require('../../packages/core/src/research/runner');
const {verdictOf}=require('../../packages/core/src/research/rules');
const {choose,levelRow}=require('../../packages/core/src/orchestrate/choose');
const both={claude:{ok:true},codex:{ok:true}};
function begin(t,jobs=[job()],tools=both,usage={}){
 const f=fixture(t), {core,create,call}=f;
 core.toolState.get=()=>tools;
 core.statusline.usageGet=()=>usage;
 const p=create(),id=p.id,r=core.research.runner;
 call('approveQuestion',{id,text:'Question'});
 const tick=()=>r.tick();
 tick();
 const planner=core.agents.get(p.plannerId);
 const rpc=async (agentId,name,args={})=>{
   const result=await core.delegate.handle(agentId,{id:1,method:'tools/call',params:{name,arguments:args}},new AbortController().signal);
   assert.ok(!result.error&&!result.result.isError,JSON.stringify(result));
 };
 if(!jobs)return {...f,p,r,tick,planner,rpc};
 call('setPlan',{id,jobs,rules:[]});
 call('approvePlan',{id});
 tick();
 const j=p.plan.jobs[0];
 const finish=()=>{
   core.research.saveFinding(p,{id:'f',jobId:j.id,attempt:j.attempts,status:'quote_ok',round:1});
   r.finish(p,j,'Read');
   tick();
 };
 const check=verdict=>rpc(j.checkerId,'save_verdict',{findingId:'f',verdict,note:'Limited'});
 return {...f,p,j,tick,r,finish,check};
}
test('approving the question starts one planner',async t=>{
 const {p,tick,core,planner,rpc}=begin(t,null);
 tick();
 assert.equal(planner.model,levelRow({},4)[planner.provider||'claude'].model);
 assert.equal(core.agents.size,2);
 await rpc(planner.id,'save_plan',{jobs:[job()],rules:[]});
 tick();
 assert.equal(p.state,'plan');
 assert.equal(core.agents.size,2);
});
test('jobs wait for the jobs before them, and never more than maxAgents run',t=>{
 const {p,finish}=begin(t,[job(),job('b',['a']),job('c'),job('d'),job('e')]);
 assert.deepEqual(p.plan.jobs.map(j=>j.state),['running','waiting','running','running','waiting']);
 finish();
 assert.equal(p.plan.jobs[1].state,'running');
});
test('◆1 and ◆2 pass without a second agent; ◆3 is checked by the other tool',async t=>{
 for(const n of [1,2,3]){
   const {finish,j,core,check}=begin(t,[job('a',[],n)]);
   finish();
   if(n===3){
     assert.notEqual(core.agents.get(j.checkerId).provider||'claude',j.picked.tool);
     await check('supports');
   }else assert.equal(j.checkerId,'');
   assert.equal(j.state,'done');
 }
});
test('with one tool, a fresh agent checks and the finding says sameTool',async t=>{
 const {finish,j,check,p,core}=begin(t,[job('a',[],3)],{claude:{ok:true},codex:{ok:false}});
 finish();
 assert.notEqual(j.checkerId,j.agentId);
 await check('supports');
 assert.equal(core.research.findings(p)[0].sameTool,true);
});
test('◆5 waits for the user',async t=>{
 const {finish,j,check,p,call}=begin(t,[job('a',[],5)]);
 finish();await check('supports');
 assert.equal(j.state,'user');
 call('decide',{id:p.id,jobId:j.id,ok:true});
 assert.equal(j.state,'done');
});
test('a failed job goes up one level and tries again, at most twice',t=>{
 for(const start of [3,5]){
   const {p,j,tick,r,core}=begin(t,[job('a',[],start),job('b',['a'])]);
   for(let n=0;n<3;n++){
     assert.equal(j.level,Math.min(5,start+n));
     r.finish(p,j,'No findings');
     tick();
   }
   assert.equal(j.state,'unresolved');
   assert.equal(j.attempts,3);
   assert.match(core.agents.get(p.plan.jobs[1].agentId).prompt,/unresolved.*a/i);
 }
});
test('a raised level keeps the planned one, so the pages can say why it changed',t=>{
 const {p,j,tick,r}=begin(t,[job('a',[],1)]);
 r.finish(p,j,'No findings');tick();
 r.finish(p,j,'No findings');tick();
 assert.deepEqual([j.planned,j.level,j.attempts],[1,3,3]);
});
test('a job the user stopped is a failed try: retried within the budget, never sent to its check',async t=>{
 const {p,j,tick,core}=begin(t,[job('a',[],3)]);
 const first=j.agentId;
 core.research.saveFinding(p,{id:'f',jobId:j.id,attempt:j.attempts,status:'quote_ok',round:1});
 core.agentsStop({id:first});
 // Its finish_job was still on its way: refused.
 const late=await core.delegate.handle(first,{id:1,method:'tools/call',params:{name:'finish_job',arguments:{summary:'Done'}}},new AbortController().signal);
 assert.ok(late.result.isError);
 tick(); // counted as a failed try
 assert.equal(j.state,'waiting');
 tick(); // and started again
 assert.equal(j.checkerId,'','no check for a stopped job');
 assert.equal(j.state,'running','tried again');
 assert.notEqual(j.agentId,first);
 assert.equal(j.attempts,2);
 assert.equal(core.research.findings(p).find(f=>f.id==='f').status,'rejected','its findings do not count');
});
test('an agent that stops without finish_job is a failed attempt',t=>{
 const {r,j,tick}=begin(t);
 r.onHook(j.agentId,'Stop',{});
 tick();
 assert.equal(j.attempts,2);
});
test('a tool that cannot run pauses the research: no try is lost, nothing is learned, and the user reads what to do',t=>{
 for(const how of ['exit','stop']){
   const {p,j,tick,r,core,call}=begin(t,[job(),job('b')],{claude:{ok:false},codex:{ok:true}});
   const error='Not signed in. Run codex login.';
   for(const x of p.plan.jobs){
     if(how==='stop')r.onHook(x.agentId,'Stop',{error});
     else Object.assign(core.status.get(x.agentId),{state:'exited',detail:error});
   }
   tick();
   assert.equal(p.state,'paused');
   assert.match(p.pausedWhy,/own sign-in.*CODEX_HOME.*research-codex.*codex login.*Continue/);
   assert.deepEqual(p.plan.jobs.map(x=>[x.state,x.attempts,x.level]),[['waiting',0,2],['waiting',0,2]]);
   assert.equal(p.spent.jobs,0);
   assert.equal(r.stats.size,0);
   call('continue',{id:p.id});tick();
   assert.deepEqual([j.state,j.attempts],['running',1]);
 }
});
test('a checker that cannot run is started again after Continue; the work it checks is kept',t=>{
 const {p,j,r,finish,call,tick,core}=begin(t,[job('a',[],3)]);
 finish();
 r.onHook(j.checkerId,'Stop',{error:'Usage limit reached'});
 assert.match(p.pausedWhy,/could not run: Usage limit reached/);
 assert.deepEqual([j.state,j.checkerId,j.attempts],['checking','',1]);
 call('continue',{id:p.id});tick();
 assert.ok(j.checkerId);
 assert.equal(core.research.findings(p)[0].id,'f');
});
test('a planner that cannot run says why',t=>{
 const {p,r}=begin(t,null);
 r.onHook(p.plannerId,'Stop',{error:'stream disconnected'});
 assert.equal(p.state,'question');
 assert.match(p.pausedWhy,/could not run: stream disconnected\. Approve the question/);
});
test('an agent is closed once its work is over; the lead and working agents stay',t=>{
 const {p,j,tick,finish,core}=begin(t,[job('a',[],3)]);
 const stopped=[],stop=core.agentsStop.bind(core);
 core.isRunning=id=>!stopped.includes(id);
 core.agentsStop=x=>{stopped.push(x.id);return stop(x);};
 const planner=[...core.agents.values()].find(a=>a.research.part==='planner').id;
 core.status.get(p.leadId).state='idle';
 core.status.get(planner).state='working';
 core.status.get(j.agentId).state='idle';
 tick();
 assert.deepEqual(stopped,[],'the planner still talks, the job is not over');
 core.status.get(planner).state='idle';
 finish(); // the check starts
 core.status.get(j.checkerId).state='idle';
 tick();
 assert.deepEqual(stopped.sort(),[planner,j.agentId].sort());
 core.research.runner.resolve(p,j,true);tick();
 assert.ok(stopped.includes(j.checkerId)&&!stopped.includes(p.leadId));
 // The user opened it again to read or ask: it is not closed a second time.
 stopped.length=0;core.status.get(planner).state='idle';tick();
 assert.deepEqual(stopped,[]);
});
test('"partly" makes a finding disputed and keeps the note',async t=>{
 const {finish,check,p,core}=begin(t,[job('a',[],3)]);
 finish();await check('partly');
 const f=core.research.findings(p)[0];
 assert.equal(f.status,'disputed');assert.equal(f.note,'Limited');
});
test('the budget stops new jobs and lets running ones end',t=>{
 const usage={limits:{sevenDay:{usedPct:20}}};
 const {tick,p,j,finish,call}=begin(t,[job(),job('b',['a'])],both,usage);
 usage.limits.sevenDay.usedPct=NaN;tick();
 usage.limits.sevenDay.usedPct=40;tick();
 assert.match(p.pausedWhy,/Claude/);
 finish();
 assert.equal(p.state,'paused');assert.equal(j.state,'done');
 assert.equal(p.plan.jobs[1].state,'waiting');
 call('continue',{id:p.id});tick();
 assert.equal(p.plan.jobs[1].state,'running');
});
test('a full plan waits, it does not fail',t=>{
 const full={fiveHour:{usedPct:100}};
 assert.equal(begin(t,[job()],both,{limits:full,codexLimits:full}).j.state,'waiting');
});
test('after a restart, a running job without its agent starts again without a lost attempt',t=>{
 const {restart,j,p}=begin(t);
 const next=restart();
 next.toolState.get=()=>both;
 next.research.runner.tick();
 const resumed=next.research.project(p.id).plan.jobs[0];
 assert.notEqual(resumed.agentId,j.agentId);
 assert.equal(resumed.attempts,1);
});
test('the choice learns per kind, level and tool',t=>{
 const {core,home}=fixture(t);
 fs.writeFileSync(path.join(home,'research-results.jsonl'),(JSON.stringify({kind:'trust',level:3,tool:'codex',passed:false})+'\n').repeat(10));
 const r=new Runner(core.research);
 assert.equal(r.pick({},job('a',[],3,'trust'),both,{}).tool,'claude');
 assert.equal(r.pick({},job('a',[],3),both,{}).tool,'codex');
 assert.equal(choose({row:levelRow({},3),tools:both,usage:{}}).tool,'codex');
});
const without=({jobId,level,...pick})=>pick;
test('research.scores shows what the runner then uses, for every attempt',async t=>{
 const usage={limits:{fiveHour:{usedPct:10}},codexLimits:{fiveHour:{usedPct:60}}};
 const {call,p,j,r,tick,core}=begin(t,[job('a',[],3),job('b',['a'],1)],both,usage);
 const now=async()=>call('scores',{id:p.id});
 let [a]=await now();
 assert.deepEqual([a.jobId,a.level],['a',3]);
 assert.deepEqual(without(a),j.picked,'the job already runs on the same choice');
 assert.equal(a.tool,'claude');
 assert.ok(a.scores.claude<a.scores.codex&&a.lower==='claude'&&!a.fixed);
 const saved=JSON.stringify(p),agents=core.agents.size;
 const [up]=await call('scores',{id:p.id,jobs:[{id:'a',kind:'read',level:4}]});
 assert.ok(up.level===4&&up.scores.claude>a.scores.claude,'a level that is not saved yet');
 assert.equal(JSON.stringify(p),saved,'reading changes nothing');
 assert.equal(core.agents.size,agents);
 // A retry is picked again, with the failed try and the new limits counted.
 usage.limits.fiveHour.usedPct=80;usage.codexLimits.fiveHour.usedPct=0;
 r.resolve(p,j,false);
 const [next]=await now();
 assert.deepEqual([next.level,next.tool],[4,'codex']);
 tick();
 assert.deepEqual(j.picked,without(next));
 assert.equal(core.agents.get(j.agentId).provider,'codex');
});
test('every research agent but the lead is picked by the score function',async t=>{
 const {r,p,tick,core,call}=begin(t,null);
 const seen=[],pick=r.pick.bind(r),spawn=core.research.spawn.bind(core.research);
 r.pick=(...a)=>{const x=pick(...a);seen.push(x);return x;};
 const parts=[];
 core.research.spawn=(p,part,x,...rest)=>{assert.ok(seen.includes(x),part);parts.push(part);return spawn(p,part,x,...rest);};
 r.onAgentRemoved(p.plannerId); // the planner is lost: the user approves again
 call('approveQuestion',{id:p.id});tick();
 call('setPlan',{id:p.id,jobs:[job('a',[],3)]});call('approvePlan',{id:p.id});tick();
 const a=p.plan.jobs[0];
 r.finish(p,a,'Nothing');tick(); // a retry
 core.research.saveFinding(p,{id:'f',jobId:'a',attempt:a.attempts,status:'quote_ok',round:1});
 r.finish(p,a,'Read');tick(); // a check
 assert.ok(a.checkerId&&a.attempts===2);
 assert.deepEqual(parts,['planner','job','job','checker']);
});
test('a check goes to the other tool and says why; with one tool it says that instead',t=>{
 const {r}=begin(t);
 const check=(tools,by)=>r.pick({},job('a',[],3),tools,{},by);
 assert.equal(check(both,'codex').tool,'claude');
 assert.equal(check(both,'claude').tool,'codex');
 assert.match(check(both,'claude').why,/other tool/);
 assert.ok(check(both,'claude').fixed&&check(both,'claude').scores.claude>0);
 const one=check({claude:{ok:true},codex:{ok:false}},'claude');
 assert.equal(one.tool,'claude');assert.match(one.why,/Only one tool/);
});
test('the check keeps its own choice on the job, and a new attempt clears it',t=>{
 const {finish,j,r,p,tick}=begin(t,[job('a',[],3)]);
 finish();
 assert.notEqual(j.checkPicked.tool,j.picked.tool);
 r.resolve(p,j,false);tick();
 assert.equal(j.checkPicked,null);
});
test('research.scores: a full plan waits, a missing plan is empty, and bad levels are refused',async t=>{
 const full={fiveHour:{usedPct:100}};
 const {call,p}=begin(t,[job()],both,{limits:full,codexLimits:full});
 const [a]=await call('scores',{id:p.id});
 assert.match(a.wait,/usage limit/);assert.equal(a.tool,undefined);assert.ok(a.scores.claude>0);
 for(const bad of [{id:'a',kind:'read',level:6},{id:'a',kind:'cook',level:2},{kind:'read',level:2},null])
   await assert.rejects(call('scores',{id:p.id,jobs:[bad]}),{code:'bad_request'});
 p.plan=null;
 assert.deepEqual(await call('scores',{id:p.id}),[]);
});
test('unchecked findings do not pass',()=>assert.equal(verdictOf([{status:'unchecked'}]),'fail'));

test('tool checks can still be pending and an exited planner can be retried',t=>{
 const {core,p,tick}=begin(t,null,null);
 assert.equal(p.state,'planning');
 core.toolState.get=()=>both;
 tick();
 core.status.get(p.plannerId).state='exited';
 const old=p.plannerId;
 tick();
 assert.equal(p.state,'question');
 core.research.approveQuestion({id:p.id});tick();
 assert.ok(p.plannerId&&p.plannerId!==old);
});
test('forty jobs without a weekly reading require a new allowance',t=>{
 const {p,tick}=begin(t);
 p.spent.jobs=40;
 tick();
 assert.match(p.pausedWhy,/40 jobs/);
});

test('interrupted findings cannot make the replacement fail',t=>{
 const {restart,j,p,core}=begin(t);
 core.research.saveFinding(p,{id:'old',jobId:j.id,attempt:1,round:1,status:'quote_ok'});
 const db=restart().research;
 db.runner.tick();
 const project=db.project(p.id),fresh=project.plan.jobs[0];
 db.saveFinding(project,{id:'new',jobId:j.id,attempt:1,round:1,status:'quote_ok'});
 db.runner.finish(project,fresh,'Done');
 assert.equal(fresh.state,'done');
 assert.equal(db.findings(project)[0].status,'rejected');
});
test('a budget pause does not start a new checker',t=>{
 const {p,finish,j}=begin(t,[job('a',[],3)]);
 p.spent.jobs=40;
 finish();
 assert.equal(p.state,'paused');
 assert.equal(j.checkerId,'');
});

test('losing only the papers folder cannot stop the core',t=>{
 const {p,core,j,restart}=begin(t);
 core.research.saveFinding(p,{id:'one',round:1,jobId:j.id,attempt:1});
 rmrf(path.join(p.dir,'papers'));
 const next=restart();
 assert.match(next.research.project(p.id).pausedWhy,/missing/);
});

test('a new round cannot carry over a budget extension',t=>{
 const {p,j,finish,call,tick}=begin(t);
 p.spent.jobs=40;tick();finish();
 const id=p.id;
 call('again',{id});
 call('approveQuestion',{id});
 call('setPlan',{id,jobs:[job()]});
 call('approvePlan',{id});
 p.spent.jobs=6;
 call('pause',{id});call('continue',{id});
 assert.equal(p.spent.jobs,6);
});
