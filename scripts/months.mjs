// 지난 순위(달별 정리) 계산.
// 끝난 달은 scripts/freeze.mjs 가 data/months/YYYY-MM.json 에 한 번 적어 두고, 그 뒤로는 다시 계산하지 않는다.
// 그래서 data/monthly.json 의 값을 바꾸면 아직 정리하지 않은 달부터 적용된다.
import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { rank } from './score.mjs';
import { weekParts } from './week.mjs';

export const monthKey = (year, month) => `${year}-${String(month).padStart(2, '0')}`;

// 주간 기록을 오래된 순으로 읽는다.
export async function loadWeeks(root) {
  const files = (await readdir(new URL('data/weeks/', root))).filter((f) => f.endsWith('.json')).sort();
  const weeks = [];
  for (const f of files) {
    const w = JSON.parse(await readFile(new URL('data/weeks/' + f, root), 'utf8'));
    weeks.push({ week: w.week, ...weekParts(w.week), rows: rank(w.entries) });
  }
  return weeks;
}

// 주를 달로 묶는다. 마지막 묶음이 지금 집계 중인 달이다.
export function groupMonths(weeks) {
  const months = [];
  for (const w of weeks) {
    const key = monthKey(w.year, w.month);
    let m = months.at(-1);
    if (!m || m.key !== key) months.push(m = { key, year: w.year, month: w.month, weeks: [] });
    m.weeks.push(w);
  }
  return months;
}

// 한 달의 점수: 그 달 주간 점수의 평균에 가감점을 더하고 70~100점 안으로 맞춘다.
export function scoreMonth(m, monthly) {
  const adj = !(monthly.skip || []).includes(m.key);
  const by = new Map();
  for (const w of m.weeks) for (const r of w.rows) (by.get(r.id) || by.set(r.id, { id: r.id, name: r.name, s: [] }).get(r.id)).s.push(r.total);
  const rows = [...by.values()].map((v) => {
    const t = v.s.reduce((a, x) => a + x, 0) / v.s.length + (adj ? (monthly.points || {})[v.id] || 0 : 0);
    return { id: v.id, name: v.name, total: Math.round(Math.min(100, Math.max(70, t)) * 10) / 10 };
  }).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'ko'));
  return { month: m.key, adj, weeks: m.weeks.map((w) => w.week), rows };
}

// 고정해 둔 달이 있으면 그것을, 없으면 지금 값으로 계산한 결과를 돌려준다.
export async function monthResult(root, m, monthly) {
  const file = new URL(`data/months/${m.key}.json`, root);
  if (existsSync(file)) return { ...JSON.parse(await readFile(file, 'utf8')), frozen: true };
  return { ...scoreMonth(m, monthly), frozen: false };
}
