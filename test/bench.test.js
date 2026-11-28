// The README states what the redactor misses and what it harms. These lists
// are the cases marked in bench/cases.js: the test fails when one of them
// changes side, so that the README is corrected the same day.

import test from 'node:test';
import assert from 'node:assert/strict';
import { measureCases } from '../bench/run.js';

test('the planted secrets that leak are exactly the ones marked as known', () => {
	const { planted, leaked } = measureCases();
	assert.deepEqual(leaked.filter((c) => !c.miss).map((c) => c.text), [], 'a new leak');
	assert.equal(leaked.length, 16);
	assert.equal(planted, 151);
});

test('the ordinary lines that are changed are exactly the ones marked as known', () => {
	const { ordinary, changed } = measureCases();
	assert.deepEqual(changed.filter((c) => !c.harmed).map((c) => c.text), [], 'a new over-redaction');
	assert.equal(changed.length, 1);
	assert.equal(ordinary, 102);
});
