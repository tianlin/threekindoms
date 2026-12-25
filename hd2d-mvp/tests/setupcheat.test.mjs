// A tap on the LEVEL 1 card chooses LEVEL 1 and never its 秘技 (found 2026-12-20: on a 568 px phone the switch lay over the card's
// very middle, and on wider ones began 5 px under it, so a thumb filled the ruler's city with 9999 unasked). On the phone layout
// the switch stands in the row of rule switches; on the desktop's it keeps the card's foot, clear of its middle.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startGame, skipIntro } from './game.mjs';

let game;
before(async () => { game = await startGame({ width: 568, height: 320 }); });
after(() => game?.close());
async function setup(query) {
  const page = await game.open(query);
  await skipIntro(page);
  await page.locator('.tt-menu .btn', { hasText: query.includes('lang=en') ? 'New' : '新的征程' }).first().click();
  await page.waitForSelector('.level');
  return page;
}
const SIZES = { '&phone': [[568, 320], [667, 360], [800, 360], [915, 412]], '&phone&lang=en': [[568, 320], [800, 360]], '': [[1024, 768], [1280, 800]] };

for (const [query, sizes] of Object.entries(SIZES)) test(`a tap near the middle of a difficulty card chooses it (${query || 'desktop'})`, async () => {
  const page = await setup(query);
  try {
    const wrong = [];
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height }); await page.waitForTimeout(120);
      // A thumb lands off the middle: on the phone anywhere on the card is the card, on the desktop 20 px round its middle.
      wrong.push(...await page.evaluate(({ phone, at }) => [...document.querySelectorAll('.level')].flatMap((l, i) => {
        const r = l.getBoundingClientRect(), dx = phone ? r.width / 2 - 4 : 20, dy = phone ? r.height / 2 - 4 : 20, out = [];
        if (phone && r.height < 40) out.push(`${at}: card ${i + 1} is ${Math.round(r.height)} px high`);
        for (const x of [-dx, 0, dx]) for (const y of [-dy, -dy / 2, 0, dy / 2, dy]) { const e = document.elementFromPoint(r.left + r.width / 2 + x, r.top + r.height / 2 + y); if (e?.closest('.cheat') || !l.contains(e)) out.push(`${at}: card ${i + 1} at ${Math.round(x)},${Math.round(y)} is ${e?.className}`); }
        return out;
      }), { phone: query.includes('phone'), at: `${width}×${height}` }));
    }
    assert.deepEqual(wrong, []);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

for (const query of ['&phone', '']) test(`the 秘技 still goes in, belongs to LEVEL 1 and fills the city (${query || 'desktop'})`, async () => {
  const page = await setup(query);
  try {
    if (!query) await page.setViewportSize({ width: 1280, height: 800 });
    const cheat = page.locator('.cheat', { hasText: '秘技' }), level = page.locator('.level'), on = async () => [await cheat.getAttribute('aria-pressed'), await level.nth(0).getAttribute('aria-pressed')];
    assert.equal(await cheat.count(), 1);
    assert.deepEqual(await on(), ['false', 'false'], 'LEVEL 2 is chosen at first');
    await cheat.click(); assert.deepEqual(await on(), ['true', 'true'], 'it chooses LEVEL 1 with it');
    await cheat.click(); assert.deepEqual(await on(), ['false', 'true'], 'and comes off again');
    await cheat.click(); await level.nth(2).click(); assert.deepEqual(await on(), ['false', 'false'], 'not for the other levels');
    await cheat.click(); assert.deepEqual(await on(), ['true', 'true']);
    await page.locator('.ruler', { hasText: '刘备' }).click(); await page.locator('.setup-start').click();
    await page.waitForFunction(() => document.body.dataset.screen === 'strategy');
    assert.deepEqual(await page.evaluate(() => { const g = window.__game.g, c = g.cities[g.factions[g.player].city]; return [g.level, g.cheat, c.gold]; }), [0, true, 9999]);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

// What a level changes is told on its card alone, so it is read in full: at 568 px it had been cut to 「收入较多，电…」.
for (const query of ['&phone', '&phone&lang=en', '&phone&lang=zh-Hant']) test(`the difficulty cards tell their whole note (${query})`, async () => {
  const page = await setup(query);
  try {
    const wrong = [];
    for (const [width, height] of [[568, 320], [667, 360], [800, 360], [915, 412]]) {
      await page.setViewportSize({ width, height }); await page.waitForTimeout(120);
      wrong.push(...await page.evaluate((at) => {
        const out = [], foot = Math.max(...[...document.querySelectorAll('.level')].map((l) => l.getBoundingClientRect().bottom));
        for (const l of document.querySelectorAll('.level')) {
          const c = l.getBoundingClientRect(), boxes = [];
          for (const e of l.children) {
            const r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(); boxes.push(b);
            if (e.scrollWidth > e.clientWidth + 1 || b.right > c.right - 2 || b.bottom > c.bottom || b.top < c.top) out.push(`${at}: ${e.textContent} is cut off`);
          }
          for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (Math.min(boxes[i].right, boxes[j].right) - Math.max(boxes[i].left, boxes[j].left) > 1 && Math.min(boxes[i].bottom, boxes[j].bottom) - Math.max(boxes[i].top, boxes[j].top) > 5) out.push(`${at}: ${l.children[i].textContent} over ${l.children[j].textContent}`);
          // Chinese breaks at the comma, never inside 电脑 nor with one character on a line of its own.
          const note = l.querySelector('small')?.firstChild;
          if (note && document.documentElement.lang !== 'en') for (let k = 1; k < note.length; k++) {
            const top = (n) => { const r = document.createRange(); r.setStart(note, n); r.setEnd(note, n + 1); return r.getBoundingClientRect().top; };
            if (top(k) - top(k - 1) > 5 && note.data[k - 1] !== '，') out.push(`${at}: ${note.data} breaks before ${note.data[k]}`);
          }
          if (c.height > 67) out.push(`${at}: a card ${Math.round(c.height)} px high takes the rulers' room`);
        }
        const h = document.querySelector('.ruler').getBoundingClientRect(); if (h.bottom > innerHeight + 1) out.push(`${at}: the rulers end ${Math.round(h.bottom - innerHeight)} px below the screen (cards end at ${Math.round(foot)})`);
        return out;
      }, `${width}×${height}`));
    }
    assert.deepEqual(wrong, []);
  } finally { await page.context().close(); }
});
