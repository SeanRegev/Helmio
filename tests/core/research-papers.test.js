// @ts-check
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {tempHome, rmrf} = require('./helpers');

const {Papers} = require('../../packages/core/src/research/papers');
const http = require('node:http');
const atom = '<feed><entry><id>https://arxiv.org/abs/2101.12345</id><title>Good sleep</title><published>2021-01-05</published><summary>Sleep has benefits for students in winter.</summary><arxiv:doi>10.4/a</arxiv:doi></entry></feed>';
const answers = {
  '/api/query': atom,
  '/graph/v1/paper/search': JSON.stringify({data:[{paperId:'../../x', title:'Different',externalIds:{DOI:'10.4/A'},year:2020}]}),
  '/works': JSON.stringify({message:{items:[{title:['Good Sleep!'],issued:{'date-parts':[[2021,1]]}},{title:['Later'], DOI:'10.4/b',issued:{'date-parts':[[2021,6,1]]}}]}})
};
function setup(t, overrides={}) {
  const dir=tempHome();
  t.after(()=>rmrf(dir));
  const seen=[];
  let now=0;
  const clock={now:()=>now,sleep:async ms=>{now+=ms;}};
  t.mock.method(global,'fetch',async (url,opts)=>{
    const u=new URL(url);
    assert.equal(u.hostname,'127.0.0.1');
    seen.push({url:u.href,headers:opts.headers,at:now});
    const body={...answers,...overrides}[u.pathname];
    return body ? new Response(body) : new Response(null,{status:500});
  });
  const api=new Papers({env:{CC_PAPERS_BASE:'http://127.0.0.1:1'},clock});
  return {seen,api,dir,query:()=>api.search({query:'sleep'})};
}
test('the same paper from two services is one paper',async t=>{
  const {query}=setup(t);
  assert.deepEqual((await query()).papers.map(p=>p.title),['Good sleep','Later']);
});
test('a service that fails does not hide the others',async t=>{
  const r=await setup(t,{'/works':null}).query();
  assert.deepEqual(r.failed,['crossref']);
  assert.equal(r.papers.length,1);
});
test('an error answer with status 200 is a failure, not "nothing found"',async t=>{
  assert.deepEqual((await setup(t,{'/api/query':atom.replace('Good sleep','Error')}).query()).failed,['arxiv']);
});
test('before: 2021-06-01 drops later papers',async t=>{
  const r=await setup(t).api.search({query:'sleep',before:'2021-06-01'});
  assert.deepEqual(r.papers.map(p=>p.title),['Good sleep']);
});
test('no full text: abstract only',async t=>{
  const files={'/pdf/2101.12345':null};
  const {api,dir,query}=setup(t,files);
  const [paper]=(await query()).papers;
  for(const body of [null,'%PDF-invalid',fs.readFileSync(path.join(__dirname,'../fixtures/papers/two-pages.pdf')).toString('latin1').replace(/\([^()]*\)/g,m=>' '.repeat(m.length))]){
    files['/pdf/2101.12345']=body;
    const p=await api.load(dir,paper);
    assert.equal(p.scope,'abstract');
    assert.match(api.pages(dir,p.id)[0],/Sleep/);
  }
});
test('requests carry no user details',async t=>{
  const {seen,query}=setup(t);
  await query();
  assert.equal(seen.length,3);
  for(const req of seen){
    assert.match(new Headers(req.headers).get('user-agent'),/^Helmio\/\d/);
    assert.doesNotMatch(JSON.stringify(req),/@|%40/);
  }
});
test('Semantic Scholar: at most one request a second, and after a 429 it rests for 10 minutes',async t=>{
  let now=0, limited=true;
  const clock={now:()=>now,sleep:async ms=>{now+=ms;}};
  const s2=[];
  t.mock.method(global,'fetch',async url=>{
    const u=new URL(url);
    if(u.pathname==='/graph/v1/paper/search'){
      s2.push(now);
      return limited?new Response('Too Many Requests',{status:429}):new Response(answers[u.pathname]);
    }
    return new Response(answers[u.pathname]);
  });
  const api=new Papers({env:{CC_PAPERS_BASE:'http://127.0.0.1:1'},clock});
  const first=await api.search({query:'sleep'});
  assert.deepEqual(first.failed,['s2']);
  assert.equal(first.papers.length>0,true,'the other services still answer');
  // Resting: not asked at all, so no request and no failure to count.
  now+=60*1000;
  const resting=await api.search({query:'sleep'});
  assert.equal(s2.length,1);
  assert.deepEqual(resting.skipped,['s2']);
  assert.ok(!resting.asked.includes('s2')&&!resting.failed.includes('s2'));
  // Ten minutes after the 429 it is asked again.
  now=10*60*1000+1;
  limited=false;
  const back=await api.search({query:'sleep'});
  assert.equal(s2.length,2);
  assert.deepEqual([back.failed,back.skipped],[[],[]]);
  // Two searches at once: the second request waits a second.
  await Promise.all([api.search({query:'a'}),api.search({query:'b'})]);
  assert.ok(s2[3]-s2[2]>=1000,'one a second');
});
test('arXiv gets one request at a time, at the pace of its terms',async t=>{
  const {seen,query}=setup(t);
  await Promise.all([query(),query()]);
  const [a,b]=seen.filter(s=>s.url.includes('/api/query'));
  assert.ok(b.at-a.at>=3000);
});
test('an id from a service cannot leave the folder',async t=>{
  const {api,dir,query}=setup(t,{'/api/query':'<feed></feed>', '/graph/v1/paper/search':JSON.stringify({data:[{paperId:'../../x',title:'Unsafe'}]})});
  const p=await api.load(dir,(await query()).papers[0]);
  assert.match(p.id,/^s2-[a-z0-9.-]{1,77}$/);
  assert.ok(fs.existsSync(path.join(dir,'papers',p.id+'.json')));
  assert.deepEqual(api.pages(dir,'../../x'),[]);
});
test('local paper service supplies full HTML before PDF',async t=>{
  const server=http.createServer((req,res)=>res.end(answers[new URL(req.url,'http://localhost').pathname]||'<article>A complete paper</article>'));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const dir=tempHome();
  t.after(()=>{server.close();rmrf(dir);});
  await fetch('http://127.0.0.1:'+server.address().port+'/api/query');
  const api=new Papers({env:{CC_PAPERS_BASE:'http://127.0.0.1:'+server.address().port}});
  const p=await api.load(dir,(await api.search({query:'sleep'})).papers[0]);
  assert.equal(p.scope,'full');
  assert.deepEqual(api.pages(dir,p.id),['A complete paper']);
});

test('a notice falls back to PDF and broken local files cannot count as full',async t=>{
  const {dir,api,query}=setup(t,{'/html/2101.12345':'<p>Under maintenance</p>','/pdf/2101.12345':fs.readFileSync(path.join(__dirname,'../fixtures/papers/two-pages.pdf'))});
  assert.equal((await api.load(dir,(await query()).papers[0])).pages,2);
  const file=path.join(dir,'bad.pdf');
  fs.writeFileSync(file,'broken');
  await assert.rejects(api.addFile(dir,file),/read/);
});

test('OpenAlex is opt-in and malformed inverted indexes cannot expand without bound',async t=>{
  const big='a'.repeat(12000);
  const {api}=setup(t,{'/works':JSON.stringify({message:{items:[]},results:[
    {id:'https://openalex.org/W1',title:'Test article',abstract_inverted_index:{[big]:[1,2,3,4,5,6,7,8]}}
  ]})});
  api.key='local-test-only';
  const r=await api.search({query:'sleep'});
  assert.ok(r.asked.includes('openalex'));
  assert.deepEqual(r.failed,['openalex']);
});
test('a local address or credentials in a paper link cannot trigger a request',async t=>{
 const {api,seen,dir}=setup(t);
 for(const pdf of ['http://127.0.0.1/test','https://user@example.org/test','https://arxiv.org:81/test']){
   assert.equal((await api.load(dir,{id:'s2-test',pdf})).scope,'abstract');
 }
 assert.equal(seen.length,0);
});
test('a malformed feed is bounded and cannot join fields across entries',async t=>{
 const {query}=setup(t,{'/api/query':'<feed>'+'<entry '.repeat(40000)});
 const start=performance.now();
 assert.deepEqual((await query()).failed,['arxiv']);
 assert.ok(performance.now()-start<1500);
});
