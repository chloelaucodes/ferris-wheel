import {mkdir,readFile,writeFile} from 'node:fs/promises';
const read=name=>readFile(new URL(name,import.meta.url),'utf8');
const [api,landing,operator,manifest]=await Promise.all(['notion-live.mjs','wheel.html','operator.html','.openai/hosting.json'].map(read));
const root=new URL('./dist/',import.meta.url);
await mkdir(new URL('server/',root),{recursive:true});
await mkdir(new URL('.openai/',root),{recursive:true});
const script=api+'\nconst landing='+JSON.stringify(landing)+';\nconst operator='+JSON.stringify(operator)+`;\nexport default {fetch(request,env){
  const path=new URL(request.url).pathname;
  if(path==='/api/notion')return apiRoute(request,env);
  if(!['/','/operator','/operator/'].includes(path))return new Response('Not found',{status:404});
  return new Response(path==='/'?landing:operator,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}};\n`;
await writeFile(new URL('server/index.js',root),script);
await writeFile(new URL('.openai/hosting.json',root),manifest);
