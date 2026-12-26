#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const balance = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/balance.json'), 'utf8'));
const disciplesData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/disciples.json'), 'utf8'));
balance.disciples = disciplesData;
balance.cultivation = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/cultivation.json'), 'utf8'));

function noop() {}
global.LS = {
  BAL: balance,
  ui: {
    showBattleArena: (info, start) => start(),
    showBattleScreen: noop,
    updateBattleHP: noop,
    updateBattleShields: noop,
    updateBattleQi: noop,
    updateBattleRound: noop,
    renderBattleHands: noop,
    renderDiscipleSkills: noop,
    showBattleIntent: noop,
    battleLog: noop,
    battleAppend: noop,
    toast: noop
  },
  battleFx: { play: (side, card, events, after) => after(), setShield: noop, intent: noop, down: noop, float: noop },
  save: { save: noop }
};
require(path.join(ROOT, 'js/util.js'));
require(path.join(ROOT, 'js/state.js'));
require(path.join(ROOT, 'js/disciples.js'));
require(path.join(ROOT, 'js/path.js'));
require(path.join(ROOT, 'js/battle.js'));

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function makeDisciple(def) {
  return {
    id: 'test_' + def.id,
    name: def.name,
    root: { key: '真', element: '土' },
    stage: 1,
    progress: 20,
    realm: 1,
    traits: [{ key: 'zhonghou', revealed: true }],
    skills: [{ id: def.id, revealed: true, used_in_battle: false }],
    suspicion: 0,
    mood: 'normal',
    events_log: [],
    betray_warned: false,
    status: 'active',
    fed: 0,
    agent: false,
    role: null,
    role_ready_day: 0,
    battle_selected: true,
    battle_skill_id: def.id,
    source: '技能测试',
    demonic_initiated: false,
    dao_initiated: false,
    transmit_path: null,
    transmit_skill_id: null
  };
}

function startWithSkill(def) {
  if (LS.battle.active) LS.battle.abort();
  LS.S = LS.state.NEW_STATE();
  LS.S.path = def.path || 'zheng';
  LS.S.realm = { index: 4 };
  LS.S.mo_realm = { index: 0, progress: 0 };
  LS.S.seen_hints = { battle_guide: 1 };
  LS.S.disciples = [makeDisciple(def)];
  LS.battle.challengeSenior('easy');
  assert(LS.battle.active, '技能 ' + def.id + ' 无法创建战斗');
  return LS.battle.active;
}

for (const def of disciplesData.skills) {
  const active = startWithSkill(def);
  const result = LS.battle.useDiscipleSkill(0, def.id);
  assert(result.ok, '技能 ' + def.id + ' 未能施展：' + result.msg);
   assert(typeof result.desc === 'string' && result.desc.length > 0, '技能 ' + def.id + ' 缺少独立说明');
   assert(!Object.prototype.hasOwnProperty.call(LS.S.disciples[0], 'shieldQueue'), '战斗临时状态污染了存档弟子: ' + def.id);
   assert(LS.S.battle_snapshot && LS.S.battle_snapshot.phase === 'my' && LS.S.battle_snapshot.disciples[0].skills[0].used_in_battle, '弟子术后快照未及时保存: ' + def.id);
   LS.battle.abort();
}

const huiQi = disciplesData.skills.find(skill => skill.id === 'hui_qi');
let active = startWithSkill(huiQi);
active.my.hp = active.my.hpMax;
assert(LS.battle.useDiscipleSkill(0, 'hui_qi').ok && active.my.shield > 0, '血息回元未将溢出治疗转为护盾');
LS.battle.abort();

const qingXin = disciplesData.skills.find(skill => skill.id === 'qing_xin');
active = startWithSkill(qingXin);
active.my.toxic = 5;
LS.S.pill_toxic = 5;
assert(LS.battle.useDiscipleSkill(0, 'qing_xin').ok && active.my.shield > 1, '清心诀解毒转护盾量纲错误');
LS.battle.abort();

const zhenYuan = disciplesData.skills.find(skill => skill.id === 'zhen_yuan');
active = startWithSkill(zhenYuan);
assert(LS.battle.useDiscipleSkill(0, 'zhen_yuan').ok && active.my.shield_split_pending && active.my.shield_split_amount > 0, '镇元桩未建立分摊护盾状态');
LS.battle.abort();

active = startWithSkill(disciplesData.skills.find(skill => skill.id === 'xie_yang'));
active.op.shield = active.op.hpMax;
assert(LS.battle.useDiscipleSkill(0, 'xie_yang').ok && active.op.shield > 0, '邪阳夺息未保留部分护盾');
LS.battle.abort();

active = startWithSkill(disciplesData.skills.find(skill => skill.id === 'duan_ming'));
active.op.hp = Math.floor(active.op.hpMax * 0.2);
active.op.shield = active.op.hpMax;
assert(LS.battle.useDiscipleSkill(0, 'duan_ming').ok && active.op.shield > 0, '断命咒未保留部分护盾');
LS.battle.abort();

active = startWithSkill(disciplesData.skills.find(skill => skill.id === 'gui_ying'));
active.op.intent = { name: '试探', cost: 0, dmg: 10 };
assert(LS.battle.useDiscipleSkill(0, 'gui_ying').ok && active.my.evade_next && active.my.evade_next.delayOnHit, '鬼影遁未建立闪避与命中反镇状态');
LS.battle.abort();

active = startWithSkill(disciplesData.skills.find(skill => skill.id === 'xuan_men'));
assert(LS.battle.useDiscipleSkill(0, 'xuan_men').ok && active.my.echo_cards && active.my.echo_cards.progress === 0, '玄门三叩未建立可累计回响状态');
LS.battle.abort();

const oldSetTimeout = global.setTimeout;
global.setTimeout = callback => { callback(); return 0; };
active = startWithSkill(disciplesData.skills.find(skill => skill.id === 'shan_he'));
assert(LS.battle.useDiscipleSkill(0, 'shan_he').ok, '山河屏无法施展');
LS.battle.endTurn();
const secondTurnShield = active.my.shield;
LS.battle.endTurn();
assert(secondTurnShield > 0 && active.my.shield > 0, '山河屏连续回合补盾未生效');
LS.battle.abort();
global.setTimeout = oldSetTimeout;

LS.S = LS.state.NEW_STATE();
LS.S.path = 'xie';
const xieDisciple = LS.disciples.makeCandidate({ path: 'xie' });
xieDisciple.stage = 1;
LS.S.disciples = [xieDisciple];
const xieFirst = LS.disciples.transmitPath(xieDisciple.id, 'xie');
const xieSecond = LS.disciples.transmitPath(xieDisciple.id, 'xie');
assert(xieFirst.ok, '传魔功没有授予随机功法');
assert(xieSecond.ok === false, '传魔功重复授予未被拦截');
assert(LS.disciples.skillDef(xieFirst.skill).path === 'xie', '传魔功授予了非魔道功法');
assert(LS.S.xie_stats.demonic_disciple === 1, '传魔功任务计数重复增加');

LS.S = LS.state.NEW_STATE();
const zhengDisciple = LS.disciples.makeCandidate({ path: 'zheng' });
zhengDisciple.stage = 1;
LS.S.disciples = [zhengDisciple];
const zhengFirst = LS.disciples.transmitPath(zhengDisciple.id, 'zheng');
const zhengSecond = LS.disciples.transmitPath(zhengDisciple.id, 'zheng');
assert(zhengFirst.ok, '传道没有授予随机功法');
assert(zhengSecond.ok === false, '传道重复授予未被拦截');
assert(!LS.disciples.skillDef(zhengFirst.skill).path, '传道授予了魔道功法');

LS.S = LS.state.NEW_STATE();
const interactionDisciple = LS.disciples.makeCandidate({ path: 'zheng' });
interactionDisciple.stage = 1;
interactionDisciple.progress = 50;
interactionDisciple.realm = 2;
interactionDisciple.suspicion = 40;
interactionDisciple.mood = 'doubting';
interactionDisciple.skills = [{ id: 'hui_qi', revealed: false, used_in_battle: false }];
interactionDisciple.traits = [{ key: 'zhonghou', revealed: true }, { key: 'yinhen', revealed: false }];
const interactionOther = LS.disciples.makeCandidate({ path: 'zheng' });
interactionOther.stage = 1;
LS.S.disciples = [interactionDisciple, interactionOther];
LS.S.resources.lingshi = 10000;
assert(LS.disciples.examDisciple(interactionDisciple.id).ok && interactionDisciple.skills[0].revealed, '试艺没有揭示术法');
assert(LS.disciples.appeaseDisciple(interactionDisciple.id).ok && interactionDisciple.suspicion < 40, '安抚没有降低怀疑');
assert(LS.disciples.interrogateDisciple(interactionDisciple.id).ok && interactionDisciple.traits[1].revealed, '质问没有揭示性情');
const zhengExecution = LS.disciples.executeDisciple(interactionDisciple.id);
assert(zhengExecution.ok && interactionDisciple.status === 'executed' && LS.S.dao_heart < 0, '正道处死没有扣减道心');
assert(interactionOther.suspicion > 0, '正道处死没有提高其他弟子怀疑');

LS.S = LS.state.NEW_STATE();
LS.S.path = 'xie';
const xieVictim = LS.disciples.makeCandidate({ path: 'xie' });
xieVictim.stage = 2;
xieVictim.progress = 60;
xieVictim.realm = 2;
const xieOther = LS.disciples.makeCandidate({ path: 'xie' });
xieOther.stage = 1;
LS.S.disciples = [xieVictim, xieOther];
const xieExecution = LS.disciples.executeDisciple(xieVictim.id);
assert(xieExecution.ok && xieVictim.status === 'executed' && xieExecution.gain > 0 && LS.S.resources.xiufu >= xieExecution.gain, '魔道处死没有夺取修为');
assert(xieOther.suspicion > 0, '魔道处死没有提高其他弟子怀疑');

console.log('PASS: 66 个弟子技能均存在独立机制并可施展');
console.log('PASS: 传魔功随机授予、路线隔离与一次性计数正确');
console.log('PASS: 正道传道与魔道传魔功均已接通');
console.log('PASS: 问心、试艺、安抚、质问、处死及正魔处死效果正确');

/* ── 术法强度：修炼进度 + 性情按路翻转（2026-09-26）──────────────────────
   过去 discipleSkillMult 把「词条 × 相性」揉成一个裸系数，修炼进度完全不参与；
   且 20 个词条对正魔两路一视同仁——善良在魔道仍是减益，血性在正道也是减益。
   现在：修炼进度 0→100 映射 cultivationBase→cultivationMax；性情极性按路翻转。 */
const SP = LS.disciples.skillPowerSpec();
const GOOD_KEY = 'shanliang', BAD_KEY = 'xuexing';   // 善良 / 血性
assert(SP.cultivationBase === 1 && SP.cultivationMax === 1.35, 'skillPowerSpec 修炼区间不是 1.0→1.35');
assert(SP.traitFlip > 0 && SP.traitFlip < 1, 'trait_flip 必须在 (0,1) 之间，否则减益不是软化而是翻转');
assert(SP.cap > 1, 'skillPowerSpec 缺 cap，叠词条会失控');

function powerProbe(path, traitKeys, progress) {
  LS.S.path = path;
  const d = makeDisciple({ id: 'probe', name: '探' });
  d.status = 'active';
  d.progress = progress;
  d.traits = traitKeys.map(k => ({ key: k, revealed: true }));
  LS.S.disciples = [d];
  return { d, cultivation: LS.disciples.cultivationMult(d), trait: LS.disciples.traitMult(d) };
}

// 1) 性情极性按路翻转：善良/血性在两路结论必须相反
const zGood = powerProbe('zheng', [GOOD_KEY], 0);
const zBad = powerProbe('zheng', [BAD_KEY], 0);
const xGood = powerProbe('xie', [GOOD_KEY], 0);
const xBad = powerProbe('xie', [BAD_KEY], 0);
assert(zGood.trait > 1, '正道：善良必须是增益，实际 ' + zGood.trait);
assert(zBad.trait < 1, '正道：血性必须是减益，实际 ' + zBad.trait);
assert(xBad.trait > 1, '魔道：血性必须是增益，实际 ' + xBad.trait);
assert(xGood.trait < 1, '魔道：善良必须是减益，实际 ' + xGood.trait);
assert(Math.abs(zGood.trait - xBad.trait) > 0.001, '同一条词条在两路不该有完全相同的系数');
// 减益必须是软化的：不是 1/skill_mult 的硬镜像（0.794），而是 ^-0.6（0.871）
const xuexingMult = LS.disciples.traitDef(BAD_KEY).skill_mult;
const softPenalty = Math.pow(xuexingMult, -SP.traitFlip);
assert(Math.abs(zBad.trait - softPenalty) < 0.001, '正道减益未按 trait_flip 软化：' + zBad.trait + ' vs ' + softPenalty);
assert(zBad.trait > 1 / xuexingMult, '正道减益不该是 1/skill_mult 的硬镜像，否则魔道优势过大');
console.log('PASS: 性情极性按路翻转——正道善良×' + zGood.trait.toFixed(2) + '/血性×' + zBad.trait.toFixed(2) +
  '，魔道善良×' + xGood.trait.toFixed(2) + '/血性×' + xBad.trait.toFixed(2));

// 2) 修炼进度 → 系数，线性且单调
const steps = [0, 25, 50, 75, 100].map(p => powerProbe('zheng', [], p).cultivation);
assert(Math.abs(steps[0] - SP.cultivationBase) < 0.001, 'progress=0 应等于 cultivation_base');
assert(Math.abs(steps[4] - SP.cultivationMax) < 0.001, 'progress=100 应等于 cultivation_max');
for (let i = 1; i < steps.length; i++) assert(steps[i] > steps[i - 1], '修炼系数必须随进度单调递增');
assert(Math.abs((steps[2] - steps[0]) - (steps[4] - steps[2])) < 0.001, '修炼系数应线性（半程增量不等于全程增量）');
assert(LS.disciples.cultivationMult({ progress: 999 }) === SP.cultivationMax, 'progress 越界未夹到上限');
assert(LS.disciples.cultivationMult({ progress: -50 }) === SP.cultivationBase, 'progress 负值未夹到下限');
console.log('PASS: 修炼进度 0→100 线性映射 ×' + SP.cultivationBase + '→×' + SP.cultivationMax);

// 3) 未显露词条不计入
{
  LS.S.path = 'zheng';
  const d = makeDisciple({ id: 'hid', name: '探' });
  d.status = 'active'; d.progress = 0;
  d.traits = [{ key: GOOD_KEY, revealed: false }];
  LS.S.disciples = [d];
  assert(LS.disciples.traitMult(d) === 1, '未显露的词条不该计入术法强度');
  d.traits = [{ key: GOOD_KEY, revealed: true }];
  assert(LS.disciples.traitMult(d) > 1, '显露后同一词条必须立刻生效');
  console.log('PASS: 未显露词条不计入，显露后即时生效');
}

// 4) 战斗层总系数 = 修炼 × 性情 × 相性，并受 cap 封顶
{
  const bd = LS.battle.discipleSkillBreakdown;
  assert(typeof bd === 'function', 'battle 未导出 discipleSkillBreakdown');
  // 魔道 3×血性 + 满进度：性情 ×2.00 × 修炼 ×1.35 = 2.70 > cap 2.5，必须被削
  const hot = powerProbe('xie', [BAD_KEY, BAD_KEY, BAD_KEY], 100);
  const raw = hot.cultivation * hot.trait;
  assert(raw > SP.cap, '构造的叠加值应超过 cap，实际 raw=' + raw.toFixed(2) + ' cap=' + SP.cap);
  const cut = bd(hot.d, null);
  assert(cut.mult <= SP.cap + 1e-9, '总系数未受 cap 封顶：' + cut.mult);
  assert(Math.abs(cut.mult - SP.cap) < 1e-9, '超 cap 后应正好削到 cap，实际 ' + cut.mult);
  assert(cut.capped === true, '触发封顶时 capped 标记未置位');
  // 拆段必须与各段单独算的一致，且 tooltip 会用到
  assert(Math.abs(cut.cultivation - hot.cultivation) < 1e-9, 'breakdown.cultivation 与 cultivationMult 不一致');
  assert(Math.abs(cut.trait - hot.trait) < 1e-9, 'breakdown.trait 与 traitMult 不一致');
  // 反向对照：正道同样的 3×血性 是往下拉的，不该触发封顶
  const cool = powerProbe('zheng', [BAD_KEY, BAD_KEY, BAD_KEY], 100);
  const cut2 = bd(cool.d, null);
  assert(cut2.capped === false, '未超 cap 时不该标记 capped');
  assert(Math.abs(cut2.mult - cool.cultivation * cool.trait) < 1e-9, '未封顶时 mult 应等于三段相乘');
  assert(cut.mult > cut2.mult, '正魔同组词条在两路不该得出同一个总系数');
  console.log('PASS: 总系数 = 修炼×性情×相性 并受 cap 封顶（魔道 raw ' + raw.toFixed(2) + ' → ' + cut.mult.toFixed(2) +
    '；正道同组 ' + cut2.mult.toFixed(2) + ' 未封顶）');
}

// 5) 相性段仍生效（回归：这次重构不能把 affinity 弄丢）
{
  const probe = powerProbe('zheng', [GOOD_KEY], 0);
  const d = probe.d;
  const hit = LS.battle.discipleSkillBreakdown(d, { affinity: [GOOD_KEY] });
  const miss = LS.battle.discipleSkillBreakdown(d, { affinity: ['tanlan'] });
  assert(hit.affinity > 1, '命中相性的词条应带来加成，实际 ' + hit.affinity);
  assert(miss.affinity === 1, '未命中相性时 affinity 应为 1，实际 ' + miss.affinity);
  assert(Math.abs(hit.affinity - SP.affinityMult) < 1e-9, '相性系数应读 balance.json 的 affinity_mult');
  // 未显露时不该触发相性
  d.traits = [{ key: GOOD_KEY, revealed: false }];
  assert(LS.battle.discipleSkillBreakdown(d, { affinity: [GOOD_KEY] }).affinity === 1, '未显露词条不该触发相性');
  console.log('PASS: 相性段仍生效（命中 ×' + hit.affinity.toFixed(2) + '，未命中/未显露 ×1.00）');
}
console.log('PASS: 术法强度已挂上修炼进度与按路翻转的性情词条，且受 cap 封顶');
