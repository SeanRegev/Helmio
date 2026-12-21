// @ts-check
'use strict';

// Service limits checked 2026-12-20. Personal research only. Respect each paper's licence.
// https://info.arxiv.org/help/api/tou.html — one connection, three seconds apart.
// https://www.semanticscholar.org/product/api — public pool shares 1,000/s. Use one/s.
// https://www.crossref.org/documentation/retrieve-metadata/rest-api/access-and-authentication/ — public queries one/s, concurrency one.
// https://help.openalex.org/api/authentication/ — key limits vary, free $1/day. Use one/s and surface throttling.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {writeFileAtomic,readJson}=require('../store');
const {pdfToPages,htmlToPages}=require('./paper-text');
const manifest=path.resolve(__dirname,'../../../../package.json');
const version=readJson(manifest)?.version||readJson(manifest.replace('app.asar.unpacked','app.asar'))?.version||'0.0.0';
const MB=1024*1024;
const hash=s=>createHash('sha256').update(s).digest('hex').slice(0,24);
const valid=id=>/^(arxiv|s2|file|doi)-[a-z0-9.-]+$/.test(id)&&id.length<=80;
const clean=s=>htmlToPages(String(s||'').slice(0,30000)).join(' ');
const origins={arxiv:'https://export.arxiv.org',s2:'https://api.semanticscholar.org',crossref:'https://api.crossref.org',openalex:'https://api.openalex.org'};
const paths={arxiv:'/api/query',s2:'/graph/v1/paper/search',crossref:'/works',openalex:'/works'};
const clock={now:Date.now,sleep:ms=>new Promise(resolve=>setTimeout(resolve,ms))};
/** How long a service rests after it answered 429 (too many requests). */
const REST_MS=10*60*1000;

/** Convert the small Atom subset returned by arXiv. Bound each entry before parsing fields. */
function atomEntries(xml){
  if(!/<feed\b/i.test(xml)||!xml.includes('</feed>')) throw Error('Invalid feed');
  // Split on the tag name alone. Looking for a closing angle at every start
  // can scan a malformed feed thousands of times.
  return xml.split(/<entry\b/i,51).slice(1).map(raw=>{
    const start=raw.indexOf('>'), end=raw.indexOf('</entry>');
    if(start<0||end<=start||end>60000||raw.indexOf('<')<start)throw Error('Invalid entry');
    const entry=raw.slice(start+1,end);
    const field=tag=>{
      const start=entry.search(new RegExp('<'+tag+'(?:\\s|>)','i'));
      if(start<0)return '';
      const i=entry.indexOf('>',start), j=entry.indexOf('</'+tag+'>',i);
      return i<0||j<0?'':clean(entry.slice(i+1,j));
    };
    const title=field('title');
    if(/^error$/i.test(title)||!title)throw Error('Invalid entry');
    return {title,date:field('published').slice(0,10),abstract:field('summary'),doi:field('arxiv:doi'),arxiv:field('id').split('/abs/')[1]};
  });
}
function records(service,buf){
  if(service==='arxiv')return atomEntries(buf.toString());
  const body=JSON.parse(buf.toString());
  if(service==='crossref')return body.message.items.slice(0,50).map(x=>({
    title:x.title?.[0],doi:x.DOI,abstract:x.abstract,url:x.URL,
    date:(x.published||x.issued)?.['date-parts']?.[0]?.map(n=>String(n).padStart(2,'0')).join('-')
  }));
  if(service==='s2')return body.data.slice(0,50).map(x=>({
    title:x.title,doi:x.externalIds?.DOI,arxiv:x.externalIds?.ArXiv,s2:x.paperId,
    date:x.publicationDate||x.year,abstract:x.abstract,url:x.url,pdf:x.openAccessPdf?.url
  }));
  return body.results.slice(0,50).map(x=>{
    const words=[], index=x.abstract_inverted_index??{};
    if(typeof index!=='object'||Array.isArray(index))throw Error('Invalid abstract');
    let length=0;
    for(const [word,positions] of Object.entries(index)){
      if(!Array.isArray(positions))throw Error('Invalid abstract');
      for(const pos of positions){
        length+=word.length+(pos===0?0:1);
        if(!Number.isInteger(pos)||pos<0||pos>=3000||words[pos]!==undefined||length>30000)
          throw Error('Invalid abstract');
        words[pos]=word;
      }
    }
    if(words.includes(undefined))throw Error('Invalid abstract');
    return {title:x.title,doi:x.doi,date:x.publication_date||x.publication_year,url:x.id,
      abstract:words.join(' '),pdf:x.best_oa_location?.pdf_url};
  });
}
function metadata(x){
  const doi=String(x.doi||'').toLowerCase().replace(/^https?:\/\/doi.org\//,'').slice(0,300);
  const arxiv=/^(?:\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})(?:v\d+)?$/i.test(x.arxiv)?x.arxiv:'';
  const slug=doi||x.s2||x.title;
  const id=arxiv?'arxiv-'+arxiv.toLowerCase().replace('/','-'):
    (doi?'doi-':'s2-')+String(slug).toLowerCase().replace(/[^a-z0-9.-]/g,'-').slice(0,45)+'-'+hash(String(slug));
  const url=arxiv?'https://arxiv.org/abs/'+arxiv:doi?'https://doi.org/'+doi:x.url;
  return {id,title:clean(x.title).slice(0,512),year:Number(String(x.date).slice(0,4))||0,doi,
    url:/^https:\/\//.test(url)?String(url).slice(0,500):'',arxiv,pdf:x.pdf,abstract:clean(x.abstract),
    scope:'abstract',pages:0,advice:'',sections:[],why:''};
}

/** Serialize the entire response per service, including the body and the pause before the next request. */
class Papers {
  constructor({env=process.env,openAlexKey='',clock:timer=clock}={}){
    this.base=env.CC_PAPERS_BASE;
    this.key=openAlexKey;
    this.timer=timer;
    this.pending=new Map();
    this.next=new Map();
    /** After a 429 a service rests: it is not asked until then (without a key, Semantic Scholar's shared pool is often full). */
    this.resting=new Map();
  }
  /** Is this service resting after a rate limit? @param {string} service */
  rests(service){return (this.resting.get(service)||0)>this.timer.now();}
  request(service,url,max=4*MB){
    const task=(this.pending.get(service)||Promise.resolve()).then(async()=>{
      if(this.rests(service))throw Error('Paper service is resting after a rate limit');
      const delay=(this.next.get(service)||0)-this.timer.now();
      if(delay>0)await this.timer.sleep(delay);
      this.next.set(service,this.timer.now()+(service==='arxiv'?3000:1000));
      const target=this.base?this.base+url.pathname+url.search:url.href;
      const res=await fetch(target,{redirect:'error',signal:AbortSignal.timeout(20000),headers:{'User-Agent':'Helmio/'+version}});
      if(res.status===429){
        this.resting.set(service,this.timer.now()+REST_MS);
        await res.body?.cancel();
        throw Error('Paper service rate limit');
      }
      if(!res.ok||!res.body||Number(res.headers.get('content-length'))>max){
        await res.body?.cancel();
        throw Error('Paper service failed');
      }
      let size=0;
      const chunks=[];
      for await(const chunk of res.body){
        size+=chunk.length;
        if(size>max)throw Error('Paper too large');
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    });
    this.pending.set(service,task.then(()=>{},()=>{}));
    return task;
  }
  async search({query,from='',before='',limit=10}){
    if(typeof query!=='string'||!query.trim()||query.length>300||/[@\\\r\n]|:\/\/|%40/i.test(query))throw Error('Use search words only');
    const count=Math.min(50,Math.max(1,Math.floor(limit)||10));
    const services=['arxiv','s2','crossref'];
    if(this.key)services.push('openalex');
    // A resting service is not asked at all: no request, no wait.
    const asked=services.filter(s=>!this.rests(s)), skipped=services.filter(s=>this.rests(s));
    const responses=await Promise.allSettled(asked.map(async service=>{
      const url=new URL(paths[service],origins[service]);
      const params={
        arxiv:{search_query:'all:'+query,max_results:count},
        s2:{query,limit:count,fields:'title,year,publicationDate,url,externalIds,abstract,openAccessPdf'},
        crossref:{'query.bibliographic':query,rows:count},
        openalex:{search:query,'per_page':count,api_key:this.key}
      };
      if(from||before){
        const filters=[from&&'from-pub-date:'+from,before&&'until-pub-date:'+before].filter(Boolean);
        params.crossref.filter=filters.join(',');
        params.openalex.filter=filters.join(',').replaceAll('pub-date','publication_date');
        params.s2.publicationDateOrYear=from+':'+before;
        params.arxiv.search_query+=' AND submittedDate:['+(from||'1991-01-01').replaceAll('-','')+'0000 TO '+(before||'2999-01-01').replaceAll('-','')+'2359]';
      }
      for(const [k,v] of Object.entries(params[service]))url.searchParams.set(k,String(v));
      return records(service,await this.request(service,url));
    }));
    const papers=[],failed=[],rank=new Map();
    const normal=s=>s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'');
    for(const [i,res] of responses.entries()){
      if(res.status==='rejected'){failed.push(asked[i]);continue;}
      for(const [position,row] of res.value.entries()){
        const date=String(row.date||'');
        if((before&&(!date||date.padEnd(10,'9')>=before))||(from&&date<from))continue;
        const p=metadata(row);
        if(!p.title)continue;
        const old=papers.find(o=>o.id===p.id||(o.doi&&o.doi===p.doi)||(o.year===p.year&&normal(o.title)===normal(p.title)));
        if(old){
          for(const k of ['abstract','pdf','doi','arxiv','url'])old[k] ||= p[k];
        }else { papers.push(p); rank.set(p,position); }
      }
    }
    return {papers:papers.sort((a,b)=>rank.get(a)-rank.get(b)).slice(0,count),asked,failed,skipped};
  }
  pages(dir,id,digest=''){
    if(!valid(id))return [];
    try{
      const file=path.join(dir,'papers',id+'.json');
      const stat=fs.lstatSync(file);
      if(!stat.isFile()||stat.size>64*MB)return [];
      const data=fs.readFileSync(file);
      if(digest&&hash(data)!==digest)return [];
      return JSON.parse(data.toString()).text;
    }catch{return [];}
  }
  store(dir,p,text){
    const paper={...p,pages:text.length};
    const data=JSON.stringify({paper,text});
    const folder=fs.lstatSync(path.join(dir,'papers'),{throwIfNoEntry:false});
    if(!valid(p.id)||!fs.lstatSync(dir).isDirectory()||(folder&&!folder.isDirectory()))throw Error('Paper folder missing');
    writeFileAtomic(path.join(dir,'papers',p.id+'.json'),data);
    return {...paper,digest:hash(data)};
  }
  async load(dir,p){
    if(!valid(p.id))p={...p,id:'s2-'+hash(String(p.id))};
    let pages=[];
    if(p.arxiv){
      try{
        const html=await this.request('arxiv',new URL('https://arxiv.org/html/'+p.arxiv),40*MB);
        const source=html.toString();
        if(/<article\b|ltx_document/i.test(source))pages=htmlToPages(source);
      }catch{}
    }
    if(!pages.length){
      try{
        const url=new URL(p.arxiv?'https://arxiv.org/pdf/'+p.arxiv:p.pdf);
        // A result must never turn the core into a proxy to a local or private address.
        if(url.protocol==='https:'&&!url.port&&!url.username&&!url.password&&
          ['arxiv.org','pdfs.semanticscholar.org','aclanthology.org','proceedings.mlr.press','openreview.net'].includes(url.hostname)){
          pages=await pdfToPages(await this.request(url.hostname==='arxiv.org'?'arxiv':'pdf',url,40*MB));
        }
      }catch{}
    }
    const full=pages.some(s=>s.trim());
    return this.store(dir,{...p,scope:full?'full':'abstract'},full?pages:p.abstract?[p.abstract]:[]);
  }
  async addFile(dir,file){
    if(path.extname(file).toLowerCase()!=='.pdf'||fs.statSync(file).size>40*MB)throw Error('Choose a PDF up to 40 MB');
    const data=fs.readFileSync(file);
    const pages=await pdfToPages(data);
    if(!pages.some(s=>s.trim()))throw Error('Could not read text from this PDF');
    return this.store(dir,{...metadata({title:path.basename(file)}),id:'file-'+hash(data),scope:'full'},pages);
  }
}
module.exports={Papers,records};
