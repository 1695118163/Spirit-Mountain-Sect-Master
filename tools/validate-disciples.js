#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let failures = 0;

function read(rel) {
  const file = path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { console.error('[FAIL] 无法读取 ' + file + ': ' + error.message); process.exit(2); }
}
function check(ok, message) { if (!ok) { failures += 1; console.log('[FAIL] ' + message); } }
function unique(items, label) {
  const seen = new Set();
  for (const item of items) { check(item && !seen.has(item), label + ' 重复或为空: ' + item); seen.add(item); }
}

const balance = read('data/balance.json');
const disciples = read('data/disciples.json');
const events = read('data/events.json');
const cultivation = read('data/cultivation.json');
const battleSource = fs.readFileSync(path.join(ROOT, 'js/battle.js'), 'utf8');
const traitKeys = new Set((disciples.traits || []).map(item => item.key));
const skillIds = (disciples.skills || []).map(item => item.id);
const eventIds = new Set(events.map(item => item.id));

unique(Array.from(traitKeys), 'traits.key');
unique(skillIds, 'skills.id');
unique((disciples.traits || []).map(item => item.name), 'traits.name');
unique((disciples.skills || []).map(item => item.name), 'skills.name');
const skillMechanics = (disciples.skills || []).map(item => item.mechanic);
check(skillIds.length === 66, '弟子技能数量应为 66，实际 ' + skillIds.length);
unique(skillMechanics.filter(Boolean), 'skills.mechanic');
for (const skill of disciples.skills || []) {
  check(['heal', 'shield', 'qi', 'cleanse', 'delay', 'drain'].includes(skill.kind), '技能基础类型非法: ' + skill.id);
  check(typeof skill.mechanic === 'string' && skill.mechanic.length > 0, '技能缺少独立机制: ' + skill.id);
  check(/^(heal|shield|qi|cleanse|delay|drain)_/.test(skill.mechanic), '技能机制前缀未接入执行器: ' + skill.id);
  check(battleSource.includes("case '" + skill.mechanic + "'"), '技能机制未出现在战斗执行器: ' + skill.id);
  check(['self', 'enemy', 'both'].includes(skill.target), '技能目标非法: ' + skill.id);
  check(skill.params && typeof skill.params === 'object', '技能参数缺失: ' + skill.id);
  check(skill.path == null || skill.path === 'xie', '技能路线非法: ' + skill.id);
  if (skill.affinity) for (const key of skill.affinity) check(traitKeys.has(key), '技能 affinity 未命中词条: ' + skill.id + '/' + key);
}

for (const edge of disciples.drift || []) {
  check(traitKeys.has(edge.from), 'drift.from 未命中 traits.key: ' + edge.from);
  check(traitKeys.has(edge.to), 'drift.to 未命中 traits.key: ' + edge.to);
  check(eventIds.has(edge.event_id), 'drift.event_id 未命中 events.json: ' + edge.event_id);
}
/* 性情罪孽日积（2026-09-26）：负面的按 sin_rate 逐日累积罪孽，正面的必须为 0
   ——罪孽只能靠事件/处置/关押往下走，性情不许偷偷给一条永久自然回落，
   否则「罪孽深重」就永远压不住。 */
for (const trait of disciples.traits || []) {
  const rate = trait.sin_rate;
  check(Number.isFinite(rate) && rate >= 0, '词条 sin_rate 缺失或为负: ' + trait.key);
  if (trait.polarity > 0) check(rate === 0, '正面词条不该有罪孽日积 sin_rate: ' + trait.key);
  else check(rate <= 0.004, '负面词条 sin_rate 过猛（>0.004/日，一小时就 +14 以上）: ' + trait.key);
}
for (const id of disciples.event_pool || []) check(eventIds.has(id), 'event_pool 未命中 events.json: ' + id);

const stages = (balance.disciple || {}).stages || [];
for (const stage of stages) {
  check(stage.reveal_traits >= 0 && stage.reveal_traits <= traitKeys.size, '阶段词条揭示数越界: ' + stage.name);
  check(stage.reveal_skills >= 0 && stage.reveal_skills <= skillIds.length, '阶段技能揭示数越界: ' + stage.name);
}

function probability(value, label) { check(typeof value === 'number' && value >= 0 && value <= 1, label + ' 必须位于 [0,1]'); }
const betray = (balance.disciple || {}).betray || {};
const expel = (balance.disciple || {}).expel || {};
const growth = (balance.disciple || {}).growth || {};
const roles = (balance.disciple || {}).roles || [];
const transmit = (balance.disciple || {}).transmit || {};
const interactions = (balance.disciple || {}).interactions || {};
check(Number.isFinite(transmit.min_stage) && transmit.min_stage >= 0, '传功最低阶段非法');
for (const action of ['exam', 'appease', 'interrogate']) check(interactions[action] && Number.isFinite(interactions[action].lingshi_cost), '互动成本配置缺失: ' + action);
check(interactions.execute && interactions.execute.zheng && interactions.execute.xie, '处死必须配置正魔路线');
if (interactions.execute && interactions.execute.zheng) check(Number.isFinite(interactions.execute.zheng.daoxin_cost), '正道处死道心代价非法');
if (interactions.execute && interactions.execute.xie) check(Number.isFinite(interactions.execute.xie.progress_mult), '魔道处死修为夺取配置非法');

/* ── 罪孽与术法强度（2026-09-26）──────────────────────────────────────────
   这两段是处死四格与术法强度的唯一数值来源，缺项会被 COST_DEFAULT / SKILL_POWER_DEFAULT
   悄悄兜住——配置写错时游戏照跑，只是数值不是设计的那个。所以在这里钉死必配项与范围。 */
const sin = (balance.disciple || {}).sin || {};
check(Number.isFinite(sin.max) && sin.max > 0, '罪孽上限 sin.max 缺失或非正数');
check(Number.isFinite(sin.high_threshold) && sin.high_threshold > 0 && sin.high_threshold < (sin.max || 1), '罪孽深重线 sin.high_threshold 必须落在 (0, max) 内');
for (const k of ['drain_skill_add', 'witness_add', 'calm_by_heart']) {
  check(Number.isFinite(sin[k]) && sin[k] >= 0, '罪孽配置缺失或为负: sin.' + k);
}
/* 罪孽上行后加的四个口（2026-09-26）：per_day 是自然发酵，transmit_xie_add /
   dark_recruit_add 是「掌门行为驱动」的两条同门罪孽。前者过大会让罪孽一分钟
   顶到深重线（本作现实一秒即山上一天），后者缺了就等于 C 方案没做。 */
for (const k of ['per_day', 'transmit_xie_add', 'dark_recruit_add']) {
  check(Number.isFinite(sin[k]) && sin[k] >= 0, '罪孽配置缺失或为负: sin.' + k);
}
check(Number.isFinite(sin.jail_min) && sin.jail_min > 0 && sin.jail_min < (sin.high_threshold || 1),
  '罪孽冤狱线 sin.jail_min 必须落在 (0, high_threshold) 内，否则「可关押的一档」是空区间或整段消失');
/* 自然发酵的天花板：按 day_per_second=1 折一小时，底噪单独超过 30 就没有
   「关押/问心/自新」这些下行手段的余地了（游戏日志与 balance 的 desc 都写了这个数）。 */
const perDay = Number(sin.per_day) || 0;
const dayPerSecond = (balance.game_time || {}).day_per_second || 1;
check(perDay * 3600 / dayPerSecond <= 30, '罪孽自然发酵过猛：底噪一小时 +' + Math.round(perDay * 3600 / dayPerSecond) + '，超过 30 会架空问心/关押/自新');

/* ── 关押（2026-09-26）────────────────────────────────────────────────────
   三档判定全靠这几个数：suspicion_low（冤狱）/ suspicion_mid（据实）/
   suspicion_high（重囚），外加刑期、消解、回升与自新门槛。 */
const jail = interactions.jail || {};
check(Number.isFinite(jail.days) && jail.days > 0, '关押刑期 jail.days 缺失或非正数');
check(Number.isFinite(jail.lingshi_cost) && jail.lingshi_cost >= 0, '关押开销 jail.lingshi_cost 缺失或为负');
check(Number.isFinite(jail.calm_sin) && jail.calm_sin > 0, '关押消解罪孽 jail.calm_sin 缺失或非正数（不消解就只剩处死一条路）');
check(Number.isFinite(jail.regain_sin) && jail.regain_sin >= 0, '关押刑满回升 jail.regain_sin 缺失或为负');
for (const k of ['suspicion_low', 'suspicion_mid', 'suspicion_high']) {
  check(Number.isFinite(jail[k]) && jail[k] >= 0, '关押三档怀疑缺失或为负: jail.' + k);
}
check(jail.suspicion_low > jail.suspicion_mid && jail.suspicion_mid >= jail.suspicion_high,
  '关押三档怀疑必须递减：冤狱 > 据实 ≥ 重囚，否则「押不得」与「押得」轻重不分');
check(Number.isFinite(jail.reform_need) && jail.reform_need > 0, '自新门槛 jail.reform_need 缺失或非正数');
/* reform_suspicion 这条兜底已在 2026-09-26 移除：它让「刑满时怀疑已低也算一次
   改造」恒中（据实档 +8、重囚档 +0 → 押完怀疑必然过线），把 reform_need 架空成 1，
   文案写「攒满 3 次」而实际 1 次安抚就自新。留着这个键就等于把 bug 请回来。 */
check(jail.reform_suspicion === undefined,
  'jail.reform_suspicion 应当移除：它恒中并把 reform_need 架空成 1（见 2026-09-26 记录）');
/* 刑期必须够玩家攒满 reform_need 次改造。本作现实一秒即山上一天，
   所以 days 就是现实秒数；90 日跨不过一个事件弹窗，「改造→自新」基本拿不到。 */
const dayPerSecond0 = (balance.game_time || {}).day_per_second || 1;
const realSeconds = jail.days / dayPerSecond0;
check(realSeconds >= 180, '关押刑期折合现实 ' + Math.round(realSeconds) + ' 秒，太短——攒满 ' + jail.reform_need + ' 次改造做不完，自新这条路会形同虚设');
/* 刑期内的自然发酵必须远小于消解量，否则「押一次消 20」会被发酵吃掉 */
const worstTrait = Math.max.apply(null, (disciples.traits || []).map(t => t.sin_rate || 0).concat([0]));
const grownInTerm = ((sin.per_day || 0) + worstTrait * 3) * jail.days;
check(grownInTerm < jail.calm_sin / 5, '刑期 ' + jail.days + ' 日内最坏发酵 +' + grownInTerm.toFixed(2) + '，相对消解 ' + jail.calm_sin + ' 太大——押了等于没押');
check(jail.zheng && jail.xie, '关押必须同时配置正魔两路代价');
if (jail.zheng) check(Number.isFinite(jail.zheng.daoxin) && jail.zheng.daoxin > 0, '正道关押道心代价缺失或非正数（私刑无名，不能白押）');
if (jail.xie) check(Number.isFinite(jail.xie.xuesha) && jail.xie.xuesha > 0, '魔道关押血煞代价缺失或非正数（养囚要血食，不能白押）');
check(sin.zheng && sin.xie, '罪孽必须同时配置正魔两路');
if (sin.zheng) {
  check(Number.isFinite(sin.zheng.guilty_daoxin), '正道「有罪处死」道心收益缺失');
  check(Number.isFinite(sin.zheng.guilty_suspicion_other) && sin.zheng.guilty_suspicion_other < 0, '正道「有罪处死」同门怀疑必须为负（伏法称快）');
  check(Number.isFinite(sin.zheng.innocent_suspicion_other) && sin.zheng.innocent_suspicion_other > 0, '正道「无罪处死」同门怀疑必须为正（同门寒心）');
}
if (sin.xie) {
  check(Number.isFinite(sin.xie.guilty_gain_mult) && sin.xie.guilty_gain_mult > 1, '魔道「有罪处死」修为倍率必须 >1，否则处死没有正收益');
  check(Number.isFinite(sin.xie.innocent_gain_mult) && sin.xie.innocent_gain_mult > 0 && sin.xie.innocent_gain_mult < 1, '魔道「无罪处死」修为倍率必须落在 (0,1)，否则「无罪可食」不成立');
  check(Number.isFinite(sin.xie.guilty_xuesha) && sin.xie.guilty_xuesha > 0, '魔道「有罪处死」血煞缺失');
}

const sp = (balance.disciple || {}).skill_power || {};
check(Number.isFinite(sp.cultivation_base) && sp.cultivation_base > 0, '术法强度 cultivation_base 缺失或非正数');
check(Number.isFinite(sp.cultivation_max) && sp.cultivation_max > sp.cultivation_base, 'cultivation_max 必须大于 cultivation_base，否则修炼不涨强度');
check(Number.isFinite(sp.trait_flip) && sp.trait_flip > 0 && sp.trait_flip < 1, 'trait_flip 必须落在 (0,1)：0 会让减益消失，1 会变成硬镜像');
check(Number.isFinite(sp.affinity_mult) && sp.affinity_mult > 1, 'affinity_mult 必须 >1，否则相性命中没有增益');
check(Number.isFinite(sp.cap) && sp.cap > sp.cultivation_max, '术法强度 cap 必须大于 cultivation_max，否则修炼满进度就撞顶');
check(transmit.zheng && transmit.xie, '传功必须同时配置正魔路线');
if (transmit.zheng) check(Number.isFinite(transmit.zheng.suspicion), '正道传道怀疑值非法');
if (transmit.xie) { check(Number.isFinite(transmit.xie.suspicion), '魔道传魔功怀疑值非法'); check(Number.isFinite(transmit.xie.xuesha), '魔道传魔功血煞值非法'); }

/* 怀疑与背刺的判定线：配置次序、两个数据文件的一致性、代码里不得再写死阈值 */
for (const key of ['suspicion_max', 'warn_threshold', 'mood_doubting', 'mood_resentful', 'leave_threshold']) {
  check(Number.isFinite(betray[key]), '怀疑判定线配置缺失或非数: betray.' + key);
}
check(betray.mood_doubting < betray.mood_resentful, 'mood_doubting 必须小于 mood_resentful（' + betray.mood_doubting + ' !< ' + betray.mood_resentful + '）');
check(betray.mood_resentful <= betray.suspicion_max, 'mood_resentful 不得超过 suspicion_max');
check(betray.warn_threshold > 0 && betray.warn_threshold < betray.suspicion_max, 'warn_threshold 必须位于 (0, suspicion_max)');
check(betray.leave_threshold === betray.mood_resentful, 'leave_threshold 与 mood_resentful 刻意耦合（「怨愤」即「离门在即」），当前 ' + betray.leave_threshold + ' ≠ ' + betray.mood_resentful);
// events.json 是独立数据数组（boot.js 直接赋给 LS.EVT），无法引用 balance，
// 所以离门门槛存了两份；这里断言两份相等，改一处必须改另一处。
const liMen = (events || []).find(e => e.id === 'ds_li_men');
check(!!liMen, 'events.json 缺少 ds_li_men（离门事件）');
if (liMen) {
  const jsonLeave = ((liMen.requires || {}).suspicion_min);
  check(jsonLeave === betray.leave_threshold,
    'ds_li_men.requires.suspicion_min(' + jsonLeave + ') 与 balance.disciple.betray.leave_threshold(' + betray.leave_threshold + ') 不一致');
// 离门类事件不可逆：每个按钮都必须写明自己的后果。曾经 disciple_effect 挂在
// 事件根上，而 buildBuiltinFinal 的 key 恒为 A/B/D/E/F（永不含 C），导致
// chooseOption 的 key!==C 门恒放行 —— 五个按钮一视同仁地把弟子赶走，
// 而「派人去追」是个什么都不会发生的空壳按钮。
// 注意：只对「离门」这类不可逆后果要求选项级效果。其余弟子事件的
// disciple_effect（drift / reveal_trait / lose_pills / suspicion）是「这件事发生了」
// 的叙事后果，与选哪个按钮无关是合理的——那五个按钮的产出是预掷的效果槽，
// 不该被强行拆成五种版本。ds_qiu_dan 的 calm_if_given 更是本来就键在
// optionKey==='A'（赐丹才消疑），属于条件加成而非空壳按钮。
const leaveEvents = (events || []).filter(e => e && e.disciple_effect && e.disciple_effect.leave);

/* 罪孽事件（2026-09-26）：此前 applyEvent 认了 disciple_effect.sin 却没有一条
   事件用它，罪孽只靠吸血术与目击逐出两路涨。这段钉住新加的三个口：
   · 事件级 sin 必须在冤狱线以上有门槛，免得 0 罪孽的人凭一条「同门私斗」入狱；
   · requires.sin_min / sin_max 只能落在 (0, max] 内；
   · 收邪修那类招募事件的同门罪孽键是 recruit_sin（招募分支提前 return，
     键名写错就等于没做，而且不会报错）。
   正魔两路都要有罪孽事件，否则魔道路线弟子的罪孽永远上不到深重线。 */
const sinMax = (balance.disciple || {}).sin || {};
for (const ev of events || []) {
  const eff = ev && ev.disciple_effect;
  if (!eff) continue;
  if (eff.sin != null) {
    check(Number.isFinite(eff.sin) && eff.sin > 0, ev.id + '：disciple_effect.sin 缺失或非正数（罪孽只能往上加）');
    const min = (ev.requires || {}).sin_min;
    check(Number.isFinite(min) && min >= 0, ev.id + '：罪孽事件必须写 requires.sin_min 选人（否则会砸到罪孽最浅的人头上）');
    check(min === undefined || (min > 0 && min < (sinMax.max || 100)), ev.id + '：requires.sin_min 越界');
  }
  if ((ev.requires || {}).sin_max != null) {
    check(Number.isFinite(ev.requires.sin_max) && ev.requires.sin_max > 0 && ev.requires.sin_max <= (sinMax.max || 100),
      ev.id + '：requires.sin_max 越界');
  }
  if (eff.recruit) {
    check(eff.recruit_sin == null || (Number.isFinite(eff.recruit_sin) && eff.recruit_sin > 0),
      ev.id + '：recruit_sin 非法');
  }
}
for (const ev of events || []) {
  if (!ev || !ev.disciple_effect || !ev.disciple_effect.sin) continue;
  const req = ev.requires || {};
  if (req.sin_min != null && req.sin_max != null) {
    check(req.sin_min <= req.sin_max, ev.id + '：sin_min 不得大于 sin_max（否则谁也选不中，事件永不触发）');
  }
}
for (const p of ['zheng', 'xie']) {
  const n = (events || []).filter(e => e && e.disciple_effect && e.disciple_effect.sin && (e.path || 'zheng') === p).length;
  check(n > 0, '罪孽事件缺少「' + (p === 'xie' ? '魔道' : '正道') + '」一路：罪孽上行不能只在一侧发生');
}

/* 罪孽是整数语义，写入处必须取整。写浮点会一路漏到玩家眼前：卡片标题栏会显示
   「罪孽 0.0022500000000000003」而同卡罪孽条写「罪孽 0」；59.6 时条里写「罪孽 60」
   配「在可关押的一档」，脚注却写「罪孽 59.6，尚浅，阈值 60」——显示取整、
   判定不取整，两边各自为政。这里结构性地卡住：disciple.sin 只有两处赋值
   （addSin / tickSin），两处所在函数体都必须出现 Math.round。 */
{
  const raw = fs.readFileSync(path.join(ROOT, 'js/disciples.js'), 'utf8');
  const sites = raw.match(/disciple\.sin\s*=\s*[^;\n]+/g) || [];
  check(sites.length > 0 && sites.length <= 2,
    'disciple.sin 的赋值点有 ' + sites.length + ' 处（应为 addSin / tickSin 两处）：新增的写入点必须自己取整');
  for (const fn of ['addSin', 'tickSin']) {
    const m = new RegExp('function ' + fn + '\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\n  \\}').exec(raw);
    check(!!m, 'disciples.js 里找不到 ' + fn + ' 的函数体（罪孽写入路径变了？）');
    if (m) check(/Math\.round/.test(m[1]), fn + ' 写罪孽时未取整——罪孽必须是整数，否则显示与阈值判定会打架');
  }
}
for (const ev of leaveEvents) {
  const opts = ev.options || [];
  check(opts.length >= 5, ev.id + '：离门事件必须写满 5 个选项（否则 fiveChoiceDefs 会补上没配后果的通用选项）');
  const noEffect = opts.filter(o => !o.disciple_effect);
  check(noEffect.length === 0,
    ev.id + '：有 ' + noEffect.length + ' 个选项没写 disciple_effect（无后果的空按钮）：'
    + noEffect.map(o => o.text).join('、'));
  check(opts.every(o => o.disciple_effect && (o.disciple_effect.leave || o.disciple_effect.retain || o.disciple_effect.calm)),
    ev.id + '：离门事件的选项后果只能是 leave / retain / calm，实际：'
    + opts.map(o => o.text + '→' + JSON.stringify(o.disciple_effect)).join(' '));
}
}
// 代码里不得再出现写死的背刺门槛
check(!/suspicion\s*-\s*50\b/.test(battleSource), 'battle.js 仍硬编码背刺门槛 50，应读 betray.warn_threshold');
check(!/suspicion\s*>=\s*80\b/.test(battleSource), 'battle.js 仍硬编码离门门槛 80，应读 betray.leave_threshold');
const discipleSource = fs.readFileSync(path.join(ROOT, 'js/disciples.js'), 'utf8');
check(!/suspicion\s*>=\s*80\b/.test(discipleSource), 'disciples.js 仍硬编码怀疑 80 门槛，应读 betraySpec()');
check(!/suspicion\s*>=\s*40\b/.test(discipleSource), 'disciples.js 仍硬编码怀疑 40 门槛，应读 betraySpec()');
check(roles.filter(role => role.path === 'zheng').length === 4, '正道岗位数量应为 4');
check(roles.filter(role => role.path === 'xie').length === 4, '魔道岗位数量应为 4');
unique(roles.map(role => role.id), 'roles.id');
for (const role of roles) {
  check(role.path === 'zheng' || role.path === 'xie', '岗位道路非法: ' + role.id);
  check(typeof role.name === 'string' && role.name.length > 0, '岗位缺少名称: ' + role.id);
  check(Number.isFinite(role.cooldown_days) && role.cooldown_days > 0, '岗位冷却非法: ' + role.id);
  check(['growth', 'pill', 'patrol', 'store'].includes(role.duty), '岗位职责非法: ' + role.id);
  for (const value of Object.values(role.effects || {})) check(Number.isFinite(value), '岗位效果必须为数字: ' + role.id);
}
probability(betray.trigger_hp_pct, 'betray.trigger_hp_pct');
probability(betray.per_battle_cap, 'betray.per_battle_cap');
probability(betray.real_dmg_pct, 'betray.real_dmg_pct');
probability(expel.revenge_chance, 'expel.revenge_chance');
probability(growth.negative_reveal_delay_chance, 'growth.negative_reveal_delay_chance');
for (const skill of disciples.skills || []) if (skill.heal_pct != null) probability(skill.heal_pct, 'skills.' + skill.id + '.heal_pct');

const oldSkillNames = new Set(['回春诀', '接引手', '护体罡气', '洗髓经', '戒尺', '噬血术']);
for (const skill of disciples.skills || []) check(!oldSkillNames.has(skill.name), '弟子技能仍使用旧正道名称: ' + skill.name);

const allCards = (((cultivation || {}).battle_cards || {}).my_cards || []);
const evilCards = allCards.filter(card => card.path === 'xie');
check(evilCards.length === 34, '魔道卡数量应为 34，实际 ' + evilCards.length);
unique(evilCards.map(card => card.id), '魔道卡 id');
for (const card of evilCards) {
  check(card.cost != null && card.kind != null, card.id + ' 缺少费用或类别');
  check(card.unlock_mo_realm != null && card.unlock_mo_realm >= 0 && card.unlock_mo_realm < (balance.mo_realms || []).length, card.id + '.unlock_mo_realm 越界');
}

const equipment = (cultivation.weapons || []).concat(cultivation.techniques || []);
unique(equipment.map(item => item.id), '装备 id');
for (const item of equipment.filter(entry => entry.path === 'xie')) {
  check(/^mo_/.test(item.id), '魔道装备 id 缺少 mo_ 前缀: ' + item.id);
  check(['xuechi', 'hunhfan', 'lianhungu'].includes(item.sold_at), '魔道装备售卖建筑非法: ' + item.id);
}

if (failures) {
  console.log('\nFAIL: ' + failures + ' 项');
  process.exit(1);
}
console.log('PASS: 弟子词条/技能/事件/概率全部有效');
console.log('PASS: 34 张魔道卡的项目内身份、类别与魔境解锁字段有效');
console.log('PASS: 魔道技能名称均已重设计，47 件魔道装备售卖入口有效');
console.log('PASS: 五类弟子互动与正魔处死配置有效');
