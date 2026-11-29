import assert from 'node:assert/strict';
import {apiRoute} from './notion-live.mjs';
const store=new Map();
const cabSource='427282fb-7665-818d-9893-000bca03ae8b';
function normalized(properties) {
  return Object.fromEntries(Object.entries(properties).map(([k,v])=>[k,{type:Object.keys(v)[0],...v}]));
}
for(let i=3;i<=5;i++){
  const id='cab'+i;
  store.set(id,{id,dataSource:cabSource,properties:normalized({Cab:{title:[{text:{content:'Cab 0'+i}}]},'Cab Number':{number:i},'Current allocation':{relation:[]},Capacity:{number:6}})});
}
globalThis.fetch=async (url,options)=>{
  const path=new URL(url).pathname.split('/').slice(2),body=options.body&&JSON.parse(options.body);
  if(path[0]==='data_sources'){
    const rows=[...store.values()].filter(p=>p.dataSource===path[1]&&(body.filter.or||p.properties['Simulator ID']?.rich_text[0].text.content.startsWith(body.filter.rich_text.starts_with)));
    return Response.json({results:rows,has_more:false});
  }
  if(path[0]==='pages'&&options.method==='POST'){
    const id='p'+store.size;
    const page={id,dataSource:body.parent.data_source_id,properties:normalized(body.properties)};
    store.set(id,page);return Response.json(page);
  }
  if(path[0]==='pages'&&options.method==='PATCH'){
    const page=store.get(path[1]);
    Object.assign(page.properties,normalized(body.properties));
    return Response.json(page);
  }
  if(path[0]==='pages'&&options.method==='GET')return Response.json(store.get(path[1]));
  throw Error('Unexpected Notion call: '+path);
};
const runId='FW-aa000000-0000-4000-a000-000000000001',base='https://private.example/api/notion',env={NOTION_TOKEN:'fake-token'};
const headers={'oai-authenticated-user-id':'test-owner',Origin:'https://private.example','Content-Type':'application/json'};
const call=(data)=>apiRoute(new Request(data?base:base+'?run='+runId,data?{method:'POST',headers,body:JSON.stringify(data)}:{headers}),env);
const snapshot={runId,people:[{id:'P-01',name:'Riley',session:'DEMO-RILEY-01'}],tickets:[{id:'TX-01',person:'P-01',session:'DEMO-RILEY-01',status:'Paid',checked:true}],queue:[{id:'Q-01',person:'P-01',ticket:'TX-01',session:'DEMO-RILEY-01',status:'Queued',allocation:null}],allocations:[]};
assert.equal((await apiRoute(new Request(base),env)).status,401);
assert.equal((await apiRoute(new Request(base,{headers}),{})).status,503);
assert.deepEqual((await (await call()).json()).db.people,[]);
let r=await call(snapshot);const initial=await r.json();assert.equal(r.status,200,JSON.stringify(initial));assert.equal(initial.modified,3);
assert.equal((await (await call(snapshot)).json()).modified,0);
snapshot.queue[0].status='Allocated';snapshot.queue[0].allocation='AL-01';
snapshot.allocations.push({id:'AL-01',cab:'CAB-03',status:'Boarded',entries:['Q-01'],boardedAt:'2026-11-29T15:00:00.000Z'});
r=await call(snapshot);const boarded=await r.json();assert.equal(r.status,200,JSON.stringify(boarded));assert.equal(boarded.db.cabs[0].allocation,'AL-01');
assert.equal((await (await call(snapshot)).json()).modified,0);
snapshot.queue[0].status='Complete';snapshot.allocations[0].status='Complete';snapshot.allocations[0].unloadedAt='2026-11-29T15:01:00.000Z';
r=await call(snapshot);const done=await r.json();assert.equal(r.status,200,JSON.stringify(done));
assert.equal(done.db.cabs[0].allocation,null);assert.equal(done.db.allocations[0].cab,'CAB-03');
assert.equal((await (await call(snapshot)).json()).modified,0);
snapshot.queue[0].status='Allocated';snapshot.allocations[0].status='Boarded';assert.equal((await call(snapshot)).status,409);
console.log('Live API fixture passed: access, setup, read, real relation mapping, dedupe, boarding, unload, preserved history, and stale rejection.');

