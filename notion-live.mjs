const sources = {
  people:'427282fb-7665-8105-bce8-000b28c5c648',
  tickets:'427282fb-7665-81f2-8e0d-000bc2b13e9f',
  queue:'427282fb-7665-815e-8daf-000bc899f4fe',
  allocations:'427282fb-7665-81fa-b9e3-000ba0418f11',
  cabs:'427282fb-7665-818d-9893-000bca03ae8b'
};
const tables=['people','tickets','queue','allocations'];
const tracked=[3,4,5];
const runPattern=/^FW-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cabNumber=id=>Number(id?.slice(4));
const cabId=no=>'CAB-'+String(no).padStart(2,'0');
const idOf=(page,run)=>text(page,'Simulator ID').slice(run.length+1);
const text=(page,key)=>{
  const p=page.properties?.[key];
  return (p?.[p.type]??[]).map(t=>t.plain_text??t.text?.content??'').join('');
};
const option=(page,key)=>{const p=page.properties?.[key];return p?.[p.type]?.name??'';};
const links=(page,key)=>(page.properties?.[key]?.relation??[]).map(r=>r.id);
const list=(value,type)=>({[type]:value?[{text:{content:value}}]:[]});
const rich=value=>list(value,'rich_text');
const title=value=>list(value,'title');
const relation=ids=>({relation:ids.map(id=>({id}))});
const select=name=>({select:{name}});
const status=name=>({status:{name}});
const sameIds=(a,b)=>a.length===b.length&&a.every(id=>b.includes(id));
class Problem extends Error {constructor(code,message){super(message);this.code=code;}}
const requireValue=(condition,message)=>{if(!condition)throw new Problem(400,message);};
function response(body,code=200) {
  return Response.json(body,{status:code,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
function notionClient(token, fetcher=fetch) {
  return async (path,method='GET',data) => {
    for(let i=0;i<4;i++) {
      const r=await fetcher('https://api.notion.com/v1'+path,{method,headers:{Authorization:'Bearer '+token,'Notion-Version':'2026-03-11','Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
      if(r.status===429&&i<3){const seconds=Math.max(1,Math.min(5,Number(r.headers.get('Retry-After'))||1));await r.body?.cancel();await new Promise(resolve=>setTimeout(resolve,seconds*1000));continue;}
      if(!r.ok){await r.body?.cancel();throw new Problem(r.status===401||r.status===403||r.status===404?503:502,
        r.status===401||r.status===403||r.status===404?'Notion denied access. Check the integration token and its connection to the demo page.':'Notion did not complete the request. Retry the same action.');}
      return r.json();
    }
  };
}
async function query(api,table,filter,sorts) {
  const pages=[];
  let cursor;
  do {
    const body=await api('/data_sources/'+sources[table]+'/query','POST',{filter,sorts,page_size:100,...(cursor?{start_cursor:cursor}:{})});
    pages.push(...body.results);
    cursor=body.has_more?body.next_cursor:null;
    if(pages.length>120) throw new Problem(409,'Too many matching Notion rows.');
  }while(cursor);
  return pages;
}
async function view(api,run) {
  const [...result]=await Promise.all([
    ...tables.map(table=>query(api,table,{property:'Simulator ID',rich_text:{starts_with:run+':'}},
      table==='queue'?[{property:'Queue Order',direction:'ascending'}]:undefined)),
    query(api,'cabs',{or:tracked.map(number=>({property:'Cab Number',number:{equals:number}}))})
  ]);
  const store=Object.fromEntries(tables.map((name,i)=>{
    const rows=new Map();
    for(const page of result[i]){
      const id=idOf(page,run);
      if(rows.has(id))throw new Problem(409,'Duplicate Simulator ID in '+name+'. Resolve it in Notion.');
      rows.set(id,page);
    }
    return [name,rows];
  }));
  store.cabs=new Map();
  for(const page of result[4]){
    const key=cabId(page.properties['Cab Number'].number);
    if(store.cabs.has(key))throw new Problem(409,'Duplicate cab number.');
    store.cabs.set(key,page);
  }
  if(store.cabs.size!==3)throw new Problem(503,'Cab 03, 04, or 05 is missing from Notion.');
  return store;
}
function read(store,run) {
  const values=name=>[...store[name].entries()];
  const cross=new Map([...tables,'cabs'].flatMap(k=>values(k).map(([id,page])=>[page.id,id])));
  const lookup=(p,k)=>cross.get(links(p,k)[0])??null;
  const session=(p,k)=>text(p,k).slice(run.length+1);
  return {
    people:values('people').map(([id,p])=>({id,name:text(p,'Name'),session:session(p,'Current session ID')})),
    tickets:values('tickets').map(([id,p])=>({id,status:option(p,'Payment status'),checked:p.properties['Ticket checked']?.checkbox===true,person:lookup(p,'Person'),session:session(p,'Session ID')})),
    queue:values('queue').map(([id,p],i)=>({id,status:option(p,'Stage'),order:i+1,person:lookup(p,'Person'),ticket:lookup(p,'Transaction'),session:session(p,'Session ID'),allocation:lookup(p,'Allocation')})),
    allocations:values('allocations').map(([id,p])=>({id,status:option(p,'Status'),cab:lookup(p,'Assigned cab'),entries:links(p,'Queue entries').map(id=>cross.get(id)).filter(Boolean),boardedAt:p.properties['Boarded at']?.date?.start,unloadedAt:p.properties['Unloaded at']?.date?.start})),
    cabs:values('cabs').sort(([a],[b])=>a.localeCompare(b)).map(([id,p])=>({id,name:text(p,'Cab'),capacity:p.properties.Capacity.number,allocation:lookup(p,'Current allocation'),blocked:links(p,'Current allocation').some(pageId=>!cross.has(pageId))})),
    wheels:[{id:'WH-01',name:'Ferris Wheel'}]
  };
}
function validate(data){
  requireValue(data&&runPattern.test(data.runId),'Invalid simulator run.');
  for(const [table,prefix] of Object.entries({people:'P',tickets:'TX',queue:'Q',allocations:'AL'})){
    requireValue(Array.isArray(data[table])&&data[table].length<=24,'Too many records.');
    const ids=new Set();
    for(const row of data[table]){
      requireValue(row&&new RegExp('^'+prefix+'-[0-9]{2}$').test(row.id)&&!ids.has(row.id),'Invalid or duplicate row ID.');
      ids.add(row.id);
    }
  }
  requireValue(data.people.length>0,'No riders to sync.');
  const people=new Map(data.people.map(p=>[p.id,p]));
  const tickets=new Map(data.tickets.map(t=>[t.id,t]));
  const queue=new Map(data.queue.map(q=>[q.id,q]));
  const groups=new Map(data.allocations.map(a=>[a.id,a]));
  for(const p of people.values())requireValue(typeof p.name==='string'&&/^[\p{L}\p{N} ·()-]{1,48}$/u.test(p.name)&&/^DEMO-[A-Z0-9-]{1,26}$/.test(p.session),'Invalid fictional rider.');
  const ticketOwners=new Set();
  for(const t of tickets.values()){
    requireValue(people.get(t.person)?.session===t.session&&!ticketOwners.has(t.person)&&['Pending','Paid','Failed'].includes(t.status)&&typeof t.checked==='boolean'&&(!t.checked||t.status==='Paid'),'Invalid ticket.');
    ticketOwners.add(t.person);
  }
  const queued=new Set();
  for(const q of queue.values()){
    const t=tickets.get(q.ticket),a=groups.get(q.allocation);
    requireValue(t&&t.person===q.person&&t.session===q.session&&t.checked&&!queued.has(q.person),'Queue entry needs a checked ticket.');
    requireValue(q.status==='Queued'?!q.allocation:((q.status==='Allocated'&&['Ready','Boarded'].includes(a?.status))||(q.status==='Complete'&&a?.status==='Complete'))&&a.entries?.includes(q.id),'Invalid queue allocation.');
    queued.add(q.person);
  }
  const active=new Set();
  for(const a of groups.values()){
    requireValue(tracked.includes(cabNumber(a.cab))&&a.cab===cabId(cabNumber(a.cab))&&['Ready','Boarded','Complete'].includes(a.status)&&Array.isArray(a.entries)&&a.entries.length>0&&a.entries.length<=6&&new Set(a.entries).size===a.entries.length&&a.entries.every(id=>queue.get(id)?.allocation===a.id),'Invalid cab allocation.');
    requireValue(a.status==='Complete'||!active.has(a.cab),'A cab may only have one active allocation.');
    if(a.status!=='Complete')active.add(a.cab);
    for(const date of ['boardedAt','unloadedAt'])requireValue(!a[date]||(typeof a[date]==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(a[date])&&Number.isFinite(Date.parse(a[date]))),'Invalid ride time.');
  }
}
function equivalent(page,key,expected){
  if('rich_text' in expected||'title' in expected){const parts=expected.rich_text??expected.title;return text(page,key)===parts.map(p=>p.text.content).join('');}
  if('relation' in expected)return sameIds(links(page,key),expected.relation.map(r=>r.id));
  if('status' in expected||'select' in expected)return option(page,key)===(expected.status??expected.select).name;
  if('date' in expected)return Date.parse(page.properties?.[key]?.date?.start)===Date.parse(expected.date.start);
  if('checkbox' in expected)return (page.properties?.[key]?.checkbox??false)===expected.checkbox;
  return page.properties?.[key]?.number===expected.number;
}
async function apply(api,store,data) {
  const {runId:run}=data;
  let modified=0;
  const pageIds=(table,ids)=>ids.map(id=>store[table].get(id)?.id).filter(Boolean);
  const exists=(table,id)=>store[table].get(id);
  async function upsert(table,row,props){
    const found=exists(table,row.id),properties={...props,'Simulator ID':rich(run+':'+row.id)};
    const changed=found?Object.fromEntries(Object.entries(properties).filter(([key,value])=>!equivalent(found,key,value))):properties;
    if(found&&!Object.keys(changed).length)return;
    const saved=found?await api('/pages/'+found.id,'PATCH',{properties:changed}):
      await api('/pages','POST',{parent:{type:'data_source_id',data_source_id:sources[table]},properties});
    store[table].set(row.id,saved);
    modified++;
  }
  const ranks={Queued:1,Allocated:2,Complete:3,Ready:1,Boarded:2};
  for(const table of ['queue','allocations'])for(const row of data[table]){
    const prior=exists(table,row.id),field=table==='queue'?'Stage':'Status';
    if(prior&&ranks[option(prior,field)]>ranks[row.status])throw new Problem(409,'This browser is behind Notion. Refresh before continuing.');
  }
  for(const row of data.tickets){
    const prior=exists('tickets',row.id);
    if(prior&&((option(prior,'Payment status')==='Paid'&&row.status!=='Paid')||(prior.properties['Ticket checked']?.checkbox&&!row.checked)))throw new Problem(409,'This ticket has advanced in Notion. Refresh before continuing.');
  }
  for(const a of data.allocations){
    const cab=exists('cabs',a.cab),prior=exists('allocations',a.id);
    const current=links(cab,'Current allocation');
    if(a.status!=='Complete'&&current.some(id=>id!==prior?.id&&!data.allocations.some(p=>p.status==='Complete'&&exists('allocations',p.id)?.id===id)))
      throw new Problem(409,'The selected cab is already assigned in Notion.');
    if(a.entries.length>cab.properties.Capacity.number)throw new Problem(409,'The selected cab lacks enough seats.');
  }
  for(const p of data.people)await upsert('people',p,{Name:title(p.name),'Current session ID':rich(run+':'+p.session)});
  for(const t of data.tickets)await upsert('tickets',t,{Transaction:title('Ticket · '+data.people.find(p=>p.id===t.person).name),Person:relation(pageIds('people',[t.person])),'Session ID':rich(run+':'+t.session),'Payment status':select(t.status),'Ticket checked':{checkbox:t.checked},'Payment method':select('Payment'),Amount:{number:1}});
  for(const q of data.queue)if(!exists('queue',q.id))await upsert('queue',q,{Entry:title('Queue · '+data.people.find(p=>p.id===q.person).name),Person:relation(pageIds('people',[q.person])),Transaction:relation(pageIds('tickets',[q.ticket])),'Session ID':rich(run+':'+q.session),'Queue Type':select('Main'),Stage:status('Queued')});
  for(const a of data.allocations){
    const people=a.entries.map(id=>data.queue.find(q=>q.id===id).person);
    await upsert('allocations',a,{Allocation:title('Simulator · '+a.id),Status:select(a.status),People:relation(pageIds('people',people)),'Assigned cab':relation(pageIds('cabs',[a.cab])),
      ...(a.boardedAt?{'Boarded at':{date:{start:a.boardedAt}}}:{}),...(a.unloadedAt?{'Unloaded at':{date:{start:a.unloadedAt}}}:{})});
  }
  for(const q of data.queue)await upsert('queue',q,{Stage:status(q.status),Allocation:relation(pageIds('allocations',q.allocation?[q.allocation]:[]))});
  for(const [id,cab] of store.cabs){
    const desired=data.allocations.find(a=>a.cab===id&&a.status!=='Complete');
    const before=links(cab,'Current allocation');
    const completed=data.allocations.filter(a=>a.cab===id&&a.status==='Complete');
    if(!desired&&!completed.some(a=>before.includes(exists('allocations',a.id)?.id)))continue;
    const after=desired?pageIds('allocations',[desired.id]):[];
    if(sameIds(before,after))continue;
    const fresh=await api('/pages/'+cab.id);
    if(!sameIds(links(fresh,'Current allocation'),before))throw new Problem(409,'Cab assignment changed during this action. Refresh before retrying.');
    await api('/pages/'+cab.id,'PATCH',{properties:{'Current allocation':relation(after)}});
    modified++;
  }
  return modified;
}
export async function apiRoute(request,env){
  if(!request.headers.get('oai-authenticated-user-id'))return response({error:'Sign in to use this private operator console.'},401);
  if(!env.NOTION_TOKEN)return response({error:'The app is waiting for its NOTION_TOKEN server secret.'},503);
  const url=new URL(request.url),api=notionClient(env.NOTION_TOKEN);
  try{
    if(request.method==='GET'){
      const run=url.searchParams.get('run');
      requireValue(runPattern.test(run??''),'Invalid simulator run.');
      return response({db:read(await view(api,run),run)});
    }
    if(request.method!=='POST')return response({error:'Method not allowed.'},405);
    if(request.headers.get('Origin')!==url.origin||!request.headers.get('Content-Type')?.startsWith('application/json'))return response({error:'Expected a same-origin operator action.'},403);
    const reader=request.body?.getReader();
    requireValue(reader,'Missing action body.');
    let size=0;
    const decoder=new TextDecoder();
    let raw='';
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>32768){await reader.cancel();throw new Problem(413,'Action is too large.');}
      raw+=decoder.decode(value,{stream:true});
    }
    let data;
    try{data=JSON.parse(raw+decoder.decode());}catch{throw new Problem(400,'Invalid action JSON.');}
    validate(data);
    const modified=await apply(api,await view(api,data.runId),data);
    return response({modified,db:read(await view(api,data.runId),data.runId)});
  }catch(error){
    if(error instanceof Problem)return response({error:error.message},error.code);
    console.error('Ferris Wheel operation failed',error.name);
    return response({error:'The operation did not complete. Retry or refresh from Notion.'},502);
  }
}
