import test from 'node:test';
import assert from 'node:assert/strict';
import { display, compareLedgers, microvmEnabled, guestSampleNotice, formatBytes, formatCpu, formatDelta, formatMs, parseRoute, routePath, mibToBytes, slug, commandText, median, recordedDelta } from '../dist/logic.js';
import { verdict, claims, timeline } from '../dist/story.js';

test('null measurements render as unknown', () => assert.equal(display(null), 'unknown'));
test('compare refuses mixed methods', () => assert.deepEqual(compareLedgers({backend:'process',measurementMethod:'cgroup-v2'}, {backend:'process',measurementMethod:'proc-rusage'}), {refusal:'Different measurement methods'}));
test('microVM control follows probe', () => { assert.equal(microvmEnabled({microvmAvailable:false}),false); assert.equal(microvmEnabled({microvmAvailable:true}),true); });
test('guest traces explain unavailable periodic samples', () => {
  assert.match(guestSampleNotice('microvm', [{type:'event',event:'exec'}]), /Periodic guest samples are unavailable/);
  assert.equal(guestSampleNotice('process', []), '');
  assert.equal(guestSampleNotice('microvm', [{type:'sample'}]), '');
});
test('byte and cpu formatters keep unknown values unknown', () => {
  assert.equal(formatBytes(null), 'unknown');
  assert.equal(formatCpu(null), 'unknown');
  assert.equal(formatBytes(2048), '2.0 KiB');
  assert.equal(formatCpu(2500000), '2.50 ms');
});
test('routes restore overview, detail, and live views', () => {
  assert.deepEqual(parseRoute('/'), { view: 'overview' });
  assert.deepEqual(parseRoute('/attempts/1798-12'), { view: 'detail', id: '1798-12' });
  assert.deepEqual(parseRoute('/live/1798'), { view: 'live', id: '1798' });
  assert.equal(routePath('detail', '1798-12'), '/attempts/1798-12');
  assert.equal(routePath('docs'), '/docs');
  assert.deepEqual(parseRoute('/proofs'), { view: 'proofs' });
  assert.deepEqual(parseRoute('/history'), { view: 'history' });
  assert.deepEqual(parseRoute('/attempts/missing'), { view: 'missing' });
});
test('memory form converts MiB to bytes', () => {
  assert.equal(mibToBytes('128'), 134217728);
  assert.equal(mibToBytes(''), null);
});
test('history helpers keep missing commands and metrics unknown', () => {
  assert.equal(commandText(undefined), 'unknown');
  assert.equal(commandText(['/bin/sleep', '2']), '/bin/sleep 2');
  assert.equal(median([null, 10, 30, 20]), 20);
  assert.equal(median([null]), null);
  assert.equal(recordedDelta(null, 4), null);
  assert.equal(recordedDelta(1, 4), 3);
});
test('leftover verdict says the exit code hid a child', () => {
  const story = verdict({ status: 'leftovers', leftoverCount: 1 });
  assert.match(story.title, /leftover process/);
  assert.match(story.body, /1 child process/);
  assert.equal(claims({ measurementMethod: 'proc-rusage', enforcement: 'none', anonMemoryBytes: null }).some(item => !item.allowed && /No resource limit/.test(item.text)), true);
  assert.deepEqual(timeline([{ type: 'event', event: 'leftover-reap', timeMs: 5 }]).map(step => step.label), ['Leftover child reaped']);
});
test('signed deltas keep unknown values unknown', () => {
  assert.equal(formatDelta(null, formatMs), 'unknown');
  assert.match(formatDelta(1200, formatMs), /^\+1,?200 ms$/);
  assert.equal(formatDelta(-2048, formatBytes), '-2.0 KiB');
  assert.equal(slug('How a process run works'), 'how-a-process-run-works');
});
