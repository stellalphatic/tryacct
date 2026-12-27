import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

test('a finished live run resolves to its archived ledger and trace', async t => {
  const state = await mkdtemp(join(tmpdir(), 'tryacct-dashboard-'));
  const port = 20000 + Math.floor(Math.random() * 30000);
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['dist/server.js'], {
    cwd: join(import.meta.dirname, '..'),
    env: { ...process.env, XDG_STATE_HOME: state, TRYACCT_PORT: String(port), TRYACCT_MICROVM_CONFIG: '' },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  let serverError = '';
  child.stderr.on('data', chunk => { serverError += chunk; });
  try {
    let ready = false;
    for (let i = 0; i < 50; i++) {
      try { ready = (await fetch(`${base}/api/probe`)).ok; } catch {}
      if (ready) break;
      await pause(100);
    }
    if (!ready && /listen (EPERM|EACCES)/.test(serverError)) { t.skip('local TCP bind is restricted'); return; }
    assert.ok(ready, `dashboard server should start: ${serverError}`);
    const probe = await (await fetch(`${base}/api/probe`)).json();
    assert.equal(probe.microvmAvailable, false);
    assert.equal(typeof probe.probeDurationMs, 'number');
    const missingWorkspace = await fetch(`${base}/api/run`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ backend: 'microvm', argv: ['/bin/true'] })
    });
    assert.equal(missingWorkspace.status, 400);
    assert.match((await missingWorkspace.json()).error, /named workspace/);
    const marker = join(state, 'must-not-run-on-host');
    const unavailableGuest = await fetch(`${base}/api/run`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ backend: 'microvm', workspace: 'named-workspace', argv: ['/bin/sh', '-c', `touch ${marker}`] })
    });
    assert.equal(unavailableGuest.status, 400);
    assert.match((await unavailableGuest.json()).error, /unavailable/);
    await assert.rejects(access(marker), /ENOENT/);
    const created = await fetch(`${base}/api/run`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ backend: 'process', argv: ['/bin/sleep', '1'] })
    });
    assert.equal(created.status, 202);
    const { id } = await created.json();
    let run;
    let liveSamples = false;
    for (let i = 0; i < 50; i++) {
      run = await (await fetch(`${base}/api/runs/${id}`)).json();
      const trace = await (await fetch(`${base}/api/runs/${id}/trace`)).text();
      liveSamples ||= trace.includes('"type":"sample"');
      if (run.status !== 'running') break;
      await pause(100);
    }
    assert.equal(run.status, 'finished');
    assert.equal(run.exitCode, 0);
    assert.match(run.attemptId, /^\d+-\d+$/);
    assert.ok(liveSamples, 'live trace should contain a measured sample');
    const ledger = await (await fetch(`${base}/api/attempts/${run.attemptId}/ledger`)).json();
    const trace = await (await fetch(`${base}/api/attempts/${run.attemptId}/trace`)).text();
    assert.equal(ledger.attemptId, run.attemptId);
    assert.match(trace, /"type":"sample"/);
    assert.equal(JSON.parse(await readFile(join(state, 'tryacct', 'attempts', run.attemptId, 'ledger.json'), 'utf8')).attemptId, run.attemptId);
  } finally {
    child.kill();
    await rm(state, { recursive: true, force: true });
  }
});
