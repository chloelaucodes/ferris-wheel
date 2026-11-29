import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import worker from './dist/server/index.js';
import {createPark} from './park-db.mjs';
import {fileURLToPath} from 'node:url';

const host='127.0.0.1';
const port=Number(process.env.FERRIS_WHEEL_PORT||8787);
if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Set FERRIS_WHEEL_PORT to a valid port above 1023.');
const authority=host+':'+port;
const origin='http://'+authority;
const token=(process.env.NOTION_TOKEN||await readFile(new URL('.env.notion-token',import.meta.url),'utf8').catch(error=>{
  if(error.code==='ENOENT')return '';
  throw error;
})).trim();
const park=createPark(process.env.FERRIS_WHEEL_DB||fileURLToPath(new URL('.park-demo.sqlite',import.meta.url)));
const localPage=await readFile(new URL('party-operator.html',import.meta.url),'utf8');

const server=createServer(async (incoming,outgoing)=>{
  try{
    if(incoming.headers.host!==authority||!incoming.url?.startsWith('/')||incoming.url.startsWith('//')){
      outgoing.writeHead(403,{'Content-Type':'text/plain'}).end('Open the operator at '+origin+'/operator.');
      return;
    }
    if(incoming.headers.origin&&incoming.headers.origin!==origin){
      outgoing.writeHead(403,{'Content-Type':'text/plain'}).end('Cross-origin requests are blocked.');
      return;
    }
    const headers=new Headers();
    for(const [name,value] of Object.entries(incoming.headers))if(typeof value==='string')headers.set(name,value);
    headers.set('oai-authenticated-user-id','local-operator');
    const hasBody=incoming.method!=='GET'&&incoming.method!=='HEAD';
    const request=new Request(origin+incoming.url,{method:incoming.method,headers,
      ...(hasBody?{body:Readable.toWeb(incoming),duplex:'half'}:{})});
    const url=new URL(request.url);
    let response;
    if(url.pathname==='/api/demo')response=await park.route(request);
    else if(url.pathname==='/'||url.pathname==='/operator'||url.pathname==='/operator/') {
      response=new Response(localPage,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
    }else{
      const legacy=url.pathname==='/notion-operator'?new Request(origin+'/operator',{headers}):request;
      response=await worker.fetch(legacy,{NOTION_TOKEN:token});
    }
    outgoing.writeHead(response.status,Object.fromEntries(response.headers));
    if(response.body)await pipeline(Readable.fromWeb(response.body),outgoing);
    else outgoing.end();
  }catch(error){
    if(!outgoing.headersSent)outgoing.writeHead(502,{'Content-Type':'text/plain'});
    outgoing.end('The local operator could not complete this request.');
    console.error('Local operator error:',error.name);
  }
});
server.on('error',error=>{console.error('Unable to start local operator:',error.code??error.name);process.exitCode=1;});
server.on('close',park.close);
server.listen(port,host,()=>console.log('Local Ferris Wheel operator: '+origin+'/operator'));

