import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { trendPoints, sitePoints, rank } from '../scripts/score.mjs';
import { mondayOf, weekLabel } from '../scripts/week.mjs';
import { scoreMonth } from '../scripts/months.mjs';

test('주차 계산', () => {
  assert.equal(mondayOf(new Date('2026-12-14T00:30:00+09:00')), '2026-12-14');
  assert.equal(mondayOf(new Date('2026-12-20T23:00:00+09:00')), '2026-12-14');
  assert.equal(weekLabel('2026-12-14'), '2026년 12월 3주차');
  assert.equal(weekLabel('2026-11-30'), '2026년 12월 1주차');
});

test('점수와 순위', () => {
  assert.equal(trendPoints({ recent: 10, before: 10, hits: 500 }).pts, 0.5);
  assert.equal(trendPoints({ recent: 20, before: 10, hits: 500 }).pts, 1);
  assert.equal(trendPoints({ recent: 4, before: 10, hits: 500 }).pts, 0);
  assert.equal(trendPoints({ recent: 9, before: 1, hits: 30 }).few, true);
  const rows = rank([
    { id: 'a', name: '가', recent: 20, before: 20, hits: 800 },
    { id: 'b', name: '나', recent: 80, before: 80, hits: 3000 },
    { id: 'c', name: '다', recent: null, before: null, hits: 0 },
  ]);
  assert.deepEqual(rows.map((r) => r.id), ['b', 'a', 'c']);
  assert.equal(rows[0].total, 95.7);
  assert.equal(rows[2].total, 70);
  assert.ok(rows.every((r) => r.total >= 70 && r.total <= 100));
  assert.equal(sitePoints(10000), 1);
  assert.equal(sitePoints(1000000), 0);
  assert.equal(sitePoints(null), 0);
  const withSite = rank([
    { id: 'a', name: '가', recent: 50, before: 50, hits: 800, site: 500000 },
    { id: 'b', name: '나', recent: 50, before: 50, hits: 800, site: 20000 },
  ]);
  assert.deepEqual(withSite.map((r) => r.id), ['b', 'a']);
  const withNaver = rank([
    { id: 'a', name: '가', recent: 60, before: 60, hits: 800, naver: { recent: 20, before: 20 } },
    { id: 'b', name: '나', recent: 50, before: 50, hits: 800, naver: { recent: 90, before: 90 } },
  ]);
  assert.deepEqual(withNaver.map((r) => r.id), ['b', 'a']);
  assert.equal(withNaver[0].index, 100);
  assert.equal(withNaver[1].nIndex, 22.2);
});

test('달별 점수: 가감점과 70~100점 범위', () => {
  const m = { key: '2027-01', weeks: [
    { week: '2027-01-04', rows: [{ id: 'a', name: '가', total: 97 }, { id: 'b', name: '나', total: 71 }] },
    { week: '2027-01-11', rows: [{ id: 'a', name: '가', total: 99 }, { id: 'b', name: '나', total: 70.5 }] },
  ] };
  const on = scoreMonth(m, { points: { a: 5, b: -3 }, skip: [] });
  assert.equal(on.adj, true);
  assert.deepEqual(on.rows.map((r) => [r.id, r.total]), [['a', 100], ['b', 70]]);
  const off = scoreMonth(m, { points: { a: 5, b: -3 }, skip: ['2027-01'] });
  assert.equal(off.adj, false);
  assert.deepEqual(off.rows.map((r) => [r.id, r.total]), [['a', 98], ['b', 70.8]]);
  assert.deepEqual(off.weeks, ['2027-01-04', '2027-01-11']);
});

test('빌드 결과의 내부 링크가 끊기지 않는다', () => {
  execFileSync('node', ['scripts/build.mjs', '--base-path', '/p'], { stdio: 'pipe' });
  const seen = new Set();
  const visit = (path) => {
    if (seen.has(path)) return;
    seen.add(path);
    const file = '_site' + path + (path.endsWith('/') ? 'index.html' : '');
    assert.ok(existsSync(file), '없는 파일: ' + file);
    if (!file.endsWith('.html')) return;
    for (const m of readFileSync(file, 'utf8').matchAll(/(?:href|src)="\/p(\/[^"]*)"/g)) {
      const [to, hash] = m[1].split('#');
      visit(to);
      if (hash) assert.ok(readFileSync('_site' + to + (to.endsWith('/') ? 'index.html' : ''), 'utf8').includes(`id="${hash}"`), '없는 위치: ' + m[1]);
    }
  };
  visit('/');
  assert.ok(seen.size >= 5);
});
