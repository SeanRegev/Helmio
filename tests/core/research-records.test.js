// @ts-check
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {records}=require('../../packages/core/src/research/papers');

test('OpenAlex reconstructs repeated words only within the abstract limit',()=>{
  const parse=index=>records('openalex',Buffer.from(JSON.stringify({results:[{abstract_inverted_index:index}]})))[0].abstract;
  assert.equal(parse({one:[0,2],two:[1]}),'one two one');
  assert.equal(parse(null),'');
  for(const index of [{one:[0,0]},{one:[-1]},{one:'0'},{one:[3000]},{['a'.repeat(12000)]:[0,1,2]}]){
    assert.throws(()=>parse(index),/Invalid abstract/);
  }
});
test('arXiv rejects broken entry boundaries without scanning the same suffix repeatedly',()=>{
  const parse=body=>records('arxiv',Buffer.from('<feed>'+body+'</feed>'));
  assert.equal(parse('<entry xml:lang="en"><title>One</title></entry>')[0].title,'One');
  assert.throws(()=>parse('<entry><title>One<entry>Two</title></entry>'),/Invalid entry/);
  const start=performance.now();
  assert.throws(()=>parse('<entry '.repeat(40000)),/Invalid entry/);
  assert.ok(performance.now()-start<1500);
});
