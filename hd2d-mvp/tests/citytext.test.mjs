// The city panel at the player's own text size (feedback D222, bili_93713272032@bilibili, 2026-12-21: on an Android device 忠100 ran under
// 体78/78, and 人口 土地 预备兵 正规军 stood a character a line). Android's WebView enlarges every font with the system's 字体大小 and
// leaves the px around it alone, so no window width tells whether the words fit: ui.css .off and app.js fitStats go by the words.
// Swept over the desktop layout (a tablet or an unfolded phone has it: his was this one) and the phone's, both sides of the
// widths where the old rule switched, text ×1 to ×1.5, every figure as long as it gets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startGame, newCampaign, saveCampaign, skipIntro } from './game.mjs';

// As the WebView does it: each element's computed font size (and a line height in px) times k, nothing else.
const enlarge = (page, k) => page.evaluate((k) => {
  const all = [...document.querySelectorAll('.citypanel, .citypanel *')].map((e) => { const s = getComputedStyle(e); return [e, parseFloat(s.fontSize), s.lineHeight]; });
  for (const [e, size, line] of all) { e.style.fontSize = `${size * k}px`; if (line.endsWith('px')) e.style.lineHeight = `${parseFloat(line) * k}px`; }
  dispatchEvent(new Event('resize'));
}, k);

const read = (page) => page.evaluate(() => {
  const bad = [], roster = document.querySelector('.citypanel .roster'), edge = roster.getBoundingClientRect().left + roster.clientWidth;
  // Every piece of text by the boxes of its own lines: an element's box says nothing of words that stick out of it.
  const words = (el) => {
    const out = [], walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) { const r = document.createRange(); r.selectNodeContents(n); const em = parseFloat(getComputedStyle(n.parentElement).fontSize), b = [...r.getClientRects()].filter((x) => x.width).map((x) => { const mid = (x.top + x.bottom) / 2; return { left: x.left, right: x.right, top: mid - em / 2, bottom: mid + em / 2 }; }); if (b.length) out.push({ text: n.data, b }); }
    return out;
  };
  const cross = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1; // by the em box: line boxes of neighbouring lines touch
  const check = (el, right, name) => {
    const w = words(el);
    for (let i = 0; i < w.length; i++) for (const p of w[i].b) {
      if (p.right > right + 0.5) bad.push(`${name}: ${w[i].text} cut off by ${Math.round(p.right - right)}`);
      for (let j = i + 1; j < w.length; j++) for (const q of w[j].b) if (cross(p, q)) bad.push(`${name}: ${w[i].text} over ${w[j].text}`);
    }
    return w;
  };
  for (const row of roster.querySelectorAll('.off')) check(row, edge, 'officer');
  const stats = document.querySelector('.citypanel .stats');
  for (const w of check(stats, stats.getBoundingClientRect().right, 'numbers')) if (new Set(w.b.map((x) => Math.round(x.top))).size > 1) bad.push(`numbers: ${w.text} broken over lines`);
  const talent = document.querySelector('.citypanel .talentnote');
  if (talent?.getClientRects().length) for (const w of check(talent, talent.getBoundingClientRect().right, 'talent')) if (w.text === '人才' && w.b.length > 1) bad.push('talent: 人才 broken over lines');
  const tops = [...roster.querySelector('.sub').querySelectorAll('.pair:not(.grow) span')].map((e) => Math.round(e.getBoundingClientRect().top));
  return { bad: [...new Set(bad)], lines: new Set(tops).size, columns: getComputedStyle(stats).gridTemplateColumns.split(' ').length };
});

const fill = (page, most) => page.evaluate((most) => {
  const { g, debug } = window.__game, c = g.cities[g.factions[g.player].city];
  // Set, not left as begun: an ordinary city whatever the campaign starts with.
  Object.assign(c, { gold: 1250, rice: 2800, treasure: 3, pop: 2100, land: 300, industry: 350, gov: 45, disaster: 40, reserve: 1000 });
  if (most) {
    Object.assign(c, { gold: 9999, rice: 9999, treasure: 99, pop: 9999, land: 9999, industry: 999, gov: 100, disaster: 99, reserve: 10000 });
    c.officers = [...new Set([...c.officers, ...g.cities.flatMap((x) => x.officers)])].slice(0, 10);
    for (const id of c.officers) Object.assign(g.officers[id], { war: 100, int: 100, virtue: 100, loyalty: 100, soldiers: 1000, maxHp: 100, hp: 100, level: 7, exp: 40000 });
  }
  debug.hud();
}, most);

const LAYOUTS = [
  ['desktop', '', [[1280, 800], [1024, 768], [884, 1104], [700, 900]]],
  ['phone', '&phone', [[568, 320], [653, 360], [654, 360], [667, 360], [800, 360], [915, 412]]],
  ['English, desktop', '&lang=en', [[1280, 800], [700, 900]]],
  ['English, phone', '&lang=en&phone', [[667, 360], [800, 360]]],
  ['phone, a 44 px inset', '&phone&safe=44,0,0,12', [[667, 360], [740, 360]]],
];
for (const [layout, query, sizes] of LAYOUTS) test(`the city panel's words never run into each other at any text size (${layout})`, async () => {
  const game = await startGame({ width: sizes[0][0], height: sizes[0][1] });
  try {
    const wrong = [], en = query.includes('lang=en'), phone = query.includes('phone');
    let page = await game.open(en ? '' : query);
    await newCampaign(page);
    if (en) { const save = await saveCampaign(page); await page.context().close(); page = await game.open(query, { save }); await skipIntro(page); await page.getByText('Continue').first().click(); await page.waitForSelector('.citypanel .off', { state: 'attached', timeout: 20000 }); }
    if (phone) await page.locator('.citypanel header').click();
    // First the look of an ordinary city at the ordinary size, which stays: four figures in a line, three columns.
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height }); await fill(page, false);
      const { bad, columns, lines } = await read(page), at = `${width}×${height}, an ordinary city`;
      if ((!en && columns !== 3) || bad.length) wrong.push(`${at}: ${columns} columns ${bad}`);
      if (!en && (!phone || (width >= 667 && !query.includes('safe'))) && lines !== 1) wrong.push(`${at}: 武 智 德 忠 on ${lines} lines`);
    }
    for (const [width, height] of sizes) for (const k of [1, 1.15, 1.3, 1.5]) {
      await page.setViewportSize({ width, height }); await fill(page, true); await enlarge(page, k);
      const { bad } = await read(page); if (bad.length) wrong.push(`${width}×${height}, text ×${k}: ${bad.join('; ')}`);
    }
    assert.deepEqual(wrong, []);
    assert.deepEqual(page.errors, []);
  } finally { await game.close(); }
});
