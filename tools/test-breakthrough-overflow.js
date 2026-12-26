#!/usr/bin/env node
'use strict';

const path = require('path');
const balance = require('../data/balance.json');

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

global.LS = {
  BAL: balance,
  economy: {},
  save: { save: () => {} },
  S: {
    path: 'zheng',
    realm: { index: 0 },
    mo_realm: { index: 0, progress: 0 },
    resources: { xiufu: balance.realms[1].need_xp + 123, lingshi: 0 },
    xuesha: 1000,
    dao_heart: 0,
    xinmo: 0,
    equip: { weapon: null, technique: null },
    prestige: { lifetime_best_realm: 0 },
    bt: { fail_streak: 0, fail_cooldown_until: 0 },
    stagnation: { since: 0, fired_for_realm: -1 },
    stats: { breakthroughs: 0 }
  }
};

require(path.join(__dirname, '..', 'js', 'realm.js'));
require(path.join(__dirname, '..', 'js', 'path.js'));

assert(global.LS.realm.doBreakthrough({ forceSuccess: true }), '正道突破未成功');
assert(global.LS.S.resources.xiufu === 123, '正道突破未保留溢出修为');

global.LS.S.path = 'xie';
global.LS.S.realm.index = 4;
global.LS.S.mo_realm.index = 0;
const moNeed = global.LS.path.moNeed(1);
global.LS.S.resources.xiufu = moNeed.xiufu + 456;
const bloodBefore = global.LS.S.xuesha;

const result = global.LS.path.moBreakthrough(true);
assert(result.ok && result.success, '魔道突破未成功');
assert(global.LS.S.resources.xiufu === 456, '魔道突破未保留溢出修为');
assert(global.LS.S.xuesha === bloodBefore - moNeed.xuesha, '魔道突破血煞扣除异常');

console.log('PASS: 正道、魔道突破只消耗门槛并保留溢出修为');
