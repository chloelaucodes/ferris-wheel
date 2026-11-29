// Builds a static GitHub Pages copy of the party operator into docs/.
// The park engine runs in the browser on sql.js; data is kept in localStorage.
import {mkdir, readFile, writeFile, copyFile} from 'node:fs/promises';

const here = name => new URL(name, import.meta.url);
const out = here('./docs/');
await mkdir(new URL('vendor/', out), {recursive: true});

const page = await readFile(here('party-operator.html'), 'utf8');
const schema = await readFile(here('park-schema.sql'), 'utf8');

const shim = `<script>
(()=>{let ready;const park=new Promise(r=>ready=r);window.__parkReady=ready;
const nativeFetch=window.fetch.bind(window);
window.fetch=(input,init)=>typeof input==='string'&&input.startsWith('/api/demo')?park.then(handle=>handle(input,init)):nativeFetch(input,init);})();
</script>
<script type="module">
import {createParkEngine} from './park-engine.mjs';
const KEY='ferris-wheel-park-db';
const SQL=await initSqlJs({locateFile:file=>'./vendor/'+file});
const saved=localStorage.getItem(KEY);
const db=saved?new SQL.Database(Uint8Array.from(atob(saved),c=>c.charCodeAt(0))):new SQL.Database();
db.exec(${JSON.stringify(schema)});
const save=()=>{const bytes=db.export();let s='';for(let i=0;i<bytes.length;i+=0x8000)s+=String.fromCharCode(...bytes.subarray(i,i+0x8000));localStorage.setItem(KEY,btoa(s));};
const clean=v=>v.map(x=>x===undefined?null:x);
const adapter={
  exec:sql=>db.exec(sql),
  close:()=>db.close(),
  prepare:sql=>({
    get:(...v)=>{const s=db.prepare(sql);try{s.bind(clean(v));return s.step()?s.getAsObject():undefined;}finally{s.free();}},
    all:(...v)=>{const s=db.prepare(sql),rows=[];try{s.bind(clean(v));while(s.step())rows.push(s.getAsObject());return rows;}finally{s.free();}},
    run:(...v)=>{db.run(sql,clean(v));return {changes:db.getRowsModified()};}
  })
};
const engine=createParkEngine(adapter);
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
window.__parkReady(async (input,init={})=>{
  const run=new URL(input,location.href).searchParams.get('run');
  try{
    if(!uuid.test(run||''))return json({error:'Invalid demo run.'},400);
    if((init.method||'GET').toUpperCase()==='GET')return json({db:engine.snapshot(run),runs:engine.listRuns()});
    let action;try{action=JSON.parse(init.body);}catch{return json({error:'Invalid action JSON.'},400);}
    const result=engine.execute(run,action);save();return json(result);
  }catch(error){
    if(error&&error.status)return json({error:error.message},error.status);
    console.error('Park operation failed:',error);
    return json({error:'The browser database could not complete this action.'},500);
  }
});
</script>`;

let html = page.replace(/<a href="\/notion-operator">Previous Notion console<\/a>/, '');
if (html === page) throw Error('Notion link not found; check party-operator.html.');
const firstScript = html.indexOf('<script>');
if (firstScript < 0) throw Error('Inline script not found in party-operator.html.');
html = html.slice(0, firstScript)
  + '<script src="./vendor/sql-wasm-browser.js"></script>\n' + shim + '\n' + html.slice(firstScript);

await writeFile(new URL('index.html', out), html);
await writeFile(new URL('.nojekyll', out), '');
await copyFile(here('park-engine.mjs'), new URL('park-engine.mjs', out));
for (const f of ['sql-wasm-browser.js', 'sql-wasm-browser.wasm', 'LICENSE'])
  await copyFile(here('vendor/' + f), new URL('vendor/' + f, out));
console.log('Built docs/ for GitHub Pages.');
