import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, readdir, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, dirname, extname } from 'node:path';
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
const runPattern = /^\d+$/;
let probeCache = null;
let probeInflight = null;

function send(res, code, body, type = 'application/json') {
  const payload = type === 'application/json' ? JSON.stringify(body) : body;
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(res.tryacctHead ? undefined : payload);
}

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 65536) throw new Error('Request too large');
  }
  return JSON.parse(raw);
}

function validRun(body) {
  if (!body || !Array.isArray(body.argv) || !body.argv.length || body.argv.length > 64 || body.argv.some(x => typeof x !== 'string' || !x || x.length > 1024)) throw new Error('Provide argv as a nonempty array of strings');
  if (!['process', 'microvm'].includes(body.backend)) throw new Error('Invalid backend');
  if (body.workspace && !/^[A-Za-z0-9_-]{1,100}$/.test(body.workspace)) throw new Error('Invalid workspace');
  if (body.backend === 'microvm' && !body.workspace) throw new Error('microVM requires a named workspace');
  for (const key of ['memory', 'cpus', 'pids', 'timeout']) {
    if (body[key] != null && (!Number.isSafeInteger(body[key]) || body[key] < 0 || body[key] > 1e12)) throw new Error(`Invalid ${key}`);
  }
}

async function attempts() {
  let names = [];
  try { names = await readdir(join(state, 'attempts')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const out = [];
  for (const id of names.filter(x => idPattern.test(x))) {
    try { out.push(JSON.parse(await readFile(join(state, 'attempts', id, 'ledger.json'), 'utf8'))); }
    catch { /* Skip a corrupt archive entry and keep the rest of the list. */ }
  }
  return out.sort((a, b) => b.attemptId.localeCompare(a.attemptId));
}

async function record(id, file) {
  if (!idPattern.test(id) || !['ledger.json', 'trace.jsonl'].includes(file)) throw new Error('Invalid record path');
  return readFile(join(state, 'attempts', id, file), 'utf8');
}

function runProbe() {
  return new Promise((resolve, reject) => {
    const child = spawn(runner, ['probe'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('Probe timed out')); }, 30000);
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code) reject(new Error(stderr.trim() || 'Probe failed'));
      else {
        try { resolve(JSON.parse(stdout)); }
        catch { reject(new Error('Probe returned invalid JSON')); }
      }
    });
  });
}

async function probe(fresh = false) {
  if (!fresh && probeCache && Date.now() - probeCache.at < 2000) return probeCache.value;
  if (!fresh && probeInflight) return probeInflight;
  const started = Date.now();
  probeInflight = runProbe().then(value => {
    const result = { ...value, probeDurationMs: Date.now() - started };
    probeCache = { at: Date.now(), value: result };
    return result;
  }).finally(() => { probeInflight = null; });
  return probeInflight;
}

async function startRun(body) {
  validRun(body);
  if (body.backend === 'microvm' && !microvmEnabled(await probe(true))) throw new Error('microVM unavailable on this host');
  const args = ['run', '--backend', body.backend];
  if (body.workspace) args.push('--workspace', body.workspace);
  for (const key of ['memory', 'cpus', 'pids', 'timeout']) if (body[key]) args.push(`--${key}`, String(body[key]));
  const started = Date.now();
  const id = String(started);
  args.push('--trace', `.tryacct/${id}.jsonl`, '--', ...body.argv);
  await mkdir(join(project, '.tryacct'), { recursive: true });
  const child = spawn(runner, args, { cwd: project, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
  const stateObj = { id, status: 'running', started, argv: body.argv, backend: body.backend, stdout: '', stderr: '', exitCode: null, attemptId: null };
  active.set(id, stateObj);
  child.stdout.on('data', chunk => { stateObj.stdout = (stateObj.stdout + chunk).slice(-4000); });
  child.stderr.on('data', chunk => { stateObj.stderr = (stateObj.stderr + chunk).slice(-4000); });
  child.on('error', error => { stateObj.status = 'failed'; stateObj.stderr = error.message; });
  child.on('close', async code => {
    stateObj.exitCode = code;
    stateObj.finished = Date.now();
    try {
      const raw = await readFile(join(project, '.tryacct', `${id}.jsonl`), 'utf8');
      const attemptId = JSON.parse(raw.split('\n', 1)[0]).attemptId;
      if (!idPattern.test(attemptId)) throw new Error('Runner trace has no attempt ID');
      await record(attemptId, 'ledger.json');
      await record(attemptId, 'trace.jsonl');
      stateObj.attemptId = attemptId;
      stateObj.status = 'finished';
    } catch (error) {
      stateObj.status = 'failed';
      stateObj.stderr = `${stateObj.stderr}\nArchived run unavailable: ${error.message}`.trim();
    }
  });
  return stateObj;
}

function runCli(args, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const child = spawn(runner, args, { cwd: project, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('Proof command timed out')); }, timeoutMs);
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}

async function workspaceProof() {
  const name = `proof${Date.now()}`;
  const source = join(project, '.tryacct', `${name}-source`);
  await mkdir(source, { recursive: true });
  await writeFile(join(source, 'data.txt'), 'original\n');
  try {
    const forked = await runCli(['fork', source, '--name', name]);
    if (forked.code) throw new Error(forked.stderr.trim() || 'Workspace fork failed');
    const ran = await runCli(['run', '--workspace', name, '--timeout', '10', '--trace', `.tryacct/${name}.jsonl`, '--', '/bin/sh', '-c', 'printf "changed\\n" > data.txt']);
    const sourceAfter = (await readFile(join(source, 'data.txt'), 'utf8')).trim();
    let attemptId = null;
    try {
      const header = JSON.parse((await readFile(join(project, '.tryacct', `${name}.jsonl`), 'utf8')).split('\n', 1)[0]);
      if (idPattern.test(header.attemptId)) attemptId = header.attemptId;
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
    return {
      sourceBefore: 'original',
      sourceAfter,
      unchanged: sourceAfter === 'original',
      forkOutput: forked.stdout.trim(),
      forkNote: forked.stderr.trim(),
      exitCode: ran.code,
      attemptId,
      runError: ran.stderr.trim()
    };
  } finally {
    await runCli(['drop', name]).catch(error => { process.stderr.write(`workspace proof drop failed: ${error.message}\n`); });
    await rm(source, { recursive: true, force: true });
  }
}

function contentType(name) {
  const ext = extname(name);
  if (ext === '.js') return 'text/javascript';
  if (ext === '.css') return 'text/css';
  if (ext === '.ttf') return 'font/ttf';
  if (ext === '.md' || ext === '.txt') return 'text/plain; charset=utf-8';
  return 'text/html; charset=utf-8';
}

async function handler(req, res) {
  try {
    if (token && !['127.0.0.1', 'localhost', '::1'].includes(bind) && req.headers.authorization !== `Bearer ${token}`) return send(res, 401, { error: 'Access token required' });
    const head = req.method === 'HEAD';
    res.tryacctHead = head;
    if (head) req.method = 'GET';
    const url = new URL(req.url, `http://${bind}:${port}`);
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'api') {
      if (req.method === 'GET' && parts[1] === 'probe') return send(res, 200, { ...(await probe(url.searchParams.get('fresh') === '1')), bind, port });
      if (req.method === 'GET' && parts[1] === 'attempts' && parts.length === 2) return send(res, 200, await attempts());
      if (req.method === 'GET' && parts[1] === 'attempts' && parts.length === 4) {
        const file = parts[3] === 'ledger' ? 'ledger.json' : parts[3] === 'trace' ? 'trace.jsonl' : null;
        if (!file) throw new Error('Unknown record');
        const raw = await record(parts[2], file);
        return send(res, 200, file === 'ledger.json' ? JSON.parse(raw) : raw, file === 'ledger.json' ? 'application/json' : 'application/x-ndjson');
      }
      if (req.method === 'POST' && parts[1] === 'run') return send(res, 202, await startRun(await readBody(req)));
      if (req.method === 'GET' && parts[1] === 'runs' && parts.length === 3 && runPattern.test(parts[2])) {
        const run = active.get(parts[2]);
        return run ? send(res, 200, { ...run, serverNow: Date.now() }) : send(res, 404, { error: 'Run not found' });
      }
      if (req.method === 'GET' && parts[1] === 'runs' && parts.length === 4 && parts[3] === 'trace' && runPattern.test(parts[2])) {
        if (!active.has(parts[2])) return send(res, 404, { error: 'Run not found' });
        let raw = '';
        try { raw = await readFile(join(project, '.tryacct', `${parts[2]}.jsonl`), 'utf8'); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        return send(res, 200, raw, 'application/x-ndjson');
      }
      if (req.method === 'POST' && parts[1] === 'proofs' && parts[2] === 'workspace') return send(res, 200, await workspaceProof());
      if (req.method === 'POST' && parts[1] === 'compare') {
        const body = await readBody(req);
        if (!idPattern.test(body.before) || !idPattern.test(body.after)) throw new Error('Invalid attempt ID');
        const before = JSON.parse(await record(body.before, 'ledger.json'));
        const after = JSON.parse(await record(body.after, 'ledger.json'));
        return send(res, 200, compareLedgers(before, after));
      }
      return send(res, 404, { error: 'Unknown API route' });
    }
    if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
    if (url.pathname === '/learn.md') return send(res, 200, await readFile(join(project, 'docs', 'learn.md'), 'utf8'), 'text/plain; charset=utf-8');
    const staticFiles = { '/app.js': 'app.js', '/logic.js': 'logic.js', '/charts.js': 'charts.js', '/story.js': 'story.js', '/style.css': 'style.css' };
    if (staticFiles[url.pathname]) {
      const name = staticFiles[url.pathname];
      return send(res, 200, await readFile(join(here, name), 'utf8'), contentType(name));
    }
    if (url.pathname.startsWith('/fonts/') && !url.pathname.includes('..')) {
      const name = url.pathname.slice('/fonts/'.length);
      if (!/^[A-Za-z0-9._-]+$/.test(name)) return send(res, 404, { error: 'Not found' });
      const body = await readFile(join(here, 'fonts', name));
      res.writeHead(200, { 'content-type': contentType(name), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      return res.end(head ? undefined : body);
    }
    const appRoute = url.pathname === '/' || ['/overview', '/new', '/compare', '/probe', '/docs', '/proofs', '/history'].includes(url.pathname) || /^\/live\/\d+$/.test(url.pathname) || /^\/attempts\/\d+-\d+$/.test(url.pathname);
    if (appRoute || !url.pathname.includes('.')) return send(res, 200, await readFile(join(here, 'index.html'), 'utf8'), 'text/html; charset=utf-8');
    return send(res, 404, { error: 'Not found' });
  } catch (error) {
    return send(res, error.code === 'ENOENT' ? 404 : 400, { error: error.message });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  createServer(handler).listen(port, bind, () => console.log(`TryAcct dashboard: http://${bind}:${port}`));
}
