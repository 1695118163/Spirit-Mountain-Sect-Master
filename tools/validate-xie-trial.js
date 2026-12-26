/**
 * validate-xie-trial.js —— 魔道血煞魔塔数据与接线校验（2026-09-24）
 * 断言：正魔塔关卡数一致（10 章×5 关 + 帝路 3 关）、魔道 Boss 齐全且逐招同构、
 *      敌人名池/章节名/教学均为魔道专属、进度 key 分存、掉落按路线过滤。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const LV = require(path.join(ROOT, 'data/levels.json'));
const CUL = require(path.join(ROOT, 'data/cultivation.json'));

let failed = 0;
function assert(ok, msg) { if (ok) console.log('PASS: ' + msg); else { failed++; console.log('FAIL: ' + msg); } }

const zheng = LV.chapters || [];
const xie = (LV.xie || {}).chapters || [];
const imperial = LV.imperial || [];
const zBoss = ((CUL.battle_cards || {}).ai_cards || {}).trial_bosses || [];
const xBoss = ((CUL.battle_cards || {}).ai_cards || {}).trial_bosses_xie || [];
const xiePfx = (LV.xie || {}).mob_prefixes || [];

/* 1. 关卡数量：与正道完全一致 */
assert(xie.length === zheng.length, '魔道塔章数与正道一致（' + xie.length + ' 章）');
const zLevels = zheng.reduce((a, c) => a + (c.levels || []).length, 0);
const xLevels = xie.reduce((a, c) => a + (c.levels || []).length, 0);
assert(xLevels === zLevels, '魔道塔关卡总数与正道一致（' + xLevels + ' 关）');
assert(imperial.length === 3, '帝路 3 关（正魔共用，位于 levels 顶层）');
assert(!((LV.xie || {}).imperial), '魔道块内不含 imperial —— 帝路确为共用同一份');

/* 2. 逐章同构：realm / kind / hpMult / drop */
let structBad = [];
xie.forEach((c, i) => {
  const z = zheng[i];
  if (!z) { structBad.push('第' + (i + 1) + '章无正道对应'); return; }
  if (c.realm !== z.realm) structBad.push(c.name + ' realm≠' + z.realm);
  if ((c.levels || []).length !== (z.levels || []).length) structBad.push(c.name + ' 关数不等');
  (c.levels || []).forEach((l, j) => {
    const zl = (z.levels || [])[j] || {};
    if (l.hpMult !== zl.hpMult) structBad.push(c.name + ' 第' + (j + 1) + '关 hpMult≠');
    if (l.kind !== zl.kind) structBad.push(c.name + ' 第' + (j + 1) + '关 kind≠');
    if (!l.drop || l.drop.lingshi_seconds !== (zl.drop || {}).lingshi_seconds) structBad.push(c.name + ' 第' + (j + 1) + '关 drop≠');
  });
});
assert(structBad.length === 0, '魔道塔逐章逐关与正道同构（realm/kind/hpMult/drop）' + (structBad.length ? '：' + structBad.join('；') : ''));

/* 3. Boss：数量/境界/逐招数值与正道一致，名字魔道化 */
assert(xBoss.length === zBoss.length, '魔道 Boss 数量与正道一致（' + xBoss.length + ' 个）');
let bossBad = [], sameName = [];
const sig = o => (o.moves || []).map(m => [m.cost, m.dmg || 0, m.shield || 0, m.heal || 0, m.cd || 0].join('/')).sort().join(' ');
xBoss.forEach((b, i) => {
  const z = zBoss[i];
  if (!z) { bossBad.push(b.name + ' 无正道对应'); return; }
  if (b.realm !== z.realm) bossBad.push(b.name + ' realm≠' + z.realm);
  if ((b.moves || []).length !== 5) bossBad.push(b.name + ' 招式数≠5');
  if (sig(b) !== sig(z)) bossBad.push(b.name + ' 数值偏离正道');
  if (b.name === z.name) sameName.push(b.name);
});
assert(bossBad.length === 0, '10 个魔道 Boss 逐招数值与正道同构' + (bossBad.length ? '：' + bossBad.join('；') : ''));
assert(sameName.length === 0, '魔道 Boss 均为魔道化命名' + (sameName.length ? '（与正道重名：' + sameName.join('、') + '）' : ''));
assert(xBoss.every(b => /^xie_boss_ch\d+$/.test(b.id)), '魔道 Boss id 独立（xie_boss_chN），不与正道冲突');

/* 4. 敌人名池 / 章节名 / 教学：魔道专属 */
const zNames = new Set(zheng.map(c => c.name));
assert(xie.every(c => !zNames.has(c.name)), '魔道章节名与正道无重名');
const zPref = new Set(LV.mob_prefixes || []);
assert(xiePfx.length === (LV.mob_prefixes || []).length, '魔道敌人名池数量与正道一致（' + xiePfx.length + '）');
assert(xiePfx.every(n => !zPref.has(n)), '魔道敌人名与正道名池无重叠');
assert(xiePfx.length === new Set(xiePfx).size, '魔道敌人名池内部无重复');
const xTeach = xie.reduce((a, c) => a + (c.levels || []).filter(l => l.teach).length, 0);
const zTeach = zheng.reduce((a, c) => a + (c.levels || []).filter(l => l.teach).length, 0);
assert(xTeach === zTeach, '魔道教学提示条数与正道一致（' + xTeach + ' 条）');

/* 5. 接线：trial.js / ui.js / quest.js 路径感知与 key 分存 */
const trialSrc = fs.readFileSync(path.join(ROOT, 'js/trial.js'), 'utf8');
assert(/lvKey\s*\(/.test(trialSrc) && /isXie/.test(trialSrc), 'trial.js 路径感知（isXie + lvKey 分存）');
assert(/trial_bosses_xie/.test(trialSrc), 'trial.js 读取 trial_bosses_xie');
assert(/towerData\(\)/.test(trialSrc), 'trial.js 魔道读 levels.xie 数据源');
assert((xiePfx.length > 0) && /mob_prefixes/.test(trialSrc), 'trial.js 敌人名池取自当前路线数据');
assert(/xue\s*\/\*\s*fallback|!p\.path/.test(fs.readFileSync(path.join(ROOT, 'js/ui.js'), 'utf8')), '魔道丹房已放行通用丹（见 ui.js 过滤）');
const dropFilter = /xie\s*\?\s*'xie'\s*:\s*'zheng'/.test(trialSrc);
assert(dropFilter, '塔掉落按路线过滤（正道塔不掉魔兵、魔道塔不掉正道兵器）');
const questSrc = fs.readFileSync(path.join(ROOT, 'js/quest.js'), 'utf8');
assert(/'x'\s*\+\s*c\[1\]\s*\+\s*'_'/.test(questSrc), '魔道主线 trial 检查改用 x 前缀 key');
assert(/charAt\(0\)\s*===\s*'x'/.test(questSrc), 'trial_total 按路线分算，不混算正魔进度');

/* 6. 帝路共用：key 不带路线前缀 */
assert(/imperial_/.test(trialSrc) && !/x'\s*\+\s*ctx\.chRealm[\s\S]{0,80}imperial/.test(trialSrc), '帝路进度 key 保持 imperial_N 两侧共用');

console.log(failed ? '\nFAIL: ' + failed + ' 项断言未通过' : '\nALL PASS: 魔道血煞魔塔数据与接线校验通过');
process.exit(failed ? 1 : 0);
