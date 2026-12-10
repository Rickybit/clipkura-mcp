import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateDecisionStaleness, formatDecisionStaleNotes, hasStaleness } from './staleness.js';

const now = new Date('2026-06-01T00:00:00.000Z');
const evidence = (updatedAt: string) => [{ id: 7, title: 'Evidence', updatedAt }];

test('a recent decision with older evidence is not flagged', () => {
  const s = evaluateDecisionStaleness({
    decisionUpdatedAt: '2026-05-01T00:00:00.000Z',
    evidence: evidence('2026-04-01T00:00:00.000Z'),
    staleDays: 90,
    now,
  });
  assert.equal(s.ageDays, 31);
  assert.equal(hasStaleness(s), false);
  assert.deepEqual(formatDecisionStaleNotes(s), []);
});

test('a decision past the threshold is flagged by age', () => {
  const s = evaluateDecisionStaleness({ decisionUpdatedAt: '2026-01-01T00:00:00.000Z', evidence: [], staleDays: 90, now });
  assert.equal(s.staleByAge, true);
  assert.deepEqual(formatDecisionStaleNotes(s), ['- ⚠ 151日間見直されていません']);
});

test('evidence updated after the decision is flagged', () => {
  const s = evaluateDecisionStaleness({
    decisionUpdatedAt: '2026-05-01T00:00:00.000Z',
    evidence: evidence('2026-05-20T00:00:00.000Z'),
    staleDays: 90,
    now,
  });
  assert.equal(s.staleByAge, false);
  assert.deepEqual(formatDecisionStaleNotes(s), ['- ⚠ 根拠が決定後に更新されています: #7 Evidence']);
});

test('updating the decision after its evidence clears the evidence warning', () => {
  const s = evaluateDecisionStaleness({
    decisionUpdatedAt: '2026-05-25T00:00:00.000Z',
    evidence: evidence('2026-05-20T00:00:00.000Z'),
    staleDays: 90,
    now,
  });
  assert.equal(hasStaleness(s), false);
});

test('a threshold of 0 turns the age check off', () => {
  const s = evaluateDecisionStaleness({ decisionUpdatedAt: '2020-01-01T00:00:00.000Z', evidence: [], staleDays: 0, now });
  assert.equal(s.staleByAge, false);
  assert.equal(hasStaleness(s), false);
});
