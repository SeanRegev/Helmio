// @ts-check
'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {writeFileAtomic,readJson}=require('../store');
const {RpcError}=require('../errors');
const {Papers}=require('./papers');
const {planError,KINDS}=require('./rules');
const {Runner,skills}=require('./runner');

function need(ok,message='That action is not available at this step.'){
  if(!ok)throw new RpcError('bad_request',message);
}
const blank=()=>({claude:0,codex:0,jobs:0});
const question=text=>({text,approvedAt:0,checks:['narrow','evidence','open','care'].map(id=>({id,state:'open',why:''}))});
const json=x=>JSON.stringify(x,null,2);
const tidy=s=>String(s||'').trim().slice(0,2000);
// Escape Markdown from agents and publications. Only core-generated links should render.
const plain=s=>String(s||'').replace(/\s+/g,' ').replace(/[\\`*_[\]<>!#|]/g,'\\$&');

/** The private index holds the run state. Agents only see the public copies. */
class Projects {
  constructor(core){
    this.core=core;
    this.index=path.join(core.home,'research.json');
    this.projects=new Map();
    this.records=new Map();
    this.library=new Papers({env:core.env});
    this.runner=new Runner(this);
  }
  start(){
    const entries=readJson(this.index);
    for(const p of Array.isArray(entries)?entries:[]){
      if(!p?.id||typeof p.dir!=='string'||!Array.isArray(p.catalog)||!p.question)continue;
      try{this.checkFolder(p);}catch{p.state='paused';p.pausedWhy='Research folder is missing.';}
      this.records.set(p.id,Array.isArray(p.records)?p.records:[]);
      delete p.records;
      this.projects.set(p.id,p);
    }
    this.runner.start();
  }
  shutdown(){this.runner.shutdown();}
  // Only the runner and storage use live project objects.
  all({spaceId}={}){
    return [...this.projects.values()].filter(p=>!spaceId||p.spaceId===spaceId);
  }
  list(params={}){
    // The picker only needs project metadata. Leave answers to get(), so
    // refreshing the list never reads all the projects' papers.
    return this.all(params).map(p=>this.published(p,[]));
  }
  project(id,...states){
    const p=this.projects.get(id);
    need(p,'Unknown research project.');
    if(states.length)this.checkFolder(p);
    need(!states.length||states.includes(p.state));
    return p;
  }
  create({spaceId,name,lead='claude',before='',question:text=''}){
    const space=this.core.spaces.get(spaceId);
    need(space&&['claude','codex'].includes(lead),'Choose a space and a lead.');
    need(!before||/^\d{4}-\d\d-\d\d$/.test(before),'Use a date like 2021-06-01.');
    name=tidy(name||text);
    need(name,'Give this project a name.');
    const id=randomUUID();
    const root=path.join(space.path,'research');
    fs.mkdirSync(root,{recursive:true});
    need(!fs.lstatSync(root).isSymbolicLink(),'Choose a space without a linked research folder.');
    const dir=path.join(root,'p-'+name.replace(/[^\p{L}\p{N}-]/gu,'-').slice(0,36)+'-'+id.slice(0,10));
    fs.mkdirSync(dir);
    fs.mkdirSync(path.join(dir,'papers'));
    fs.cpSync(path.join(__dirname,'skills'),path.join(dir,'skills'),{recursive:true});
    writeFileAtomic(path.join(dir,'findings.jsonl'),'');
    const p={id,spaceId,name,dir,lead,leadId:'',state:'question',round:1,question:question(tidy(text)),
      plan:null,budget:20,spent:blank(),pausedWhy:'',before,searches:[],catalog:[],results:null,createdAt:Date.now()};
    this.projects.set(id,p);
    p.leadId=this.spawn(p,'lead',{tool:lead},'Follow the guide above. Help me shape a question. '+p.question.text).id;
    return this.save(p);
  }
  spawn(p,part,pick,prompt,jobId=''){
    this.checkFolder(p);
    // The trusted guides come from the app, in the prompt, for both tools: the instructions say "Follow the guide
    // above", so no agent goes looking for files (a Codex job once asked read_mcp_resource for a SKILL.md).
    const kind=p.plan?.jobs.find(j=>j.id===jobId)?.kind;
    const names=part==='lead'?['shape-question']:part==='planner'?['plan-research']:part==='job'?skills[kind]||[]:[];
    const read=(...parts)=>fs.readFileSync(path.join(__dirname,'skills',...parts),'utf8');
    const guides=names.map(name=>read(name,'SKILL.md'));
    if(part==='planner')guides.push(read('rules','ml.md'));
    if(guides.length||pick.tool==='codex')prompt=['Use the guides and data here in place of local files. Use only the available tools.',
      ...guides,prompt].join('\n').slice(0,5900);
    return this.core.agentsCreate({name:p.name.slice(0,30)+' '+part,spaceId:p.spaceId,provider:pick.tool,
      model:pick.model,effort:pick.effort,mode:pick.tool==='codex'?'plan':'default',role:{id:'research'},prompt},
      {research:{projectId:p.id,part,jobId,round:p.round},createdBy:part==='lead'?undefined:''});
  }
  get({id}){
    const project=this.project(id);
    const findings=this.findings(project);
    return {project:this.published(project,findings),papers:project.catalog,findings};
  }
  citations(answer,findings){
    const ids=new Set(answer.findingIds);
    const rows=findings.filter(f=>ids.has(f.id)&&['quote_ok','disputed','checked'].includes(f.status));
    return rows.length===ids.size?rows:[];
  }
  published(p,findings){
    const invalid=answer=>answer&&!this.citations(answer,findings).length;
    const results=invalid(p.results)?null:p.results;
    if(!p.plan?.jobs.some(j=>invalid(j.draft)))return results===p.results?p:{...p,results};
    const jobs=p.plan.jobs.map(j=>invalid(j.draft)?{...j,draft:null}:j);
    return {...p,results,plan:{...p.plan,jobs}};
  }
  findings(p){
    // The readable JSONL is an export. Only the private index can attest to a verdict.
    const intact=new Map();
    return (this.records.get(p.id)||[]).map(f=>{
      if(!f.paperId||f.status==='rejected')return {...f};
      if(!intact.has(f.paperId)){
        const paper=p.catalog.find(x=>x.id===f.paperId);
        intact.set(f.paperId,!!paper?.digest&&this.library.pages(p.dir,paper.id,paper.digest).length>0);
      }
      return intact.get(f.paperId)?{...f}:{...f,status:'unchecked',note:'Paper missing or changed.'};
    });
  }
  saveFinding(p,f){
    const rows=this.findings(p).filter(x=>x.id!==f.id);
    this.writeFindings(p,[...rows,f]);
  }
  checkFolder(p){
    for(const dir of [path.dirname(p.dir),p.dir,path.join(p.dir,'papers')]){
      need(fs.lstatSync(dir,{throwIfNoEntry:false})?.isDirectory(),'Research folder is missing.');
    }
  }
  writeFindings(p,rows){
    this.checkFolder(p);
    writeFileAtomic(path.join(p.dir,'findings.jsonl'),rows.map(x=>JSON.stringify(x)+'\n').join(''));
    this.records.set(p.id,rows);
    this.save(p);
  }
  save(p){
    this.checkFolder(p);
    p.updatedAt=Date.now();
    writeFileAtomic(path.join(p.dir,'question.md'),plain(p.question.text)+'\n\n'+p.question.checks.map(c=>'- '+c.id+' ('+c.state+') '+plain(c.why)).join('\n'));
    const findings=p.results||p.plan?.jobs.some(j=>j.draft)?this.findings(p):[];
    const project=this.published(p,findings);
    writeFileAtomic(path.join(p.dir,'plan.json'),json(project.plan));
    const rows=project.results?this.citations(project.results,findings):[];
    const evidence=rows.map(f=>{
      const paper=p.catalog.find(x=>x.id===f.paperId);
      const label=f.status==='quote_ok'?'Quote found, claim not checked':f.status;
      return '- '+label+(paper?.scope==='abstract'?' (abstract only)':'')+' · '+plain(f.claim)+
        ' [page '+f.page+'](papers/'+f.paperId+'.json#page='+f.page+') “'+plain(f.quote)+'” '+plain(f.note);
    });
    const answer=rows.length?[
      '# Unchecked summary · '+p.results.strength,plain(p.results.answer),
      '## Evidence',...evidence,'## Unchecked directions',
      ...p.results.directions.map(d=>[d.title,d.forIt,'Risk · '+d.risk,'Read first · '+d.readFirst.join(', ')].map(plain).join('\n\n')),
      '## Searches',...p.searches.map(s=>plain(s.query)+' · '+s.count+' papers. Failed services · '+s.failed.join(', '))
    ].join('\n\n'):'';
    writeFileAtomic(path.join(p.dir,'results.md'),answer);
    writeFileAtomic(this.index,json(this.all().map(project=>({...project,records:this.records.get(project.id)||[]}))));
    this.core.broadcast('research.changed',{project});
    return project;
  }
  approveQuestion({id,text}){
    const p=this.project(id,'question');
    const value=tidy(text??p.question.text);
    need(value,'The question is empty.');
    p.question.text=value;
    p.question.approvedAt=Date.now();
    p.pausedWhy='';
    p.state='planning';
    return this.save(p);
  }
  setPlan(args){
    const p=this.project(args.id,'planning','plan');
    const {jobs,rules=[]}=args.plan||args;
    need(Array.isArray(jobs)&&jobs.length<=100,'Please use up to 100 jobs.');
    const error=planError({jobs,rules});
    need(!error,error);
    need(Array.isArray(rules)&&rules.length<=50&&rules.every(r=>r&&tidy(r.text)),'Check the field rules.');
    need(jobs.every(j=>tidy(j.goal)&&tidy(j.why)&&j.id.length<=80),'Give each job a goal and a reason.');
    if(args.budget!==undefined){need([10,20,40].includes(args.budget));p.budget=args.budget;}
    p.plan={approvedAt:0,rules:rules.map(r=>({text:tidy(r.text),source:tidy(r.source)})),
      jobs:jobs.map(({id,kind,goal,level,why,after})=>({id,kind,goal:tidy(goal),level,why:tidy(why),after,
        round:p.round,attempts:0,state:'waiting',agentId:'',checkerId:'',picked:null}))};
    p.state='plan';
    return this.save(p);
  }
  /** Read only: who would take each job now, from the function the runner uses. `jobs` previews levels not saved yet. */
  async scores({id,jobs}){
    const p=this.project(id);
    const list=jobs??p.plan?.jobs??[];
    need(Array.isArray(list)&&list.length<=100&&list.every(j=>typeof j?.id==='string'&&KINDS.includes(j.kind)&&
      Number.isInteger(j.level)&&j.level>=1&&j.level<=5),'Check the jobs and their levels.');
    const tools=await this.core.toolState.ready();
    const usage=this.core.statusline.usageGet()||{};
    const space=this.core.spaces.get(p.spaceId);
    return list.map(j=>({jobId:j.id,level:j.level,...this.runner.pick(space,j,tools,usage)}));
  }
  approvePlan({id,budget}){
    const p=this.project(id,'plan');
    need(p.question.approvedAt&&p.plan&&!planError(p.plan));
    if(budget!==undefined){need([10,20,40].includes(budget));p.budget=budget;}
    p.plan.approvedAt=Date.now();
    p.state='running';
    return this.save(p);
  }
  pause({id}){
    const p=this.project(id,'running');
    p.state='paused';
    p.pausedWhy='Paused by you.';
    return this.save(p);
  }
  continue({id}){
    const p=this.project(id,'paused');
    need(p.plan?.approvedAt&&fs.existsSync(p.dir));
    if(p.budgetStop){p.spent=blank();p.budgetStop=false;}
    p.state='running';
    p.pausedWhy='';
    return this.save(p);
  }
  decide({id,jobId,ok,decision,note}){
    const p=this.project(id,'running','paused');
    const j=p.plan.jobs.find(x=>x.id===jobId);
    need(j?.state==='user');
    const yes=ok??({'approve':true,'reject':false})[decision];
    need(typeof yes==='boolean');
    if(yes&&j.draft)need(this.citations(j.draft,this.findings(p)).length,'A citation changed. Reject this draft and try again.');
    j.userNote=tidy(note);
    this.runner.decide(p,j,yes);
    return this.get({id}).project;
  }
  again({id,text}){
    const p=this.project(id,'done');
    const archive=path.join(p.dir,'round-'+p.round);
    fs.mkdirSync(archive);
    for(const file of ['question.md','plan.json','results.md']){
      const text=fs.readFileSync(path.join(p.dir,file),'utf8');
      writeFileAtomic(path.join(archive,file),file==='results.md'?text.replaceAll('](papers/','](../papers/'):text);
    }
    Object.assign(p,{round:p.round+1,state:'question',question:question(tidy(text??p.question.text)),
      plan:null,results:null,spent:blank(),budgetStop:false,pausedWhy:'',plannerId:'',last:{},notices:{},wordError:''});
    return this.save(p);
  }
  async addPaper({id,file}){
    const p=this.project(id);
    this.checkFolder(p);
    need(typeof file==='string'&&path.isAbsolute(file),'Choose a PDF file.');
    const paper=await this.library.addFile(p.dir,file);
    if(!p.catalog.some(x=>x.id===paper.id))p.catalog.push(paper);
    this.save(p);
    return paper;
  }
}
module.exports={Projects,need,tidy};
