import test from 'node:test';
import assert from 'node:assert/strict';
import { display, compareLedgers, microvmEnabled } from '../dist/logic.js';

test('null measurements render as unknown', () => assert.equal(display(null), 'unknown'));
test('compare refuses mixed methods', () => assert.deepEqual(compareLedgers({backend:'process',measurementMethod:'cgroup-v2'}, {backend:'process',measurementMethod:'proc-rusage'}), {refusal:'Different measurement methods'}));
test('microVM control follows probe', () => { assert.equal(microvmEnabled({microvmAvailable:false}),false); assert.equal(microvmEnabled({microvmAvailable:true}),true); });
