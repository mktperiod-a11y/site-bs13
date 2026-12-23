// 끝난 달의 지난 순위를 data/months/ 에 고정한다. 이미 고정한 달은 건드리지 않는다.
// 매주 집계 뒤에 돈다.  사용: node scripts/freeze.mjs
// 고정한 달을 다시 계산하려면 그 달 파일을 지우고 다시 돌린다.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { loadWeeks, groupMonths, scoreMonth } from './months.mjs';

const root = new URL('..', import.meta.url);
const monthly = JSON.parse(await readFile(new URL('data/monthly.json', root), 'utf8'));
const done = groupMonths(await loadWeeks(root)).slice(0, -1);
await mkdir(new URL('data/months/', root), { recursive: true });
const made = [];
for (const m of done) {
  const file = new URL(`data/months/${m.key}.json`, root);
  if (existsSync(file)) continue;
  await writeFile(file, JSON.stringify(scoreMonth(m, monthly), null, 1) + '\n');
  made.push(m.key);
}
console.log(made.length ? `고정: ${made.join(', ')}` : '새로 고정할 달 없음');
