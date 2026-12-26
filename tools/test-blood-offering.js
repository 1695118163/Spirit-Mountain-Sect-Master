#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

global.LS = {
  BAL: {
    cultivation: JSON.parse(fs.readFileSync(path.join(ROOT, 'data/cultivation.json'), 'utf8'))
  },
  S: { realm: { index: 0 }, mo_realm: { index: 0 }, path: 'xie' },
  util: {}
};
require(path.join(ROOT, 'js/battle.js'));

const battle = global.LS.battle;
const unit = { hpMax: 100, hp: 100, blood_offering: 5 };
const evilAttack = { path: 'xie', hp_cost_pct: 30, hp_cost_floor_pct: 0.1 };
const evilShield = { path: 'xie' };
const normalCard = { path: 'zheng' };

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

assert(battle.bloodOfferingMult(unit, evilAttack, false) === 1.6, '满层攻击应强化 60%');
assert(battle.bloodOfferingMult(unit, evilShield, true) === 1.5, '满层护盾应强化 50%');
assert(battle.bloodOfferingMult(unit, normalCard, false) === 1, '正道攻击不应受血祭强化');
assert(battle.bloodOfferingMult(unit, normalCard, true) === 1, '正道护盾不应受血祭强化');
assert(battle.cardHpCost({ hpMax: 100, hp: 40 }, evilAttack) === 12, '应扣除当前气血的 30%');
assert(battle.canPayCard(evilAttack, { hpMax: 100, hp: 1 }), '仅余 1 点气血时仍应允许施放');
assert(battle.cardHpCost({ hpMax: 100, hp: 1 }, evilAttack) === 0, '仅余 1 点气血时应保留最后 1 点');

console.log('PASS: 血祭满层攻击 +60%、护盾 +50%，且只强化魔道技能');
console.log('PASS: 当前气血百分比扣除正确，残血仍可施放且保留 1 点气血');
