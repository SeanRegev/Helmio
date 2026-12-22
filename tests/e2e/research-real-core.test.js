// @ts-check
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const h=require('./helpers');
const {fixture,job}=require('../core/research-fixture');
const {launchApp}=require('../../packages/app/src/renderer/dev/cdp');
const quote='Longer sleep was associated with a lower score.';
const question={text:'Does sleep predict the score?',checks:['narrow','care','evidence','open'].map(id=>({id,state:'weak',why:'Explore'}))};
const jobs=[job('read',[],1),job('answer',['read'],1,'directions')];
const paperId='arxiv-2101.12345';
const answers={
 '/api/query':'<feed><entry><id>https://arxiv.org/abs/2101.12345</id><title>Sleep</title><published>2021-01-10</published></entry></feed>',
 '/graph/v1/paper/search':'{"data":[]}', '/works':'{"message":{"items":[]}}',
 '/html/2101.12345':'<article>'+quote+'</article>'
};
const results=id=>({answer:'The evidence is limited.',strength:'weak',findingIds:[id],directions:[
 {title:'Test age groups',forIt:'Age may matter',risk:'Small samples',readFirst:[paperId]},
 {title:'Repeat the study',forIt:'Test stability',risk:'Cost',readFirst:[paperId]}
]});
function verify({project:p,findings}){
 assert.equal(p.state,'done');
 assert.equal(p.plan.jobs[0].attempts,2);
 assert.ok(findings.some(f=>f.status==='rejected'));
 assert.ok(p.results.findingIds.every(id=>findings.some(f=>f.id===id&&f.status!=='rejected')));
 const md=fs.readFileSync(path.join(p.dir,'results.md'),'utf8');
 assert.match(md,/Unchecked summary/);
 assert.match(md,/Test age groups/);
 const links=[...md.matchAll(/\]\(([^)]+)\)/g)];
 assert.equal(links.length,1);
 for(const [,link] of links){
   const [file,page]=link.split('#page=');
   const stored=JSON.parse(fs.readFileSync(path.join(p.dir,file),'utf8'));
   assert.ok(stored.text[Number(page)-1].includes(quote));
 }
}
test('in-process core replays an interrupted attempt and cites only the new evidence',async t=>{
 const f=fixture(t);
 let core=f.core;
 t.mock.method(global,'fetch',async url=>new Response(answers[new URL(url).pathname]));
 const p=f.create(),id=p.id;
 const tool=async (agent,name,args)=>{
   const msg=await core.delegate.handle(agent,{id:1,method:'tools/call',params:{name,arguments:args}},new AbortController().signal);
   assert.ok(!msg.error&&!msg.result.isError,JSON.stringify(msg));
 };
 const hook=(agent,prompt)=>core.research.runner.onHook(agent,'UserPromptSubmit',{prompt});
 const tick=()=>core.research.runner.tick();
 const get=()=>f.call('get',{id});
 hook(p.leadId,'Maybe sleep');
 await tool(p.leadId,'update_question',question);
 hook(p.leadId,'Approve question.');tick();
 await tool(p.plannerId,'save_plan',{jobs,rules:[]});
 hook(p.leadId,'approve plan');tick();
 const first=p.plan.jobs[0].agentId;
 await tool(first,'search_papers',{query:'sleep'});
 await tool(first,'save_finding',{paperId,quote,claim:'A claim'});
 core.research.runner.onHook(first,'Stop',{});
 tick();
 await tool(p.plan.jobs[0].agentId,'save_finding',{paperId,quote,claim:'Interrupted claim'});
 core=f.restart();tick();
 const [read,answer]=core.research.project(id).plan.jobs;
 await tool(read.agentId,'save_finding',{paperId,quote,claim:'Association'});
 await tool(read.agentId,'finish_job',{summary:'Read'});tick();
 await tool(answer.agentId,'save_results',results(get().findings.find(x=>x.status==='quote_ok').id));
 await tool(answer.agentId,'finish_job',{summary:'Done'});tick();
 verify(get());
});
test('real core, fake agents, typed approvals, retry, restart and results page',{timeout:90000},async t=>{
 const ccHome=h.makeCcHome();
 const server=http.createServer((req,res)=>res.end(answers[new URL(req.url,'http://localhost').pathname]));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let core,rpc,app;
 t.after(async()=>{await app?.close();rpc?.close();await core?.stop();server.close();h.removeCcHome(ccHome);});
 const env={CC_PAPERS_BASE:'http://127.0.0.1:'+server.address().port,CC_FAKE_RESEARCH:'1'};
 assert.equal(await (await fetch(env.CC_PAPERS_BASE+'/api/query')).text(),answers['/api/query']);
 async function start(){
   core=await h.startCore({ccHome,env,name:'research',timeoutMs:8000});
   rpc=await h.connectRpc(core.info);
   await rpc.call('hello',{clientName:'research-test'});
 }
 await start();
 const space=await rpc.call('spaces.add',{path:ccHome,name:'Example'});
 const {id,leadId}=await rpc.call('research.create',{name:'Sleep',spaceId:space.id,lead:'claude'});
 const get=()=>rpc.call('research.get',{id});
 const wait=async fn=>h.waitUntil(async()=>fn(await get()),'research state',20000);
 const send=(id,text)=>rpc.call('agents.send',{id,text});
 const mcp=(agent,calls)=>send(agent,'fake-mcp:'+Buffer.from(JSON.stringify(calls)).toString('base64url'));
 await send(leadId,'Maybe sleep');
 await mcp(leadId,[['update_question',question]]);
 await wait(r=>r.project.question.text);
 await send(leadId,'Approve question.');
 await wait(r=>r.project.plannerId);
 await mcp((await get()).project.plannerId,[['save_plan',{jobs,rules:[]}]]);
 await wait(r=>r.project.state==='plan');
 await send(leadId,'approve plan');
 const read=async()=> (await get()).project.plan.jobs[0].agentId;
 const evidence=['save_finding',{paperId,claim:'Association',quote}];
 await wait(r=>r.project.plan.jobs[0].agentId);
 await mcp(await read(),[['search_papers',{query:'sleep'}],evidence]);
 await wait(r=>r.project.plan.jobs[0].attempts===2);
 const interrupted=await read();
 rpc.close();await core.stop();await start();
 await wait(r=>{
   const j=r.project.plan.jobs[0];
   return j.state==='running'&&j.agentId&&j.agentId!==interrupted;
 });
 await mcp(await read(),[evidence,['finish_job',{summary:'Read'}]]);
 await wait(r=>r.project.plan.jobs[1].agentId);
 const data=await get();
 await mcp(data.project.plan.jobs[1].agentId,[['save_results',results(data.findings.find(f=>f.status==='quote_ok').id)],['finish_job',{summary:'Done'}]]);
 await wait(r=>r.project.state==='done');
 verify(await get());
 await h.waitUntil(async()=>(await rpc.call('agents.list')).every(r=>r.running===(r.agent.id===leadId)),'every agent but the lead to be closed',20000);
 app=await launchApp({env:h.testEnv({ccHome,env})});
 await app.waitFor("!!document.querySelector('#research-switch:not(:disabled)')");
 await app.click('#research-switch');
 await app.waitFor("document.querySelector('.research-view')?.textContent.includes('The evidence is limited.')");
});
