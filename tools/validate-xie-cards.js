#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const cultivation = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/cultivation.json'), 'utf8'));
const fxSource = fs.readFileSync(path.join(ROOT, 'js/battle_fx.js'), 'utf8');
const fxCss = fs.readFileSync(path.join(ROOT, 'css/ms-upgrade.css'), 'utf8');
const cards = cultivation.battle_cards.my_cards;
const evil = cards.filter(card => card.path === 'xie');
const byId = new Map(cards.map(card => [card.id, card]));
let failures = 0;

global.LS = {};
require(path.join(ROOT, 'js/battle_fx.js'));
const classifyFx = global.LS.battleFx.xieFxType;

function check(ok, message) {
  if (!ok) {
    failures += 1;
    console.log('[FAIL] ' + message);
  }
}

const mirrors = {
  mo_tunazhang: 'tunazhang', mo_yujianshu: 'yujianshu', mo_pojunzhan: 'pojunzhan',
  mo_benming: 'benming', mo_xunleiji: 'xunleiji', mo_zhuifengjian: 'zhuifengjian',
  mo_jingangquan: 'jingangquan', mo_fentianjin: 'fentianjin', mo_xingchenzhi: 'xingchenzhi',
  mo_hunyuanyiqi: 'hunyuanyiqi', mo_dayan_shenlei: 'dayan_shenlei',
  mo_zhanxian_feidao: 'zhanxian_feidao'
};
const melee = new Set(['mo_tunazhang', 'mo_pojunzhan', 'mo_xunleiji', 'mo_zhuifengjian', 'mo_jingangquan', 'mo_fentianjin']);
const lifestealBaseline = {
  mo_wuxingshu: [16, 0, 4], mo_sanmeihuo: [15, 0, 4], mo_xuanbingjian: [15, 0, 4],
  mo_qingmuchan: [13, 0, 4], mo_gengjinrui: [15, 0, 4], mo_houtu_qing: [13, 0, 4],
  mo_qingtengfu: [22, 0, 4], mo_tianleipo: [38, 0, 3], mo_liaoyuanhuo: [36, 0, 3],
  mo_canghaitun: [36, 0, 3], mo_wulei_zhengfa: [90, 0, 3]
};

check(evil.length === 34, '魔道卡应为 34 张，实际 ' + evil.length);
check(new Set(evil.map(card => card.id)).size === evil.length, '魔道卡 id 不唯一');

for (const [evilId, normalId] of Object.entries(mirrors)) {
  const card = byId.get(evilId);
  const normal = byId.get(normalId);
  check(card && normal, evilId + ' 缺少镜像卡');
  if (!card || !normal) continue;
  check(card.dmg >= Math.ceil(normal.dmg * 1.75), evilId + ' 伤害未达到正道镜像的 175%');
  check(card.hp_cost_pct > 0 && card.hp_cost_pct <= 30, evilId + ' 耗血必须在 (0,30]');
}

for (const card of evil.filter(card => card.kind === 'defense')) {
  check(card.hp_cost_pct > 0 && card.hp_cost_pct <= 30, card.id + ' 护盾耗血必须在 (0,30]');
  check(card.block_heal_pct >= 75 && card.block_heal_pct <= 110, card.id + ' 挡伤回血应在可感知的 75%~110% 区间');
}

const sacrifices = evil.filter(card => card.blood_offering_gain > 0);
check(sacrifices.length === 4, '血祭技能应为 4 张，实际 ' + sacrifices.length);
for (const card of sacrifices) {
  check(card.hp_cost_pct > 0 && card.hp_cost_pct <= 30, card.id + ' 血祭耗血必须在 (0,30]');
  check(card.kind === 'heal' && !card.dmg && !card.shield, card.id + ' 必须是独立血祭类型，不兼带攻击或护盾');
}

for (const [id, expected] of Object.entries(lifestealBaseline)) {
  const card = byId.get(id);
  check(!!card, '缺少吸血技能 ' + id);
  if (card) check([card.dmg, card.hp_cost_pct, card.lifesteal_pct].every((value, i) => value === expected[i]), id + ' 吸血数值被改动');
}

const battle = cultivation.battle || {};
check(battle.blood_offering_max_layers === 5, '血祭上限应为 5 层');
check(battle.blood_offering_attack_pct_per_layer === 0.12, '每层攻击强化应为 12%');
check(battle.blood_offering_defense_pct_per_layer === 0.1, '每层护盾强化应为 10%');

for (const card of evil) {
  const type = card.kind === 'defense' || card.shield > 0 ? 'shield'
    : card.kind === 'heal' || card.blood_offering_gain > 0 ? 'buff'
      : melee.has(card.id) ? 'melee' : 'ranged';
  check(['shield', 'buff', 'melee', 'ranged'].includes(type), card.id + ' 未分配特效类型');
  check(classifyFx(card) === type, card.id + ' 实际特效分类错误：' + classifyFx(card) + '，应为 ' + type);
}
for (const marker of ['xie-ranged', "xieType === 'melee'", "xieType === 'shield'", "xieType === 'buff'", 'xieFxType']) {
  check(fxSource.includes(marker), 'battle_fx.js 缺少特效入口 ' + marker);
}
const ai = cultivation.battle_cards.ai_cards || {};
const cdIds = list => (list || []).map(boss => (boss.moves || []).find(move => move.cd)).filter(Boolean).map(move => move.id);
const normalBossIds = cdIds(ai.trial_bosses);
const xieBossIds = cdIds(ai.trial_bosses_xie);
const imperialIds = cdIds(ai.imperial_guards);
check(normalBossIds.length === 10 && normalBossIds.every(Boolean), '正道十组章节 Boss CD 招式缺少 id');
check(xieBossIds.length === 10 && xieBossIds.every(Boolean), '魔道十组章节 Boss CD 招式缺少 id');
check(imperialIds.length === 3 && imperialIds.every(Boolean), '帝路三招缺少 id');
check(new Set(normalBossIds.concat(xieBossIds, imperialIds)).size === 23, '章节/帝路招式 id 不唯一');
for (const id of normalBossIds.concat(xieBossIds, imperialIds)) check(fxSource.includes(id + ':'), '招式缺少 FX 映射: ' + id);
for (const boss of ai.trial_bosses_xie || []) {
  for (const move of boss.moves || []) if (move.cd) check(move.path === 'xie', boss.id + ' 的 CD 招式缺少 path=xie');
}
check(fxSource.includes("'反哺 +' + dmgEvent.blockHeal"), '挡伤回血缺少独立战斗飘字');
for (const selector of ['.proj-xie-ranged', '.bfx-xie-afterimage', '.bfx-xie-shield-cast', '.bfx-xie-buff', '.guard-xie']) {
  check(fxCss.includes(selector), 'ms-upgrade.css 缺少特效样式 ' + selector);
}

if (failures) {
  console.log('\nFAIL: ' + failures + ' 项');
  process.exit(1);
}
console.log('PASS: 34 张魔道卡全部归入远程/瞬移近战/护盾/血祭特效');
console.log('PASS: 非吸血攻击 >= 正道镜像 175%，所有新增耗血 <= 最大气血 30%');
console.log('PASS: 11 张吸血攻击数值未改，血祭 5 层攻防强化配置有效');
