// The 特殊计 (10 连环 … 15 奇门遁甲) an AI strategist may choose, for every officer, level and 知力 at the gate
// (feedback D221, 梦回小霸王@devblog, 2026-12-21: 马良 chose 水攻, 连弩 and 劫火, which the original never gives him).
// The oracle is the replayed decision data of the ROM (research/war-ai-decisions.json: `AAF8`, the 21 names at file
// 0x10C75 and where in them each 计 starts, counted from 0), not a list typed again here. Rules only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import * as G from '../src/core/game.js';
import { Field, STRATS, stratCount } from '../src/core/field.js';
const D = JSON.parse(readFileSync(new URL('../data/game-data.json', import.meta.url)));
G.setData(D);
const evidence = new URL('../../research/war-ai-decisions.json', import.meta.url);
const skip = existsSync(evidence) ? false : 'research/ is not in the open-source mirror';
const R = skip ? null : JSON.parse(readFileSync(evidence)), S = R?.special_strategies;

// The ids aiStrategy tries, in order, with every other condition met: `legal` notes each one and turns it down.
function tried(f, u, o) {
  const ids = [];
  Object.assign(f.O(u.id), { war: 90, soldiers: 1000, hp: 100, ...o });
  f.legal = (_, id) => { ids.push(id); return false; };
  assert.equal(f.aiStrategy(u, true), null);
  return ids;
}
function field() {
  const g = G.newGame(4, 1, 1), city = g.cities.find((c) => c.faction !== G.NONE && c.faction !== g.player && c.officers.length);
  const home = g.cities[g.factions[g.player].city], foe = city.officers[0];
  const f = new Field(g, { city: city.id, from: home.id, attacker: g.player, defender: city.faction, att: { ids: [home.officers[0]], gold: 0, rice: 999 }, def: { ids: [foe], gold: 0, rice: 999 } }, null);
  const u = f.units.find((x) => x.side === 'att'), t = f.units.find((x) => x.side === 'def');
  Object.assign(u, { x: 10, y: 10 }); Object.assign(t, { x: 11, y: 10 }); Object.assign(f.O(t.id), { soldiers: 1000 });
  f.pool.att = 99;
  return { f, u };
}

test('an AI strategist tries exactly the 特殊计 the original gives him (237 officers × 8 levels × 知力 91/92)', { skip }, () => {
  const names = S.officers.map((o) => o.id), wrong = [];
  assert.equal(names.length, 21);
  const expected = (id, level, int) => {
    const at = names.indexOf(id);
    if (at < 0 || int < S.minimum_intellect || level < S.minimum_level) return [];
    return S.priority.filter((s) => {
      const [, need] = Object.entries(S.unlock).find(([k]) => k.split(',').includes(String(s)));
      return level >= need.min_level && (need.only_officer_id != null ? id === need.only_officer_id : at >= need.table_suffix_start);
    });
  };
  const { f, u } = field(), was = u.id;
  for (let id = 0; id < D.officers.length; id++) {
    u.id = id;
    for (let level = 1; level <= 8; level++) for (const int of [91, 92]) {
      const got = tried(f, u, { level, int }), want = expected(id, level, int);
      if (String(got) !== String(want)) wrong.push(`${G.name(id)} (${id}) 等级 ${level} 知力 ${int}: ${got} for ${want}`);
    }
  }
  u.id = was;
  assert.deepEqual(wrong, []);
});

// 马良 by name, so the mirror keeps a guard too; and his player's list, which was right all along.
test('马良 stops at 十面埋伏 at any level, for the AI as for the player', () => {
  const { f, u } = field();
  u.id = D.officers.findIndex((o) => o.key === 'ma_liang');
  assert.ok(u.id >= 0);
  for (const level of [4, 5, 6, 7, 8]) {
    assert.deepEqual(tried(f, u, { level, int: 94 }), [10, 11], `level ${level}`);
    assert.equal(stratCount(u.id, { level, int: 94 }), 12, `level ${level}`);
  }
});

// The other tables of the war AI copied by hand into core/field.js, against the same data.
test('the war AI\'s step estimates and 计略 costs are the original\'s', { skip }, () => {
  const { f, u } = field(), armies = ['plain', 'mountain', 'water'];
  f.villages = [];
  for (const [soldiers, table] of [[1000, R.movement.big_table], [257, R.movement.small_table]]) for (let t = 0; t < 6; t++) for (const [i, army] of armies.entries()) {
    Object.assign(f.O(u.id), { soldiers, army }); f.terr = () => t;
    assert.equal(f.aiEstimate(u, 1, 1), table[t][i], `${soldiers} 兵, ${army}, terrain ${t}`);
  }
  assert.deepEqual(STRATS.map((s) => s.ai), R.strategies.map((s) => s.debit_table));
  assert.deepEqual(STRATS.map((s) => s.cost), R.strategies.map((s) => s.decision_min_mobility));
});
