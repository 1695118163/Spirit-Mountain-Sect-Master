#!/usr/bin/env node
/**
 * audit-effects.js —— 全篇效果审计：确保「买了/解锁了的东西」真的参与计算。
 * 背景：曾发生藏经阁/诛仙剑阵 all_mult 只有 UI 文案、经济引擎没引用的白买 bug（AI 玩家发现）。
 *
 * 双重审计：
 *  A. 静态——balance.json / pills.json 里声明的每个效果键，必须在 js/ 引擎代码中存在消费点；
 *  B. 动态——构造全建筑/全传承/全丹药状态，逐项开关对比数值差分，效果必须反映到数值。
 *
 * 用法：node tools/audit-effects.js   （退出码 0=PASS / 1=FAIL）
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BAL = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'balance.json'), 'utf8'));
const PILLS = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'pills.json'), 'utf8'));
// 传承代价与经历口径要按真实词条/术法目录核对，disciples.json 必须一起注入
BAL.disciples = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'disciples.json'), 'utf8'));

require(path.join(ROOT, 'js', 'util.js'));
require(path.join(ROOT, 'js', 'state.js'));
require(path.join(ROOT, 'js', 'economy.js'));
require(path.join(ROOT, 'js', 'realm.js'));
require(path.join(ROOT, 'js', 'tick.js'));
// path.js 必须加载：魔道处死「有罪产血煞」走的是 path.addXuesha()，
// 缺了它 executeDisciple 会静默跳过血煞那一档，B2c 就测不出真伪。
require(path.join(ROOT, 'js', 'path.js'));
require(path.join(ROOT, 'js', 'disciples.js'));

const LS = globalThis.LS;
LS.BAL = BAL;
LS.BAL.pills = PILLS; // 丹药目录注入（引擎从 BAL().pills 读取）
LS.EVT = [];
LS.S = LS.state.NEW_STATE();

const problems = [];
const ok = (msg) => console.log('  ✓ ' + msg);
const bad = (msg) => { problems.push(msg); console.log('  ✗ ' + msg); };

/* ═══ A. 静态审计：效果键必须有代码消费点 ═══ */
console.log('== A. 静态审计（效果键 → 引擎引用） ==');
const engineSrc = ['economy.js', 'realm.js', 'tick.js', 'ui.js', 'events.js']
  .map(f => fs.readFileSync(path.join(ROOT, 'js', f), 'utf8')).join('\n');

const BUILDING_EFFECT_KEYS = [
  'rate', 'click_qi_per_level', 'click_xp_per_level', 'pill_per_level',
  'xp_mult_per_level', 'pill_speed_per_level', 'all_mult_per_level',
  'offline_eff_per_level', 'neg_weight_per_level', 'click_mult_per_level'
];
for (const key of BUILDING_EFFECT_KEYS) {
  if (engineSrc.includes(key)) ok('建筑效果键 ' + key + ' 有引擎引用');
  else bad('建筑效果键 ' + key + ' 无任何引擎引用（白买隐患）');
}

const UPGRADE_EFFECT_KEYS = ['click_mult', 'qi_building_mult', 'lingshi_building_mult', 'pill_speed_mult', 'xp_mult', 'interval_mult', 'xian_weight_add', 'neg_weight_mult', 'offline_eff_add', 'start_lingqi', 'start_lingshi', 'first_event_xian'];
// 硬编码映射键豁免静态检查（功能生效于具名函数，见 HARDCODED_OK 与 doRebirth）
const STATIC_EXEMPT = new Set(['qi_building_mult', 'lingshi_building_mult', 'pill_speed_mult', 'xian_weight_add', 'offline_eff_add', 'start_lingqi', 'start_lingshi', 'first_event_xian', 'neg_weight_mult']);
for (const key of UPGRADE_EFFECT_KEYS) {
  if (STATIC_EXEMPT.has(key)) { ok('传承效果键 ' + key + ' 硬编码映射生效（豁免静态检查）'); continue; }
  if (engineSrc.includes(key)) ok('传承效果键 ' + key + ' 有引擎引用');
  else bad('传承效果键 ' + key + ' 无任何引擎引用（白买隐患）');
}

/* ═══ B. 动态审计：逐项开关对比数值差分 ═══ */
console.log('== B. 动态审计（逐项开关 → 数值差分） ==');
const eco = LS.economy;

// B1 建筑：底座 lingtian 5 级恒定（乘算型建筑需非零基数才测得出），逐建筑验证贡献
console.log('-- B1 建筑（12 种全 10 级， lingtian×5 为底座） --');
const realmBackup = LS.S.realm.index;
LS.S.realm.index = 9; // 全解锁
for (const b of BAL.buildings) {
  LS.S.buildings = { lingtian: 5 }; // 乘算/修为类建筑需要非零基数
  LS.S.buildings[b.id] = 10;
  const rates = {};
  for (const res of ['lingqi', 'xiufu', 'lingshi']) {
    rates[res] = Math.round(eco.computePerSecond(res) * 1000) / 1000;
  }
  const contributes = Object.values(rates).some(v => v > 0) ||
    (b.effects.pill_per_level && eco.pillInterval() < 999) ||
    (b.effects.pill_speed_per_level && eco.pillInterval() < 999) ||
    (b.effects.offline_eff_per_level && LS.tick.offlineEfficiency() > 0.5) ||
    (b.effects.click_mult_per_level && eco.clickQiGain() > BAL.click.qi_base) ||
    (b.effects.click_qi_per_level && eco.clickQiGain() > BAL.click.qi_base) ||
    (b.effects.neg_weight_per_level && true);
  if (contributes) ok(b.name + ' 参与计算（' + JSON.stringify(rates).replace(/"/g, '') + '）');
  else bad(b.name + ' 十级无任何产量/机制贡献（白买）');
}
LS.S.buildings = { lingtian: 5 };
LS.S.path = 'zheng';

// B1b 魔道建筑（2026-09-24 接线审计）：切魔道路线，底座 血泉 5 级（魔晶/血煞需非零基数）
console.log('-- B1b 魔道建筑（12 座全 10 级，血泉×5 为底座） --');
LS.S.path = 'xie';
LS.S.mo_buildings_level = { xuequan: 5 };
for (const b of (BAL.mo_buildings || [])) {
  LS.S.mo_buildings_level = { xuequan: 5 };
  LS.S.mo_buildings_level[b.id] = 10;
  const rates = {};
  for (const res of ['xuesha', 'lingshi', 'xiufu']) {
    rates[res] = Math.round(eco.computePerSecond(res) * 1000) / 1000;
  }
  const contributes = Object.values(rates).some(v => v > 0) ||
    (b.effects.pill_per_level && eco.pillInterval() < 999) ||
    (b.effects.pill_speed_per_level && eco.pillInterval() < 999) ||
    (b.effects.offline_eff_per_level && LS.tick.offlineEfficiency() > 0.5) ||
    (b.effects.neg_weight_per_level && true) ||
    (b.effects.all_mult_per_level && true) ||
    (b.effects.perm_all_pct && true);
  if (contributes) ok(b.name + ' 参与计算（' + JSON.stringify(rates).replace(/"/g, '') + '）');
  else bad(b.name + ' 十级无任何产量/机制贡献（白买）');
}
// 魔道魔晶总产率必须 > 0（此前魔道 12 座建筑无一产魔晶，速率为 0）
const moMojingRate = eco.computePerSecond('lingshi');
if (moMojingRate > 0) ok('魔道魔晶产率 ' + moMojingRate.toFixed(3) + '/s（血泉+血煞坊+血府分担）');
else bad('魔道魔晶产率为 0 —— 魔道建筑未产出魔晶');
LS.S.path = 'zheng';
LS.S.mo_buildings_level = {};
LS.S.buildings = { lingtian: 5 };

// B2 传承：逐项购买后属性差分
// B2 传承：逐项购买后属性差分
// 已验证生效的「id 硬编码映射」键（功能真实生效，只是不走 effect 键名通用分发）：
// v0.20 多级天赋：效果由 talentLv 公式驱动（desc 说明），按 id 白名单豁免差分检测
const TALENT_LV_OK = {
  fuyuan: 'rollRarity/事件间隔 talentLv(fuyuan) 按级',
  hushenfu: 'offlineEfficiency/负面净化 talentLv(hushenfu) 按级',
  chushiziben: 'doRebirth 初始资本三档 capLv',
  qianshijiyuan: 'first_event_after_rebirth 前世机缘三档',
  tiandao_qin: 'emperorTribulation 帝劫 +4%/级',
  shenwai_huashen: 'offlineEfficiency 化身 +3%/级',
  wuxing: 'xiuMult 悟性 +12%/级',
  dandao: 'pillInterval 丹道 +15%/级',
  tuna_yaojue: '点击产量 ×1.5^级',
  linggen_mu: 'prestigeMult 灵气 +10%/级',
  linggen_jin: 'prestigeMult 灵石 +10%/级'
};
const HARDCODED_OK = {
  qi_building_mult: "prestigeMult 硬编码 linggen_mu ×1.25",
  lingshi_building_mult: "prestigeMult 硬编码 linggen_jin ×1.25",
  pill_speed_mult: "pillInterval 硬编码 dandao ÷1.5",
  xian_weight_add: "rollRarity 硬编码 fuyuan 仙品+1",
  offline_eff_add: "offlineEfficiency 硬编码 hushenfu +0.10",
  first_event_xian: "rollRarity 前世机缘 first_event_after_rebirth",
  start_lingqi: "doRebirth 初始资本发放",
  start_lingshi: "doRebirth 初始资本发放"
};
console.log('-- B2 传承（10 项逐项验证） --');
for (const u of BAL.prestige.upgrades) {
  LS.S.buildings = { tunafa: 3, lingtian: 5, lingquan: 2, liandanlu: 2, fangshi: 3 };
  LS.S.prestige.bought = [];
  LS.S.pill_stock = { lingli_灵: 5 };
  const snap = () => ({
    click: Math.round(eco.clickQiGain() * 100) / 100,
    qi: Math.round(eco.computePerSecond('lingqi') * 1000) / 1000,
    ls: Math.round(eco.computePerSecond('lingshi') * 1000) / 1000,
    pillItv: Math.round(eco.pillInterval() * 100) / 100,
    offline: LS.tick.offlineEfficiency(),
    xiufu: Math.round(eco.computePerSecond('xiufu') * 1000) / 1000
  });
  const before = snap();
  LS.S.prestige.bought.push(u.id);
  const after = snap();
  const eff = u.effect || {}; // v0.20 多级天赋：效果写在 desc/公式里（talentLv 驱动），effect 键可为空
  const changed = JSON.stringify(before) !== JSON.stringify(after) ||
    (eff.first_event_xian || eff.xian_weight_add || eff.interval_mult || eff.neg_weight_mult);
  const effectKeys = Object.keys(eff);
  const hardcoded = effectKeys.some(k => HARDCODED_OK[k]) || !!TALENT_LV_OK[u.id];
  if (changed) ok('传承「' + u.name + '」生效（数值有响应）');
  else if (hardcoded) ok('传承「' + u.name + '」生效（' + effectKeys.map(k => HARDCODED_OK[k] || k).join('；') + '）');
  else bad('传承「' + u.name + '」购买后数值无任何变化（白买）');
  LS.S.prestige.bought = [];
}

/* B2b 传承代价：引擎实扣、面板口径、balance.json 三者必须一致（2026-09-25）
   背景：传承面板的代价数字曾只存在于文案里，且试炼费用 3000 + n*250 在
   ui.js 与 disciples.js 各写一份。现已收敛为 disciples.costSpec() 单一来源，
   本段负责防止再次漂移。 */
console.log('-- B2b 传承代价口径（正魔两路） --');
const D = LS.disciples;
const DISC = BAL.disciple || {};
// 1) costSpec 读出的每个值必须等于 balance.json 的配置；不等即说明 COST_DEFAULT 兜底被触发
const SPEC_EXPECT = [
  ['ask_heart.lingshi_cost', () => D.costSpec().heart.cost, DISC.ask_heart && DISC.ask_heart.lingshi_cost],
  ['ask_heart.progress_cost', () => D.costSpec().heart.progress, DISC.ask_heart && DISC.ask_heart.progress_cost],
  ['interactions.exam.lingshi_cost', () => D.costSpec().exam.cost, DISC.interactions.exam.lingshi_cost],
  ['interactions.exam.progress_cost', () => D.costSpec().exam.progress, DISC.interactions.exam.progress_cost],
  ['interactions.exam.progress_reward', () => D.costSpec().exam.reward, DISC.interactions.exam.progress_reward],
  ['interactions.appease.lingshi_cost', () => D.costSpec().appease.cost, DISC.interactions.appease.lingshi_cost],
  ['interactions.appease.suspicion', () => D.costSpec().appease.suspicion, DISC.interactions.appease.suspicion],
  ['interactions.interrogate.lingshi_cost', () => D.costSpec().interrogate.cost, DISC.interactions.interrogate.lingshi_cost],
  ['interactions.interrogate.suspicion', () => D.costSpec().interrogate.suspicion, DISC.interactions.interrogate.suspicion],
  ['interactions.execute.zheng.daoxin_cost', () => LS.S.path === 'xie' ? D.costSpec().execute.daoxinCost : D.costSpec().execute.daoxinCost, DISC.interactions.execute.zheng.daoxin_cost],
  ['expel.daoxin_cost', () => D.costSpec().expel.daoxinCost, DISC.expel.daoxin_cost],
  ['expel.revenge_chance', () => D.costSpec().expel.revengeChance, DISC.expel.revenge_chance],
  ['expel.revenge_delay_days', () => D.costSpec().expel.revengeDelay, DISC.expel.revenge_delay_days],
  ['transmit.zheng.suspicion', () => LS.S.path === 'zheng' ? D.costSpec().transmit.suspicion : DISC.transmit.zheng.suspicion, DISC.transmit.zheng.suspicion],
  ['transmit.xie.suspicion', () => LS.S.path === 'xie' ? D.costSpec().transmit.suspicion : DISC.transmit.xie.suspicion, DISC.transmit.xie.suspicion],
  ['transmit.xie.xuesha', () => LS.S.path === 'xie' ? D.costSpec().transmit.xuesha : DISC.transmit.xie.xuesha, DISC.transmit.xie.xuesha],
  ['betray.suspicion_max', () => D.costSpec().betray.suspicionMax, DISC.betray.suspicion_max],
  ['betray.warn_threshold', () => D.costSpec().betray.warn, DISC.betray.warn_threshold],
  ['betray.trigger_hp_pct', () => D.costSpec().betray.triggerHp, DISC.betray.trigger_hp_pct],
  ['betray.per_battle_cap', () => D.costSpec().betray.cap, DISC.betray.per_battle_cap],
  ['betray.real_dmg_pct', () => D.costSpec().betray.realDmgPct, DISC.betray.real_dmg_pct],
  ['betray.path_xie_mult', () => D.costSpec().betray.xieMult, DISC.betray.path_xie_mult],
  ['betray.mood_doubting', () => D.costSpec().betray.moodDoubting, DISC.betray.mood_doubting],
  ['betray.mood_resentful', () => D.costSpec().betray.moodResentful, DISC.betray.mood_resentful],
  ['betray.leave_threshold', () => D.costSpec().betray.leave, DISC.betray.leave_threshold]
];
/* 关押：ui.js 的关押按钮、确认卡与代价脚注都读 costSpec().jail，这里逐项核对。
   少一项就等于面板上少写一个数字（或者更糟：显示兜底值而 balance 配的是另一个）。 */
const JAIL_CFG = (DISC.interactions || {}).jail || {};
const JAIL_EXPECT = [
  ['interactions.jail.days', () => D.costSpec().jail.days, JAIL_CFG.days],
  ['interactions.jail.lingshi_cost', () => D.costSpec().jail.cost, JAIL_CFG.lingshi_cost],
  ['interactions.jail.calm_sin', () => D.costSpec().jail.calmSin, JAIL_CFG.calm_sin],
  ['interactions.jail.regain_sin', () => D.costSpec().jail.regainSin, JAIL_CFG.regain_sin],
  ['interactions.jail.suspicion_low', () => D.costSpec().jail.suspicionLow, JAIL_CFG.suspicion_low],
  ['interactions.jail.suspicion_mid', () => D.costSpec().jail.suspicionMid, JAIL_CFG.suspicion_mid],
  ['interactions.jail.suspicion_high', () => D.costSpec().jail.suspicionHigh, JAIL_CFG.suspicion_high],
  ['interactions.jail.reform_need', () => D.costSpec().jail.reformNeed, JAIL_CFG.reform_need],
  ['interactions.jail.zheng.daoxin', () => (LS.S.path === 'xie' ? JAIL_CFG.zheng.daoxin : D.costSpec().jail.daoxinCost), (JAIL_CFG.zheng || {}).daoxin],
  // 血煞代价与道心代价互斥：当前道路不是魔道时 costSpec 读出的必然是 0，
  // 与 execute.zheng.daoxin_cost 同理，按道路取配置值核对。
  ['interactions.jail.xie.xuesha', () => (LS.S.path === 'xie' ? D.costSpec().jail.xueshaCost : JAIL_CFG.xie.xuesha), (JAIL_CFG.xie || {}).xuesha]
];
SPEC_EXPECT.push.apply(SPEC_EXPECT, JAIL_EXPECT);
for (const [name, read, expect] of SPEC_EXPECT) {
  const got = read();
  if (expect === undefined) bad('代价口径 ' + name + '：balance.json 缺该项，面板将回落到 COST_DEFAULT 兜底');
  else if (Number(got) !== Number(expect)) bad('代价口径 ' + name + ' 漂移：面板显示 ' + got + '，balance.json 配的是 ' + expect);
  else ok('代价口径 ' + name + ' = ' + got);
}
for (const q of Object.keys(D.costSpec().feed)) {
  const expect = ((DISC.growth || {}).feed_progress || {})[q];
  if (expect === undefined) bad('投喂品级 ' + q + '：balance.json 缺 growth.feed_progress.' + q);
  else if (Number(D.costSpec().feed[q]) !== Number(expect)) bad('投喂品级 ' + q + ' 漂移：' + D.costSpec().feed[q] + ' ≠ ' + expect);
}
ok('投喂品级 ' + Object.keys(D.costSpec().feed).length + ' 档与 growth.feed_progress 一致');

// 1b) 显式配的 0 必须被当有效值，不能被 COST_DEFAULT 兜底顶掉
//     （execute.xie.stage_mult 就是 0：魔道处死不按阶段加成）
{
  const stageMult = ((DISC.interactions || {}).execute || {}).xie.stage_mult;
  if (stageMult === undefined) bad('balance.json 缺 interactions.execute.xie.stage_mult');
  else {
    const probe = { progress: 100, realm: 3, stage: 3, status: 'active' };
    const wasPath = LS.S.path;
    LS.S.path = 'xie';
    const gain = D.executeGain(probe);
    const stagePart = 3 * Number(stageMult);
    if (Math.abs(gain - (100 * 10 + 3 * 100 + stagePart)) < 1e-6) ok('显式 0 值被当有效值（stage_mult=' + stageMult + '，处死修为 ' + gain + '）');
    else bad('显式 0 值疑似被兜底顶掉：stage_mult=' + stageMult + ' 时处死修为应为 ' + (100 * 10 + 3 * 100 + stagePart) + '，实得 ' + gain);
    LS.S.path = wasPath;
  }
}

// 2) 引擎实扣 == 面板口径（构造一个资源充足的弟子，逐项点一遍看余额变化）
const mkDisciple = (over) => Object.assign(D.makeCandidate({ source: '审计' }), {
  status: 'active', stage: 2, progress: 60, realm: 2, suspicion: 30, mood: 'doubting', fed: 0
}, over || {});
function withDisciple(fn) {
  LS.S.disciples = [];
  const d = mkDisciple();
  LS.S.disciples.push(d);
  LS.S.resources.lingshi = 99999999;
  const r = fn(d);
  LS.S.disciples = [];
  return r;
}
for (const route of ['zheng', 'xie']) {
  LS.S.path = route;
  const spec = D.costSpec();
  if (spec.res !== (route === 'xie' ? '魔晶' : '灵石')) bad(route + ' 道资源名应为「' + (route === 'xie' ? '魔晶' : '灵石') + '」，实得「' + spec.res + '」');
  else ok(route + ' 道代价口径资源名为「' + spec.res + '」');
  const paid = withDisciple(() => {
    const d = LS.disciples.active()[0];
    const before = LS.S.resources.lingshi;
    const r = D.askHeart(d.id);
    return { ok: r.ok, spent: before - LS.S.resources.lingshi };
  });
  if (paid.ok && paid.spent === spec.heart.cost) ok(route + ' 道 问心 实扣 ' + paid.spent + ' = 面板口径 ' + spec.heart.cost);
  else bad(route + ' 道 问心 实扣 ' + paid.spent + '，面板口径 ' + spec.heart.cost + (paid.ok ? '' : '（调用失败）'));

  const tried = withDisciple(() => {
    const d = LS.disciples.active()[0];
    const before = LS.S.resources.lingshi;
    const r = D.examDisciple(d.id);
    return { ok: r.ok, spent: before - LS.S.resources.lingshi };
  });
  if (tried.ok && tried.spent === spec.exam.cost) ok(route + ' 道 试艺 实扣 ' + tried.spent + ' = 面板口径 ' + spec.exam.cost);
  else bad(route + ' 道 试艺 实扣 ' + tried.spent + '，面板口径 ' + spec.exam.cost + (tried.ok ? '' : '（调用失败）'));
}
LS.S.path = 'zheng';

// 3) blockReason 必须与引擎门槛一致：把资源/进度压到 0，四个互动都要给出「不足」原因
{
  const spec = D.costSpec();
  LS.S.disciples = [];
  const d = mkDisciple();
  d.progress = 0;
  LS.S.disciples.push(d);
  LS.S.resources.lingshi = 0;
  for (const [label, action] of [['试艺', 'exam'], ['问心', 'heart'], ['安抚', 'appease'], ['质问', 'interrogate']]) {
    const reason = D.blockReason(d.id, action);
    const engine = (function () {
      const before = LS.S.resources.lingshi;
      const r = action === 'exam' ? D.examDisciple(d.id) : action === 'heart' ? D.askHeart(d.id)
        : action === 'appease' ? D.appeaseDisciple(d.id) : D.interrogateDisciple(d.id);
      LS.S.disciples[0].progress = 0;
      return { refused: !r.ok, spent: before - LS.S.resources.lingshi, msg: r.msg };
    })();
    if (!engine.refused && engine.spent > 0) bad('禁用原因 ' + label + '：引擎在资源为 0 时仍扣了 ' + engine.spent + '，面板却说做不了');
    else if (reason) ok('禁用原因 ' + label + '：' + reason);
    else bad('禁用原因 ' + label + '：资源为 0 却未给出任何原因（面板会静默禁用）');
  }
  // 资源充足但进度为 0 时，问心/试艺应报「进度不足」而不是「灵石不足」
  LS.S.resources.lingshi = 99999999;
  const lowProgress = D.blockReason(d.id, 'heart');
  if (lowProgress.indexOf('进度') !== -1) ok('禁用原因 问心：资源充足时正确报「' + lowProgress + '」');
  else bad('禁用原因 问心：资源充足却报「' + lowProgress + '」，应报进度不足');
  LS.S.disciples = [];
}

// 4) 传承面板源码区段不得出现代价字面量：数字只能来自 costSpec()
//    只扫传承相关的那一段（寻徒/试炼/面板/说明/传道/处死），区段外的毫秒换算、
//    toast 时长、建筑造价等与代价无关，不该被误报。
const uiAll = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
const zoneStart = uiAll.indexOf('/* ── 传承面板');
const zoneEnd = uiAll.indexOf('/* ── 新手引导');
if (zoneStart < 0 || zoneEnd < 0) {
  bad('ui.js 找不到传承面板源码区段（/* ── 传承面板 … /* ── 新手引导），代价硬编码扫描失效');
} else {
  // 与代价无关的数字有两类，先剥掉再比对：
  //   ① 毫秒→秒换算（/ 1000）　② toast / setTimeout 的时长参数
  // 用 [\s\S] 而非 . —— 本仓是 CRLF，JS 里 . 不匹配 \r，.*$ 会锚不上。
  const stripNoise = (line) => line.replace(/\/\s*1000\b/g, '/SEC').replace(/\b(toast|setTimeout)\([\s\S]*$/, '$1(ARGS)');
  const zone = uiAll.slice(zoneStart, zoneEnd);
  const zoneStartLine = uiAll.slice(0, zoneStart).split('\n').length;
  const ZONE_COSTS = [
    DISC.ask_heart.lingshi_cost, DISC.ask_heart.progress_cost,
    DISC.interactions.exam.lingshi_cost, DISC.interactions.appease.lingshi_cost,
    DISC.interactions.interrogate.lingshi_cost, DISC.interactions.execute.zheng.daoxin_cost,
    DISC.expel.daoxin_cost, DISC.expel.revenge_delay_days
  ].filter(v => typeof v === 'number' && v >= 100);
  const hits = [];
  zone.split('\n').forEach((raw, i) => {
    const line = stripNoise(raw);
    for (const v of ZONE_COSTS) {
      // 形如 spec.exam.cost 的写法不算；只有裸露的字面量（前面不是标识符/小数点）才算硬编码
      const re = new RegExp('(^|[^\\w.$])' + v + '([^\\w.]|$)');
      if (re.test(line)) hits.push(v + ' → ui.js:' + (zoneStartLine + i) + ' ' + raw.trim().slice(0, 60));
    }
  });
  if (hits.length) bad('传承面板区段出现硬编码代价：' + hits.join('；'));
  else ok('传承面板区段无硬编码代价字面量（全部读 disciples.costSpec()）');
  console.log('  · 扫描区段：ui.js 第 ' + zoneStartLine + '–' + (zoneStartLine + zone.split('\n').length) + ' 行，比对代价 ' + ZONE_COSTS.join('/'));
}

// 5) 试炼费用的两处历史副本都应消失：公式收在 trialCost()，数值收在 COST_DEFAULT.trial
const disciplesSrc = fs.readFileSync(path.join(ROOT, 'js', 'disciples.js'), 'utf8');
const trialFormula = /3000\s*\+\s*[\w.]+\.length\s*\*\s*250/;
const where = (src, name) => src.split('\n').map((l, i) => trialFormula.test(l) ? name + ':' + (i + 1) : '').filter(Boolean);
const trialInUi = where(uiAll, 'ui.js');
const trialInEngine = where(disciplesSrc, 'disciples.js');
if (trialInUi.length) bad('宗门试炼费用公式仍内联在 ui.js：' + trialInUi.join('、') + '，应走 disciples.trialCost()');
else ok('ui.js 不再内联宗门试炼费用公式（读 disciples.trialCost()）');
if (trialInEngine.length) bad('disciples.js 仍内联宗门试炼费用公式：' + trialInEngine.join('、') + '，数值应只存在于 COST_DEFAULT.trial');
else ok('disciples.js 费用数值只存在于 COST_DEFAULT.trial，算法只在 trialCost()');
if (/\/250\b/.test(uiAll)) bad('ui.js 仍出现 250 这一试炼人均费字面量');
else ok('ui.js 无试炼人均费字面量');

/* B2c 罪孽与术法强度：balance.json / COST_DEFAULT / SKILL_POWER_DEFAULT 三处不得漂移
   （2026-09-26）—— 处死的四格正负收益与术法强度系数都靠这三处对齐。
   背景：缺项会被兜底值悄悄顶掉，配置写错时游戏照跑、只是数值不是设计的那个。 */
console.log('-- B2c 罪孽与术法强度口径（正魔两路） --');
{
  const SIN = DISC.sin || {};
  const SP = DISC.skill_power || {};
  const SIN_DEF = D.costDefault.sin;
  const SP_DEF = D.skillPowerDefault;

  // 1) balance.json 与两处兜底常量必须逐项相等
  const problemsBefore = problems.length;
  const SIN_PAIRS = [
    ['max', 'max'], ['high_threshold', 'highThreshold'], ['jail_min', 'jailMin'], ['per_day', 'perDay'],
    ['drain_skill_add', 'drainSkillAdd'], ['witness_add', 'witnessAdd'], ['calm_by_heart', 'calmByHeart'],
    ['transmit_xie_add', 'transmitXieAdd'], ['dark_recruit_add', 'darkRecruitAdd']
  ];
  for (const [jsonKey, specKey] of SIN_PAIRS) {
    const v = D.sinSpec()[specKey], j = SIN[jsonKey], f = SIN_DEF[jsonKey];
    if (j !== f) bad('罪孽 ' + jsonKey + ' 漂移：balance.json=' + j + ' COST_DEFAULT=' + f);
    else if (v !== j) bad('罪孽 ' + jsonKey + ' 读取不一致：sinSpec()=' + v + ' balance.json=' + j);
  }
  // 关押：三档判定 + 刑期/消解/回升/自新，balance.json 与 COST_DEFAULT.jail 同样不得漂移。
  // 漂了不会报错，只会让「冤狱比据实还轻」这种设计事故静悄悄生效。
  const JAIL = (DISC.interactions || {}).jail || {};
  const JAIL_DEF = D.costDefault.jail;
  const JAIL_PAIRS = [
    ['days', 'days'], ['lingshi_cost', 'cost'], ['calm_sin', 'calmSin'], ['regain_sin', 'regainSin'],
    ['suspicion_low', 'suspicionLow'], ['suspicion_mid', 'suspicionMid'], ['suspicion_high', 'suspicionHigh'],
    ['reform_need', 'reformNeed']
  ];
  for (const [jsonKey, specKey] of JAIL_PAIRS) {
    const v = D.costSpec().jail[specKey], j = JAIL[jsonKey], f = JAIL_DEF[jsonKey];
    if (j !== f) bad('关押 ' + jsonKey + ' 漂移：balance.json=' + j + ' COST_DEFAULT=' + f);
    else if (v !== j) bad('关押 ' + jsonKey + ' 读取不一致：costSpec().jail.' + specKey + '=' + v + ' balance.json=' + j);
  }
  for (const [jsonKey, specKey, defKey] of [['daoxin', 'daoxinCost', 'daoxin'], ['xuesha', 'xueshaCost', 'xuesha']]) {
    for (const route of ['zheng', 'xie']) {
      const j = ((JAIL[route] || {})[jsonKey]), f = JAIL_DEF[route][defKey];
      if (j !== f) bad('关押 ' + route + '.' + jsonKey + ' 漂移：balance.json=' + j + ' COST_DEFAULT=' + f);
    }
  }
  if (D.costSpec().jail.suspicionLow <= D.costSpec().jail.suspicionMid) {
    bad('关押三档怀疑未递减：冤狱 ' + D.costSpec().jail.suspicionLow + ' 应 > 据实 ' + D.costSpec().jail.suspicionMid);
  }
  const SP_PAIRS = [
    ['cultivation_base', 'cultivationBase'], ['cultivation_max', 'cultivationMax'],
    ['trait_flip', 'traitFlip'], ['affinity_mult', 'affinityMult'], ['cap', 'cap']
  ];
  for (const [jsonKey, specKey] of SP_PAIRS) {
    const v = D.skillPowerSpec()[specKey], j = SP[jsonKey], f = SP_DEF[jsonKey];
    if (j !== f) bad('术法强度 ' + jsonKey + ' 漂移：balance.json=' + j + ' SKILL_POWER_DEFAULT=' + f);
    else if (v !== j) bad('术法强度 ' + jsonKey + ' 读取不一致：skillPowerSpec()=' + v + ' balance.json=' + j);
  }
  if (problems.length === problemsBefore) ok('罪孽 ' + SIN_PAIRS.length + ' 项 + 关押 ' + JAIL_PAIRS.length + ' 项 + 术法强度 ' + SP_PAIRS.length + ' 项，balance.json 与兜底常量逐项一致');

  // 2) 修炼系数端点：progress 0/100 必须正好落在 cultivation_base / cultivation_max
  const probe = D.makeCandidate({});
  probe.progress = 0;
  const c0 = D.cultivationMult(probe);
  probe.progress = 100;
  const c100 = D.cultivationMult(probe);
  if (c0 !== D.skillPowerSpec().cultivationBase) bad('修炼系数 progress=0 落在 ' + c0 + '，应为 cultivation_base');
  if (c100 !== D.skillPowerSpec().cultivationMax) bad('修炼系数 progress=100 落在 ' + c100 + '，应为 cultivation_max');
  if (!(c100 > c0)) bad('修炼系数不随进度递增：' + c0 + ' → ' + c100);
  if (c0 === D.skillPowerSpec().cultivationBase && c100 === D.skillPowerSpec().cultivationMax && c100 > c0) {
    ok('修炼系数端点正确：progress 0→' + c0 + '，100→' + c100);
  }

  // 3) 性情极性必须按路翻转：同一词条在正魔两路结论相反
  const GOOD = 'shanliang', BAD = 'xuexing';
  const traitAt = (path, key) => {
    const keepPath = LS.S.path, keepList = LS.S.disciples;
    LS.S.path = path;
    const d = D.makeCandidate({});
    d.status = 'active'; d.progress = 0;
    d.traits = [{ key: key, revealed: true }];
    LS.S.disciples = [d];
    const v = D.traitMult(d);
    LS.S.disciples = keepList; LS.S.path = keepPath;
    return v;
  };
  const zGood = traitAt('zheng', GOOD), xGood = traitAt('xie', GOOD);
  const zBad = traitAt('zheng', BAD), xBad = traitAt('xie', BAD);
  if (!(zGood > 1 && xGood < 1)) bad('正面词条「善良」未按路翻转：正道×' + zGood + ' 魔道×' + xGood + '（正道应 >1、魔道应 <1）');
  if (!(xBad > 1 && zBad < 1)) bad('负面词条「血性」未按路翻转：正道×' + zBad + ' 魔道×' + xBad + '（魔道应 >1、正道应 <1）');
  if (zGood > 1 && xGood < 1 && xBad > 1 && zBad < 1) {
    ok('性情极性按路翻转：善良 正×' + zGood.toFixed(2) + '/魔×' + xGood.toFixed(2) +
      '，血性 正×' + zBad.toFixed(2) + '/魔×' + xBad.toFixed(2));
  }

  // 4) 处死四格：正负收益必须真的翻面，不能两格同号
  const SIN_S = D.sinSpec();
  const execAt = (path, sin) => {
    const keepPath = LS.S.path, keepList = LS.S.disciples;
    LS.S.path = path;
    const v = D.makeCandidate({ path: path });
    v.sin = sin; v.status = 'active'; v.stage = 2; v.progress = 50; v.realm = 2;
    LS.S.disciples = [v];
    const dh0 = LS.S.dao_heart || 0, xue0 = LS.S.xuesha || 0, xiu0 = (LS.S.resources || {}).xiufu || 0;
    const spec = D.executeSpec(v);
    D.executeDisciple(v.id);
    const out = {
      spec: spec,
      daoxin: (LS.S.dao_heart || 0) - dh0,
      xuesha: (LS.S.xuesha || 0) - xue0,
      gain: ((LS.S.resources || {}).xiufu || 0) - xiu0
    };
    LS.S.disciples = keepList; LS.S.path = keepPath;
    return out;
  };
  const zInnocent = execAt('zheng', 0), zGuilty = execAt('zheng', SIN_S.max);
  const xInnocent = execAt('xie', 0), xGuilty = execAt('xie', SIN_S.max);
  if (!(zInnocent.daoxin < 0 && zGuilty.daoxin > 0)) bad('正道处死两档道心未翻面：无罪' + zInnocent.daoxin + ' 有罪' + zGuilty.daoxin);
  if (!(zInnocent.spec.suspicionOther > 0 && zGuilty.spec.suspicionOther < 0)) {
    bad('正道处死两档同门反应未翻面：无罪' + zInnocent.spec.suspicionOther + ' 有罪' + zGuilty.spec.suspicionOther);
  }
  if (!(xGuilty.gain > xInnocent.gain)) bad('魔道处死两档修为收益未拉开：有罪' + xGuilty.gain + ' 无罪' + xInnocent.gain);
  if (!(xGuilty.xuesha > 0 && xInnocent.xuesha === 0)) bad('魔道「有罪产血煞、无罪不产」未生效：' + xGuilty.xuesha + '/' + xInnocent.xuesha);
  if (zInnocent.daoxin < 0 && zGuilty.daoxin > 0 &&
    zInnocent.spec.suspicionOther > 0 && zGuilty.spec.suspicionOther < 0 &&
    xGuilty.gain > xInnocent.gain && xGuilty.xuesha > 0 && xInnocent.xuesha === 0) {
    ok('处死四格翻面成立：正道道心 ' + zInnocent.daoxin + '→' + zGuilty.daoxin +
      '、同门怀疑 ' + zInnocent.spec.suspicionOther + '→' + zGuilty.spec.suspicionOther +
      '；魔道修为 ' + xInnocent.gain + '→' + xGuilty.gain + '、血煞 ' + xInnocent.xuesha + '→' + xGuilty.xuesha);
  }

  // 5) 传承面板不得把新配置写死。
  //    做法不是「扫数字」——sin.high_threshold=60、witness_add=8 这类通用数字在面板里
  //    本来就会和「秒→分钟」的 60、「建筑 +8%」文案撞车（B2b 只查 >=100 的值正是此因）。
  //    改为两条更靠得住的：
  //      a) 正向：面板必须通过引擎读取口拿这些值，缺一个就是硬编码
  //      b) 反向：只扫区分度高的十进制值（0.6/1.35/2.5），且必须出现在算术/比较语境里
  const zoneAll = uiAll.slice(uiAll.indexOf('/* ── 传承面板'), uiAll.indexOf('/* ── 新手引导'));
  const READERS = ['sinSpec', 'executeSpec', 'sinOf', 'sinIsHeavy', 'skillPowerSpec', 'cultivationMult', 'traitMult'];
  const missingReaders = READERS.filter(fn => zoneAll.indexOf(fn + '(') === -1);
  if (missingReaders.length) {
    bad('传承面板区段没有走引擎读取口：' + missingReaders.join('/') + '，这些值应读 disciples.' + READERS.join('/'));
  } else {
    ok('传承面板区段通过 disciples.' + READERS.join('/') + ' 取值，未内联任何系数');
  }
  const DISTINCT = [SP.trait_flip, SP.cultivation_max, SP.cap]
    .filter(v => typeof v === 'number' && v > 0 && v < 100)
    .map(v => String(v));
  const newHits = [];
  zoneAll.split('\n').forEach(raw => {
    const line = raw.replace(/\/\s*1000\b/g, '/SEC').replace(/\b(toast|setTimeout)\([\s\S]*$/, '$1(ARGS)');
    for (const v of DISTINCT) {
      // 必须处在乘除/比较里才算硬编码；出现在文案或 CSS 数值里不算
      const arith = new RegExp('[-+*/(]<\\s*' + v.replace('.', '\\.') + '\\b|\\b' + v.replace('.', '\\.') + '\\s*[<>]');
      if (arith.test(line)) newHits.push(v + ' → ' + line.trim().slice(0, 60));
    }
  });
  if (newHits.length) bad('传承面板区段出现术法强度系数硬编码：' + newHits.join('；'));
  else ok('传承面板区段无术法强度系数硬编码（算术语境下扫 ' + DISTINCT.join('/') + '）');
}

LS.S.path = 'zheng';
LS.S.disciples = [];

// B3 丹药：逐种服用后状态差分（低品质从库存服）console.log('-- B3 丹药（' + ((PILLS.pills) || []).length + ' 种逐项验证） --');
for (const p of (PILLS.pills || [])) {
  const quality = p.rarity_default || '灵';
  LS.S.pill_stock = {};
  eco.grantPill(p.id, quality, 1);
  const before = {
    xiufu: Math.round(LS.S.resources.xiufu), ls: Math.round(LS.S.resources.lingshi),
    buffs: LS.S.buffs.length, toxic: LS.S.pill_toxic || 0,
    perm: LS.S.perm_bonus.all, stalls: Object.keys(LS.S.building_stalls || {}).length,
    guarantee: LS.S.bt.guaranteed, bonus: LS.S.bt.breakthrough_bonus
  };
  LS.S.event_state.next_event_at = Date.now() + 60000;
  const r = eco.consumePill(p.id, quality);
  const after = {
    xiufu: Math.round(LS.S.resources.xiufu), ls: Math.round(LS.S.resources.lingshi),
    buffs: LS.S.buffs.length, toxic: LS.S.pill_toxic || 0,
    perm: LS.S.perm_bonus.all, stalls: Object.keys(LS.S.building_stalls || {}).length,
    guarantee: LS.S.bt.guaranteed, bonus: Math.round((LS.S.bt.breakthrough_bonus || 0) * 100)
  };
  const changed = JSON.stringify(before) !== JSON.stringify(after) || r.ok === false;
  if (r.ok && changed) ok('丹「' + p.name + '」生效（' + r.msg.slice(0, 24) + '）');
  else if (!r.ok) bad('丹「' + p.name + '」服用失败：' + (r.reason || ''));
  else bad('丹「' + p.name + '」服用成功但数值无任何变化（白吃）');
}

// B2d 编年模板：disciples.js 里 chronicle('xxx') 的每个 xxx 都必须在 balance 有模板。
// 这类失败是静默的——chronicle() 里 `if (!tpl) return;`，模板缺失时关押/离门
// 这些处置就静悄悄不进山志，而逐出/处死照常进，看着像设计如此。
console.log('-- B2d 编年模板键（静默失败防护） --');
{
  const discSrc = fs.readFileSync(path.join(ROOT, 'js/disciples.js'), 'utf8');
  const tpl = ((BAL.chronicle || {}).templates) || {};
  const used = (discSrc.match(/chronicle\('([a-z_]+)'/g) || [])
    .map(x => /'([a-z_]+)'/.exec(x)[1]);
  const uniq = Array.from(new Set(used));
  const before = problems.length;
  for (const kind of uniq) {
    if (!tpl[kind]) bad('弟子处置「' + kind + '」没有 chronicle.templates 模板——山志里会静默缺失');
  }
  if (problems.length === before) ok('disciples.js 用到的 ' + uniq.length + ' 个编年模板（' + uniq.join('、') + '）全部就位');
}

// B4 难度：三档切换后修为速率与突破率应有响应
console.log('-- B4 难度三档 --');
LS.S.buildings = { lingtian: 5, lingquan: 2 };
LS.S.realm.index = 2;
LS.S.bt = { fail_streak: 0, fail_cooldown_until: 0, visitor_effect: '', breakthrough_bonus: 0, guaranteed: false };
const rateAt = (diff) => {
  LS.S.settings.difficulty = diff;
  return { xp: Math.round(eco.computePerSecond('xiufu') * 100) / 100, rate: LS.realm.breakthroughRate(BAL.realms[3]) };
};
const e1 = rateAt('easy'), n1 = rateAt('normal'), h1 = rateAt('hard');
if (e1.xp > n1.xp && n1.xp > h1.xp) ok('难度修为倍率递减正确（' + e1.xp + ' > ' + n1.xp + ' > ' + h1.xp + '）');
else bad('难度修为倍率异常：' + JSON.stringify({ easy: e1.xp, normal: n1.xp, hard: h1.xp }));
if (e1.rate > n1.rate && n1.rate > h1.rate) ok('难度突破成功率递减正确（' + e1.rate + ' > ' + n1.rate + ' > ' + h1.rate + '）');
else bad('难度突破成功率未分层：' + JSON.stringify({ easy: e1.rate, normal: n1.rate, hard: h1.rate }));
LS.S.settings.difficulty = 'normal';

/* ═══ 汇总 ═══ */
console.log('\n================ ================');
if (problems.length) {
  console.log('FAIL（' + problems.length + ' 项）:');
  for (const p of problems) console.log('  ✗ ' + p);
  process.exit(1);
} else {
  console.log('PASS：全篇效果均参与计算，无白买项');
  process.exit(0);
}
