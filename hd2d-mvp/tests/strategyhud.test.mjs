// The 战略地图's information, as 阿拉神丁@qq laid it out (2026-11-19, docs/玩家反馈汇总与修复判断_2026-11-19_v0.3.8_战略界面信息.md): city tags give the
// name in its owner's ink and no rival's officer count; the city panel gives 武将 and 正规军, the 市集 and its prices on the tooltip;
// the standings sit over the log, a ruler there shows his land alone, the log folds to its newest line; 侦察, 出阵 and 运输 pick
// on the map without a list for the mouse, the keys and the pad keeping theirs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startGame, newCampaign, cmd } from './game.mjs';

const PROFILES = JSON.parse(readFileSync(new URL('../locales/zh-Hans/officer_profile.json', import.meta.url), 'utf8'));

let game, page;
before(async () => { game = await startGame({ width: 1440, height: 900 }); page = await game.open(); await newCampaign(page, '孙策'); }, { timeout: 180000 });
after(() => game?.close());

const clickCity = (id) => page.evaluate((id) => [...document.querySelectorAll('.ctag')].find((e) => e.firstChild?.textContent === window.__game.G.cityName(id)).click(), id);

test('a tag names its city in the owner\'s ink; a rival\'s officer count is gone, 无主 stays in sight', async () => {
  const r = await page.evaluate(() => {
    const { g, G } = window.__game, tag = (c) => [...document.querySelectorAll('.ctag')].find((e) => e.firstChild?.textContent === G.cityName(c.id));
    const own = g.cities.find((c) => c.faction === g.player), foe = g.cities.find((c) => c.faction !== g.player && c.faction !== G.NONE && c.officers.length), none = g.cities.find((c) => c.faction === G.NONE);
    const look = (c) => { const el = tag(c), s = el.querySelector('small'); return { text: s.textContent, shown: getComputedStyle(s).display !== 'none', far: el.classList.contains('far'), ink: getComputedStyle(el).color }; };
    return { own: look(own), foe: look(foe), none: look(none), n: own.officers.length };
  });
  assert.equal(r.own.text, `孙策·${r.n}将`);
  assert.ok(!r.foe.text.includes('将'), r.foe.text);
  assert.equal(r.own.shown, false); assert.equal(r.foe.shown, false, 'the owner shows only when pointed at');
  assert.equal(r.none.text, '无主'); assert.equal(r.none.shown, !r.none.far, 'in sight, but for the names-only far form');
  assert.notEqual(r.own.ink, r.foe.ink, 'each house its own ink');
});

test('the city panel gives 武将 and 正规军, and the 市集 keeps its prices on the tooltip', async () => {
  const want = await page.evaluate(() => { const { g, G } = window.__game, c = g.cities[g.factions[g.player].city]; return { id: c.id, n: c.officers.length, troops: G.troopsOf(g, c) }; });
  await clickCity(want.id);
  const stat = (k) => page.locator(`.citypanel .stats > div[data-k="${k}"] b`).textContent();
  assert.equal(Number(await stat('officers')), want.n);
  assert.equal(Number(await stat('troops')), want.troops);
  const growth = await page.evaluate(() => {
    const { g, G } = window.__game, D = G.data();
    return [...document.querySelectorAll('.citypanel .roster .off')].map((row) => {
      const o = g.officers[Number(row.dataset.id)];
      const exp = o.level >= 8
        ? `${Math.floor(o.exp / 50)}（满级）`
        : `${Math.floor(o.exp / 50)}／${D.rules.level_exp[o.level - 1] / 50}`;
      return {
        level: row.querySelector('.sub .lv')?.textContent,
        exp: row.querySelector('.sub .exp')?.textContent,
        wantLevel: `等级 ${o.level}`,
        wantExp: `经验${exp}`,
      };
    });
  });
  assert.equal(growth.length, want.n);
  for (const row of growth) {
    assert.equal(row.level, row.wantLevel);
    assert.equal(row.exp, row.wantExp);
  }
  const facs = await page.locator('.citypanel .facs').textContent();
  assert.ok(!facs.includes('米价') && !facs.includes('米市'), facs);
  const market = await page.evaluate((id) => window.__game.G.data().cities[id].facilities.market, want.id);
  if (market) assert.match(await page.locator('.citypanel .facs i', { hasText: '市集' }).getAttribute('title'), /100金买米\d+/);
  // a rival not scouted: neither the numbers nor the count
  const foe = await page.evaluate(() => { const { g, G } = window.__game; return g.cities.find((c) => c.faction !== g.player && c.faction !== G.NONE && c.officers.length).id; });
  await clickCity(foe);
  assert.equal(await page.locator('.citypanel .stats').count(), 0);
  assert.match(await page.locator('.citypanel').textContent(), /需侦察/);
  // the hover tip keeps the same secret, and gives it once the city is scouted
  await page.evaluate((id) => window.__game.strategy.focusCity(id), foe); await page.waitForTimeout(2500);
  const at = await page.evaluate((id) => window.__game.strategy.screenOfCity(id), foe);
  await page.mouse.move(at.x - 30, at.y + 20); await page.mouse.move(at.x, at.y + 4, { steps: 3 });
  await page.locator('#tip').waitFor({ state: 'visible', timeout: 5000 });
  const txt = await page.locator('#tip').textContent();
  assert.ok(txt.includes('未侦察') && !/\d将/.test(txt), txt);
  await page.evaluate((id) => { const { g } = window.__game; (g.scouted ||= {})[id] = g.year * 12 + g.month; }, foe);
  await clickCity(foe);
  assert.equal(Number(await stat('officers')), await page.evaluate((id) => window.__game.g.cities[id].officers.length, foe), 'a scouted rival gives 武将 too');
  await clickCity(want.id);
});

test('an officer detail sheet draws the four abilities as a radar', async () => {
  const own = await page.evaluate(() => window.__game.g.factions[window.__game.g.player].city);
  await clickCity(own);
  const id = await page.evaluate((cid) => window.__game.g.cities[cid].officers[0], own);
  const hp = await page.evaluate((id) => window.__game.g.officers[id].hp, id);
  await page.evaluate((id) => {
    const { g, G, debug } = window.__game, o = g.officers[id];
    o.hp = Math.min(20, Math.max(0, G.maxHp(o, id) - 1));
    debug.hud();
  }, id);
  await page.locator(`.citypanel .roster .off[data-id="${id}"]`).click();
  await page.waitForSelector('.shade .ocard svg.radar-chart');
  try {
    const r = await page.evaluate((id) => {
      const svg = document.querySelector('.shade .ocard svg.radar-chart'), area = svg.querySelector('.radar-area'), line = svg.querySelector('.radar-line');
      const { g, G } = window.__game, o = g.officers[id], gradient = svg.querySelector('linearGradient');
      const expected = [
        Math.min(1, G.maxHp(o, id) / 100), Math.min(1, o.war / 100),
        Math.min(1, o.int / 100), Math.min(1, o.virtue / 100),
      ];
      return {
        labels: [...svg.querySelectorAll('.radar-label')].map((e) => e.textContent),
        values: area.dataset.values.split(',').map(Number),
        expected, injured: o.hp < G.maxHp(o, id),
        points: area.getAttribute('points').trim().split(/\s+/).map((p) => p.split(',').map(Number)),
        linePoints: line.getAttribute('d').trim().split(/\s+L\s+/).length,
        gradientId: gradient.id, fill: area.getAttribute('fill'),
      };
    }, id);
    assert.deepEqual(r.labels, ['体力', '武力', '智力', '人德']);
    assert.equal(r.points.length, 4);
    assert.equal(r.linePoints, 4, 'the four corners are joined into one closed outline');
    assert.ok(r.injured, 'the test officer is injured so 体力 cannot accidentally use current HP');
    assert.ok(r.values.every((v) => v >= 0 && v <= 1), JSON.stringify(r.values));
    assert.ok(r.values.every((v, i) => Math.abs(v - r.expected[i]) < 0.002), `the radar uses max HP, war, int and virtue: ${JSON.stringify({ values: r.values, expected: r.expected })}`);
    const radial = r.points.map(([x, y]) => Math.hypot((x - 100) / 61, (y - 101) / 61));
    assert.ok(radial.every((v, i) => Math.abs(v - r.values[i]) < 0.01), `the corners sit on the four actual values: ${JSON.stringify({ radial, values: r.values })}`);
    assert.equal(r.fill, `url(#${r.gradientId})`);
    assert.match(r.gradientId, new RegExp(`^radar-fill-${id}-\\d+$`), 'SVG gradient ids are unique per render');
  } finally {
    await page.getByRole('button', { name: '关闭', exact: true }).click();
    await page.evaluate(({ id, hp }) => { window.__game.g.officers[id].hp = hp; window.__game.debug.hud(); }, { id, hp });
  }
});

test('an officer card unfolds the biography in place, with the toggle\'s aria state', async () => {
  const own = await page.evaluate(() => window.__game.g.factions[window.__game.g.player].city);
  await clickCity(own);
  const { id, key } = await page.evaluate((cid) => {
    const { g, G } = window.__game, id = g.cities[cid].officers[0];
    return { id, key: G.data().officers[id].key };
  }, own);
  await page.locator(`.citypanel .roster .off[data-id="${id}"]`).click();
  await page.waitForSelector('.shade .ocard');
  try {
    const toggle = page.locator('.shade .history-toggle'), aside = page.locator(`.shade #officer-history-${id}`);
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await toggle.getAttribute('aria-controls'), `officer-history-${id}`);
    assert.equal(await toggle.textContent(), '人物生平');
    assert.equal(await aside.isHidden(), true);
    assert.equal(await aside.getAttribute('aria-labelledby'), `officer-history-title-${id}`);
    assert.equal(await page.locator(`#officer-history-title-${id}`).textContent(), '人物生平');
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await toggle.textContent(), '收起生平');
    assert.equal(await aside.isVisible(), true);
    assert.equal((await aside.locator('p').textContent()).trim(), PROFILES[`officer_profile.${key}`]);
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await toggle.textContent(), '人物生平');
    assert.equal(await aside.isHidden(), true);
  } finally {
    await page.getByRole('button', { name: '关闭', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('.shade .ocard'));
  }
});

test('roster experience shows the next threshold at level 7 and max only at level 8', async () => {
  const own = await page.evaluate(() => window.__game.g.factions[window.__game.g.player].city);
  await clickCity(own);
  const id = await page.evaluate((cid) => window.__game.g.cities[cid].officers[0], own);
  const was = await page.evaluate((id) => { const o = window.__game.g.officers[id]; return { level: o.level, exp: o.exp }; }, id);
  try {
    const exp = async (level, value) => {
      await page.evaluate(({ id, level, value }) => {
        Object.assign(window.__game.g.officers[id], { level, exp: value });
        window.__game.debug.hud();
      }, { id, level, value });
      await page.waitForTimeout(50);
      return page.locator(`.citypanel .roster .off[data-id="${id}"] .sub .exp`).textContent();
    };
    assert.equal(await exp(7, 10000), '经验200／300');
    assert.equal(await exp(8, 20000), '经验400（满级）');
  } finally {
    await page.evaluate(({ id, was }) => { Object.assign(window.__game.g.officers[id], was); window.__game.debug.hud(); }, { id, was });
  }
});

test('the standings sit over the log, which folds to its newest line and is remembered folded', async () => {
  await page.evaluate(() => { for (const t of ['一', '二', '三']) window.__game.debug.addLog(`第${t}条`); window.__game.debug.hud(); });
  const order = await page.evaluate(() => [...document.querySelector('.rightcol').children].map((e) => e.className));
  assert.match(order[0], /legend/); assert.match(order[1], /logwrap/);
  await page.locator('.logfold').click();
  const shown = () => page.evaluate(() => [...document.querySelectorAll('.logbox p')].filter((p) => p.offsetParent).map((p) => p.textContent));
  assert.deepEqual(await shown(), ['第三条']);
  assert.equal(await page.evaluate(() => localStorage.getItem('hd2d-log-fold')), '1');
  await page.evaluate(() => { window.__game.debug.addLog('第四条'); window.__game.debug.hud(); });
  assert.deepEqual(await shown(), ['第四条'], 'still folded after the HUD is drawn again');
  await page.locator('.logfold').click();
  assert.ok((await shown()).length >= 4);
});

test('a ruler in the standings shows his land alone, without touching the 势力 setting', async () => {
  const before = await page.evaluate(() => localStorage.getItem('hd2d-territory'));
  const lg = page.locator('.legend .lg').nth(1), f = Number(await lg.getAttribute('data-f'));
  await lg.click();
  assert.deepEqual(await page.evaluate(() => [window.__game.strategy.territoryOn, window.__game.strategy.territoryOnly]), [true, f]);
  assert.equal(await page.locator('.legend .lg.only').count(), 1);
  assert.equal(await page.locator('.terrbtn').getAttribute('aria-pressed'), 'false');
  await lg.click();
  assert.equal(await page.evaluate(() => window.__game.strategy.territoryOnly), null);
  assert.equal(await page.evaluate(() => localStorage.getItem('hd2d-territory')), before);
  await lg.click(); await page.locator('.terrbtn').click(); // 势力 from one ruler's view: every house's
  assert.deepEqual(await page.evaluate(() => [window.__game.strategy.territoryOn, window.__game.strategy.territoryOnly]), [true, null]);
  assert.equal(await page.locator('.terrbtn').getAttribute('aria-pressed'), 'true');
  await page.locator('.terrbtn').click();
  assert.deepEqual(page.errors, []);
});

test('出阵 picks on the map without a list for the mouse; the keys bring the list back', async () => {
  const own = await page.evaluate(() => window.__game.g.factions[window.__game.g.player].city);
  await clickCity(own);
  await page.mouse.move(700, 500); await page.mouse.move(710, 505);
  await cmd(page, '军', '出阵');
  await page.waitForSelector('.mappick.nolist');
  const names = () => page.evaluate(() => [...document.querySelectorAll('.mappick .chips .btn')].filter((b) => b.offsetParent).map((b) => b.textContent));
  assert.deepEqual((await names()).map((t) => t.replace(/Esc$/, '')), ['取消']);
  assert.match(await page.locator('.mappick').textContent(), /点选地图上发光的城市/);
  await page.keyboard.press('Tab');
  const listed = await names();
  assert.ok(listed.length > 1 && listed.every((t) => !/\d将/.test(t)), listed.join(' | '));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.mappick'));
});

// 调遣 (once 移动, 2026-11-20) picks as 出阵 does: no list for the mouse; a city already at 10 does not glow, and the room the
// one picked has left is told when the officers are chosen. Last here: it fills a neighbour and empties another.
test('调遣 picks on the map without a list; a full city does not glow; the officer picker tells the room left', async () => {
  const [own, full, open] = await page.evaluate(() => {
    const { g, G } = window.__game, own = g.factions[g.player].city, [a, b] = G.roads(own);
    const spare = g.cities.filter((c) => c.id !== own && c.id !== a && c.id !== b).flatMap((c) => c.officers).slice(0, 10);
    Object.assign(g.cities[a], { faction: g.player, officers: spare }); Object.assign(g.cities[b], { faction: G.NONE, officers: [] });
    window.__game.strategy.refresh(g); return [own, a, b];
  });
  await clickCity(own);
  await page.mouse.move(700, 500); await page.mouse.move(710, 505);
  await cmd(page, '军', '调遣');
  await page.waitForSelector('.mappick.nolist');
  assert.match(await page.locator('.mappick h4').textContent(), /调遣到哪座城池？/);
  assert.match(await page.locator('.mappick').textContent(), /点选地图上发光的城市/);
  const glow = await page.evaluate(() => [...document.querySelectorAll('.ctag.cand')].map((e) => e.firstChild.textContent));
  const nameOf = (id) => page.evaluate((id) => window.__game.G.cityName(id), id);
  assert.ok(glow.includes(await nameOf(open)), glow.join(' | '));
  assert.ok(!glow.includes(await nameOf(full)), `${await nameOf(full)} has 10 and must not glow`);
  await page.keyboard.press('Tab'); // the keys bring the list back, with the count
  const chip = page.locator('.mappick .chips .btn', { hasText: await nameOf(open) });
  assert.match(await chip.textContent(), /0\/10/);
  await chip.focus(); await page.keyboard.press('Enter'); // a keys player's pick (a mouse click would hide the list again)
  await page.waitForSelector('.modal');
  assert.match(await page.locator('.modal').first().textContent(), new RegExp(`选择调往${await nameOf(open)}的武将（还可进 10 人）`));
  await page.keyboard.press('Escape');
  assert.deepEqual(page.errors, []);
});
