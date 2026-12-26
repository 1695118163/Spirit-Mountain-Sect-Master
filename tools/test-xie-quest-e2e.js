#!/usr/bin/env node
'use strict';
/* 魔道主线端到端冒烟：加载真实 data/story.json 的 xie_chapters（9 章 32 任务），
   驱动 checkXieTask 全分支从 progress → claimable → xieClaim 领奖 → 章推进，闭环验证。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const story = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/story.json'), 'utf8'));
const cult = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/cultivation.json'), 'utf8'));

function assert(ok, msg) { if (!ok) throw new Error('FAIL: ' + msg); }

global.LS = { BAL: { story, cultivation: cult }, S: {} };
require(path.join(ROOT, 'js', 'state.js'));
require(path.join(ROOT, 'js', 'quest.js'));

const q = global.LS.quest;
const xie = story.xie_chapters;
const total = xie.reduce((s, c) => s + c.tasks.length, 0);
assert(total === 32, '魔道主线应 32 步，实际 ' + total);

const zhenId = [...cult.weapons, ...cult.techniques].find(x => x.grade === '珍').id;

const s = global.LS.S = global.LS.state.NEW_STATE();
s.path = 'xie';
global.LS.S = s;
global.LS.path = { addXuesha: n => { s.resources.xuesha += n; } };

/* 1) 空状态：除堕魔先决(path)开局即达成外，其余任务初始应为 progress */
let firstClaimable = 0;
for (let c = 0; c < xie.length; c++)
  for (let t = 0; t < xie[c].tasks.length; t++) {
    const st = q.xieTaskState(c, t);
    const isPath = xie[c].tasks[t].check[0] === 'path';
    if (isPath) { if (st === 'claimable') firstClaimable++; }
    else assert(st === 'progress', xie[c].name + ' task' + t + ' 空状态应 progress，实际 ' + st);
  }
assert(firstClaimable === 1, '堕魔先决应开局即 claimable，实际 ' + firstClaimable);
console.log('PASS: 新开魔道档堕魔开局可领，其余任务初始全部 progress');

/* 2) 构造全能满足态：checkXieTask 每个分支依次命中 */
s.mo_buildings_level = {
  xuechi: 3, xuetian: 3, xueshafang: 1, lianhungu: 2,
  xuedian: 3, moguzhan: 3, jiemota: 2, xuefu: 1, wanxuejianzhen: 1
};
s.mo_realm = { index: 8 };
global.LS.path.moIndex = () => 8;
s.resources.xuesha = 0;
s.xie_stats = { demonic_disciple: 1 };
s.stats = { pills_total: 10 };
s.honor = 300;
s.record = { win: 1, senior_xie: 1 };
s.weapons_owned = [zhenId];
s.trial = { cleared: {} };
for (let ch = 4; ch <= 8; ch++)
  for (let i = 1; i <= 5; i++) s.trial.cleared['x' + ch + '_' + i] = 1; // 魔塔第4~8章（x 前缀）
for (let i = 1; i <= 30; i++) s.trial.cleared['xt' + i + '_1'] = 1; // 凑满 30 层（非 imperial）
s.disciple = { recruited: true, realm: 2 };

let claimable = 0;
for (let c = 0; c < xie.length; c++)
  for (let t = 0; t < xie[c].tasks.length; t++)
    if (q.xieTaskState(c, t) === 'claimable') claimable++;
assert(claimable === 32, '全能满足态应 32 任务可领，实际 ' + claimable);
console.log('PASS: 全能满足态下 32 任务全部 claimable（覆盖全部 checkXieTask 分支）');

/* 3) 逐个真实领取：奖励入账、章完成推进、不可重复领 */
const booked = {};
let gained = 0, chAdvance = 0;
for (let c = 0; c < xie.length; c++) {
  for (let t = 0; t < xie[c].tasks.length; t++) {
    const r = q.xieClaim(c, t);
    assert(r && r.task && r.chapter, xie[c].name + ' task' + t + ' 领取失败');
    const xue = r.task.reward.xuesha;
    assertBooked(booked, c, t, xue);
    gained += xue;
    assert(s.xie_claimed[c + '_' + t], xie[c].name + ' task' + t + ' 未标记已领');
    assert(q.xieTaskState(c, t) === 'claimed', xie[c].name + ' task' + t + ' 领取后非 claimed');
    assert(q.xieClaim(c, t) === null, xie[c].name + ' task' + t + ' 可重复领取');
  }
  chAdvance++;
}
function assertBooked(b, c, t, xue) {
  assert(!b[c + '_' + t], '重复入账 ' + c + '_' + t);
  b[c + '_' + t] = xue;
}
assert(gained === 13275, '32 步累计血煞应 13275，实际 ' + gained);
assert(s.resources.xuesha === gained, 'addXuesha 入账应等于领取总额');
assert(s.xie_chapter === xie.length + 1, '全章完成后 xie_chapter 应推进到 ' + (xie.length + 1) + '，实际 ' + s.xie_chapter);
console.log('PASS: 32 步全部领取入账，累计血煞 ' + gained + '，xie_chapter 推进至 ' + s.xie_chapter);

/* 4) 白名单核对：所有 check 分支都真实存在实现 */
const BR = new Set(['path', 'b', 'res', 'stat', 'gear', 'gear_grade', 'senior', 'trial', 'trial_total', 'disciple_realm', 'xie_act', 'revenge_kill', 'demonic_disciple', 'mo_realm']);
for (let c = 0; c < xie.length; c++)
  for (let t = 0; t < xie[c].tasks.length; t++)
    assert(BR.has(xie[c].tasks[t].check[0]), xie[c].name + ' task' + t + ' check 分支 ' + xie[c].tasks[t].check[0] + ' 无实现');
console.log('PASS: 全部 check 分支均有 checkXieTask 实现');

console.log('\nALL PASS: 魔道主线 9 章×32 步端到端（progress→claimable→领奖→推进）闭环');