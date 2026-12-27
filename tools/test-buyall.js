#!/usr/bin/env node
'use strict';

const assert = require('assert');
const path = require('path');

global.window = global;
global.window.addEventListener = () => {};
global.document = { addEventListener: () => {} };
global.LS = { util: { fmt: String } };
require(path.join(__dirname, '..', 'js', 'ui.js'));

function baseState(pathName) {
  return {
    path: pathName,
    realm: { index: 4 },
    resources: { lingqi: 100, lingshi: 100, danyao: 0 },
    xuesha: 100,
    buildings: {},
    mo_buildings_level: {},
    settings: { buyall: { mode: 'all', useStone: true, useDanyao: true } }
  };
}

function installNormal() {
  LS.S = baseState('zheng');
  LS.BAL = {
    pill: { cost_lingqi_per_pill: 50 },
    buildings: [{ id: 'field', unlock_realm: 0 }],
    mo_buildings: []
  };
  LS.economy = {
    buildingCost: () => ({ lingqi: 10 }),
    canAfford: cost => Object.keys(cost).every(key => LS.S.resources[key] >= cost[key]),
    buyBuilding: id => {
      const cost = LS.economy.buildingCost(id);
      if (!LS.economy.canAfford(cost)) return false;
      LS.S.resources.lingqi -= cost.lingqi;
      LS.S.buildings[id] = (LS.S.buildings[id] || 0) + 1;
      return true;
    }
  };
}

function installXie(chapter) {
  LS.S = baseState('xie');
  LS.S.xie_chapter = chapter;
  const defs = [
    { id: 'blood', unlock_realm: 0, chapter: 1 },
    { id: 'soul', unlock_realm: 0, chapter: 2 }
  ];
  LS.BAL = { pill: { cost_lingqi_per_pill: 50 }, buildings: [], mo_buildings: defs };
  LS.economy = { canAfford: () => false, moDanluXueshaCost: () => 2 };
  LS.path = {
    buildingUnlocked: def => LS.S.xie_chapter >= def.chapter,
    buildingCost: () => ({ lingshi: 10, xuesha: 10 }),
    buyBuilding: id => {
      const def = defs.find(item => item.id === id);
      if (!LS.path.buildingUnlocked(def) || LS.S.resources.lingshi < 10 || LS.S.xuesha < 10) return { ok: false };
      LS.S.resources.lingshi -= 10;
      LS.S.xuesha -= 10;
      LS.S.mo_buildings_level[id] = (LS.S.mo_buildings_level[id] || 0) + 1;
      return { ok: true };
    }
  };
}

installNormal();
let result = LS.ui.buyAllAffordable();
assert.deepStrictEqual(result, { n: 10, by: { field: 10 } });
assert.strictEqual(LS.S.resources.lingqi, 0);

installXie(1);
result = LS.ui.buyAllAffordable();
assert.deepStrictEqual(result, { n: 10, by: { blood: 10 } });
assert.strictEqual(LS.S.mo_buildings_level.soul, undefined);
assert.strictEqual(LS.S.xuesha, 0);

installXie(2);
result = LS.ui.buyAllAffordable();
assert.strictEqual(result.n, 10);
assert.strictEqual(result.by.blood, 5);
assert.strictEqual(result.by.soul, 5);

for (const side of ['zheng', 'xie']) {
  const reset = side === 'xie' ? () => installXie(2) : installNormal;
  reset();
  LS.S.settings.buyall.mode = 'one';
  assert.strictEqual(LS.ui.buyAllAffordable().n, 1);

  reset();
  LS.S.settings.buyall.mode = 'pill';
  result = LS.ui.buyAllAffordable();
  assert.strictEqual(result.n, side === 'xie' ? 9 : 5);
  assert.ok(LS.S.resources.lingqi >= 50);
  if (side === 'xie') assert.ok(LS.S.xuesha >= 2);

  reset();
  LS.S.settings.buyall.mode = 'pill';
  LS.S.resources.lingqi = 49;
  assert.strictEqual(LS.ui.buyAllAffordable().n, 0);

  reset();
  LS.S.settings.buyall.useStone = false;
  LS.S.settings.buyall.useDanyao = false;
  LS.S.resources.danyao = 8;
  if (side === 'zheng') LS.economy.buildingCost = () => ({ lingshi: 1 });
  assert.strictEqual(LS.ui.buyAllAffordable().n, 0);
  assert.strictEqual(LS.S.resources.lingshi, 100);
  assert.ok(LS.ui.buyAllAffordable().hold.includes(side === 'xie' ? '魔晶' : '灵石'));
  if (side === 'zheng') LS.economy.buildingCost = () => ({ danyao: 1 });
  else LS.path.buildingCost = () => ({ danyao: 1 });
  assert.strictEqual(LS.ui.buyAllAffordable().n, 0);
  assert.strictEqual(LS.S.resources.danyao, 8);
  assert.match(LS.ui.buyAllAffordable().hold, /设置.*丹药/);
}

console.log('PASS: 正魔连续升级、章节锁、不动币种与丹药、留丹燃料、一次只升一级');
