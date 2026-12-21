// @ts-check
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {fixture,job}=require('./research-fixture');
const {Core}=require('../../packages/core/src/core');
const {spawnSpec,splitCommand}=require('../../packages/core/src/command');
const {hookArgs}=require('../../packages/core/src/codex');
const {launcherName}=require('../../packages/core/src/hooks-settings');
const {ExecSession,SCREEN_ONLY}=require('../../packages/core/src/codex-exec');

// Catch the actual final arguments before a terminal or a tool can start.
function setup(t){
  const {core,home,create,call}=fixture(t);
  const p=create();
  call('approveQuestion',{id:p.id,text:'Why?'});
  call('setPlan',{id:p.id,jobs:[job(),job('b',[],3,'directions')]});
  core.coreUrl='http://127.0.0.1:1';
  core.env.CODEX_HOME=path.join(home,'ordinary');
  core.statusLineLaunch=()=>({settingsPath:core.settingsPath,env:{CC_STATUSLINE:'user command'}});
  let seen;
  t.mock.method(require('node-pty'),'spawn',(file,args,opts)=>{
    seen={file,args,codexHome:opts.env.CODEX_HOME,statusLine:opts.env.CC_STATUSLINE};
    throw Error('test captured launch');
  });
  function check(provider,part,names,jobId='a'){
    const research=part?{projectId:p.id,part,jobId}:undefined;
    const a=core.agentsCreate({spaceId:p.spaceId,provider,role:{id:'worker'},name:'Test',prompt:'read',mode:'acceptEdits'},{research});
    const codex=provider==='codex';
    const base=splitCommand(codex?core.env.CC_CODEX:core.env.CC_CLAUDE);
    const settings=core.settingsPath.replace(/\.json$/,part?'-research-'+a.id+'.json':'-agents.json');
    const rules=names.map(n=>n+'={approval_mode="approve"}').join(',');
    const server='mcp_servers.helmio={url="'+core.coreUrl+'/mcp?agent='+a.id+'",env_http_headers={x-cc-token="CC_TOKEN"},tool_timeout_sec=900,'
      +(part?'enabled_tools='+JSON.stringify(names)+',':'')+'tools={'+rules+'}}';
    for(const resume of [false,true]){
      if(resume){
        if(codex)a.sessionId='test-session';
        core.rt.get(a.id).transcriptPath=core.settingsPath;
      }
      seen=undefined;
      Core.prototype.launch.call(core,a,{resume});
      if(codex&&part){
        // Research Codex runs as `codex exec --json`, without its screen and its screen-only tools (codex-exec.js).
        const term=core.terms.get(a.id);
        assert.ok(term instanceof ExecSession,'a research Codex is an exec session, not a terminal');
        const limits=['--disable','shell_tool','--disable','apps','--disable','plugins','--disable','multi_agent',
          '--disable','unified_exec','--disable','browser_use','--disable','browser_use_external','--disable','in_app_browser','--disable','computer_use','--disable','image_generation',
          '-c','web_search="disabled"','-c','project_root_markers=[]'];
        const want=[...limits,'-c',server,'--disable','goals','-c','approval_policy="never"',
          'exec','--json','--skip-git-repo-check','--sandbox','read-only',...(resume?['resume',a.sessionId]:[]),'--','read'];
        assert.deepEqual(term.spec.args('read',resume),spawnSpec(base,want,{env:core.env,cwd:a.cwd}).args);
        for(const flag of SCREEN_ONLY)assert.ok(!want.includes(flag),flag+' is a screen-only flag');
        assert.ok(!want.some(x=>/^hooks\./.test(x)),'no hooks: exec mode reports through its JSON lines');
        assert.equal(term.spec.env.CODEX_HOME,path.join(home,'research-codex'));
        assert.equal(term.spec.env.CC_STATUSLINE,undefined);
        assert.equal(seen,undefined,'no pseudo terminal');
        term.kill(); // before its first turn starts: nothing is run
        continue;
      }
      const args=codex?[
        ...(resume?['resume']:[]),'--no-daemon','--no-alt-screen',...hookArgs(path.join(home,launcherName())),
        ...(part?['--disable','shell_tool','--disable','apps','--disable','plugins','--disable','multi_agent',
        '--disable', 'unified_exec', '--disable', 'browser_use', '--disable', 'browser_use_external', '--disable', 'in_app_browser', '--disable', 'computer_use', '--disable', 'image_generation',
          '-c','web_search="disabled"','-c','project_root_markers=[]']:[]),
        '-c',server,'--sandbox',part?'read-only':'workspace-write','--ask-for-approval',part?'never':'on-request',
        ...(resume?[a.sessionId]:['--','read'])
      ]:[
        resume?'--resume':'--session-id',a.sessionId,'--settings',settings,'--permission-mode',part?'default':'acceptEdits',
        '--mcp-config='+path.join(home,'helmio-mcp.json'),
        ...(part?['--restricted','--tools=Read,Grep,Glob','--strict-mcp-config']:[]),
        ...(resume?[]:part?['--','read']:['read'])
      ];
      const spec=spawnSpec(base,args,{env:core.env,cwd:a.cwd});
      assert.deepEqual(seen,{file:spec.file,args:spec.args,codexHome:part&&codex?path.join(home,'research-codex'):core.env.CODEX_HOME,
        statusLine:part?undefined:'user command'});
      if(!codex){
        const {permissions}=JSON.parse(fs.readFileSync(settings,'utf8'));
        assert.deepEqual(permissions.allow,names.map(n=>'mcp__helmio__'+n));
      }
    }
  }
  return {core,p,check};
}

for(const provider of ['claude','codex']){
  test(provider+' restricts every research part at start and resume',t=>{
    const {check}=setup(t);
    check(provider,'lead',['search_papers','update_question','research_status']);
    check(provider,'planner',['search_papers','save_plan']);
    check(provider,'job',['search_papers','get_paper','rate_paper','save_finding','finish_job']);
    check(provider,'job',['search_papers','get_paper','rate_paper','save_finding','save_results','finish_job'],'b');
    check(provider,'checker',['get_paper','save_verdict']);
  });
  test(provider+' keeps ordinary coding launches unchanged',t=>{
    const quiet=['get_result','send_message','list_agents','stop_agent'];
    setup(t).check(provider,'',provider==='codex'?['create_agent',...quiet]:[...quiet,'create_agent']);
  });
}

test('Codex research cannot load a project MCP config',t=>{
  const {core,p}=setup(t);
  const a=core.agentsCreate({spaceId:p.spaceId,provider:'codex'},{research:{projectId:p.id,part:'lead'}});
  fs.mkdirSync(path.join(a.cwd,'.codex'));
  fs.writeFileSync(path.join(a.cwd,'.codex','config.toml'),'[mcp_servers.extra]');
  assert.throws(()=>core.agentEnv(a),/config.toml/);
});
