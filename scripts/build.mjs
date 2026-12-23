// data/ 의 주간 기록으로 _site/ 를 만든다.  사용: node scripts/build.mjs [--base-path /site-13]
import { readFile, writeFile, mkdir, readdir, rm, copyFile, cp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { rank } from './score.mjs';
import { weekLabel, weekParts } from './week.mjs';

const root = new URL('..', import.meta.url);
const arg = process.argv.indexOf('--base-path');
const BASE = arg > 0 ? process.argv[arg + 1].replace(/\/$/, '') : '';
const read = async (p) => JSON.parse(await readFile(new URL(p, root), 'utf8'));
const site = await read('data/site.json');
const vendors = await read('data/vendors.json');
const home = Object.fromEntries(vendors.map((v) => [v.id, v.home]));
const SITE = site.url.replace(/\/$/, '');

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dot = (iso) => iso.replaceAll('-', '.');
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);

// 주간 기록을 오래된 순으로 읽고, 앞 주와 견줘 변동을 붙인다.
const files = (await readdir(new URL('data/weeks/', root))).filter((f) => f.endsWith('.json')).sort();
const weeks = [];
for (const f of files) {
  const w = await read('data/weeks/' + f);
  const rows = rank(w.entries);
  const prev = weeks.length ? weeks[weeks.length - 1] : null;
  for (const r of rows) {
    const before = prev && prev.rows.find((p) => p.id === r.id);
    r.move = !prev ? null : before ? before.rank - r.rank : 'new';
  }
  weeks.push({ week: w.week, label: weekLabel(w.week), ...weekParts(w.week), rows, first: !prev, backfilled: !!w.backfilled });
}
if (!weeks.length) throw new Error('주간 기록이 없습니다. npm run collect 를 먼저 돌리세요.');
const latest = weeks[weeks.length - 1];

// ---- 지난 순위: 달마다 주간 점수의 평균으로 매긴다. 끝난 달만 싣는다. ----
const pad = (n) => String(n).padStart(2, '0');
const monthly = await read('data/monthly.json');
const monthsAll = [];
for (const w of weeks) {
  const key = `${w.year}-${pad(w.month)}`;
  let m = monthsAll.at(-1);
  if (!m || m.key !== key) monthsAll.push(m = { key, year: w.year, month: w.month, weeks: [] });
  m.weeks.push(w);
}
const doneMonths = monthsAll.filter((m) => m.key !== `${latest.year}-${pad(latest.month)}`);
for (const [i, m] of doneMonths.entries()) {
  m.adj = !monthly.skip.includes(m.key);
  const by = new Map();
  for (const w of m.weeks) for (const r of w.rows) (by.get(r.id) || by.set(r.id, { id: r.id, name: r.name, s: [] }).get(r.id)).s.push(r.total);
  m.rows = [...by.values()].map((v) => ({ id: v.id, name: v.name,
    total: Math.round((v.s.reduce((a, x) => a + x, 0) / v.s.length + (m.adj ? monthly.points[v.id] || 0 : 0)) * 10) / 10 }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'ko'));
  const prev = doneMonths[i - 1];
  m.rows.forEach((r, k) => { r.rank = k + 1; const b = prev && prev.rows.find((x) => x.id === r.id); r.move = !prev ? null : b ? b.rank - r.rank : 'new'; });
  m.label = `${m.year}년 ${m.month}월`;
  m.path = `/month/${m.key}/`;
}
const recentMonths = doneMonths.slice().reverse();

const icon = (id, size) => (existsSync(new URL(`src/icon/${id}.png`, root))
  ? `<img class="ic" src="${BASE}/icon/${id}.png" alt="" width="${size}" height="${size}" loading="lazy">` : `<span class="ic none"></span>`);

function moveCell(m) {
  if (m === null || m === 0) return '<span class="dim">-</span>';
  if (m === 'new') return '<span class="new">신규</span>';
  return m > 0 ? `<span class="up">▲${m}</span>` : `<span class="down">▼${-m}</span>`;
}

// 검색 관심도는 화면에서 70~100 범위로 보여 준다(점수와 같은 눈금).
const idx = (v) => (70 + v * 0.3).toFixed(1);
function changeCell(r) {
  if (r.index == null) return '확인 안 됨';
  if (r.few) return '<span class="dim">자료 적음</span>';
  if (r.change === 0) return '<span class="dim">0%</span>';
  return r.change > 0 ? `<span class="up">+${r.change}%</span>` : `<span class="down">${r.change}%</span>`;
}

// 접속 규모 순위(Tranco)를 읽기 쉽게: 9,205위 / 2.2만 위 / 100만 위 밖
function siteCell(r) {
  if (r.site === undefined) return '<span class="dim">-</span>';
  if (!r.site) return '<span class="dim">100만 위 밖</span>';
  return r.site < 10000 ? `${r.site.toLocaleString('en-US')}위` : `${(r.site / 10000).toFixed(1)}만 위`;
}

// 12주 흐름을 보여 주는 작은 막대 그림. 숫자는 업체 쪽에 표로 있다.
function spark(r) {
  if (!r.bars.length) return '';
  const max = Math.max(...r.bars, 1);
  const rects = r.bars.map((v, i) => {
    const h = Math.max(1, Math.round((v / max) * 18));
    return `<rect x="${i * 5}" y="${20 - h}" width="4" height="${h}"/>`;
  }).join('');
  return `<svg class="spark" width="60" height="20" viewBox="0 0 60 20" role="img" aria-label="${esc(r.name)} 12주 흐름">${rects}</svg>`;
}

function table(w) {
  const body = w.rows.map((r) => `<tr${r.rank <= 3 ? ' class="top"' : ''}><td class="c-rk"><span class="rk">${r.rank}</span></td>` +
    `<td class="name"><a href="${BASE}/w/${r.id}/">${icon(r.id, 28)}${esc(r.name)}</a></td>` +
    `<td class="score">${r.total.toFixed(1)}</td><td class="num mid">${r.index == null ? '-' : idx(r.index)}${r.stale ? '*' : ''}</td>` +
    `<td class="num mid">${siteCell(r)}</td><td class="num c-ch"><span class="lb">4주 전 대비 </span>${changeCell(r)}</td><td class="wide">${spark(r)}</td>` +
    `<td class="c-out"><a class="out" href="${esc(home[r.id])}" rel="nofollow noopener" aria-label="${esc(r.name)} 홈페이지 바로가기">바로가기</a></td></tr>`).join('\n');
  return `<table class="rank">
<caption class="vh">${w.label} 웹하드 순위</caption>
<tr><th scope="col">순위</th><th scope="col">웹하드</th><th scope="col">점수</th><th scope="col" class="mid">검색 관심도</th><th scope="col" class="mid">접속 규모</th><th scope="col">4주 전 대비</th><th scope="col" class="wide">12주 흐름</th><th scope="col"><span class="vh">홈페이지</span></th></tr>
${body}
</table>${w.rows.some((r) => r.stale) ? '\n<p class="note">* 이번 주에 새 값을 받지 못해 지난 주 값을 썼습니다.</p>' : ''}`;
}

// 이번 주에 눈에 띄는 곳 세 줄
function highlights(w) {
  const moving = w.rows.filter((r) => !r.few && r.change != null);
  const up = moving.slice().sort((a, b) => b.change - a.change)[0];
  const down = moving.slice().sort((a, b) => a.change - b.change)[0];
  const most = w.rows.slice().sort((a, b) => (b.index || 0) - (a.index || 0))[0];
  const row = (label, r) => `<div><span class="k">${label}</span><a href="${BASE}/w/${r.id}/">${esc(r.name)}</a></div>`;
  const lines = [row('가장 많이 찾은 곳', most)];
  if (up && up.change > 0) lines.push(row('가장 많이 늘어난 곳', up));
  if (down && down.change < 0) lines.push(row('가장 많이 줄어든 곳', down));
  return `<div class="kv"><b class="t">이번 주 한눈에</b>${lines.join('')}</div>`;
}

// 업체 쪽에 넣는 12주 막대 그림
function chart(r, weekDate, S = 40, H = 120, cls = 'chart') {
  const max = Math.max(...r.bars, 1);
  const top = Math.ceil(max / 10) * 10;
  const W = 12 * S, bw = Math.round(S * 0.6), off = Math.round((S - bw) / 2);
  const label = (k) => { const d = addDays(weekDate, -7 * (11 - k) - 1); return `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`; };
  const bars = r.bars.map((v, i) => {
    const h = Math.max(1, Math.round((v / top) * H));
    return `<g><title>${label(i)}까지 한 주: ${v.toFixed(1)}</title><rect class="hit" x="${40 + i * S}" y="10" width="${S}" height="${H}"/>` +
      `<rect class="bar" x="${40 + off + i * S}" y="${10 + H - h}" width="${bw}" height="${h}"/></g>`;
  }).join('');
  const ticks = [0, 3, 6, 9, 11].map((i) => `<text x="${40 + S / 2 + i * S}" y="${H + 26}" text-anchor="middle">${label(i)}</text>`).join('');
  return `<svg class="${cls}" viewBox="0 0 ${W + 50} ${H + 34}" role="img" aria-label="${esc(r.name)} 최근 12주 검색 관심도">
<line class="grid" x1="40" y1="10" x2="${W + 40}" y2="10"/><line class="grid" x1="40" y1="${10 + H / 2}" x2="${W + 40}" y2="${10 + H / 2}"/>
<text x="34" y="14" text-anchor="end">${top}</text><text x="34" y="${14 + H / 2}" text-anchor="end">${top / 2}</text><text x="34" y="${14 + H}" text-anchor="end">0</text>
${bars}
<line class="axis" x1="40" y1="${10 + H}" x2="${W + 40}" y2="${10 + H}"/>
${ticks}
</svg>`;
}

const ld = (o) => `\n<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...o })}</script>`;
const SECTION = { month: ['지난 순위', '/week/'], year: ['지난 순위', '/week/'] };
function page({ path, title, desc, body, extra }) {
  const url = SITE + path;
  // 현재 위치(홈 > 묶음 > 이 페이지)를 검색엔진에 알린다.
  const h1 = (body.match(/<h1>([\s\S]*?)<\/h1>/) || [, ''])[1].replace(/<[^>]+>/g, '').trim();
  const seg = path.split('/').filter(Boolean);
  const trail = [[site.name, '/']];
  if (seg.length > 1 && SECTION[seg[0]]) trail.push(SECTION[seg[0]]);
  if (seg.length && h1 && path !== '/404.html') trail.push([h1, path]);
  const crumbs = trail.length > 1 ? ld({ '@type': 'BreadcrumbList', itemListElement: trail.map(([name, to], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + to })) }) : '';
  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#ffffff">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="robots" content="index, follow, max-image-preview:large">${path === '/' && site.naverVerify ? `\n<meta name="naver-site-verification" content="${esc(site.naverVerify)}">` : ''}
<link rel="canonical" href="${url}">
<link rel="alternate" type="application/rss+xml" title="${esc(site.name)}" href="${SITE}/rss.xml">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(site.name)}">
<meta property="og:locale" content="ko_KR">
<meta property="og:url" content="${url}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${SITE}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/svg+xml" href="${BASE}/favicon.svg">
<link rel="stylesheet" href="${BASE}/style.css">${extra || ''}${crumbs}
</head>
<body>
<div id="wrap">
<header id="top"><img class="mark" src="${BASE}/favicon.svg" alt="" width="30" height="30"><b><a href="${BASE}/">${esc(site.name)}</a></b><span>${esc(site.slogan)}</span></header>
<nav id="menu" aria-label="주 메뉴">${[['/', '이번 주 순위'], ['/week/', '지난 순위'], ['/about/', '순위 매기는 법']].map(([to, label]) => `<a href="${BASE}${to}"${(to === '/' ? path === '/' || path.startsWith('/w/') : to === '/week/' ? /^\/(week|month|year)\//.test(path) : path.startsWith(to)) ? ' class="on"' : ''}>${label}</a>`).join('')}</nav>
<main>
${body}
</main>
<footer id="foot"><div class="f1"><b>${esc(site.name)}</b><nav aria-label="사이트 안내"><a href="${BASE}/about/">순위 매기는 법</a><a href="${BASE}/terms/">이용약관</a></nav></div>
<p>매주 월요일 갱신</p>
<p>자료: 구글 트렌드 · 네이버 데이터랩 · Tranco</p>${site.operator ? `\n<p>운영: ${esc(site.operator)}</p>` : ''}${site.contact ? `\n<p>정정·삭제 요청: ${esc(site.contact)}</p>` : ''}
<p class="cr">ⓒ ${esc(site.name)} · 무단 전재 및 재배포 금지</p></footer>
</div>
</body>
</html>
`;
}

const notes = (w) => `<p class="note2">검색 관심도, 최근 추세, 접속 규모를 합쳐 70~100점으로 매깁니다. <a href="${BASE}/about/">자세히 보기</a></p>`;

const out = new URL('_site/', root);
await rm(out, { recursive: true, force: true });
const pages = [];
const TERMS_DATE = '2026-12-23';   // 이용약관 시행일. 약관을 고치면 함께 바꾼다.
async function emit(path, html) {
  const dir = new URL('.' + path, out);
  await mkdir(dir, { recursive: true });
  await writeFile(new URL('index.html', dir), html);
  pages.push(path);
}

const top3 = latest.rows.slice(0, 3).map((r) => r.name).join(', ');
await emit('/', page({
  path: '/',
  title: `웹하드 순위 ${latest.label} | ${site.name}`,
  desc: `${latest.label} 웹하드 순위. 검색 관심도와 접속 규모 같은 공개 자료로 ${latest.rows.length}곳을 매주 월요일 다시 매깁니다. 이번 주 1~3위는 ${top3}.`,
  extra: ld({ '@type': 'WebSite', name: site.name, alternateName: '100suh', url: SITE + '/', inLanguage: 'ko', description: site.slogan }) +
    ld({ '@type': 'ItemList', name: `${latest.label} 웹하드 순위`, numberOfItems: latest.rows.length,
      itemListElement: latest.rows.map((r) => ({ '@type': 'ListItem', position: r.rank, name: r.name, url: `${SITE}/w/${r.id}/` })) }),
  body: `<h1>${latest.label} 웹하드 순위</h1>
<p class="stamp">${dot(latest.week)} 집계 · 다음 갱신 ${dot(addDays(latest.week, 7)).slice(5)}</p>
${highlights(latest)}
${table(latest)}
${notes(latest)}
<h2>지난 순위</h2>
${recentMonths.length ? `<div class="kv"><b class="t">달별 정리${recentMonths.slice(0, 5).some((m) => m.adj) ? ' · 일부 달 가감점 포함' : ''} <a href="${BASE}/week/">전체 보기</a></b>
${recentMonths.slice(0, 5).map((m) => `<div><a href="${BASE}${m.path}">${m.label}</a><span class="k">${m.rows.slice(0, 3).map((r) => `<b>${r.rank}위</b> ${esc(r.name)}`).join(' · ')}</span></div>`).join('\n')}
</div>
<p class="more"><a href="${BASE}${recentMonths[0].path}">${recentMonths[0].month}월 정리</a><a href="${BASE}/year/${recentMonths[0].year}/">${recentMonths[0].year}년 정리</a></p>` : '<p class="note2">첫 달이 끝나면 달별 정리가 올라옵니다.</p>'}`,
}));

for (const r of latest.rows) {
  const v = vendors.find((x) => x.id === r.id);
  const past = recentMonths.map((m) => ({ m, row: m.rows.find((x) => x.id === r.id) })).filter((x) => x.row).slice(0, 12);
  await emit(`/w/${r.id}/`, page({
    path: `/w/${r.id}/`,
    title: `${r.name} 순위 ${r.rank}위 · ${latest.label} | ${site.name}`,
    desc: `${r.name}는 ${latest.label} 웹하드 순위 ${latest.rows.length}곳 중 ${r.rank}위입니다. 점수 ${r.total.toFixed(1)}점, 검색 관심도 ${r.index == null ? '확인 안 됨' : idx(r.index)}.`,
    body: `<div class="hero">${icon(r.id, 56)}<div><h1>${esc(r.name)}</h1>
<p class="stamp">${latest.label} · ${latest.rows.length}곳 중 ${r.rank}위</p></div>
<a class="go" href="${esc(v.home)}" rel="nofollow noopener" aria-label="${esc(r.name)} 홈페이지 바로가기">홈페이지 바로가기</a></div>
<div class="tiles">
<div class="tile on"><span>순위</span><b>${r.rank}위</b><em>지난주 대비 ${r.move === null ? '첫 집계' : r.move === 0 ? '변동 없음' : moveCell(r.move)}</em></div>
<div class="tile"><span>점수</span><b>${r.total.toFixed(1)}</b><em>70~100점</em></div>
<div class="tile"><span>검색 관심도</span><b>${r.index == null ? '-' : idx(r.index)}</b><em>${r.nIndex == null ? '가장 많이 검색된 곳이 100' : `구글 ${r.gIndex == null ? '-' : idx(r.gIndex)} · 네이버 ${idx(r.nIndex)}`}</em></div>
<div class="tile"><span>접속 규모</span><b>${siteCell(r)}</b><em>전 세계 사이트 순위</em></div>
</div>
${r.bars.length ? `<h2>검색 흐름 <small>최근 12주 · 구글</small><span class="chip">4주 전 대비 ${changeCell(r)}</span></h2>
${chart(r, latest.week, 40, 120, 'chart nar')}
${chart(r, latest.week, 80, 180, 'chart wid')}
<details class="fold"><summary>주별 값 보기</summary>
<div class="scroll"><table class="small">
<caption class="vh">${esc(r.name)} 주별 검색 관심도</caption>
<tr><th scope="row">주(끝나는 날)</th>${r.bars.map((_, i) => `<td>${dot(addDays(latest.week, -7 * (11 - i) - 1)).slice(5)}</td>`).join('')}</tr>
<tr><th scope="row">관심도</th>${r.bars.map((b) => `<td>${b.toFixed(1)}</td>`).join('')}</tr>
</table></div></details>` : ''}
${past.length ? `<h2>달별 순위 <small>최근 ${past.length}개월</small></h2>
<div class="flow">${past.slice().reverse().map(({ m, row }) => `<a href="${BASE}${m.path}"${row.rank <= 3 ? ' class="hi"' : ''} aria-label="${m.label} ${row.rank}위, ${row.total.toFixed(1)}점"><span>${m.year}.${pad(m.month)}</span><b>${row.rank}위</b><em>${row.total.toFixed(1)}</em></a>`).join('')}</div>
${past.some(({ m }) => m.adj) ? '<p class="note2">달별 순위에는 가감점이 포함된 달이 있습니다.</p>' : ''}` : ''}
<p class="src">원자료 확인 <a href="https://trends.google.com/trends/explore?date=today%203-m&amp;geo=KR&amp;q=${encodeURIComponent(r.name)}" rel="nofollow noopener">구글 트렌드</a><a href="https://datalab.naver.com/keyword/trendSearch.naver" rel="nofollow noopener">네이버 데이터랩</a><a href="https://tranco-list.eu/" rel="nofollow noopener">Tranco</a></p>
<p class="more near">${[latest.rows[r.rank - 2], latest.rows[r.rank]].filter(Boolean).map((n) => `<a href="${BASE}/w/${n.id}/">${n.rank}위 ${esc(n.name)}</a>`).join('')}<a href="${BASE}/">전체 순위</a></p>`,
  }));
}

const rankCell = (n) => (n == null ? '<td class="dim">-</td>' : `<td${n <= 3 ? ' class="hi"' : ''}>${n}</td>`);
// ---- 지난 순위 페이지: 달별 정리, 해별 정리, 모음 ----
const moveTxt = (m) => (m === null ? '<span class="dim">-</span>' : m === 'new' ? '<span class="new">새로</span>' : m === 0 ? '<span class="dim">-</span>' : m > 0 ? `<span class="up">▲${m}</span>` : `<span class="down">▼${-m}</span>`);
const byYear = new Map();
for (const m of doneMonths) (byYear.get(m.year) || byYear.set(m.year, []).get(m.year)).push(m);

// 지난 순위 쪽 이동 칩: 이번 주 순위, 앞뒤 달, 해별 정리
const chips = (list) => `<p class="more nav">${list.filter(Boolean).map(([to, label, on]) => `<a href="${BASE}${to}"${on ? ' class="on"' : ''}>${label}</a>`).join('')}</p>`;
const crumb = (list) => `<p class="crumb">${list.map(([to, label]) => `<a href="${BASE}${to}">${label}</a>`).join('<span>›</span>')}</p>`;
const pager = (prev, next) => `<nav class="pager" aria-label="앞뒤 이동">${prev ? `<a class="prev" href="${BASE}${prev[0]}"><small>‹ ${prev[2]}</small>${prev[1]}</a>` : '<span></span>'}${next ? `<a class="next" href="${BASE}${next[0]}"><small>${next[2]} ›</small>${next[1]}</a>` : '<span></span>'}</nav>`;
const yearsDesc = [...new Set(doneMonths.map((m) => m.year))].sort((a, b) => b - a);
for (const [i, m] of doneMonths.entries()) {
  const moved = m.rows.filter((r) => typeof r.move === 'number');
  const up = moved.slice().sort((a, b) => b.move - a.move)[0];
  const down = moved.slice().sort((a, b) => a.move - b.move)[0];
  const link = (v) => `<a href="${BASE}/w/${v.id}/">${esc(v.name)}</a>`;
  await emit(m.path, page({
    path: m.path,
    title: `${m.label} 웹하드 순위 정리 - ${site.name}`,
    desc: `${m.label} 웹하드 순위 정리입니다. 1위 ${m.rows[0].name}, 2위 ${m.rows[1].name}, 3위 ${m.rows[2].name}.`,
    extra: ld({ '@type': 'ItemList', name: `${m.label} 웹하드 순위`, numberOfItems: m.rows.length,
      itemListElement: m.rows.map((r) => ({ '@type': 'ListItem', position: r.rank, name: r.name, url: `${SITE}/w/${r.id}/` })) }),
    body: `${crumb([['/week/', '지난 순위'], [`/year/${m.year}/`, `${m.year}년`]])}
<h1>${m.label} 순위 정리</h1>
<p class="stamp">${m.month}월에 집계한 ${m.weeks.length}주의 점수를 합쳐 매겼습니다.${m.adj ? ' 가감점이 포함되었습니다.' : ''}</p>
<div class="kv"><b class="t">한눈에</b>
<div><span class="k">1위</span>${link(m.rows[0])}</div>
${up && up.move > 0 ? `<div><span class="k">가장 많이 오른 곳</span>${link(up)}</div>` : ''}
${down && down.move < 0 ? `<div><span class="k">가장 많이 내린 곳</span>${link(down)}</div>` : ''}
</div>
<div class="scroll"><table class="grid mon">
<caption class="vh">${m.label} 웹하드 순위</caption>
<tr><th scope="col">순위</th><th scope="col">웹하드</th><th scope="col">점수</th><th scope="col">지난달 대비</th></tr>
${m.rows.map((r) => `<tr${r.rank <= 3 ? ' class="top"' : ''}><td><span class="rk">${r.rank}</span></td><td class="name"><a href="${BASE}/w/${r.id}/">${icon(r.id, 28)}${esc(r.name)}</a></td><td class="score">${r.total.toFixed(1)}</td><td>${moveTxt(r.move)}</td></tr>`).join('\n')}
</table></div>
${pager(doneMonths[i - 1] && [doneMonths[i - 1].path, doneMonths[i - 1].label, '이전 달'], doneMonths[i + 1] && [doneMonths[i + 1].path, doneMonths[i + 1].label, '다음 달'])}`,
  }));
}

for (const [year, list] of byYear) {
  const ids = list.at(-1).rows.map((r) => r.id);
  const rowsY = ids.map((id) => {
    const name = list.at(-1).rows.find((r) => r.id === id).name;
    const ranks = list.map((m) => (m.rows.find((r) => r.id === id) || {}).rank);
    const have = ranks.filter((x) => x != null);
    return { id, name, ranks, avg: have.reduce((a, x) => a + x, 0) / have.length, firsts: have.filter((x) => x === 1).length };
  }).sort((a, b) => a.avg - b.avg || a.name.localeCompare(b.name, 'ko'));
  await emit(`/year/${year}/`, page({
    path: `/year/${year}/`,
    title: `${year}년 웹하드 순위 정리 - ${site.name}`,
    desc: `${year}년 웹하드 순위를 달별로 모았습니다. 달마다의 순위와 한 해 평균 순위를 볼 수 있습니다.`,
    body: `${crumb([['/week/', '지난 순위']])}
<h1>${year}년 순위 정리</h1>
<p class="stamp">${year}년 ${list.length}개월의 달별 순위를 모았습니다.</p>
<div class="scroll"><table class="grid">
<caption class="vh">${year}년 달별 순위</caption>
<tr><th scope="col">웹하드</th><th scope="col">평균 순위</th><th scope="col">1위</th>${list.map((m) => `<th scope="col"><a href="${BASE}${m.path}">${m.month}월</a>${m.adj ? '<sup>*</sup>' : ''}</th>`).join('')}</tr>
${rowsY.map((v) => `<tr><td class="name"><a href="${BASE}/w/${v.id}/">${icon(v.id, 28)}${esc(v.name)}</a></td><td class="score">${v.avg.toFixed(1)}</td><td>${v.firsts ? `${v.firsts}번` : '<span class="dim">-</span>'}</td>${v.ranks.map(rankCell).join('')}</tr>`).join('\n')}
</table></div>
<p class="note2"><span class="mo">표를 옆으로 밀면 나머지 달이 나옵니다. </span>숫자는 그 달의 순위입니다.${list.some((m) => m.adj) ? ' *표시한 달은 가감점이 포함되었습니다.' : ''}</p>
${pager(yearsDesc.includes(year - 1) && [`/year/${year - 1}/`, `${year - 1}년 정리`, '이전 해'], yearsDesc.includes(year + 1) && [`/year/${year + 1}/`, `${year + 1}년 정리`, '다음 해'])}`,
  }));
}

const yearKeys = [...byYear.keys()].sort((a, b) => b - a);
await emit('/week/', page({
  path: '/week/',
  title: `지난 웹하드 순위 모음 - ${site.name}`,
  desc: `${site.name}가 달마다 정리한 웹하드 순위를 모았습니다.`,
  extra: doneMonths.length ? ld({ '@type': 'Dataset', name: '달별 웹하드 순위 기록', url: SITE + '/week/', inLanguage: 'ko', isAccessibleForFree: true,
    description: `웹하드 ${latest.rows.length}곳의 순위를 달마다 정리한 기록입니다. 그 달 주간 점수를 합쳐 매기며, 가감점이 포함된 달이 있습니다.`,
    temporalCoverage: `${doneMonths[0].weeks[0].week}/${doneMonths.at(-1).weeks.at(-1).week}`, dateModified: doneMonths.at(-1).weeks.at(-1).week,
    variableMeasured: ['순위', '점수'], creator: { '@type': 'Organization', name: site.name, url: SITE + '/' } }) : '',
  body: `<h1>지난 순위</h1>
<p class="stamp">달마다 한 번 정리합니다. 이번 달은 달이 끝난 뒤에 올라옵니다.${doneMonths.some((m) => m.adj) ? ' 일부 달의 순위에는 가감점이 포함되어 있습니다.' : ''}</p>
${yearKeys.map((year) => `<section class="yrm" id="y${year}">
<div class="kv"><b class="t">${year}년 <a href="${BASE}/year/${year}/">${year}년 정리</a></b>
${byYear.get(year).slice().reverse().map((m) => `<div><a href="${BASE}${m.path}">${m.month}월</a><span class="k">${m.rows.slice(0, 3).map((r) => `<b>${r.rank}위</b> ${esc(r.name)}`).join(' · ')}</span></div>`).join('\n')}
</div></section>`).join('\n') || '<p class="note2">첫 달이 끝나면 달별 정리가 올라옵니다.</p>'}`,
}));

await emit('/terms/', page({
  path: '/terms/',
  title: `이용약관 - ${site.name}`,
  desc: `${site.name} 이용약관입니다. 제공하는 정보의 성격, 바깥 사이트 링크, 정정 요청, 책임의 한계를 적었습니다.`,
  body: `<h1>이용약관</h1>
<p class="stamp">시행일 ${dot(TERMS_DATE)}</p>
<h2>1. 목적</h2>
<p>이 약관은 ${esc(site.name)}(이하 "사이트")가 제공하는 웹하드 순위 정보를 이용할 때의 조건을 정합니다. 사이트를 이용하면 이 약관에 동의한 것으로 봅니다.</p>
<h2>2. 제공하는 정보</h2>
<ul class="plain">
<li>사이트는 공개된 자료를 모아 웹하드 업체의 순위와 점수를 매주 정리해 보여 줍니다. 계산 방법은 <a href="${BASE}/about/">순위 매기는 법</a>에 적혀 있습니다.</li>
<li>순위와 점수는 참고용 정보입니다. 특정 업체의 이용을 권하거나 품질, 안전, 적법성을 보증하는 것이 아닙니다.</li>
<li>자료를 내는 곳의 사정으로 값이 늦거나 빠지거나 틀릴 수 있습니다. 사이트는 정보의 정확성과 완전성을 보증하지 않습니다.</li>
</ul>
<h2>3. 순위를 매기는 원칙</h2>
<ul class="plain">
<li>이번 주 순위는 모든 업체에 같은 기준으로 매주 자동 집계하며, 임의로 조정하지 않습니다.</li>
<li>지난 순위(달별 정리)에는 공개 자료 외의 가감점이 포함될 수 있습니다.</li>
<li>업체가 가진 자료의 양이나 내용은 평가하지 않습니다.</li>
</ul>
<h2>4. 바깥 사이트 링크</h2>
<ul class="plain">
<li>사이트에는 각 업체 홈페이지와 자료 출처로 가는 링크가 있습니다. 링크로 이동한 사이트는 사이트가 운영하지 않으며, 그곳의 내용과 서비스, 결제, 개인정보 처리에 책임지지 않습니다.</li>
<li>각 업체를 이용할 때는 그 업체의 약관과 관련 법령을 따라야 합니다. 저작권을 침해하는 자료의 올리기와 내려받기는 법으로 금지되어 있습니다.</li>
</ul>
<h2>5. 이름과 표지</h2>
<p>사이트에 나오는 업체 이름과 아이콘은 각 권리자의 것이며, 어느 업체인지 알리려는 목적으로만 씁니다. 사이트는 이들 업체와 제휴하거나 보증받은 관계가 아닙니다.</p>
<h2>6. 사이트 내용의 이용</h2>
<ul class="plain">
<li>사이트의 순위표, 점수, 글, 화면 구성에 대한 권리는 ${esc(site.name)}에 있습니다.</li>
<li>사이트의 허락 없이 내용을 복제, 전재, 재배포하거나 영리 목적으로 이용할 수 없습니다.</li>
<li>순위와 점수 자료를 모아 비슷한 순위 서비스를 만들거나 운영하는 데 쓸 수 없습니다.</li>
<li>프로그램을 이용한 자동 수집과 인공지능 학습용 수집은 허용하지 않습니다. 검색엔진의 통상적인 수집은 예외입니다.</li>
<li>출처(${esc(site.name)})와 해당 주차나 달을 밝힌 짧은 인용은 할 수 있습니다. 내용을 바꾸어 사이트가 말한 것처럼 퍼뜨려서는 안 됩니다.</li>
</ul>
<h2>7. 정정과 삭제 요청</h2>
<p>틀린 내용이 있거나 업체 정보의 정정, 삭제를 원하면 ${site.contact ? `${esc(site.contact)} 로 ` : ''}알려 주세요. 확인한 뒤 다음 집계에 반영합니다.</p>
<h2>8. 개인정보</h2>
<p>사이트는 회원가입이 없고 이용자의 개인정보를 따로 받지 않습니다. 다만 사이트를 올려 둔 호스팅 업체가 접속 기록을 남길 수 있습니다.</p>
<h2>9. 책임의 한계</h2>
<p>사이트는 무료로 제공하는 참고 정보이며, 법이 허용하는 범위에서 이용자가 사이트의 정보를 믿고 한 선택이나 바깥 사이트 이용으로 생긴 손해에 책임지지 않습니다.</p>
<h2>10. 약관의 변경</h2>
<p>약관을 바꾸면 이 페이지에 새 시행일과 함께 올립니다. 바뀐 뒤에도 사이트를 이용하면 바뀐 약관에 동의한 것으로 봅니다.</p>`,
}));

await emit('/about/', page({
  path: '/about/',
  title: `순위 매기는 법 - ${site.name}`,
  desc: `${site.name}의 웹하드 순위가 어떤 자료로 어떻게 계산되는지 적었습니다.`,
  body: `<h1>순위 매기는 법</h1>
<p class="stamp">공개 자료 세 곳을 매주 월요일 같은 방법으로 계산합니다.</p>
<div class="kv"><b class="t">한눈에</b>
<div><span class="k">자료</span><span>구글 트렌드 · 네이버 데이터랩 · Tranco</span></div>
<div><span class="k">갱신</span><span>매주 월요일 아침</span></div>
<div><span class="k">점수</span><span>70~100점</span></div>
</div>
<p class="note2">자료는 모두 가입 없이 볼 수 있는 공개 자료입니다. 업체 페이지마다 원자료 링크가 있습니다.</p>
<h2>원칙</h2>
<div class="kv"><b class="t">이번 주 순위</b>
<div><span class="k">기준</span><span>모든 업체에 같은 기준 적용</span></div>
<div><span class="k">집계</span><span>매주 월요일 자동 집계, 임의 조정 없음</span></div>
<div><span class="k">대가</span><span>광고·협찬에 따른 순위 변경 없음</span></div>
</div>
<ul class="plain">
<li>지난 순위는 달마다 정리하며, 공개 자료 외의 가감점이 포함될 수 있습니다.</li>
<li>계산 방법이 바뀌면 이 페이지에 알립니다.</li>
</ul>
<h2>점수에 반영하는 항목</h2>
<div class="rule"><div class="head"><b>검색 관심도</b></div>
<p>최근 4주 동안 구글과 네이버에서 업체 이름을 얼마나 검색했는지 봅니다. 70~100 사이 값으로 나타내며, 가장 많이 검색된 곳이 100입니다.</p></div>
<div class="rule"><div class="head"><b>최근 추세</b></div>
<p>최근 4주와 그 전 4주를 비교해 검색이 늘었는지 줄었는지 봅니다. 검색량이 너무 적으면 "자료 적음"으로 표시합니다.</p></div>
<div class="rule"><div class="head"><b>접속 규모</b></div>
<p>전 세계 사이트 접속 순위인 Tranco 목록에서 업체 주소의 순위를 봅니다. 순위가 높을수록 방문이 많다는 뜻입니다. 목록에 없으면 "100만 위 밖"으로 표시합니다.</p></div>
<p class="note2">세 항목을 합쳐 70~100점으로 환산합니다. 검색 관심도의 비중이 가장 큽니다.</p>
<h2>유의할 점</h2>
<ul class="plain">
<li>순위가 높다고 서비스가 더 좋다는 뜻은 아닙니다. 사람들이 많이 찾고 방문하는 곳을 보여 줍니다.</li>
<li>업체가 보유한 자료의 양이나 종류는 평가하지 않습니다.</li>
<li>다음 등 다른 검색 사이트의 검색량은 포함하지 않습니다.</li>
</ul>
<h2>정정 요청</h2>
<p>${site.contact ? `잘못된 내용은 ${esc(site.contact)}(으)로 알려 주세요. 확인 후 다음 집계에 반영합니다.` : '잘못된 내용이 확인되면 다음 집계에 바로잡습니다.'}</p>`,
}));

await writeFile(new URL('404.html', out), page({
  path: '/404.html',
  title: `없는 페이지 - ${site.name}`,
  desc: '찾는 페이지가 없습니다.',
  body: `<h1>없는 페이지입니다</h1><p class="note2"><a href="${BASE}/">이번 주 순위로 가기</a></p>`,
}).replace('content="index, follow"', 'content="noindex"'));

await cp(new URL('src/icon/', root), new URL('icon/', out), { recursive: true }).catch(() => {});
for (const f of ['style.css', 'favicon.svg', 'og.png']) {
  await copyFile(new URL('src/' + f, root), new URL(f, out)).catch(() => {});
}

await writeFile(new URL('robots.txt', out), `${['GPTBot','ChatGPT-User','OAI-SearchBot','ClaudeBot','anthropic-ai','Claude-Web','CCBot','Google-Extended','PerplexityBot','Bytespider','Amazonbot','Applebot-Extended','meta-externalagent','cohere-ai','Diffbot'].map((b) => `User-agent: ${b}\nDisallow: /\n`).join('\n')}\nUser-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`);
await writeFile(new URL('sitemap.xml', out), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map((p) => `<url><loc>${SITE}${p}</loc><lastmod>${latest.week}</lastmod></url>`).join('\n')}
</urlset>
`);
await writeFile(new URL('rss.xml', out), `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>${esc(site.name)}</title>
<link>${SITE}/</link>
<description>${esc(site.slogan)}</description>
<language>ko</language>
<item>
<title>${latest.label} 웹하드 순위</title>
<link>${SITE}/</link>
<guid isPermaLink="false">week-${latest.week}</guid>
<pubDate>${new Date(latest.week + 'T00:00:00+09:00').toUTCString()}</pubDate>
<description>${esc(latest.rows.slice(0, 5).map((r) => `${r.rank}위 ${r.name} (${r.total.toFixed(1)}점)`).join(', '))}</description>
</item>
${recentMonths.slice(0, 12).map((m) => `<item>
<title>${m.label} 웹하드 순위 정리</title>
<link>${SITE}${m.path}</link>
<guid>${SITE}${m.path}</guid>
<pubDate>${new Date(addDays(m.weeks.at(-1).week, 7) + 'T00:00:00+09:00').toUTCString()}</pubDate>
<description>${esc(m.rows.slice(0, 5).map((r) => `${r.rank}위 ${r.name}`).join(', '))}</description>
</item>`).join('\n')}
</channel></rss>
`);
console.log(`만듦: ${pages.length}쪽, 최신 ${latest.label}`);
