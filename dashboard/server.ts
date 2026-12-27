import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, readdir, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { compareLedgers, microvmEnabled } from './logic.js';

const here = dirname(fileURLToPath(import.meta.url));
const project = join(here, '../..');
const runner = join(project, 'tryacct');
const state = join(process.env.XDG_STATE_HOME || join(homedir(), '.local/state'), 'tryacct');
const bind = process.env.TRYACCT_BIND || '127.0.0.1';
const port = Number(process.env.TRYACCT_PORT || 8787);
const token = process.env.TRYACCT_ACCESS_TOKEN;
if (!['127.0.0.1', 'localhost', '::1'].includes(bind) && !token) throw new Error('Non-loopback bind requires TRYACCT_ACCESS_TOKEN');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port');
const active = new Map();
const idPattern = /^\d+-\d+$/;

function send(res, code, body, type = 'application/json') { res.writeHead(code, { 'content-type': type, 'cache-control':'no-store', 'x-content-type-options':'nosniff' }); res.end(type === 'application/json' ? JSON.stringify(body) : body); }
async function readBody(req) { let raw=''; for await (const c of req) { raw += c; if (raw.length > 65536) throw new Error('Request too large'); } return JSON.parse(raw); }
function validRun(body) {
  if (!body || !Array.isArray(body.argv) || !body.argv.length || body.argv.length > 64 || body.argv.some(x => typeof x !== 'string' || !x || x.length > 1024)) throw new Error('Provide argv as a nonempty array of strings');
  if (!['process','microvm'].includes(body.backend)) throw new Error('Invalid backend');
  if (body.workspace && !/^[A-Za-z0-9_-]{1,100}$/.test(body.workspace)) throw new Error('Invalid workspace');
  if (body.backend === 'microvm' && !body.workspace) throw new Error('microVM requires a named workspace');
  for (const k of ['memory','cpus','pids','timeout']) if (body[k] != null && (!Number.isSafeInteger(body[k]) || body[k] < 0 || body[k] > 1e12)) throw new Error(`Invalid ${k}`);
}
async function attempts() {
  let names=[]; try { names=await readdir(join(state,'attempts')); } catch(e) { if(e.code !== 'ENOENT') throw e; }
  const out=[];
  for (const id of names.filter(x=>idPattern.test(x))) try { const ledger=JSON.parse(await readFile(join(state,'attempts',id,'ledger.json'),'utf8')); out.push(ledger); } catch {}
  return out.sort((a,b)=>b.attemptId.localeCompare(a.attemptId));
}
async function record(id, file) { if (!idPattern.test(id) || !['ledger.json','trace.jsonl'].includes(file)) throw new Error('Invalid record path'); return readFile(join(state,'attempts',id,file),'utf8'); }
let cachedProbe = null;
let cachedAt = 0;
let pendingProbe = null;
function runProbe() {
  const started = performance.now();
  return new Promise((resolve, reject) => {
    const child = spawn(runner, ['probe'], { stdio: ['ignore', 'pipe', 'pipe'], shell: false });
    let stdout = '', stderr = '', settled = false;
    const timeout = setTimeout(() => child.kill('SIGKILL'), 30000);
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', error => { if (!settled) { settled = true; clearTimeout(timeout); reject(error); } });
    child.on('close', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (code !== 0) return reject(new Error(stderr || 'Probe failed or timed out'));
      try { resolve({ ...JSON.parse(stdout), probeDurationMs: Math.round(performance.now() - started) }); }
      catch (error) { reject(error); }
    });
  });
}
async function probe({ fresh = false } = {}) {
  if (!fresh && cachedProbe && performance.now() - cachedAt < 2000) return cachedProbe;
  if (!fresh && pendingProbe) return pendingProbe;
  const request = runProbe().then(result => {
    cachedProbe = result;
    cachedAt = performance.now();
    return result;
  });
  if (fresh) return request;
  pendingProbe = request;
  try { return await request; } finally { pendingProbe = null; }
}
async function startRun(body) {
  validRun(body);
  if (body.backend === 'microvm' && !microvmEnabled(await probe({ fresh: true }))) throw new Error('microVM unavailable on this host');
  const args=['run','--backend',body.backend];
  if(body.workspace)args.push('--workspace',body.workspace);
  for(const k of ['memory','cpus','pids','timeout'])if(body[k])args.push(`--${k}`,String(body[k]));
  const started=Date.now(); const id=String(started);
  args.push('--trace',`.tryacct/${id}.jsonl`,'--',...body.argv);
  await mkdir(join(project,'.tryacct'),{recursive:true});
  const child=spawn(runner,args,{cwd:project,stdio:['ignore','pipe','pipe'],shell:false});
  const stateObj={ id, status:'running', started, argv:body.argv, backend:body.backend, stdout:'', stderr:'', exitCode:null, attemptId:null };
  active.set(id,stateObj);
  child.stdout.on('data',d=>{stateObj.stdout=(stateObj.stdout+d).slice(-4000);});
  child.stderr.on('data',d=>{stateObj.stderr=(stateObj.stderr+d).slice(-4000);});
  child.on('error',e=>{stateObj.status='failed';stateObj.stderr=e.message;});
  child.on('close',async(code)=>{
    stateObj.exitCode=code;
    stateObj.finished=Date.now();
    try {
      const raw=await readFile(join(project,'.tryacct',`${id}.jsonl`),'utf8');
      const attemptId=JSON.parse(raw.split('\n',1)[0]).attemptId;
      if(!idPattern.test(attemptId))throw new Error('Runner trace has no attempt ID');
      await record(attemptId,'ledger.json');
      await record(attemptId,'trace.jsonl');
      stateObj.attemptId=attemptId;
      stateObj.status='finished';
    } catch(e) {
      stateObj.status='failed';
      stateObj.stderr=(stateObj.stderr+'\nArchived run unavailable: '+e.message).trim();
    }
  });
  return stateObj;
}
async function handler(req,res) {
  try {
    if (token && !['127.0.0.1','localhost','::1'].includes(bind) && req.headers.authorization !== `Bearer ${token}`) return send(res,401,{error:'Access token required'});
    const url=new URL(req.url,`http://${bind}:${port}`); const parts=url.pathname.split('/').filter(Boolean);
    if (parts[0]==='api') {
      if(req.method==='GET' && parts[1]==='probe')return send(res,200,{...await probe(),bind,port});
      if(req.method==='GET' && parts[1]==='attempts' && parts.length===2)return send(res,200,await attempts());
      if(req.method==='GET' && parts[1]==='attempts' && parts.length===4){const file=parts[3]==='ledger'?'ledger.json':parts[3]==='trace'?'trace.jsonl':null;if(!file)throw new Error('Unknown record');const raw=await record(parts[2],file);return send(res,200,file==='ledger.json'?JSON.parse(raw):raw,file==='ledger.json'?'application/json':'application/x-ndjson');}
      if(req.method==='POST' && parts[1]==='run'){const body=await readBody(req);return send(res,202,await startRun(body));}
      if(req.method==='GET' && parts[1]==='runs' && parts.length===3){const a=active.get(parts[2]);return a?send(res,200,a):send(res,404,{error:'Run not found'});}
      if(req.method==='GET' && parts[1]==='runs' && parts.length===4 && parts[3]==='trace'){if(!active.has(parts[2]))return send(res,404,{error:'Run not found'});let raw='';try{raw=await readFile(join(project,'.tryacct',`${parts[2]}.jsonl`),'utf8');}catch{}return send(res,200,raw,'application/x-ndjson');}
      if(req.method==='POST' && parts[1]==='compare'){const body=await readBody(req);if(!idPattern.test(body.before)||!idPattern.test(body.after))throw new Error('Invalid attempt ID');const a=JSON.parse(await record(body.before,'ledger.json')),b=JSON.parse(await record(body.after,'ledger.json'));return send(res,200,compareLedgers(a,b));}
      return send(res,404,{error:'Unknown API route'});
    }
    if(req.method!=='GET')return send(res,405,{error:'Method not allowed'});
    const assets={'/':'index.html','/app.js':'app.js','/logic.js':'logic.js','/style.css':'style.css'};
    const name=assets[url.pathname];if(!name)return send(res,404,{error:'Not found'});
    const type=name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html';
    return send(res,200,await readFile(join(here,name),'utf8'),type);
  } catch(e) { return send(res,e.code==='ENOENT'?404:400,{error:e.message}); }
}
if (process.argv[1] && fileURLToPath(import.meta.url)===process.argv[1]) createServer(handler).listen(port,bind,()=>console.log(`TryAcct dashboard: http://${bind}:${port}`));
