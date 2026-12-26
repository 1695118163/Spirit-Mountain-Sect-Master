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
  LS.economy = { canAfford: () => false };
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

console.log('PASS: 一键升级覆盖正道连续升级、魔道血煞与魔道章节锁');
