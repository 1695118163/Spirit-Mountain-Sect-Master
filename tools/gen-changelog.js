#!/usr/bin/env node
/**
 * gen-changelog.js —— 为当前版本 tag 自动生成《灵山掌门》版本公告。
 *
 * 触发：发版前置（本地或 CI 写回）。零依赖，仅用 Node 内置模块与 git。
 * 用法：
 *   node tools/gen-changelog.js [vX.Y.Z] [--dry-run] [--prev vW.X.Y]
 *
 * 数据流：
 *   1. 取目标 tag（缺省 = HEAD 上可达的最高 v* tag；也可显式传参）。
 *   2. 取该 tag 的发布说明（annotated tag 的 message；lightweight tag 无说明）。
 *   3. 解析说明 → 版本公告条目（## 分组 → sections；无分组 → summary + lines）。
 *   4. 说明缺失时用 [上一tag..本tag] 的提交标题兜底。
 *   5. 新条目去重后置顶，保留历史手工条目；同步 current_version 与
 *      data/version.json、data/balance.json 的版本字段。
 *
 * --dry-run 只打印结果不写盘；--prev 可手动指定上一版本 tag（缺省自动推断）。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

/* ── 参数 ── */
const args = process.argv.slice(2);
const DRY_RUN = args.indexOf('--dry-run') !== -1;
let TAG = '';
let PREV = '';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--prev') { PREV = (args[i + 1] || '').trim(); i++; }
  else if (!args[i].startsWith('--')) TAG = args[i].trim();
}
TAG = TAG || process.env.GITEE_TAG || process.env.GITHUB_REF_NAME || '';

const V_RE = /^v\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

/* ── 小工具 ── */
function git(argsArr, opts) {
  return execFileSync('git', argsArr, Object.assign({ cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }, opts || {})).toString();
}
function numOf(v) {
  return v.replace(/^v/, '').split(/[-+.]+/)[0].split('.').map(n => parseInt(n, 10) || 0);
}
function cmpVer(a, b) {
  const A = numOf(a), B = numOf(b);
  for (let i = 0; i < Math.max(A.length, B.length); i++) {
    const d = (A[i] || 0) - (B[i] || 0);
    if (d) return d;
  }
  return 0;
}
function today() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function readJSON(file) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
}
function writeJSON(file, obj) {
  fs.writeFileSync(path.join(ROOT, file), JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

/* ── 1. 确定目标 tag 与上一版本 tag ── */
function listMergedTags() {
  try {
    return git(['tag', '--merged', 'main', '--list', 'v*'])
      .split(/\r?\n/).map(s => s.trim()).filter(Boolean).filter(t => V_RE.test(t));
  } catch (e) {
    try {
      return git(['tag', '--list', 'v*']).split(/\r?\n/).map(s => s.trim()).filter(Boolean).filter(t => V_RE.test(t));
    } catch (e2) { return []; }
  }
}

if (!TAG) {
  try {
    TAG = (git(['tag', '--points-at', 'HEAD', '--list', 'v[0-9]*']).trim().split(/\r?\n/).filter(Boolean).sort(cmpVer) || []).pop() || '';
  } catch (e) {}
}
if (!TAG || !V_RE.test(TAG)) {
  console.error('用法：node tools/gen-changelog.js v1.1.6 [--dry-run] [--prev v1.1.5]');
  console.error('或处于 tag 检出上省略参数；版本必须来自正式 Tag，格式为 v主版本.次版本.修订号。');
  process.exit(1);
}

const allTags = listMergedTags();
const sorted = allTags.slice().sort(cmpVer);
let prev = PREV;
if (!prev) {
  const idx = sorted.findIndex(t => t === TAG);
  prev = idx > 0 ? sorted[idx - 1] : (sorted.length && sorted[sorted.length - 1] !== TAG ? sorted[sorted.length - 1] : '');
}

/* ── 2. 读取 tag 发布说明（annotated tag message） ── */
function tagMessage(name) {
  try {
    const type = git(['cat-file', '-t', name]).trim();
    if (type !== 'tag') return '';
    const out = git(['cat-file', 'tag', name]);
    const sep = out.indexOf('\n\n');
    return sep >= 0 ? out.slice(sep + 2).trim() : '';
  } catch (e) { return ''; }
}

/* ── 3. 解析说明 → 公告条目 ── */
function parseNotice(text, fallbackLines) {
  const lines = String(text || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!lines.length ) {
    return { title: TAG + ' 更新', summary: '', lines: (fallbackLines || []).slice(0, 60) };
  }
  const sections = [];
  const pre = [];
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const h = ln.match(/^#{1,6}\s+(.+)$/);
    if (h) { cur = { title: h[1].trim(), items: [] }; sections.push(cur); continue; }
    if (i === 0) continue; /* 首行已被用作 title */
    const item = ln.replace(/^[-*•]\s+/, '').replace(/^\d+[.、)]\s*/, '').trim();
    if (cur) cur.items.push(item);
    else pre.push(item);
  }
  const title = (lines[0].replace(/^#{1,6}\s*/, '').trim() || TAG + ' 更新').slice(0, 40);
  const summary = pre.join(' ').slice(0, 200);
  if (sections.length) {
    return { title, summary, sections: sections.filter(s => s.title || s.items.length) };
  }
  const linesOut = (pre.length ? pre : fallbackLines || []).slice(0, 60);
  return { title, summary, lines: linesOut };
}

function commitTitles() {
  const range = prev ? prev + '..' + TAG : TAG;
  try {
    return git(['log', range, '--format=%s'])
      .split(/\r?\n/).map(s => s.trim()).filter(Boolean)
      .filter(s => !/^(merge|ci|docs|chore)(\s*[:：]|$)/i.test(s))
      .filter((v, i, a) => a.indexOf(v) === i);
  } catch (e) { return []; }
}

const message = tagMessage(TAG);
const fallback = commitTitles();
const entry = parseNotice(message, fallback);
entry.id = TAG;
entry.version = TAG;
entry.date = today();
entry.important = true;
if (!message) {
  console.warn('[gen-changelog] ' + TAG + ' 无 tag 发布说明（轻量 tag），已用提交标题兜底生成公告。');
}

/* ── 4. 写回三件套 ── */
function apply() {
  const cl = readJSON('data/changelog.json');
  cl.current_version = TAG;
  const entries = Array.isArray(cl.entries) ? cl.entries : [];
  const rest = entries.filter(e => e && (e.id || e.version) !== TAG);
  cl.entries = [entry].concat(rest);
  writeJSON('data/changelog.json', cl);

  writeJSON('data/version.json', { version: TAG });

  const bal = readJSON('data/balance.json');
  if (typeof bal === 'object' && bal) { bal.version = TAG; writeJSON('data/balance.json', bal); }
}

console.log('目标版本：' + TAG + (prev ? '（较上一版本 ' + prev + '）' : '（首个版本）'));
console.log('生成条目：');
console.log(JSON.stringify(entry, null, 2));
if (DRY_RUN) {
  console.log('[dry-run] 未写盘。');
} else {
  apply();
  console.log('已写回 data/changelog.json、data/version.json、data/balance.json。');
}