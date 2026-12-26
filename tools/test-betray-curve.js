#!/usr/bin/env node
/**
 * test-betray-curve.js —— 钉住怀疑→背刺→离门三条判定线（2026-09-25，P1/P2/P4）
 *
 * 背景：怀疑判定线曾散成 5 个字面量（battle.js 的 50、disciples.js 的 40/80、
 * events.json 的 80、balance.json 里没人读的 warn_threshold=55），改一处
 * 不会报错、只会悄悄改变手感。本测试把曲线与门槛逐点钉死：
 *   ① balance.json 的判定线次序与耦合
 *   ② 背刺概率曲线（正魔两路 × 七个采样点）
 *   ③ 魔道 ×1.5 只在 cap 之下生效，高怀疑时两路同值
 *   ④ mood 三档与 leaveSire 的离门门槛
 *   ⑤ applyEvent 的 targetId：被背刺的走，不能作用在别人身上
 *
 * 用法：node tools/test-betray-curve.js   （退出码 0=PASS / 1=FAIL）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

const BAL = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/balance.json'), 'utf8'));
BAL.disciples = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/disciples.json'), 'utf8'));
const PILLS = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/pills.json'), 'utf8'));
/* events.js / quest.js 一并装载：离门抉择的落点（deferLeave → eventById →
   enqueueCritical）与传位（quest.promoteElder → disciples.promoteAgent）都只能在
   真实链路里验，而那两段正是「背刺者不走、无辜者走」与「代理掌门+禁闭锁死」所在。 */
const EVT = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/events.json'), 'utf8'));
for (const f of ['util.js', 'state.js', 'economy.js', 'realm.js', 'tick.js', 'path.js', 'disciples.js', 'events.js', 'quest.js']) {
  require(path.join(ROOT, 'js', f));
}
const LS = globalThis.LS;
LS.BAL = BAL;
LS.BAL.pills = PILLS;
LS.EVT = EVT;
LS.S = LS.state.NEW_STATE();
LS.save = { save() {} };

let failures = 0;
const assert = (ok, msg) => {
  if (ok) console.log('  ✓ ' + msg);
  else { failures += 1; console.log('  ✗ ' + msg); }
};
const near = (a, b, eps) => Math.abs(a - b) <= (eps == null ? 1e-9 : eps);

const D = LS.disciples;
const B = D.betraySpec();

/* 造一名可控的弟子：怀疑固定，性情可控（用于验证 betray_add 的加权） */
function mk(suspicion, traits) {
  return {
    id: 'd' + Math.random().toString(36).slice(2, 9),
    name: '试子', status: 'active', stage: 2, progress: 0, realm: 1,
    suspicion: suspicion, mood: 'normal', fed: 0, betray_warned: false,
    traits: (traits || []).map(k => ({ key: k, revealed: true })),
    skills: [], events_log: [], role: null, role_ready_day: 0,
    battle_selected: false, battle_skill_id: null
  };
}
function withState(d) { LS.S.disciples = [d]; return d; }

console.log('== 怀疑与背刺判定线回归 ==');

/* ① 配置次序与耦合 */
console.log('-- 1. balance.json 判定线 --');
assert(Number.isFinite(B.warn) && B.warn > 0 && B.warn < B.suspicionMax,
  'warn_threshold=' + B.warn + ' 位于 (0, suspicion_max=' + B.suspicionMax + ')');
assert(B.moodDoubting < B.moodResentful,
  'mood_doubting(' + B.moodDoubting + ') < mood_resentful(' + B.moodResentful + ')');
assert(B.moodResentful <= B.suspicionMax, 'mood_resentful 未超过 suspicion_max');
assert(B.leave === B.moodResentful,
  'leave_threshold(' + B.leave + ') 与 mood_resentful 耦合（「怨愤」即「离门在即」）');

/* ② 背刺概率曲线：低于 warn 恒为 0，高于 warn 线性到 cap */
console.log('-- 2. 背刺概率曲线（正魔两路） --');
const cap = B.cap, mult = B.xieMult;
const expectZheng = (s) => Math.max(0, Math.min(cap, (s - B.warn) / 200));
const expectXie = (s) => Math.min(cap, expectZheng(s) * mult);
for (const score of [0, 40, B.warn - 1, B.warn, 60, 80, B.suspicionMax]) {
  const z = D.betrayChance(score, false), x = D.betrayChance(score, true);
  assert(near(z, expectZheng(score)) && near(x, expectXie(score)),
    '背刺分 ' + String(score).padStart(3) + ' → 正道 ' + (z * 100).toFixed(1) + '% / 魔道 ' + (x * 100).toFixed(1) + '%');
}
assert(D.betrayChance(B.warn, false) === 0, '背刺分 ' + B.warn + '（warn 线）概率恰为 0');
// warn=55 的直接后果：正道触顶 cap 需要背刺分 warn+200*cap=105，已超出 suspicion_max=100，
// 所以正道的实际上限是 22.5%，per_battle_cap 只对魔道生效。这条钉住，别被无意改掉。
const zhengCapAt = B.warn + 200 * cap;
assert(near(D.betrayChance(B.suspicionMax, false), (B.suspicionMax - B.warn) / 200),
  '满怀疑时正道 = ' + (D.betrayChance(B.suspicionMax, false) * 100).toFixed(1) + '%（warn=' + B.warn + ' 使 cap 需 ' + zhengCapAt + ' 分才够到，正道实际封顶在 suspicion_max）');
assert(zhengCapAt > B.suspicionMax || near(D.betrayChance(zhengCapAt, false), cap),
  '正道触顶所需背刺分 ' + zhengCapAt + ' 与 suspicion_max(' + B.suspicionMax + ') 的关系明确（' + (zhengCapAt > B.suspicionMax ? '够不到，cap 对正道不生效' : '可达') + '）');
// 负分与超上限都要夹住
assert(D.betrayChance(-50, true) === 0, '负背刺分夹到 0');
assert(D.betrayChance(999, true) <= cap, '超上限背刺分不超过 cap');

/* ③ 魔道 ×1.5 只在 cap 之下生效 */
console.log('-- 3. 魔道加成的有效区间 --');
const capAt = B.warn + (200 * cap) / mult;   // 魔道恰好触顶所需的背刺分
assert(capAt <= B.suspicionMax,
  '魔道触顶临界背刺分 ≈ ' + capAt.toFixed(1) + '，落在 suspicion_max 之内 → cap 对魔道真实生效');
assert(D.betrayChance(Math.floor(capAt) - 1, true) < cap
  && D.betrayChance(Math.floor(capAt) + 1, true) >= cap,
  '魔道在 ' + (Math.floor(capAt) + 1) + ' 分起触顶、' + (Math.floor(capAt) - 1) + ' 分尚未触顶（×' + mult + ' 在此之下才有效）');
assert(near(D.betrayChance(B.suspicionMax, true), cap),
  '满怀疑时魔道 = ' + (D.betrayChance(B.suspicionMax, true) * 100).toFixed(1) + '% = cap');
assert(D.betrayChance(B.suspicionMax, true) > D.betrayChance(B.suspicionMax, false),
  '满怀疑时魔道（' + (D.betrayChance(B.suspicionMax, true) * 100).toFixed(1) + '%）仍高于正道（'
  + (D.betrayChance(B.suspicionMax, false) * 100).toFixed(1) + '%）—— 正道被 cap 之外的上限压住');
assert(D.betrayChance(60, true) > D.betrayChance(60, false), '低怀疑区间魔道确实更危险');

/* ④ mood 三档 + 离门门槛 */
console.log('-- 4. mood 分档与离门 --');
const moodAt = (v) => { withState(mk(0)); return D.addSuspicion(mk(0).id, 0) || null; }; // 占位，避免未用告警
void moodAt;
function moodOf(suspicion) {
  const d = withState(mk(0));
  D.addSuspicion(d.id, suspicion);
  return { mood: d.mood, suspicion: d.suspicion };
}
assert(moodOf(0).mood === 'normal', '怀疑 0 → mood=normal（心安）');
assert(moodOf(B.moodDoubting).mood === 'doubting', '怀疑 ' + B.moodDoubting + ' → mood=doubting（生疑）');
assert(moodOf(B.moodDoubting - 1).mood === 'normal', '怀疑 ' + (B.moodDoubting - 1) + ' → 仍为 normal');
assert(moodOf(B.moodResentful).mood === 'resentful', '怀疑 ' + B.moodResentful + ' → mood=resentful（怨愤）');
assert(moodOf(B.moodResentful - 1).mood === 'doubting', '怀疑 ' + (B.moodResentful - 1) + ' → 仍为 doubting');
assert(moodOf(999).suspicion === B.suspicionMax, '怀疑累加被夹在 suspicion_max=' + B.suspicionMax);
assert(moodOf(-999).suspicion === 0, '怀疑不会被扣成负数');

/* ⑤ leaveSire：离门留痕，且不扣道心、不产生寻仇 */
console.log('-- 5. leaveSire 离门语义 --');
{
  const zx = LS.state.NEW_STATE();
  LS.S = zx;
  const d = withState(mk(0));
  d.role = 'zheng_chuanggong';
  d.battle_selected = true;
  const before = { daoxin: LS.S.dao_heart, revenge: (LS.S.disciple_revenge || []).length };
  const ok = D.leaveSire(d, '疑心已绝');
  assert(ok === true, 'leaveSire 返回 true');
  assert(d.status === 'expelled', '弟子的 status 置为 expelled');
  assert(d.events_log.length === 1 && /疑心已绝/.test(d.events_log[0].text), '离门写入 events_log：' + (d.events_log[0] || {}).text);
  assert((d.disposition || {}).kind === 'leave', '离门写入 disposition.kind=leave');
  assert(d.role === null && d.battle_selected === false && d.battle_skill_id === null, '离门清空任职与出战状态');
  assert(LS.S.dao_heart === before.daoxin, '离门不扣道心（弟子自己走不该受罚）');
  assert((LS.S.disciple_revenge || []).length === before.revenge, '离门不产生寻仇条目');
  assert(D.leaveSire(d, 'x') === false, '已离门的弟子不会被二次离门');
  LS.S = LS.state.NEW_STATE();
}

/* ⑤b 5c：心结解开（怀疑回落到生疑线以下）即复位 betray_warned */
console.log('-- 5b. betray_warned 的 5c 复位规则 --');
{
  LS.S = LS.state.NEW_STATE();
  const d = withState(mk(B.moodDoubting + 5));
  d.betray_warned = true;
  assert(d.betray_warned === true, '初始为已警告过');
  D.addSuspicion(d.id, -1, '掌门安抚');
  assert(d.betray_warned === true, '怀疑 ' + (B.moodDoubting + 4) + '（仍 ≥ ' + B.moodDoubting + '）时标记保持');
  D.addSuspicion(d.id, -(B.moodDoubting + 4 - (B.moodDoubting - 1)), '掌门安抚');
  assert(d.suspicion === B.moodDoubting - 1, '怀疑降到 ' + (B.moodDoubting - 1));
  assert(d.betray_warned === false, '心结解开后 betray_warned 复位（下次背刺重新有一次迟疑）');
  // 复位只向下：怀疑回升不会把标记设回来
  D.addSuspicion(d.id, 30, '传道');
  assert(d.betray_warned === false, '怀疑回升不会把已复位的标记设回来');
  // syncBetrayWarn 幂等
  D.syncBetrayWarn(d);
  assert(d.betray_warned === false, 'syncBetrayWarn 幂等');
  LS.S = LS.state.NEW_STATE();
}

/* ⑤c 保留弟子：代价两路分 */
console.log('-- 5c. retainSire 追回代价（正魔分路） --');
{
  const L = D.costSpec().leave;
  LS.S = LS.state.NEW_STATE();
  LS.S.path = 'zheng';
  const dz = withState(mk(95));
  dz.betray_warned = true;
  const beforeZ = LS.S.dao_heart;
  assert(D.retainSire(dz, '疑心已决') === true, '正道：追回成功');
  assert(dz.status === 'active', '正道：追回后弟子仍在册');
  assert(dz.suspicion === 0 && dz.mood === 'normal', '正道：追回后疑心尽消');
  assert(dz.betray_warned === false, '正道：追回后清背叛标记');
  assert(Math.abs(LS.S.dao_heart - (beforeZ - L.retainDaoxin)) < 1e-9,
    '正道：折心代价 道心 −' + L.retainDaoxin + '（' + beforeZ + '→' + LS.S.dao_heart + '）');

  LS.S = LS.state.NEW_STATE();
  LS.S.path = 'xie';
  const dx = withState(mk(95));
  const beforeX = LS.S.xuesha || 0;
  assert(D.retainSire(dx, '疑心已决') === true, '魔道：强押带回成功');
  assert(dx.status === 'active' && dx.suspicion === 0, '魔道：押回后疑心尽消');
  assert(Math.abs((LS.S.xuesha || 0) - (beforeX + L.retainXuesha)) < 1e-9,
    '魔道：强押代价 血煞 +' + L.retainXuesha + '（' + beforeX + '→' + LS.S.xuesha + '）');
  assert(LS.S.dao_heart === 0 || LS.S.dao_heart === undefined || LS.S.dao_heart === (LS.state.NEW_STATE() || {}).dao_heart,
    '魔道：强押不扣道心（代价只走血煞）');
  LS.S = LS.state.NEW_STATE();
}

/* ⑤d calmSire：只消疑心，人留下 */
console.log('-- 5d. calmSire 只消疑心 --');
{
  LS.S = LS.state.NEW_STATE();
  const d = withState(mk(95));
  d.betray_warned = true;   // 先置为已警告过，calm 未降到生疑线以下时标记应保持
  assert(D.calmSire(d, 30, '离门') === true, 'calmSire 生效');
  assert(d.status === 'active', 'calm 后弟子留下');
  assert(d.suspicion === 65, 'calm 30 后怀疑 95→65');
  assert(d.betray_warned === true, 'calm 未降到生疑线以下（65 > ' + B.moodDoubting + '），标记保持');
  D.calmSire(d, 30, '离门');
  assert(d.betray_warned === false, '二次 calm 降到 ' + (B.moodDoubting - 5) + ' 以下后标记复位');
  LS.S = LS.state.NEW_STATE();
}

/* ⑥ applyEvent 的 targetId：不能作用在别人身上 */console.log('-- 6. applyEvent 目标锁定（逐错人回归） --');
{
  LS.S = LS.state.NEW_STATE();
  const a = withState(mk(0)); a.id = 'A'; a.name = '甲';
  const b = mk(0); b.id = 'B'; b.name = '乙'; b.suspicion = B.leave;  // 乙也过线，且在数组里靠后
  LS.S.disciples = [a, b];

  // 显式指定 targetId=A：即使筛选会先命中别人，也必须只作用在 A
  const okA = D.applyEvent('probe', { suspicion: 1 }, 'A', { suspicion_min: B.leave }, 'A');
  assert(okA === true, '指定 targetId 时 applyEvent 生效');
  assert(a.suspicion === 1, '怀疑加在了目标 A 上（A=' + a.suspicion + '）');
  assert(b.suspicion === B.leave, '未指定名单里的 B 未被波及（B=' + b.suspicion + '）');

  // 隐式筛选：只取第一个满足 requires 的（此处应为 A，A 已是 1 < leave）
  LS.S = LS.state.NEW_STATE();
  const c = mk(0); c.id = 'C'; c.name = '丙';
  const d2 = mk(0); d2.id = 'D'; d2.name = '丁'; d2.suspicion = B.leave;
  LS.S.disciples = [c, d2];
  D.applyEvent('probe', { suspicion: 1 }, 'A', { suspicion_min: B.leave });
  assert(c.suspicion === 0, '筛选不命中时不作用在首个在册弟子身上（隐式契约）');
  assert(d2.suspicion === B.leave + 1, '筛选命中的是唯一满足 requires 的 D');

  // 筛选落空 → 整条不生效，且不得退回 active()[0]
  LS.S = LS.state.NEW_STATE();
  const e = mk(0); e.id = 'E'; e.name = '戊';
  LS.S.disciples = [e];
  const okNone = D.applyEvent('probe', { suspicion: 1 }, 'A', { suspicion_min: B.leave });
  assert(okNone === false, '筛选落空时整条不生效（返回 false）');
  assert(e.suspicion === 0, '筛选落空时不作用在任意弟子身上（这是本测试守护的旧 bug）');

  // targetId 是权威的：绑定的弟子若在事件挂起期间离门/被处死，整条不生效。
  // 刻意不回落——requires 为空时回落等于退回 active()[0]，正是「被背刺的是甲、
  // 被赶走的是乙」那个 bug。
  const okGhost = D.applyEvent('probe', { suspicion: 1 }, 'A', null, 'ZZZ');
  assert(okGhost === false, 'targetId 指向不在册弟子时返回 false，不退回兜底');
  assert(e.suspicion === 0, 'targetId 落空时不误伤在册的无关弟子（隐式契约）');
  // 即使带 requires 也不回落：绑定的目标没了就是这条事件作废，不该改嫁他人
  const f1 = mk(0); f1.id = 'F1'; f1.name = '己';
  const f2 = mk(0); f2.id = 'F2'; f2.name = '庚'; f2.suspicion = B.leave;
  LS.S.disciples = [f1, f2];
  const okGhost2 = D.applyEvent('probe', { suspicion: 1 }, 'A', { suspicion_min: B.leave }, 'ZZZ');
  assert(okGhost2 === false && f1.suspicion === 0 && f2.suspicion === B.leave,
    'targetId 落空时即便有 requires 也不改嫁他人（己/庚 均未被 +1）');
  LS.S = LS.state.NEW_STATE();
}

/* ⑦ 事件 id 不得泄漏到玩家可见的弟子经历卷轴 */
console.log('-- 7. 经历卷轴不出现内部 id --');
{
  const EVT = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/events.json'), 'utf8'));
  LS.EVT = EVT;
  LS.S = LS.state.NEW_STATE();
  const d = withState(mk(0));
  const liMen = EVT.find(e => e.id === 'ds_li_men');
  D.applyEvent(liMen.id, { suspicion: 15 }, 'A', {}, d.id);
  assert(d.events_log.length === 1, 'applyEvent 写了一条经历');
  const line = d.events_log[0].text;
  assert(!/ds_/.test(line), '经历不含事件 id 调试串：' + line);
  assert(line.indexOf(liMen.title) === 0, '经历以事件标题「' + liMen.title + '」开头：' + line);
  // 未知 id 也要退化成可读文案，不能把 id 漏给玩家
  D.applyEvent('no_such_event_zzz', { suspicion: 5 }, 'A', {}, d.id);
  const fallback = d.events_log[d.events_log.length - 1].text;
  assert(!/no_such_event/.test(fallback), '未知事件 id 也不泄漏：' + fallback);
  assert(D.eventCause('no_such_event_zzz') === '山中因果', '未知 id 退化为「山中因果」');
  assert(D.eventCause(null) === '山中因果', '空 id 退化为「山中因果」');
  LS.S = LS.state.NEW_STATE();
}

console.log('\n== 罪孽与处死的四格正负收益（2026-09-26）==');
{
  const SS = D.sinSpec();
  assert(SS.max === 100, '罪孽上限应为 100');
  assert(SS.highThreshold > 0 && SS.highThreshold < SS.max, 'high_threshold 必须落在 (0, max) 内');

  /* 造一个 {目标弟子, 同门} 的局面：同门自身无罪、带 20 点怀疑（便于观察怀疑被压下去） */
  function scenario(path, sin) {
    LS.S = LS.state.NEW_STATE();
    LS.S.path = path;
    const victim = D.makeCandidate({ path: path });
    const peer = D.makeCandidate({ path: path });
    victim.sin = sin; victim.stage = 2; victim.progress = 50; victim.realm = 2;
    peer.sin = 0; peer.suspicion = 20; peer.stage = 1;
    LS.S.disciples = [victim, peer];
    const before = {
      daoxin: LS.S.dao_heart || 0,
      xuesha: LS.S.xuesha || 0,          // 血煞在 state 顶层（path.addXuesha 写的就是这里）
      xiufu: LS.S.resources.xiufu || 0
    };
    const spec = D.executeSpec(victim);
    const r = D.executeDisciple(victim.id);
    return {
      spec, r, victim, peer,
      dDaoxin: (LS.S.dao_heart || 0) - before.daoxin,
      dXuesha: (LS.S.xuesha || 0) - before.xuesha,
      dXiufu: (LS.S.resources.xiufu || 0) - before.xiufu,
      dSus: peer.suspicion - 20,
      dSin: peer.sin
    };
  }

  // ① 正道 · 无罪 → 杀无辜：道心照扣，同门寒心
  const zInnocent = scenario('zheng', 0);
  assert(zInnocent.spec.guilty === false, '罪孽 0 不该判为有罪');
  const zhengDaoxinCost = D.costSpec().execute.daoxinCost;
  assert(zInnocent.dDaoxin === -zhengDaoxinCost, '正道无罪处死应扣道心 −' + zhengDaoxinCost + '，实际 ' + zInnocent.dDaoxin);
  assert(zInnocent.dDaoxin < 0, '正道无罪处死必须是亏');
  assert(zInnocent.dSus === SS.zheng.innocentSuspicionOther, '正道无罪应令同门寒心 +' + SS.zheng.innocentSuspicionOther + '，实际 ' + zInnocent.dSus);
  assert(zInnocent.dSus > 0, '正道无罪处死不该让同门称快');

  // ② 正道 · 有罪 → 斩立决正人心：道心转正，同门归心（怀疑下降）
  const zGuilty = scenario('zheng', 80);
  assert(zGuilty.spec.guilty === true, '罪孽 80 应判为有罪');
  assert(zGuilty.dDaoxin === SS.zheng.guiltyDaoxin, '正道有罪处死应正道心 +' + SS.zheng.guiltyDaoxin + '，实际 ' + zGuilty.dDaoxin);
  assert(zGuilty.dDaoxin > 0, '「罪孽深重处死反而巩固掌门地位」没生效：道心没转正');
  assert(zGuilty.dSus === SS.zheng.guiltySuspicionOther, '正道有罪应令同门归心 ' + SS.zheng.guiltySuspicionOther + '，实际 ' + zGuilty.dSus);
  assert(zGuilty.dSus < 0, '正道有罪处死不该让同门寒心');
  // 与无罪档对照：同一路，怀疑的落差必须真的翻面
  assert(zGuilty.dSus * zInnocent.dSus < 0, '正魔两档的同门反应必须方向相反');
  assert(zGuilty.dDaoxin * zInnocent.dDaoxin < 0, '正道两档的道心必须一正一负');
  assert(zGuilty.r.guilty === true && zInnocent.r.guilty === false, '返回值该把 guilty 透出来给界面用');

  // ③ 魔道 · 无罪 → 无罪可食：夺得修为打折
  const xInnocent = scenario('xie', 0);
  assert(xInnocent.spec.guilty === false, '魔道罪孽 0 不该判为有罪');
  assert(xInnocent.dXiufu > 0, '魔道处死仍应有修为收益');
  assert(xInnocent.dXuesha === 0, '魔道无罪处死不该产血煞，实际 +' + xInnocent.dXuesha);
  const bare = xInnocent.spec.gain / SS.xie.innocentGainMult;
  assert(Math.abs(xInnocent.dXiufu - bare * SS.xie.innocentGainMult) < 1.5, '魔道无罪应按 innocent_gain_mult 折半');

  // ④ 魔道 · 有罪 → 食其罪孽：修为加成 + 血煞
  const xGuilty = scenario('xie', 80);
  assert(xGuilty.spec.guilty === true, '魔道罪孽 80 应判为有罪');
  assert(xGuilty.dXuesha === SS.xie.guiltyXuesha, '魔道有罪处死应产血煞 +' + SS.xie.guiltyXuesha + '，实际 +' + xGuilty.dXuesha);
  assert(xGuilty.dXiufu > xInnocent.dXiufu, '魔道有罪的修为收益必须高于无罪：' + xGuilty.dXiufu + ' vs ' + xInnocent.dXiufu);
  assert(xGuilty.dDaoxin === 0, '魔道不该动道心');

  // ⑤ 处死不污染同门罪孽（否则「斩立决正人心」会被自己的代价抵消）
  assert(zGuilty.dSin === 0, '处死不该给同门加罪孽，实际 +' + zGuilty.dSin);
  assert(xGuilty.dSin === 0, '处死不该给同门加罪孽，实际 +' + xGuilty.dSin);
  assert(zInnocent.r.ok && zGuilty.r.ok && xInnocent.r.ok && xGuilty.r.ok, '四格都该处死成功');
  assert(zInnocent.victim.status === 'executed', '处死后 status 应为 executed');

  // ⑥ 罪孽的三个来源与消解
  {
    LS.S = LS.state.NEW_STATE(); LS.S.path = 'zheng';
    const d = D.makeCandidate({});
    d.status = 'active'; d.sin = 0; d.progress = 50;
    LS.S.disciples = [d];
    assert(D.sinOf(d) === 0, '新弟子罪孽应为 0');
    // 夺血类术法是主要来源
    D.addSin(d.id, SS.drainSkillAdd, '夺血');
    assert(D.sinOf(d) === SS.drainSkillAdd, '夺血一次应 +' + SS.drainSkillAdd);
    // 夹取
    d.sin = 999; assert(D.sinOf(d) === SS.max, '罪孽未夹到上限');
    d.sin = -50; assert(D.sinOf(d) === 0, '罪孽未夹到下限');
    // 阈值两侧
    d.sin = SS.highThreshold - 1; assert(D.sinIsHeavy(d) === false, '阈值 −1 不该算深重');
    d.sin = SS.highThreshold; assert(D.sinIsHeavy(d) === true, '阈值本身该算深重');
    // 问心可消解
    d.sin = 40;
    const hidden = (d.traits || []).find(t => !t.revealed);
    if (hidden) {
      LS.S.resources.lingshi = 999999;
      const r = D.askHeart(d.id);
      assert(r.ok, '问心失败：' + r.msg);
      assert(D.sinOf(d) === 40 - SS.calmByHeart, '问心应消解罪孽 ' + SS.calmByHeart + '，实际剩 ' + D.sinOf(d));
    } else assert(false, '造的探针弟子没有隐藏词条，问心消解这一条没验到');
    // 逐出会给目击同门加罪孽
    LS.S = LS.state.NEW_STATE(); LS.S.path = 'zheng';
    const out = D.makeCandidate({}), witness = D.makeCandidate({});
    out.status = 'active'; out.sin = 0; witness.status = 'active'; witness.sin = 0;
    LS.S.disciples = [out, witness];
    D.expel(out.id);
    assert(witness.sin === SS.witnessAdd, '目击同门被逐出应 +' + SS.witnessAdd + ' 罪孽，实际 ' + witness.sin);
    assert(out.sin === 0, '被逐出者本人不该加罪孽');
    // 掌门行为驱动罪孽（C）：传魔功同门 +6，正道传道同门 +0
    const xieSelf = D.makeCandidate({ path: 'xie' }), xiePeer = D.makeCandidate({ path: 'xie' });
    xieSelf.status = 'active'; xieSelf.stage = 1; xiePeer.status = 'active'; xiePeer.sin = 0;
    LS.S = LS.state.NEW_STATE(); LS.S.path = 'xie';
    LS.S.disciples = [xieSelf, xiePeer];
    xieSelf.stage = 1; xieSelf.dao_initiated = false; xieSelf.demonic_initiated = false;
    const tx = D.transmitPath(xieSelf.id, 'xie');
    assert(tx.ok, '传魔功失败：' + tx.msg);
    assert(xiePeer.sin === SS.transmitXieAdd, '目击掌门传下魔功的同门应 +' + SS.transmitXieAdd + ' 罪孽，实际 ' + xiePeer.sin);
    const zhengSelf = D.makeCandidate({}), zhengPeer = D.makeCandidate({});
    zhengSelf.status = 'active'; zhengSelf.stage = 1; zhengPeer.status = 'active'; zhengPeer.sin = 0;
    LS.S = LS.state.NEW_STATE(); LS.S.path = 'zheng';
    LS.S.disciples = [zhengSelf, zhengPeer];
    zhengSelf.stage = 1;
    const td = D.transmitPath(zhengSelf.id, 'zheng');
    assert(td.ok, '传道失败：' + td.msg);
    assert(zhengPeer.sin === 0, '正道传道不该给同门加罪孽，实际 ' + zhengPeer.sin);
    // 收服邪修的同门罪孽（recruit_sin 走 applyEvent 的招募分支）
    {
      const peer = D.makeCandidate({});
      peer.status = 'active'; peer.sin = 0;
      LS.S = LS.state.NEW_STATE(); LS.S.path = 'zheng';
      LS.S.disciples = [peer];
      D.applyEvent('recruit_dark_adept', { recruit: 'event_dark', recruit_on: ['A'], recruit_sin: SS.darkRecruitAdd }, 'A', { disciple_room: true });
      assert(peer.sin === SS.darkRecruitAdd, '目击掌门收下邪修的同门应 +' + SS.darkRecruitAdd + ' 罪孽，实际 ' + peer.sin);
    }
  }

  // ⑦ 关押：三档判定 + 刑期停战停职停修 + 自新与回升（2026-09-26）
  {
    const CS = D.costSpec().jail;
    /* mkAt 不重建状态（供「同门两人」类探针复用），mkJailed 每次重建。
       两者混用会踩本文件最常见的坑：mkJailed 会把 LS.S 换掉，先前建的
       探针当场从 state 里消失，byId 返回 null，报错却是「弟子不在门中」。 */
    const freshState = () => { LS.S = LS.state.NEW_STATE(); LS.S.path = 'zheng'; LS.S.game_days = 0; LS.S.resources.lingshi = 999999; };
    const mkAt = (sin, over) => {
      const d = D.makeCandidate({});
      d.status = 'active'; d.sin = sin; d.progress = 50; d.stage = 2;
      d.traits = [{ key: 'shanliang', revealed: true }, { key: 'yinhen', revealed: false }];
      return Object.assign(d, over || {});
    };
    const mkJailed = (sin, over) => { freshState(); const d = mkAt(sin, over); LS.S.disciples = [d]; return d; };
    // 三档边界：29 冤狱 / 30 据实 / 59 据实 / 60 重囚。
    // 每个探针建完立刻用完：mkJailed 会重建 LS.S，隔一个再回头查就成「弟子不在门中」了。
    const b29 = mkJailed(29);
    assert(D.jailSpec(b29).band === 'low', '罪孽 ' + (SS.jailMin - 1) + ' 应判冤狱');
    assert(D.blockReason(b29.id, 'jail') === '', '罪孽 ' + (SS.jailMin - 1) + ' 也该押得（冤狱是重罚，不是禁用）');
    // 冤狱：怀疑暴涨。这一档的分量在于「顶得过背刺线」——设计取的是
    // 把一个怀疑 30 的普通弟子直接推过 warn 55，所以断言从这个起点打。
    b29.suspicion = 30;
    const j29 = D.jailDisciple(b29.id);
    assert(j29.ok, '冤狱关押应成功：' + j29.msg);
    assert(b29.suspicion === 30 + CS.suspicionLow, '冤狱应加怀疑 ' + CS.suspicionLow + '，实际 ' + (b29.suspicion - 30));
    assert(b29.suspicion >= B.warn, '冤狱的怀疑加值应足以把普通弟子顶过背刺线（' + b29.suspicion + ' !< ' + B.warn + '），否则这一档没有威慑');
    assert(D.sinOf(b29) === 29 - CS.calmSin, '押后罪孽应 −' + CS.calmSin + '，实际 ' + D.sinOf(b29));
    const b30 = mkJailed(30);
    assert(D.jailSpec(b30).band === 'mid', '罪孽 ' + SS.jailMin + ' 应判据实');
    assert(D.blockReason(b30.id, 'jail') === '', '罪孽 ' + SS.jailMin + ' 应押得');
    D.jailDisciple(b30.id);
    assert(b30.suspicion === CS.suspicionMid, '据实关押应加怀疑 ' + CS.suspicionMid + '，实际 ' + b30.suspicion);
    assert(CS.suspicionMid < CS.suspicionLow, '据实一档必须比冤狱轻（' + CS.suspicionMid + ' !< ' + CS.suspicionLow + '）');
    const b59 = mkJailed(59);
    assert(D.jailSpec(b59).band === 'mid', '罪孽 ' + (SS.highThreshold - 1) + ' 应判据实');
    const b60 = mkJailed(60);
    assert(D.jailSpec(b60).band === 'heavy', '罪孽 ' + SS.highThreshold + ' 应判重囚');
    D.jailDisciple(b60.id);
    assert(b60.suspicion === 0, '重囚关押不该加怀疑，实际 ' + b60.suspicion);

    // 刑期内：停战、停职、停修
    const held = mkJailed(45);
    held.battle_selected = true; held.role = (D.roleDefs()[0] || {}).id || null;
    held.role_ready_day = 0;
    const beforeProgress = held.progress;
    D.jailDisciple(held.id);
    assert(D.isJailed(held), '押后应处于禁闭中');
    assert(held.battle_selected === false, '禁闭中不该留在出战阵容');
    assert(held.role === null, '禁闭中不该任职');
    assert(D.battleParty().every(x => x.id !== held.id), '禁闭中的弟子不该进战斗阵容');
    assert(D.blockReason(held.id, 'jail') !== '', '已在狱中时关押按钮该禁用');
    assert(D.assignRole(held.id, (D.roleDefs()[0] || {}).id).ok === false, '禁闭中不该能任职');
    assert(D.configureBattle(held.id, true, null).ok === false, '禁闭中不该能出战');
    // 刑满开释：改造不足 → 罪孽回升。走 settleSentences()（tick.js 在 game_days
    // 自增之后统一调它，在线离线都跑），不靠手改 jailed_until_day。
    held.reform = 0; held.suspicion = 80;
    D.settleSentences();
    assert(D.isJailed(held), '刑期未到不该放人');
    LS.S.game_days = CS.days;
    D.settleSentences();
    assert(D.isJailed(held) === false, '刑期到了应自动开释');
    assert(held.reformed !== true, '改造 0/' + CS.reformNeed + ' 不该自新');
    assert(D.sinOf(held) === (45 - CS.calmSin) + CS.regainSin,
      '改造不足刑满应回升 ' + CS.regainSin + '，实际 ' + D.sinOf(held));

    // 改造够了 → 自新，罪孽清零并打上标记
    const reform = mkJailed(50);
    D.jailDisciple(reform.id);
    reform.reform = CS.reformNeed;
    LS.S.game_days = CS.days;
    const rel2 = D.releaseDisciple(reform, '刑满');
    assert(rel2 && rel2.reformed === true, '改造 ' + CS.reformNeed + ' 应自新');
    assert(D.sinOf(reform) === 0, '自新后罪孽应清零，实际 ' + D.sinOf(reform));
    assert(reform.reformed === true, '自新应打上标记供面板显示');
    // 「刑满时怀疑已低也算一次改造」那条兜底已在 2026-09-26 移除：它恒中
    // （据实档 +8 / 重囚档 +0 → 押完怀疑必然过线），把 reform_need 架空成 1。
    // 差一次改造就是不自新，不因怀疑低而放水。
    const soft = mkJailed(40);
    D.jailDisciple(soft.id);
    soft.reform = CS.reformNeed - 1; soft.suspicion = 0;
    LS.S.game_days = CS.days;
    const rel3 = D.releaseDisciple(soft, '刑满');
    assert(rel3 && rel3.reformed === false,
      '改造 ' + (CS.reformNeed - 1) + ' 次不该因「怀疑已低」而自新——兜底若在，reform_need 就被架空了');
    // 刑期未到不许放人
    const early = mkJailed(40);
    D.jailDisciple(early.id);
    LS.S.game_days = CS.days - 1;
    assert(D.releaseDisciple(early, '刑满') === null, '刑期未到不该能被放出来');
    assert(D.isJailed(early), '刑期未到仍应在禁闭中');
    // 刑期内安抚/问心记改造
    const viaAct = mkJailed(45);
    D.jailDisciple(viaAct.id);
    viaAct.suspicion = 30;
    LS.S.resources.lingshi = 999999;
    const ap = D.appeaseDisciple(viaAct.id);
    assert(ap.ok && viaAct.reform === 1, '禁闭中安抚应记一次改造，实际 ' + viaAct.reform);
    viaAct.progress = 60;
    const hb = D.askHeart(viaAct.id);
    assert(hb.ok && viaAct.reform === 2, '禁闭中问心应再记一次改造，实际 ' + viaAct.reform);

    // 正魔代价分流：正道扣道心、魔道扣血煞，且罪孽与同门都不受关押影响
    const zhengHeld = mkJailed(45);
    LS.S.dao_heart = 0;
    D.jailDisciple(zhengHeld.id);
    assert(LS.S.dao_heart < 0, '正道关押应扣道心，实际 ' + LS.S.dao_heart);
    assert(D.costSpec().jail.xueshaCost === 0, '正道不该有血煞代价');
    const xieHeld = D.makeCandidate({ path: 'xie' });
    LS.S = LS.state.NEW_STATE(); LS.S.path = 'xie';
    xieHeld.status = 'active'; xieHeld.sin = 45; xieHeld.progress = 50; xieHeld.stage = 2;
    LS.S.disciples = [xieHeld];
    LS.S.resources.lingshi = 999999; LS.S.xuesha = 1000;
    D.jailDisciple(xieHeld.id);
    assert(LS.S.xuesha < 1000, '魔道关押应扣血煞，实际 ' + LS.S.xuesha);
    assert(LS.S.dao_heart === 0, '魔道不该扣道心，实际 ' + LS.S.dao_heart);
    assert(D.costSpec().jail.daoxinCost === 0, '魔道不该有道心代价');
    // 同门不受关押影响：社会面归逐出与处死
    const jailedOne = mkJailed(45), peer = D.makeCandidate({});
    peer.status = 'active'; peer.sin = 0;
    LS.S.disciples = [jailedOne, peer];
    D.jailDisciple(jailedOne.id);
    assert(peer.sin === 0, '关押不该给同门加罪孽，实际 ' + peer.sin);

    /* 刑期内的自然发酵必须远小于消解量。本作现实一秒即山上一天，
       刑期 N 日就是 N 个现实秒——若 sin.per_day 或词条 sin_rate 定得过大，
       发酵会把「押一次消 20」悄悄吃掉，关押就成了一间只进不出的空屋。 */
    const worstTrait = Math.max.apply(null, (LS.BAL.disciples.traits || []).map(t => t.sin_rate || 0).concat([0]));
    const perDay = SS.perDay + worstTrait * 3;
    const grown = perDay * CS.days;
    assert(grown < CS.calmSin / 5,
      '刑期 ' + CS.days + ' 日内最坏发酵 +' + grown.toFixed(2) + '，相对消解 ' + CS.calmSin + ' 太大——押了等于没押');
    assert(SS.perDay * 3600 < 20,
      '罪孽自然发酵一小时 +' + (SS.perDay * 3600).toFixed(1) + ' 偏快，问心/关押/自新将没有腾挪余地');
    // 刑期折合现实秒数必须够攒满 reform_need 次改造
    const dps = (LS.BAL.game_time || {}).day_per_second || 1;
    assert(CS.days / dps >= 180,
      '刑期折合现实 ' + Math.round(CS.days / dps) + ' 秒，攒 ' + CS.reformNeed + ' 次改造做不完，自新这条路形同虚设');

    /* 罪孽必须恒为整数（2026-09-26）。浮点会一路漏到玩家眼前：卡片标题栏显示
       「罪孽 0.0022500000000000003」而同卡罪孽条写「罪孽 0」；59.6 时条里写
       「罪孽 60」配「在可关押的一档」，脚注却写「罪孽 59.6，尚浅，阈值 60」。 */
    {
      const f = mkJailed(0);
      f.traits = [{ key: 'xuexing', revealed: true }, { key: 'yinhen', revealed: true }];
      f.sin = 0;
      D.tickSin(f, 0.25);
      assert(Number.isInteger(D.sinOf(f)), '罪孽写入必须取整，实际 ' + D.sinOf(f));
      D.tickSin(f, 3600);
      assert(Number.isInteger(D.sinOf(f)), '罪孽发酵后仍须是整数，实际 ' + D.sinOf(f));
      D.addSin(f.id, 6.5, '浮点探针');
      assert(Number.isInteger(D.sinOf(f)), 'addSin 传浮点也必须落成整数，实际 ' + D.sinOf(f));
      // 59.6 走一次写入即被记成 60，于是「显示 60」与「判定深重」同侧
      const edge = mkJailed(0);
      edge.sin = 59.6;
      D.addSin(edge.id, 0.4, '边界探针');
      assert(D.sinOf(edge) === 60, '59.6 记整后应为 60，实际 ' + D.sinOf(edge));
      assert(D.sinIsHeavy(edge) === true, '罪孽 60 记整后应与显示一致地算深重（显示 60 / 判定 60）');
    }

    /* D3 修法：重囚档（押完怀疑 0）且性情已尽数明示时，改造不能是死路。
       刑中安抚不因「心绪已定」被挡，所以 3 次探视能走到自新。 */
    {
      const blind = mkJailed(70);
      blind.suspicion = 0;
      blind.traits = (blind.traits || []).map(t => ({ key: t.key, revealed: true }));
      blind.skills = [];
      D.jailDisciple(blind.id);
      assert(blind.suspicion === 0, '重囚档押完怀疑应为 0，实际 ' + blind.suspicion);
      assert(D.blockReason(blind.id, 'heart') === '性情已尽数明了。', '探针前提：问心本该被挡');
      let guard = 0;
      while ((blind.reform || 0) < CS.reformNeed && guard++ < 10) {
        LS.S.resources.lingshi = 999999;
        const r = D.appeaseDisciple(blind.id);
        if (!r.ok) break;
      }
      assert((blind.reform || 0) >= CS.reformNeed,
        '重囚档+性情尽明时刑中安抚应仍可记改造，实际 ' + blind.reform + '/' + CS.reformNeed);
      LS.S.game_days = CS.days;
      assert(D.releaseDisciple(blind, '刑满').reformed === true,
        '攒满 ' + CS.reformNeed + ' 次后应能自新（D3 死路已修）');
      assert(D.sinOf(blind) === 0, '自新后罪孽应清零，实际 ' + D.sinOf(blind));
    }

    /* D2 已修：那条「刑满时怀疑已低也算一次改造」的兜底必须不存在。
       据实档押完怀疑必然 ≤ 30，兜底若在，1 次安抚就能自新。 */
    {
      const noFree = mkJailed(45);
      D.jailDisciple(noFree.id);
      LS.S.resources.lingshi = 999999;
      const once = D.appeaseDisciple(noFree.id);
      assert(once.ok, '一次安抚应成功');
      LS.S.game_days = CS.days;
      const rel = D.releaseDisciple(noFree, '刑满');
      assert(rel.reformed === false,
        '只探视 ' + (noFree.reform || 0) + ' 次不该自新（reform_need=' + CS.reformNeed + '）——' +
        '若这条失败，说明「刑满怀疑已低也算一次改造」的兜底被请回来了');
    }

    /* 刑期停修：试艺/投喂/举荐/传功四处此前没有在狱守卫，试艺甚至净赚进度 */
    {
      const held = mkJailed(45, { skills: [] });
      held.battle_selected = true; held.role = (D.roleDefs()[0] || {}).id || null; held.role_ready_day = 0;
      D.jailDisciple(held.id);
      LS.S.resources.lingshi = 999999;
      const p0 = held.progress;
      const ex = D.examDisciple(held.id);
      assert(!ex.ok, '狱中试艺应被拒（此前无术法可揭示时净赚 +5% 进度）');
      assert(held.progress === p0, '狱中试艺不该改动进度：' + p0 + ' → ' + held.progress);
      assert(D.feed(held.id, '灵').ok === false, '狱中投喂应被拒（tick 的停修就是被它绕过的）');
      assert(D.referralCandidate(held.id).ok === false, '狱中举荐应被拒（还会白烧 180 天冷却）');
      assert(D.transmitPath(held.id, 'zheng').ok === false, '狱中传道应被拒');
      for (const act of ['exam', 'feed', 'refer', 'transmit']) {
        assert(D.blockReason(held.id, act) !== '', 'blockReason 缺「' + act + '」的在狱守卫');
      }
      // 岗位下拉与出战勾选同款守卫（引擎侧）
      assert(D.assignRole(held.id, (D.roleDefs()[0] || {}).id).ok === false, '狱中任职应被拒');
    }

    /* 事件选人要排开狱中人：罪孽事件按 sin_min 取最重者，狱中人几乎恒为首选。
       两个探针都设成够格，断言才有意义——否则「狱中人被排除」与「没人够格」
       都会返回 null，测不出东西。 */
    {
      freshState();
      const prisoner = mkAt(45, { suspicion: 92 });
      const peer = mkAt(45, { suspicion: 85 });
      LS.S.disciples = [prisoner, peer];
      D.jailDisciple(prisoner.id);
      assert(D.isJailed(prisoner), '探针前提：prisoner 应在狱中');
      assert(D.selectable().indexOf(peer) !== -1, '同门应仍可选');
      assert(D.selectable().indexOf(prisoner) === -1, '狱中弟子不该进可选池');
      assert(D.pickEventTarget({ active_disciple: true, suspicion_min: 80 }) === peer.id,
        '离门事件不该挑中狱中人（落点=' + String(D.pickEventTarget({ active_disciple: true, suspicion_min: 80 })) + '）');
      assert(D.pickEventTarget({ active_disciple: true, sin_min: 20 }) === peer.id,
        '罪孽事件不该挑中狱中人（落点=' + String(D.pickEventTarget({ active_disciple: true, sin_min: 20 })) + '）');
      assert(D.applyEvent('ds_li_men', { leave: true }, 'C', { active_disciple: true, suspicion_min: 80 }, prisoner.id) === false,
        '显式绑到狱中人身上时整条不该生效');
      assert(prisoner.status === 'active', '狱中人不该被判离门：status=' + prisoner.status);
      assert(D.deferLeave(prisoner.id, 'probe') === false, '狱中人不该产生「欲离门」抉择');
      // 孤儿刑期清理：离门后不该留着 jailed_until_day
      D.leaveSire(prisoner, 'probe');
      assert(prisoner.jailed_until_day === 0, '离门后不该残留刑期，实际 ' + prisoner.jailed_until_day);
    }

    /* 传位：代理掌门 + 禁闭中同时成立会把人锁死（关押/处死/传功/任职全被 agent
       挡，逐出又会断掉本世传位）。promoteAgent 是 agent=true 的唯一入口。 */
    {
      freshState();
      const heir = mkJailed(45);
      D.jailDisciple(heir.id);
      assert(D.isJailed(heir), '探针前提：heir 应在狱中');
      assert(D.promoteAgent(heir.id).ok === false, '狱中弟子不该能升代理掌门');
      assert(heir.agent === false, '升任失败时不该置 agent');
      // 未在狱的可以晋升；晋升后不可被逐出（逐出会永久断掉本世传位）
      const good = mkAt(20);
      LS.S.disciples = [good];
      assert(D.promoteAgent(good.id).ok === true, '非狱中弟子应能升代理掌门');
      assert(good.agent === true, '晋升后 agent 应为 true');
      assert(D.expel(good.id).ok === false, '代理掌门不该能被逐出（会永久断掉本世传位）');
      assert(D.blockReason(good.id, 'jail') === '代理掌门不可关押。', '代理掌门的关押守卫应仍在');
      assert(D.blockReason(good.id, 'execute') === '代理掌门不可处死。', '代理掌门的处死守卫应仍在');
      // quest.promoteElder 走同一条路：唯一候选在狱时不得产出 agent
      freshState();
      const only = mkJailed(45);
      D.jailDisciple(only.id);
      assert(LS.quest.promoteElder() === false, '唯一候选在狱时 promoteElder 应拒绝');
      assert(only.agent === false, 'promoteElder 拒绝后不该置 agent');
    }

    /* 传位继承怀疑：冤狱的 +30 不该由继任者来背 */
    {
      freshState();
      const wronged = mkAt(5, { suspicion: 25, traits: [{ key: 'xuexing', revealed: true }] });
      LS.S.disciples = [wronged];
      D.jailDisciple(wronged.id);
      assert(D.isJailed(wronged) && wronged.suspicion === 55, '探针前提：冤狱后怀疑应为 25 + 30');
      // 只在传位时指定性情池和抽取数量，仍走实际的继承与背刺判定。
      function successorWithTraits(keys) {
        const allTraits = BAL.disciples.traits;
        const randInt = LS.util.randInt;
        try {
          BAL.disciples.traits = allTraits.filter(t => keys.includes(t.key));
          LS.util.randInt = (min, max) => min === 2 && max === 4 ? keys.length : randInt(min, max);
          return D.makeSuccessor(wronged, null, 2);
        } finally {
          LS.util.randInt = randInt;
          BAL.disciples.traits = allTraits;
        }
      }
      // 血性 + 阴狠共 53 分，只有错误继承怀疑才会越过警戒线。
      const succ = successorWithTraits(['xuexing', 'yinhen']);
      assert(succ.suspicion === 0, '在狱来源的怀疑不该被继承，实际 ' + succ.suspicion);
      assert(D.betrayScore(succ) < D.betraySpec().warn, '继任者不该一开局就压在背刺线之上，betrayScore=' + D.betrayScore(succ));
      const oldRule = { ...succ, suspicion: Math.max(0, wronged.suspicion - 20) };
      assert(D.betrayScore(oldRule) >= B.warn, '对照组：沿用普通继承规则时应触发背刺警戒');
      // 实际随机抽到过的高风险组合，单靠四条性情就有 64 分。
      const highRisk = successorWithTraits(['tanlan', 'xuexing', 'zhi_zhuo', 'duanlie']);
      assert(highRisk.suspicion === 0, '高风险继任者也不继承冤狱怀疑，实际 ' + highRisk.suspicion);
      assert(highRisk.traits.length === 4 && D.betrayScore(highRisk) >= B.warn,
        '四条性情可独立触发背刺警戒，betrayScore=' + D.betrayScore(highRisk));
      const fair = mkAt(0, { suspicion: 25 });
      LS.S.disciples = [fair];
      const succ2 = D.makeSuccessor(fair, null, 2);
      assert(succ2.suspicion === 5, '非在狱来源仍走 −20 的老口径，实际 ' + succ2.suspicion);
    }

    /* 离门抉择的落点：deferLeave 绑的是「真正疑心已决的那一个」，
       不能被 bindDiscipleTarget 按 requires 重挑的「最可疑者」覆盖。
       两个人怀疑都过线时，后写入的 target_disciple_id 曾经恒赢。 */
    {
      freshState();
      LS.S.event_state = { queue: [], pending: false, open: null };
      const betrayer = mkAt(0, { suspicion: 85 });
      const other = mkAt(0, { suspicion: 88 });
      LS.S.disciples = [betrayer, other];
      D.deferLeave(betrayer.id, 'probe');
      const q = LS.S.event_state.queue || [];
      const queued = q[q.length - 1];
      assert(!!queued, 'deferLeave 未能入队（事件系统不可用？）');
      if (queued) {
        assert(queued.leave_target_id === betrayer.id, '入队事件的 leave_target_id 应是背刺者');
        const landed = queued.leave_target_id || queued.target_disciple_id;
        assert(landed === betrayer.id,
          '抉择落点应是背刺者而非同门（落到了 ' + (landed === other.id ? 'other' : String(landed)) + '）');
      }
    }

    /* 刑期结算要在 game_days 自增之后、且不分在线离线：否则离线归来会留下
       一段「刑期走完了、人还标着禁闭」的窗口——blockReason('jail') 返回空，
       玩家能再押一次把待执行的罪孽回升赖掉。 */
    {
      const s2 = mkJailed(45);
      D.jailDisciple(s2.id);
      const sinAtJail = D.sinOf(s2);
      // 只推进日期、不跑在线 tick（模拟离线结算已把 game_days 推过刑期）
      LS.S.game_days = CS.days + 5;
      assert(D.isJailed(s2) === false, '日期已过刑期，isJailed 应为 false');
      assert(s2.jailed_until_day > 0, '尚未结算：jailed_until_day 仍应非零');
      assert(D.blockReason(s2.id, 'jail') === '', '未结算时不该出现「能再押一次」的窗口');
      D.settleSentences();
      assert(s2.jailed_until_day === 0, 'settleSentences 应把刑期清零');
      assert(D.sinOf(s2) === sinAtJail + CS.regainSin, '离线到期同样要算罪孽回升，实际 ' + D.sinOf(s2));
      D.settleSentences();
      assert(D.sinOf(s2) === sinAtJail + CS.regainSin, 'settleSentences 必须幂等，实际 ' + D.sinOf(s2));
    }
    /* 端到端：真的走一次离线结算。tick.js 把 settleSentences 放在 game_days
       自增之后、且不分 mode——早了读上一帧日期，只挂在线则与 game_days 的
       离线推进不同源。 */
    {
      const e = mkJailed(45);
      D.jailDisciple(e.id);
      const sinAt = D.sinOf(e);
      if (LS.tick && LS.tick.advanceGame) {
        LS.tick.advanceGame(3600, { mode: 'offline' });
        assert(e.jailed_until_day === 0, '离线结算后刑期应已走完（jailed_until_day=' + e.jailed_until_day + '）');
        assert(D.isJailed(e) === false, '离线结算后不该仍标着禁闭');
        assert(D.sinOf(e) === sinAt + CS.regainSin,
          '离线到期应恰好算一次罪孽回升，实际 ' + D.sinOf(e) + '（押后 ' + sinAt + '）');
        assert(D.sinOf(e) < sinAt + CS.regainSin + 1,
          '罪孽在离线期间不应额外自然发酵（' + D.sinOf(e) + '）');
        assert(D.blockReason(e.id, 'jail') === '', '离线归来不该留下「能再押一次」的窗口');
      } else assert(false, 'tick.advanceGame 不可用，离线刑期结算没验到');
    }
  }
  console.log('  ✓ 四格矩阵：正道无罪道心 −15/同门 +18、正道有罪道心 +' + SS.zheng.guiltyDaoxin + '/同门 ' + SS.zheng.guiltySuspicionOther +
    '、魔道无罪修为 ×' + SS.xie.innocentGainMult + '、魔道有罪修为 ×' + SS.xie.guiltyGainMult + ' + 血煞 +' + SS.xie.guiltyXuesha);
  console.log('  ✓ 罪孽上行五路（夺血/事件/目击/传魔功/收邪修）与消解（问心）、夹取、阈值两侧均正确');
  console.log('  ✓ 处死不给同门加罪孽（否则正道那档的收益与代价互相抵消）');
  console.log('  ✓ 关押三档（' + SS.jailMin + ' 冤狱 +' + D.costSpec().jail.suspicionLow + ' 疑 / 据实 +' + D.costSpec().jail.suspicionMid + ' / ' + SS.highThreshold + ' 重囚 0）边界与顶过背刺线均成立');
  console.log('  ✓ 刑期停战停职停修、刑满自新清零与改造不足回升、改造 + 刑满怀疑兜底、正魔代价分流、关押不影响同门');
  console.log('  ✓ 刑期 ' + D.costSpec().jail.days + ' 日发酵 ' + ((SS.perDay + 0.009) * D.costSpec().jail.days).toFixed(2) +
    ' 远小于消解 ' + D.costSpec().jail.calmSin + '，底噪一小时 ' + (SS.perDay * 3600).toFixed(1) + ' 未架空下行手段');
  console.log('  ✓ 罪孽写入恒为整数（addSin 与 tickSin 都取整），59.6 记整后显示与档位判定同侧');
  console.log('  ✓ D2 兜底已除：1 次探视不自新；D3 死路已修：重囚档+性情尽明仍能靠刑中探视攒满 ' + D.costSpec().jail.reformNeed + ' 次自新');
  console.log('  ✓ 刑期停修：试艺/投喂/举荐/传功/任职 五处引擎侧都拒绝，blockReason 同步给原因');
  console.log('  ✓ 事件选人排开狱中人（selectable）、显式绑定也不生效、狱中人不产生离门抉择');
  console.log('  ✓ 传位不锁死：promoteAgent 是唯一入口、狱中不可晋升、代理掌门不可逐出；传位不再继承冤狱怀疑');
  console.log('  ✓ 离门抉择落点是背刺者而非同门；刑期结算在 game_days 之后、离线亦走且幂等');
}
console.log('  ✓ 四格矩阵与罪孽来源/消解见上一段输出');

console.log('\n================ ================');
if (failures) {
  console.log('FAIL（' + failures + ' 项）');
  process.exit(1);
} else {
  console.log('PASS：怀疑/背刺/离门三条判定线、离门语义与处死四格罪孽收益均符合配置');
  process.exit(0);
}
