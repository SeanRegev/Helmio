// @ts-check
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {tempHome,rmrf}=require('../core/helpers');
const {connectRpc,testEnv}=require('./helpers');
const {startMockCore}=require('../../packages/app/src/renderer/dev/mock-core');
const {launchApp}=require('../../packages/app/src/renderer/dev/cdp');
for(const theme of ['dark','light'])test('Research from question to another round in '+theme,async t=>{
 const home=tempHome();
 fs.writeFileSync(path.join(home,'ui-settings.json'),JSON.stringify({theme}));
 const mock=await startMockCore({home,static:true});
 let app;
 t.after(async()=>{await app?.close();await mock.close();rmrf(home);});
 const client=await connectRpc(mock);
 try { assert.deepEqual(await client.call('research.list',{}),[]); } finally { client.close(); }
 app=await launchApp({env:testEnv({ccHome:home}),size:'1280x800'});
 const wait=selector=>app.waitFor('!!document.querySelector('+JSON.stringify(selector)+')');
 await wait('#research-switch:not(:disabled)');
 await app.click('#research-switch');
 await wait('#research-name');
 await app.evaluate("document.querySelector('#research-name').focus()");await app.insertText('Sleep');
 await app.click('#research-create');
 await app.waitFor("document.querySelector('#research-question')?.value==='Why sleep?'");
 await app.evaluate("document.querySelector('#research-question').value='What helps sleep?'");
 await app.click('#approve-question');
 await wait('.research-level');
 assert.equal(await app.evaluate("document.querySelector('.research-level').value"),'4');
 await app.evaluate("document.querySelector('.research-level').value='3'");
 await app.click('#approve-plan');
 await app.waitFor("document.querySelector('.research-view').textContent.includes('running')");
 await wait('#research-again');
 // Each step has its own page now: the same texts, each on its page.
 for(const [page,heading,texts] of [['research','Jobs',['What helps sleep?','◆3']],['papers','Reading list',['sleep habits','sleep quality','<img onerror>']],
   ['results','Answer',['What helps sleep?','<img onerror>']]]){
   await app.click('#page-'+page);
   await app.waitFor("[...document.querySelectorAll('.research-view h3')].some(h=>h.textContent.startsWith("+JSON.stringify(heading)+"))");
   const text=await app.evaluate("document.querySelector('.research-view').textContent");
   for(const s of texts)assert.ok(text.includes(s),page+': '+s);
   assert.equal(await app.evaluate("document.querySelectorAll('.research-view img').length"),0);
 }
 await app.click('.research-passage summary');
 await app.waitFor("document.querySelector('.research-passage[open]').innerText.includes('Longer sleep')");
 await app.click('#research-again');await wait('#research-question');
});
