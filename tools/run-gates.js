#!/usr/bin/env node
'use strict';
/**
 * run-gates.js —— 一次跑完全部数值 / 数据 / 正魔双线回归门禁。
 *
 * 用法：
 *   node tools/run-gates.js                # 跑全部
 *   node tools/run-gates.js xie            # 只跑名字含 xie 的脚本
 *   node tools/run-gates.js balance events # 跑名字含 balance 或 events 的脚本
 *   node tools/run-gates.js --quiet        # 只打印失败项与汇总
 *   node tools/run-gates.js --list         # 只列门禁清单
 *
 * 退出码：0 = 全部通过；1 = 有失败。CI 可直接用。
 */
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const GATES = [
  ['数值模拟', 'balance_check.js'],
  ['效果审计', 'tools/audit-effects.js'],
  ['斗法模拟', 'tools/battle_sim.js'],
  ['传承面板冒烟', 'tools/smoke-disciple-panel.js'],
  ['弟子背刺曲线', 'tools/test-betray-curve.js'],
  ['血祭机制', 'tools/test-blood-offering.js'],
  ['突破溢出', 'tools/test-breakthrough-overflow.js'],
  ['一键升级', 'tools/test-buyall.js'],
  ['弟子技能', 'tools/test-disciple-skills.js'],
  ['事件弹窗标签', 'tools/test-event-modal-tags.js'],
  ['演出层', 'tools/test-fx-layer.js'],
  ['坊市路径', 'tools/test-market-paths.js'],
  ['主线可见性', 'tools/test-quest-visibility.js'],
  ['代理端口回退', 'tools/test-server-ports.js'],
  ['联网开关与本地代理', 'tools/test-proxy.js'],
  ['离线包完整性', 'tools/build-offline.js', '--test'],
  ['灯河夜渡双线全路径与存档', 'tools/test-ferry.js'],
  ['正魔从零修炼至转生', 'tools/test-first-life.js'],
  ['修炼手册', 'tools/gen_codex_page.js', '--check'],
  ['存档保护与恢复', 'tools/test-save-recovery.js'],
  ['奇遇队列与离线恢复', 'tools/test-event-recovery.js'],
  ['战斗终局与冷却恢复', 'tools/test-battle-continuity.js'],
  ['丹药库存、投喂与主线', 'tools/test-pill-inventory.js'],
  ['正魔突破效果', 'tools/test-breakthrough-effects.js'],
  ['魔道斗法运行时', 'tools/test-xie-battle-runtime.js'],
  ['魔道成长曲线', 'tools/test-xie-progression.js'],
  ['魔道主线端到端', 'tools/test-xie-quest-e2e.js'],
  ['弟子数据', 'tools/validate-disciples.js'],
  ['事件数据', 'tools/validate-events.js'],
  ['魔道卡牌', 'tools/validate-xie-cards.js'],
  ['魔道主线数据', 'tools/validate-xie-quest.js'],
  ['魔道魔塔', 'tools/validate-xie-trial.js']
];

const argv = process.argv.slice(2);
const quiet = argv.includes('--quiet');
const listOnly = argv.includes('--list');
const filters = argv.filter(a => !a.startsWith('--'));

if (listOnly) {
  for (const [name, file] of GATES) console.log(name.padEnd(12, ' ') + '  ' + file);
  process.exit(0);
}

const selected = filters.length
  ? GATES.filter(([name, file]) => filters.some(f => name.includes(f) || file.includes(f)))
  : GATES;

if (!selected.length) {
  console.error('没有匹配的门禁。可用 --list 查看清单。');
  process.exit(1);
}

function tail(text, lines) {
  const arr = String(text || '').trim().split(/\r?\n/).filter(Boolean);
  return arr.slice(-lines).join('\n');
}

const results = [];
const startedAll = Date.now();

for (let i = 0; i < selected.length; i++) {
  const [name, file, ...args] = selected[i];
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [file, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: Object.assign({}, process.env, { FORCE_COLOR: '0' })
  });
  const ms = Date.now() - t0;
  const ok = r.status === 0;
  const out = [r.stdout, r.stderr].filter(Boolean).join('\n');
  results.push({ name, file, ok, ms, out });

  if (!quiet) {
    console.log('[' + (i + 1) + '/' + selected.length + '] ' + name + '（' + file + '）... ' +
      (ok ? 'PASS' : 'FAIL') + ' ' + ms + 'ms');
  }
  if (!ok) {
    console.log('\n--- ' + name + ' 失败输出 ---');
    // 长报告末尾常常只有汇总。保留前面失败的断言，避免随机失败无法追溯。
    const end = tail(out, 30);
    const firstErrors = out.split(/\r?\n/).filter(line =>
      /✗|✘|❌|\b(?:FAIL|AssertionError|Error)\b/.test(line) && !end.includes(line)
    ).slice(0, 12);
    if (firstErrors.length) console.log(firstErrors.join('\n'));
    console.log(end || r.error?.message || '（无输出）');
    console.log('--- 失败输出结束 ---\n');
  }
}

const pass = results.filter(r => r.ok).length;
const fail = results.length - pass;
const totalMs = Date.now() - startedAll;

console.log('\n================ 门禁汇总 ================');
for (const r of results) {
  console.log((r.ok ? 'PASS' : 'FAIL') + '  ' + String(r.ms + 'ms').padStart(7, ' ') + '  ' + r.name);
}
console.log('------------------------------------------');
console.log('通过 ' + pass + ' / ' + results.length + '，失败 ' + fail + '，总耗时 ' + (totalMs / 1000).toFixed(1) + 's');
if (fail) {
  console.log('失败项：' + results.filter(r => !r.ok).map(r => r.name).join('、'));
}
process.exitCode = fail ? 1 : 0;
