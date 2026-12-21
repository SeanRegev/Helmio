// @ts-check
'use strict';
const {levelRow,weigh}=require('../../../../core/src/orchestrate/choose');
/** Simulate the lead, planner and worker for the renderer's mock core. */
function researchMethods({broadcast,methods}) {
  const all = new Map();
  function change(p, patch) {
    Object.assign(p, patch);
    broadcast('research.changed', {project:p});
    return p;
  }
  // The real table and the real score, with both tools ready and nothing used yet.
  function pick(level) {
    const row=levelRow(null,level);
    const {pick,scores,lower}=weigh({row,tools:{claude:{ok:true,why:''},codex:{ok:true,why:''}},usage:{}});
    return {...pick,scores,lower,fixed:row.pick!=='auto'};
  }
  return {
    'research.list': () => [...all.values()],
    'research.get': ({id}) => {
      const project = all.get(id);
      return {project, papers:project.papers, findings:project.findings};
    },
    'research.create': ({name,spaceId,lead}) => {
      const id = String(all.size+1);
      const agent = methods['agents.create']({name:name+' lead',spaceId,provider:lead,role:{id:'research'}});
      agent.research={projectId:id,part:'lead',jobId:'',round:1};
      broadcast('agent.updated',{agent});
      const leadId=agent.id;
      const p = {id,name,spaceId,leadId,state:'question',question:{text:'',checks:[]},round:1,budget:20,
        spent:{claude:0,codex:0,jobs:0},papers:[],findings:[],searches:[]};
      all.set(id,p);
      change(p,{createdAt:Date.now()});
      setTimeout(()=>change(p,{question:{text:'Why sleep?',checks:[{id:'care',why:'Ask the user',state:'open'}]}}),350);
      return p;
    },
    'research.approveQuestion':({id,text}) => change(all.get(id),{state:'plan',question:{text,checks:[]},
      plan:{jobs:[{id:'a',goal:'Read evidence',kind:'read',why:'Compare studies',level:4,after:[],state:'waiting'}],rules:[]}}),
    'research.setPlan':({id,jobs,rules,budget})=>change(all.get(id),{plan:{jobs,rules},budget}),
    'research.scores':({id,jobs})=>(jobs||all.get(id).plan?.jobs||[]).map(j=>({jobId:j.id,level:j.level,...pick(j.level)})),
    'research.approvePlan':({id})=>{
      const p=all.get(id);
      Object.assign(p.plan.jobs[0],{state:'running',picked:pick(p.plan.jobs[0].level)});
      setTimeout(()=>{
        p.plan.jobs[0].state='done';
        change(p,{state:'done',results:{answer:'Longer sleep',strength:'mixed',findingIds:['f'],directions:[]},
          papers:[{id:'x',scope:'abstract',title:'<img onerror>',sections:[],advice:'skim'}],
          findings:[{id:'f',paperId:'x',claim:'Sleep',quote:'Longer sleep improved the score.',page:1,status:'quote_ok',round:p.round}],
          searches:['sleep habits','sleep quality'].map(query=>({query,count:1,failed:[]}))});
      },1700);
      return change(p,{state:'running'});
    },
    'research.pause':({id})=>change(all.get(id),{state:'paused'}),
    'research.continue':({id})=>change(all.get(id),{state:'running'}),
    'research.again':({id})=>change(all.get(id),{state:'question',round:all.get(id).round+1,plan:null,results:null}),
    'research.decide':({id})=>all.get(id),
    'research.addPaper':({id,file})=>{
      const p=all.get(id);
      p.papers.push({id:file,title:file,scope:'full',sections:[]});
      return change(p,{});
    },
  };
}
module.exports={researchMethods};
