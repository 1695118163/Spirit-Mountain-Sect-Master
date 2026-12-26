#!/usr/bin/env node
'use strict';

const path = require('path');
const balance = require('../data/balance.json');

global.LS = {
  BAL: balance,
  util: { clamp: (value, min, max) => Math.max(min, Math.min(max, value)) },
  state: { spiritRootMult: () => 1 },
  save: { save: () => {} },
  S: {
    path: 'xie',
    realm: { index: 4 },
    mo_realm: { index: 4 },
    mo_buildings_level: { xuechi: 3 },
    resources: { lingshi: 1e9, xiufu: 1e9 },
    buildings: { tunafa: 3 },
    settings: { difficulty: 'normal' },
    prestige: { bought: [] },
    perm_bonus: { all: 0, xiufu: 0 },
    buffs: [],
    equip: { weapon: null, technique: null },
    spirit_root: null,
    xuesha: 1e5,
    xie_chapter: 3,
    stats: { breakthroughs: 0 }
  }
};

require(path.join(__dirname, '..', 'js', 'path.js'));
require(path.join(__dirname, '..', 'js', 'economy.js'));

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

const xuechiDef = balance.mo_buildings.find(b => b.id === 'xuechi');
const cost = global.LS.path.buildingCost('xuechi');
const expectedLingshi = Math.floor(xuechiDef.base_cost.lingshi * Math.pow(xuechiDef.cost_growth, 3));
const expectedXuesha = Math.floor(xuechiDef.base_cost.xuesha * Math.pow(xuechiDef.cost_growth_by_resource.xuesha, 3));
assert(cost.lingshi === expectedLingshi,
  '血池魔晶成本应按 ' + xuechiDef.cost_growth + ' 曲线增长，期望 ' + expectedLingshi + '，实际 ' + cost.lingshi);
assert(cost.xuesha === expectedXuesha,
  '血池血煞成本应按独立的 ' + xuechiDef.cost_growth_by_resource.xuesha + ' 缓曲线增长，期望 ' + expectedXuesha + '，实际 ' + cost.xuesha);
assert(global.LS.path.growthMult() === balance.mo_realms[4].growth_mult, '化魔阶段成长乘算未生效');
const rate3 = global.LS.path.xueshaRate();
assert(Number.isFinite(rate3) && rate3 > 0, '化魔阶段血池产速应为正数，实际 ' + rate3);
global.LS.S.mo_buildings_level.xuechi = 6;
const rate6 = global.LS.path.xueshaRate();
global.LS.S.mo_buildings_level.xuechi = 3;
// 血池每级同时提供 all_mult_per_level，因此产速按 level×(1+all_mult×level) 增长
const allMult = xuechiDef.effects.all_mult_per_level || 0;
const expectedRatio = (6 * (1 + allMult * 6)) / (3 * (1 + allMult * 3));
assert(Math.abs(rate6 / rate3 - expectedRatio) < 1e-9,
  '血池产速应按等级与 all_mult 复合增长，期望倍率 ' + expectedRatio.toFixed(6) + '，实际 ' + (rate6 / rate3).toFixed(6));
const expectedXueshaNeed = balance.mo_realms[5].need_xuesha;
assert(global.LS.path.moNeed(5).xuesha === expectedXueshaNeed,
  '化魔突破魔君的血煞门槛应为 ' + expectedXueshaNeed + '，实际 ' + global.LS.path.moNeed(5).xuesha);
global.LS.S.path = 'zheng';
const normalClickXp = global.LS.economy.clickXpGain();
global.LS.S.path = 'xie';
assert(global.LS.economy.clickXpGain() === normalClickXp * 2.5, '化魔倍率未作用于手动炼血修为');

console.log('PASS: 魔道建筑采用 1.8/1.45 双资源曲线，化魔成长与血煞产速生效');
console.log('PASS: 化魔突破魔君需要 ' + expectedXueshaNeed + ' 血煞');
