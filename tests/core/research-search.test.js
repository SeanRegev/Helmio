// @ts-check
'use strict';
// Every paper search is checked before it leaves the computer (research/tools.js searchProblem), for Claude and Codex alike.
const test=require('node:test');
const assert=require('node:assert/strict');
const {searchProblem}=require('../../packages/core/src/research/tools');

test('normal searches pass',()=>{
  for(const q of ['low-rank adaptation 7B single GPU','sleep','transformer-based models: a survey (2021)',
    "Hebb's rule, synaptic plasticity",'RLHF vs. DPO for 70B models','internationalization of NLP benchmarks',
    'encoder/decoder attention','BERT','year 2023'])
    assert.equal(searchProblem(q),'',q);
});

test('each refused kind says why and what to do',()=>{
  const cases=[
    ['C:\\Users\\me\\thesis\\notes.txt','file path'],
    ['notes in C:\\data','file path'],
    ['~/projects/secret plan','file path'],
    ['/Users/me/Documents/draft','file path'],
    ['/home/me/draft','file path'],
    ['sk-proj-abc123','key or a token'],
    ['ghp_aBcD1234','key or a token'],
    ['-----BEGIN PRIVATE KEY-----','key or a token'],
    ['token AKIAIOSFODNN7EXAMPLEKEY','key or a token'],
    ['a3f9c2d17b4e8f0a1c2d3e4f5a6b7c8d','key or a token'],
    ['ask jane.doe@example.com about it','email'],
    ['aGVsbG8gd29ybGQ=','encoded data'],
    ['patient 123456789 records','longer than 8 digits'],
    ['x'.repeat(10)+' '+'y '.repeat(100),'longer than 200'],
    ['one two three four five six seven eight nine ten eleven twelve thirteen','more than 12 words'],
    ['rm -rf; echo $HOME','use only letters'],
    ['<script>','use only letters'],
    ['','Give a search'],
  ];
  for(const [q,why] of cases){
    const r=searchProblem(q);
    assert.ok(r.includes(why),`${JSON.stringify(q)}: ${r}`);
    assert.match(r,/public words about the topic/,'tells the agent what to do instead');
  }
  assert.match(searchProblem(undefined),/Give a search/);
  assert.match(searchProblem(42),/Give a search/);
});

test('limits are exact: 200 characters and 12 words pass, one more does not',()=>{
  const full='t'+Array(10).fill('abcdefghijklmnopqrs').join(' ');
  assert.equal(full.length,200);
  assert.equal(searchProblem(full),'');
  assert.match(searchProblem(full+'u'),/longer than 200/);
  const twelve=Array.from({length:12},(_,i)=>'word'+String.fromCharCode(97+i)).join(' ');
  assert.equal(searchProblem(twelve),'');
  assert.match(searchProblem(twelve+' more'),/12 words/);
  assert.equal(searchProblem('12345678 samples'),'','8 digits pass');
});
