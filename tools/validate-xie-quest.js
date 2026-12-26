#!/usr/bin/env node
'use strict';
/* 魔道主线校验：
   - 前 5 章（idx0-4）严格镜像正道 chapters idx0-4 的章结构、任务数、检查语义与 reward 汇率；
   - idx5-8 为魔道后期扩展章（魔君/天魔线与血煞魔塔 6~8 章），按魔道专属结构校验；
   - 全篇校验字段完整、check 白名单、建筑 id、奖励总额与解锁层级。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const story = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/story.json'), 'utf8'));
const balance = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/balance.json'), 'utf8'));
const levels = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/levels.json'), 'utf8'));

function assert(ok, msg) { if (!ok) throw new Error('FAIL: ' + msg); }
function log(ok, msg) { console.log((ok ? 'PASS' : 'FAIL') + ': ' + msg); }

const MIRROR_CHAPTERS = 5;                          // idx0-4 严格镜像
const EXTENDED_CHAPTERS = 9;                        // 当前魔道主线总章数
const zheng = story.chapters.slice(0, MIRROR_CHAPTERS);
const xie = story.xie_chapters || [];
const MO_BUILDINGS = new Map((balance.mo_buildings || []).map(b => [b.id, b]));

// 合法分支 = checkXieTask (quest.js) 已实现集合
const BRANCHES = new Set(['path', 'xie_act', 'revenge_kill', 'demonic_disciple', 'mo_realm',
  'b', 'res', 'stat', 'gear', 'gear_grade', 'senior', 'trial', 'trial_total', 'disciple_realm']);
// 语义归并类（正道/魔道同构原语）
const CLASS = {
  b: 'b', res: 'res', stat: 'stat', gear: 'gear', gear_grade: 'gear_grade',
  trial: 'trial', trial_total: 'trial_total', disciple: 'recruit', demonic_disciple: 'recruit',
  disciple_realm: 'disciple_realm', senior_win: 'senior', senior: 'senior',
  path: 'path', xie_act: 'xie_act', revenge_kill: 'revenge_kill', mo_realm: 'mo_realm'
};
// idx0 t1/t2/t3 为血池/血田建筑镜像，与正道吐纳法/灵田发散，走专项断言
const ALLOW_SPECIAL = { '0_0': true, '0_1': true, '0_2': true };

let n = 0;

/* 1. 章节数量与编号 */
assert(xie.length === EXTENDED_CHAPTERS, 'xie_chapters 应为 ' + EXTENDED_CHAPTERS + ' 章，实际 ' + xie.length);
log(true, 'xie_chapters 共 ' + EXTENDED_CHAPTERS + ' 章（镜像 ' + MIRROR_CHAPTERS + ' 章 + 扩展 ' + (EXTENDED_CHAPTERS - MIRROR_CHAPTERS) + ' 章）');
for (let i = 0; i < EXTENDED_CHAPTERS; i++) {
  assert(xie[i].idx === i, 'xie[' + i + '].idx 应为 ' + i);
  assert(xie[i].realm === i, 'xie[' + i + '].realm 应为 ' + i);
  assert(xie[i].name && xie[i].intro && xie[i].outro, 'xie[' + i + '] 缺少 name/intro/outro');
}

/* 2. 前 5 章任务数镜像：每章 = 正道同 idx 章 */
const expectCounts = zheng.map(c => c.tasks.length).join(',');
const mirrorCounts = xie.slice(0, MIRROR_CHAPTERS).map(c => c.tasks.length).join(',');
assert(mirrorCounts === expectCounts, '前 ' + MIRROR_CHAPTERS + ' 章任务数应同构 [' + expectCounts + ']，实际 [' + mirrorCounts + ']');
log(true, '前 ' + MIRROR_CHAPTERS + ' 章任务数严格镜像正道 [' + mirrorCounts + ']');

// 扩展章任务数固定为 4（魔君/天魔线：突破 + 建筑 + 建筑 + 魔塔）
for (let i = MIRROR_CHAPTERS; i < EXTENDED_CHAPTERS; i++) {
  assert(xie[i].tasks.length === 4, 'xie[' + i + '] 扩展章应为 4 个任务，实际 ' + xie[i].tasks.length);
}
log(true, '扩展章任务数均为 4');

/* 3. 每任务字段 / reward / check 白名单 / 建筑 id */
for (let i = 0; i < EXTENDED_CHAPTERS; i++) {
  const xch = xie[i];
  for (let t = 0; t < xch.tasks.length; t++) {
    const xt = xch.tasks[t];
    n++;
    assert(xt.id && xt.desc && xt.check && xt.reward && xt.story, 'xie[' + i + '] task ' + t + ' 字段不全');
    assert(Number.isInteger(xt.reward.xuesha) && xt.reward.xuesha > 0, 'xie[' + i + '].task' + t + ' 缺少正整数 xuesha 奖励');
    assert(BRANCHES.has(xt.check[0]), 'xie[' + i + '].task' + t + ' check 分支 ' + xt.check[0] + ' 未在 checkXieTask 实现');
    if (xt.check[0] === 'b') assert(MO_BUILDINGS.has(xt.check[1]), 'xie[' + i + '].task' + t + ' 建筑 ' + xt.check[1] + ' 不在 mo_buildings');
    if (xt.check[0] === 'res') assert(xt.check[1] === 'xuesha', 'xie[' + i + '].task' + t + ' 资源检查应 xuesha');
    if (xt.check[0] === 'gear_grade') assert(['凡', '灵', '珍', '仙'].indexOf(xt.check[1]) !== -1, 'xie[' + i + '].task' + t + ' grade 非法');
    if (xt.check[0] === 'mo_realm') assert(Number.isInteger(xt.check[1]) && xt.check[1] >= 0, 'xie[' + i + '].task' + t + ' mo_realm 门槛非法');
    if (xt.check[0] === 'trial') {
      const maxChapter = (levels.chapters || []).length;
      assert(Number.isInteger(xt.check[1]) && xt.check[1] >= 1 && xt.check[1] <= maxChapter,
        'xie[' + i + '].task' + t + ' 魔塔章节 ' + xt.check[1] + ' 超出 levels.chapters');
    }
  }
}
log(true, n + ' 个魔道任务字段完整、check 白名单与建筑 id 合法');

/* 4. 镜像章 reward 汇率（lingshi÷10），idx0 保留三个特例 */
for (let i = 0; i < MIRROR_CHAPTERS; i++) {
  const xch = xie[i], zch = zheng[i];
  for (let t = 0; t < xch.tasks.length; t++) {
    const xt = xch.tasks[t], zt = zch.tasks[t];
    const key = i + '_' + t;
    if (ALLOW_SPECIAL[key]) {
      const expected = { '0_0': 20, '0_1': 10, '0_2': 15 }[key];
      assert(xt.reward.xuesha === expected, 'idx0 特例 ' + key + ' 奖励应为 ' + expected + '，实际 ' + xt.reward.xuesha);
      continue;
    }
    const xue = zt.reward.lingshi / 10;
    assert(Number.isInteger(xue), '正道 idx' + i + ' task' + t + ' lingshi 不能整除 10');
    assert(xt.reward.xuesha === xue, 'xie[' + i + '].task' + t + ' 奖励应为 ' + xue + '(lingshi÷10)，实际 ' + xt.reward.xuesha);
  }
}
log(true, '前 ' + MIRROR_CHAPTERS + ' 章奖励按正道 lingshi÷10 镜像（idx0 三个特例保留）');

/* 5. hook 保留 */
assert(xie[0].hook === 'xuechi', 'idx0 hook 应保留 xuechi');
assert(xie[1].hook === 'hunhfan', 'idx1 hook 应保留 hunhfan');
assert(xie[4].hook === 'xie_rebirth', 'idx4 hook 应保留 xie_rebirth');
log(true, '关键 hook（xuechi/hunhfan/xie_rebirth）保留');

/* 6. 前 5 章每任务 → 魔道同构落点逐一断言（语义归并类） */
for (let i = 0; i < MIRROR_CHAPTERS; i++) {
  const zch = zheng[i], xch = xie[i];
  assert(zch.tasks.length === xch.tasks.length, 'idx' + i + ' 任务数不一致');
  for (let t = 0; t < xch.tasks.length; t++) {
    const key = i + '_' + t;
    if (ALLOW_SPECIAL[key]) continue;
    const zc = CLASS[zch.tasks[t].check[0]], xc = CLASS[xch.tasks[t].check[0]];
    assert(zc && xc, 'idx' + i + ' task' + t + ' 有未归类的 check 类型（正 ' + zch.tasks[t].check[0] + '/魔 ' + xch.tasks[t].check[0] + '）');
    assert(zc === xc,
      '正道 idx' + i + ' task' + t + '（' + zch.tasks[t].check[0] + '）在魔道侧应落同构分支（' + zc + '），实际 ' + xch.tasks[t].check[0]);
  }
}
log(true, '前 ' + MIRROR_CHAPTERS + ' 章每任务在魔道侧均有同构落点（含 idx0 特例）');

/* 7. 扩展章：突破门槛与建筑解锁层级 */
for (let i = MIRROR_CHAPTERS; i < EXTENDED_CHAPTERS; i++) {
  assert(xie[i].tasks[0].check[0] === 'mo_realm' && xie[i].tasks[0].check[1] === i,
    'xie[' + i + '] 首任务应为 mo_realm ' + i);
}
const expectUnlocks = [
  [1, 0, 'xuechi', 0], [1, 1, 'xueshafang', 1], [3, 2, 'lianhungu', 4],
  [5, 1, 'xuedian', 5], [6, 1, 'moguzhan', 6], [7, 1, 'jiemota', 7],
  [8, 1, 'xuefu', 8], [8, 2, 'wanxuejianzhen', 8]
];
for (const [ci, ti, id, unlock] of expectUnlocks) {
  const task = xie[ci].tasks[ti];
  assert(task.check[0] === 'b' && task.check[1] === id,
    'xie[' + ci + '].task' + ti + ' 应检查建筑 ' + id + '，实际 ' + task.check[0] + ' ' + task.check[1]);
  assert(MO_BUILDINGS.get(id).unlock_mo_realm === unlock,
    id + ' 应在魔道 ' + unlock + ' 阶解锁，实际 ' + MO_BUILDINGS.get(id).unlock_mo_realm);
}
log(true, '扩展章突破门槛与血魔殿/魔骨塔/劫魔祭坛/血府/万魔剑阵解锁层级正确');

/* 8. 总额与魔道境界表 */
const totalXue = xie.reduce((s, c) => s + c.tasks.reduce((s2, t) => s2 + (t.reward.xuesha || 0), 0), 0);
assert(totalXue === 13275, '魔道主线总血煞应为 13275，实际 ' + totalXue);
log(true, '魔道主线奖励总额 13275 血煞');

assert(balance.mo_realms.length === 10 && balance.mo_realms[9].name === '天魔',
  'mo_realms 应 10 阶、末阶为天魔');
log(true, '魔道境界表 10 阶，末阶天魔');

console.log('\nALL PASS: 魔道主线 ' + EXTENDED_CHAPTERS + ' 章 ' + n + ' 步，前 ' + MIRROR_CHAPTERS + ' 章镜像正道、扩展章结构与奖励全部校验通过');
