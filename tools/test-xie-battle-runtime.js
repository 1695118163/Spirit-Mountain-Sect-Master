#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const cultivation = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/cultivation.json'), 'utf8'));
const balance = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/balance.json'), 'utf8'));
const evilIds = cultivation.battle_cards.my_cards.filter(card => card.path === 'xie').map(card => card.id);

global.setTimeout = () => 0;
global.LS = {
  BAL: Object.assign(balance, { cultivation }),
  util: { numToCn: String, fmtGameDate: () => '测试日' },
  state: { spiritRootMult: () => 1, changeDaoHeart: () => {} },
  save: { save: () => {} },
  ui: {
    showBattleArena: (info, start) => start(), showBattleScreen: () => {},
    updateBattleHP: () => {}, updateBattleShields: () => {}, updateBattleQi: () => {},
    updateBattleRound: () => {}, renderBattleHands: () => {}, renderDiscipleSkills: () => {},
    showBattleIntent: () => {}, battleLog: () => {}, battleAppend: () => {}, toast: () => {}
  },
  battleFx: { play: () => {}, setShield: () => {}, intent: () => {}, kick: () => {}, down: () => {} }
};
global.LS.S = {
  path: 'xie', realm: { index: 8 }, mo_realm: { index: 5 }, dao_heart: 50,
  created_at: 0, equip: { weapon: 'qingfeng', technique: 'changchun' },
  spirit_root: { element: '火' }, pill_toxic: 0, weather_state: { kind: 'clear' },
  resources: { lingshi: 1000 }, xuesha: 250,
  game_days: 1, honor: 0, record: { win: 0, lose: 0 }, seen_hints: { battle_guide: 1 },
  mo_cards_owned: evilIds,
  deck: ['mo_tunazhang', 'mo_yujianshu', 'mo_pojunzhan', 'mo_wuxingshu', 'mo_sanmeihuo', 'mo_hutigangqi', 'mo_jinzhongzhao', 'mo_zhoutian']
};

require(path.join(ROOT, 'js/battle.js'));
const battle = global.LS.battle;

function assert(ok, message) {
  if (!ok) throw new Error(message);
}
function begin() {
  battle.challengeSenior('easy');
  assert(battle.active && battle.active.phase === 'my', '魔道斗法未正常开始');
  battle.active.my.qi = 99;
  return battle.active;
}
function cardIndex(active, id) {
  const index = active.my.hand.findIndex(card => card.id === id);
  assert(index >= 0, '手牌缺少 ' + id);
  return index;
}

let active = begin();
battle.playCard(cardIndex(active, 'mo_zhoutian'));
assert(active.my.blood_offering === 1, '血祭技能未增加层数');
assert(active.my.hp === active.my.hpMax - Math.round(active.my.hpMax * 0.15), '满血施放时应扣除当前气血 15%');
battle.abort();

active = begin();
active.my.hp = 20;
battle.playCard(cardIndex(active, 'mo_zhoutian'));
assert(active.my.hp === 17, '残血施放时应按当前气血扣除 15%');
battle.abort();

active = begin();
active.my.blood_offering = 5;
battle.playCard(cardIndex(active, 'mo_hutigangqi'));
assert(active.my.shield === Math.round(11 * 1.5), '满层血祭未将护盾强化 50%');
battle.abort();

active = begin();
active.my.blood_offering = 5;
const targetHp = active.op.hp;
const attack = active.my.hand[cardIndex(active, 'mo_tunazhang')];
const originalRandom = Math.random;
Math.random = () => 0.5;
battle.playCard(cardIndex(active, 'mo_tunazhang'));
Math.random = originalRandom;
assert(targetHp - active.op.hp === Math.round(attack.dmgFinal * 1.6), '满层血祭未将魔道攻击强化 60%');
battle.abort();

active = begin();
const fleeResult = battle.flee();
assert(fleeResult.ok && fleeResult.lingshi === 100 && fleeResult.xuesha === 25, '逃跑未按当前魔晶与血煞的 10% 结算');
assert(global.LS.S.resources.lingshi === 900 && global.LS.S.xuesha === 225, '逃跑资源扣除结果不正确');
assert(!battle.active && global.LS.S.record.lose === 1, '逃跑后战斗状态或败绩未正确结算');

console.log('PASS: 魔道斗法可启动，血祭实战叠层与当前气血扣除正确');
console.log('PASS: 满层血祭经 playCard 实际强化攻击 60%、护盾 50%');
console.log('PASS: 逃跑扣除当前魔晶与血煞 10%，并正确结束战斗');
