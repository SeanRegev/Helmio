// @ts-check
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { KINDS, planError, checksFor, chance, verdictOf, addSpent, overBudget } = require('../../packages/core/src/research/rules');

test('the plan: circles, unknown jobs and bad levels are refused', () => {
  const job = (id, after = [], x = {}) => ({ id, kind: 'find', goal: 'g', level: 2, why: 'w', after, ...x });
  assert.equal(planError({ jobs: [job('a'), job('b', ['a'])], rules: [] }), '');
  assert.match(planError({ jobs: [job('a', ['b']), job('b', ['a'])], rules: [] }), /circle/);
  assert.match(planError({ jobs: [job('a', ['a'])], rules: [] }), /circle/);
  assert.match(planError({ jobs: [job('a', ['x'])], rules: [] }), /unknown job x/);
  assert.match(planError({ jobs: [job('a', [], { level: 6 })], rules: [] }), /level/);
  assert.match(planError({ jobs: [job('a', [], { level: 2.5 })], rules: [] }), /level/);
  assert.match(planError({ jobs: [job('a', [], { kind: 'cook' })], rules: [] }), /kind/);
  assert.match(planError({ jobs: [job('a'), job('a')], rules: [] }), /twice/);
  assert.match(planError({ jobs: [], rules: [] }), /no jobs/);
});

test('the plan: every kind is allowed, malformed input returns a reason and never throws', () => {
  for (const kind of KINDS) {
    assert.equal(planError({ jobs: [{ id: 'a', kind, goal: 'g', level: 1, why: 'w', after: [] }], rules: [] }), '', kind);
  }
  assert.deepEqual([...KINDS], ['find', 'read', 'trust', 'theory', 'gaps', 'directions']);
  for (const bad of [null, undefined, 7, 'x', {}, { jobs: 'a' }, { jobs: [null] }, { jobs: [7] }, { jobs: [{ id: 'a', kind: 'find', level: 1, after: 'b' }] }, { jobs: [{ kind: 'find', level: 1 }] }]) {
    const reason = planError(/** @type {any} */ (bad));
    assert.equal(typeof reason, 'string');
    assert.notEqual(reason, '', JSON.stringify(bad));
  }
});

test('who checks', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(checksFor), [
    { agent: false, user: false }, { agent: false, user: false }, { agent: true, user: false }, { agent: true, user: false }, { agent: true, user: true }]);
});

test('the chance starts at the guess and learns', () => {
  assert.equal(chance(80, 0, 0), 80);
  assert.equal(chance(80, 10, 10), 90); // (0.8 × 10 + 10) ÷ 20
  assert.equal(chance(80, 0, 10), 40);
});

test('a job passes with at least one finding kept and at most a third rejected', () => {
  const f = (...s) => s.map((status) => ({ status }));
  assert.equal(verdictOf(f('checked', 'disputed', 'rejected')), 'pass');
  assert.equal(verdictOf(f('checked', 'rejected')), 'fail');
  assert.equal(verdictOf(f('rejected')), 'fail');
  assert.equal(verdictOf([]), 'fail');
});

test('the budget: a weekly reset is not negative use; without a weekly limit 40 jobs', () => {
  assert.deepEqual(addSpent(30, 34), { last: 34, add: 4 });
  assert.deepEqual(addSpent(90, 2), { last: 2, add: 0 });
  const p = (spent) => ({ budget: 20, spent });
  assert.equal(overBudget(p({ claude: 19, codex: 0, jobs: 99 }), { claude: true, codex: true }), '');
  assert.match(overBudget(p({ claude: 20, codex: 0, jobs: 1 }), { claude: true, codex: true }), /Claude/);
  assert.match(overBudget(p({ claude: 0, codex: 0, jobs: 40 }), { claude: true, codex: false }), /40 jobs/);
});

test('the budget: Codex counts against its own points too', () => {
  assert.match(overBudget({ budget: 10, spent: { claude: 0, codex: 10, jobs: 1 } }, { claude: true, codex: true }), /Codex/);
  assert.equal(overBudget({ budget: 10, spent: { claude: 0, codex: 10, jobs: 1 } }, { claude: true, codex: false }), '');
});
