'use strict';
const path=require('node:path');
const {Core}=require('../../packages/core/src/core');
const {HANDLERS}=require('../../packages/core/src/server');
const {tempHome,rmrf,claudeCmd,REPO}=require('./helpers');
function fixture(t){
  const home=tempHome();
  const env={CC_HOME:home,CC_CLAUDE:claudeCmd(),CC_CODEX:claudeCmd(path.join(REPO,'tests','fake-codex.js')),CC_PAPERS_BASE:'http://127.0.0.1:1',CLAUDE_CONFIG_DIR:path.join(home,'claude-config'),CC_NO_SYSTEM_PATH:'1'};
  let core;
  const restart=()=>{
    core?.shutdown();
    core=new Core({home,env,version:'0'});
    core.launch=()=>{};
    core.start();
    if(!core.spaces.size) core.spacesAdd({name:'Test',path:home});
    return core;
  };
  restart();
  t.after(()=>{core.shutdown();rmrf(home);});
  const call=(name,p={})=>HANDLERS['research.'+name](core,p);
  const create=(name='Test')=>call('create',{name,spaceId:core.spacesList()[0].id,lead:'claude'});
  return {home,core,call,create,restart};
}
const job=(id='a',after=[],level=2,kind='read')=>({id,after,level,kind,goal:'Read',why:'Evidence'});
module.exports={fixture,job};
