import test from 'node:test';
import assert from 'node:assert/strict';
import { display, formatBytes, formatCpu, routeFor, parseRoute, validateMicrovmWorkspace, compareLedgers, microvmEnabled, guestSampleNotice } from '../dist/logic.js';

test('null measurements render as unknown', () => assert.equal(display(null), 'unknown'));
test('formatted unknown measurements stay unknown', () => {
  assert.equal(formatBytes(null), 'unknown');
  assert.equal(formatCpu(null), 'unknown');
  assert.equal(formatBytes(1048576), '1.0 MiB');
  assert.equal(formatCpu(2500000), '2.5 ms');
});
test('URL restores the selected attempt and view', () => {
  assert.deepEqual(parseRoute(routeFor('detail', '123-456')), { view: 'detail', id: '123-456' });
  assert.deepEqual(parseRoute(routeFor('live', '123456')), { view: 'live', id: '123456' });
  assert.deepEqual(parseRoute('#/probe'), { view: 'probe', id: null });
});
test('microVM requires a named workspace before submit', () => {
  assert.throws(() => validateMicrovmWorkspace('microvm', ''), /named workspace/);
  assert.doesNotThrow(() => validateMicrovmWorkspace('microvm', 'presenter-vm'));
  assert.doesNotThrow(() => validateMicrovmWorkspace('process', ''));
});
test('compare refuses mixed methods', () => assert.deepEqual(compareLedgers({backend:'process',measurementMethod:'cgroup-v2'}, {backend:'process',measurementMethod:'proc-rusage'}), {refusal:'Different measurement methods'}));
test('microVM control follows probe', () => { assert.equal(microvmEnabled({microvmAvailable:false}),false); assert.equal(microvmEnabled({microvmAvailable:true}),true); });
test('guest traces explain unavailable periodic samples', () => {
  assert.match(guestSampleNotice('microvm', [{type:'event',event:'exec'}]), /Periodic guest samples are unavailable/);
  assert.equal(guestSampleNotice('process', []), '');
  assert.equal(guestSampleNotice('microvm', [{type:'sample'}]), '');
});
