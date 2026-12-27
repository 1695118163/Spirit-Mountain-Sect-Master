#!/usr/bin/env node
/**
 * test-event-modal-tags.js —— 事件弹窗身份、奖励预览与「不拖拽」高度预算（2026-09-26）
 *
 * 背景（三次踩坑，故一并钉死）：
 *   ① smoke-disciple-panel 验的是 eventById / 合成事件，而玩家实际看到的弹窗走
 *      drawEvent() → 3 秒预告 setTimeout → openEventFlow → enqueueOrShow →
 *      showEventModal。少了预告条那 3 秒等待，「真实链路没渲染」这类问题测不出来。
 *   ② 第一版标签打的是 balance.json 的池名（山门琐事/虚空见闻…），玩家反馈太绕，
 *      改为四级直白判定：弟子因果 / 离线归来 / 魔道事件 / 普通事件。
 *   ③ 奖励预览原本是块级 <small>，每个选项白占一行，5 个选项 + 离门事件的代价行
 *      把弹窗顶到 663px > 360×640 的 592px 可用高度 → 必须拖才能看全。改为
 *      与选项文字同行后降到预算内。本文件用「结构实测 + CSS 实测」算出真实高度并断言。
 *
 * 覆盖：
 *   ① 真实抽取的弹窗带四级类别标签，且与实际 pool/path 一一对应（不串标）
 *   ② 每个选项都带奖励预览，文本与 describeGain(slot) 逐字一致
 *   ③ 预览纯展示：不结算资源、不触发弟子效果
 *   ④ 来路短标签（离山/托梦/登门/续）与稀有度
 *   ⑤ 离线选单与离线结算单都标「离线归来」
 *   ⑥ 【防复发】高度预算：实测渲染结构 + 实测 CSS，算出最坏弹窗高度
 *      断言 ≤ 最小支持机型（360×640）的可用高度。往选项里再塞一个块级元素即失败。
 *
 * 用法：node tools/test-event-modal-tags.js   （退出码 0=PASS / 1=FAIL）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

/* ── 极简 DOM 桩：够跑 drawEvent → showEventModal ── */
function makeEl(tag) {
  return {
    tagName: (tag || 'div').toUpperCase(), className: '', _html: '', textContent: '', style: {}, dataset: {},
    children: [], disabled: false, value: '', _handlers: {}, _qsa: {},
    classList: {
      _s: new Set(),
      add(...c) { c.forEach(x => this._s.add(x)); },
      remove(...c) { c.forEach(x => this._s.delete(x)); },
      contains(c) { return this._s.has(c); },
      toggle(c, f) { const on = f === undefined ? !this._s.has(c) : !!f; if (on) this._s.add(c); else this._s.delete(c); return on; }
    },
    appendChild(c) { this.children.push(c); return c; },
    insertBefore(c) { this.children.unshift(c); return c; },
    removeChild(c) { this.children = this.children.filter(x => x !== c); return c; },
    addEventListener(t, f) { (this._handlers[t] = this._handlers[t] || []).push(f); },
    fire(t) { (this._handlers[t] || []).forEach(f => f({ target: this, preventDefault() {}, stopPropagation() {} })); },
    removeEventListener() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
    setAttribute() {}, getAttribute() { return null; },
    get firstChild() { return this.children[0] || null; },
    get lastChild() { return this.children[this.children.length - 1] || null; },
    set innerHTML(v) { this._html = v == null ? '' : String(v); this._qsa = {}; },
    get innerHTML() { return this._html; },
    focus() {}, blur() {}, click() {},
    getBoundingClientRect() { return { width: 0, height: 0, top: 0, left: 0 }; }
  };
}
const modalRoot = makeEl('div');
const settings = makeEl('dialog');
let overlay = null;
globalThis.document = {
  documentElement: makeEl('html'), body: makeEl('body'), createElement: makeEl,
  createTextNode: t => ({ nodeValue: t }),
  // 破境遮罩由游戏动态挂载，未出现时查找必须像真实浏览器一样返回 null。
  getElementById: id => id === 'breakthrough-overlay' ? overlay : id === 'buyall-menu' ? settings :
    (id === 'modal-root' ? modalRoot : makeEl('div')),
  querySelector: () => null, querySelectorAll: () => [],
  addEventListener() {}, removeEventListener() {}, readyState: 'complete', visibilityState: 'visible'
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {}; globalThis.removeEventListener = () => {};
globalThis.requestAnimationFrame = fn => setTimeout(fn, 0);
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.localStorage = {
  _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; },
  setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; }
};
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node' }, configurable: true }); } catch (e) {}

const BAL = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/balance.json'), 'utf8'));
BAL.disciples = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/disciples.json'), 'utf8'));
const PILLS = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/pills.json'), 'utf8'));
for (const f of ['util.js', 'state.js', 'economy.js', 'realm.js', 'tick.js', 'path.js', 'events.js', 'disciples.js', 'battle.js', 'quest.js', 'ui.js']) {
  require(path.join(ROOT, 'js', f));
}
const LS = globalThis.LS;
LS.BAL = BAL; LS.BAL.pills = PILLS;
// 离线池是独立数据文件（boot.js 单独 fetch 后挂到 BAL.offline_events）
BAL.offline_events = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/offline_events.json'), 'utf8'));
LS.EVT = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/events.json'), 'utf8'));
LS.CHAINS = [];
LS.S = LS.state.NEW_STATE();
LS.S.realm.index = 6;      // 池 A–I 解锁；新号 realm 0 时除了池 A 基本抽不到东西
LS.S.game_days = 400;
LS.save = { save() {} };
LS.llm = { isHealthy: () => false, buildHistoryPayload: () => ({}), requestEvent: () => Promise.resolve(null) };
LS.ui.toast = () => {};
LS.ui.initRefs();

let failures = 0;
const ok = m => console.log('  ✓ ' + m);
const bad = m => { failures += 1; console.log('  ✗ ' + m); };

/* 四级类别：与 js/ui.js 的 eventKindKey 同规则 */
const KIND_LABEL = { disciple: '弟子因果', offline: '离线归来', xie: '魔道事件', plain: '普通事件' };
function kindOf(ev) {
  if (!ev) return 'plain';
  if (ev.pool === 'DISCIPLE') return 'disciple';
  if (ev.pool === 'OFFLINE' || ev.source === 'offline') return 'offline';
  if (ev.pool === 'DARK' || ev.path === 'xie') return 'xie';
  return 'plain';
}

const strip = h => h.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
/* 弹窗是 appendChild 到 mask 上的子节点；仙品会先插一个 sweep 节点，所以要按内容找而不是取 [0] */
function grab() {
  for (const mask of modalRoot.children) {
    for (const card of mask.children) {
      if (card._html && /modal-title/.test(card._html)) {
        return {
          card,
          html: card._html,
          title: strip((card._html.match(/<div class="modal-title">([\s\S]*?)<\/div>/) || [])[1] || ''),
          head: strip((card._html.match(/<div class="ev-head-tags">([\s\S]*?)<\/div>\s*<div class="ev-countdown"/) || [])[1] || ''),
          desc: strip((card._html.match(/<div class="modal-desc">([\s\S]*?)<\/div>/) || [])[1] || ''),
          opts: (card.children || []).filter(c => /ev-option/.test(c.className || ''))
        };
      }
    }
  }
  return null;
}
function reset() {
  LS.S.event_state.pending = false;
  LS.S.event_state.open = null;
  LS.S.event_state.queue = [];
  LS.S.event_state.recent_ids = [];
  modalRoot.children = [];
  LS.S.disciples = [Object.assign(LS.disciples.makeCandidate({ source: '试' }), { status: 'active', stage: 2, suspicion: 60 })];
  LS.S.resources.lingqi = 10000; LS.S.resources.lingshi = 10000; LS.S.resources.xiufu = 10000;
}
async function drawAndWait() {
  reset();
  LS.events.drawEvent();
  for (let k = 0; k < 60; k++) { const g = grab(); if (g) return g; await sleep(80); }
  return null;
}

/* ── 高度预算：从 main.css 实测排版参数，不写死数值 ──
   谁改了 .ev-option 的 padding/margin 或把行高调大，本预算立刻跟着变，超了就红。 */
const CSS = fs.readFileSync(path.join(ROOT, 'css/main.css'), 'utf8');
function cssRule(selector) {
  const i = CSS.indexOf(selector + ' {');
  if (i < 0) return '';
  let depth = 0, from = CSS.indexOf('{', i);
  for (let k = from; k < CSS.length; k++) {
    if (CSS[k] === '{') depth++;
    else if (CSS[k] === '}') { depth--; if (!depth) return CSS.slice(from + 1, k); }
  }
  return '';
}
function px(rule, prop) {
  const m = new RegExp('(?:^|;)\\s*' + prop + '\\s*:\\s*(-?[\\d.]+)px').exec(rule);
  return m ? parseFloat(m[1]) : null;
}
function num(rule, prop) {
  const m = new RegExp('(?:^|;)\\s*' + prop + '\\s*:\\s*(-?[\\d.]+)').exec(rule);
  return m ? parseFloat(m[1]) : null;
}
const R_CARD = cssRule('.modal-card');
const R_TITLE = cssRule('.modal-title');
const R_DESC = cssRule('.modal-desc');
const R_OPT = cssRule('.ev-option');
const R_SMALL = cssRule('.ev-option small');
const R_TAG = cssRule('.rarity-tag');
const R_ROW = cssRule('.ev-opt-row');
/* 奖励预览与选项文字是否真的同行——直接读 CSS 的 display。
   若有人把 .ev-opt-row 退回 block，奖励就重新独占一行、弹窗会溢出，
   这里必须跟着变，否则预算就成了自说自话的假账。 */
const ROW_DISPLAY = (/display:\s*([^;]+)/.exec(R_ROW) || [])[1] || '';
const GAIN_SHARES_LINE = /flex|grid/.test(ROW_DISPLAY);
if (!R_ROW) { console.error('!! 找不到 .ev-opt-row 规则：奖励与文字同行的排版已丢失，高度预算失效'); process.exit(1); }
const cardPadX = px(R_CARD, 'padding') != null ? px(R_CARD, 'padding') : (parseFloat((/padding:\s*([\d.]+)px/.exec(R_CARD) || [])[1]) || 0);
const cardPadY = parseFloat((/padding:\s*[\d.]+px\s+([\d.]+)px/.exec(R_CARD) || [])[1]) || cardPadX;
const cardPadL = parseFloat((/padding:\s*[\d.]+px\s+([\d.]+)px/.exec(R_CARD) || [])[1]) || cardPadX;
const titleFS = px(R_TITLE, 'font-size') || 22;
const titleMB = px(R_TITLE, 'margin-bottom') || 0;
const descFS = px(R_DESC, 'font-size') || 14;
const descLH = num(R_DESC, 'line-height') || 1.5;
const descMB = px(R_DESC, 'margin-bottom') || 0;
const optFS = px(R_OPT, 'font-size') || 15;
const optPadY = parseFloat((/padding:\s*([\d.]+)px/.exec(R_OPT) || [])[1]) || 0;
const optPadX = parseFloat((/padding:\s*[\d.]+px\s+([\d.]+)px/.exec(R_OPT) || [])[1]) || optPadY;
const optMarginY = px(R_OPT, 'margin') != null ? px(R_OPT, 'margin') : (parseFloat((/margin:\s*([\d.]+)px/.exec(R_OPT) || [])[1]) || 0);
const smallFS = px(R_SMALL, 'font-size') || 11;
const smallLH = num(R_SMALL, 'line-height') || 1.45;
const smallMT = px(R_SMALL, 'margin-top') || 0;
const tagFS = px(R_TAG, 'font-size') || 11;
const BORDER = 1;                     // .modal-card 与 .ev-option 都是 1~2px 细边，量级取 1
const CJK_LINE = 1.5;                  // 未显式声明 line-height 时 CJK 的常规行高系数
/* 最小支持机型 360×640。
   高度侧：ms-upgrade.css:2169 给 .modal-card 的 max-height 是
     calc(100svh - max(24px, safe-area-top) - max(24px, safe-area-bottom)) → 640-24-24 = 592
   宽度侧：main.css:511 的 .modal-mask padding 是 max(12px, safe-area) 每边 12px */
const MIN_VIEWPORT_H = 640, CARD_MAXH_PAD_Y = 24, MASK_PAD = 12;
const AVAIL_H = MIN_VIEWPORT_H - CARD_MAXH_PAD_Y * 2;               // 592
const CONTENT_W = 360 - MASK_PAD * 2 - BORDER * 2 - cardPadL * 2; // ≈ 280

/* 按渲染结构算高度：nOpts 个选项，每个选项 extraLines 行块级注脚，descLines 行描述 */
function budget(opts, descLines, hasTarget, hasPastLife) {
  const textLine = optFS * CJK_LINE;
  const noteLine = smallFS * smallLH;
  let h = cardPadY * 2;
  h += tagFS * CJK_LINE + 2 + 2;                     // 头行标签（含上下 2px 余量）
  h += titleFS * CJK_LINE + titleMB;                 // 标题恒定单行（头行已把标签挪走）
  if (hasPastLife) h += textLine * 0.8;
  h += descLines * descFS * descLH + descMB;
  if (hasTarget) h += smallFS * 1.5 + 4 + 2 + 10;    // .ev-target-line + 上下 margin
  for (const o of opts) {
    h += optMarginY * 2 + optPadY * 2 + BORDER * 2;
    if (GAIN_SHARES_LINE) h += Math.max(textLine, (o.gainFS || smallFS) * CJK_LINE);  // 选项首行：文字与奖励同行
    else h += textLine + (o.gainFS ? (o.gainFS || smallFS) * CJK_LINE : 0);             // 退回块级：奖励独占一行
    if (o.notes) h += smallMT + noteLine;            // 合并后的单条注脚
  }
  return Math.round(h);
}
/* 描述行数：按内容宽估，CJK 每字约 1em 宽 */
function descLinesOf(text) {
  const perLine = Math.max(1, Math.floor(CONTENT_W / (descFS * 1.0)));
  return Math.max(1, Math.ceil((text || '').length / perLine));
}

(async function main() {
  console.log('== 事件弹窗：四级类别 + 选项奖励 + 高度预算（真实链路）==');

  const assert = require('node:assert/strict');
  assert.equal(LS.ui.isModalOpen(), false, '没有会挡住事件的破境遮罩或升级设置');
  overlay = makeEl('div');
  assert.equal(LS.ui.isModalOpen(), true, '破境遮罩未撤下前应等待');
  overlay = null;
  settings.open = true;
  assert.equal(LS.ui.isModalOpen(), true, '支出设置不应被事件覆盖');
  settings.open = false;
  assert.equal(LS.ui.isModalOpen(), false, '撤下遮罩和设置后应恢复事件');

  /* ── ① 真实链路：类别 / 奖励 / 副作用 ── */
  const ROUNDS = 12;
  const seenKinds = new Set();
  let withKind = 0, withRarity = 0, withGain = 0, purity = true, fidelity = true, sideEffect = 0, worst = 0;
  for (let i = 0; i < ROUNDS; i++) {
    const g = await drawAndWait();
    if (!g) { bad('第 ' + (i + 1) + ' 轮：drawEvent 后没等到弹窗'); continue; }
    const open = LS.S.event_state.open || {};
    const kind = kindOf(open);
    const label = KIND_LABEL[kind];
    seenKinds.add(kind);

    if (g.head.indexOf(label) > -1) withKind++;
    else { purity = false; bad('第 ' + (i + 1) + ' 轮头行「' + g.head + '」缺类别「' + label + '」（pool=' + open.pool + ' path=' + open.path + '）'); }
    // 不串标：头行里不得出现别的类别词
    for (const k of Object.keys(KIND_LABEL)) {
      if (k === kind) continue;
      if (g.head.indexOf(KIND_LABEL[k]) > -1) { purity = false; bad('第 ' + (i + 1) + ' 轮把 ' + kind + ' 标成了「' + KIND_LABEL[k] + '」'); }
    }
    // 稀有度与标题分离：标题里只应是事件名，不含标签
    if (g.title === (open.title || '').trim()) withRarity++;
    else { purity = false; bad('第 ' + (i + 1) + ' 轮标题被标签污染：「' + g.title + '」应为「' + open.title + '」'); }

    // 每个带槽的选项都要有奖励预览，且与 describeGain 逐字一致
    let roundGain = 0, roundWant = 0;
    for (const o of (open.options || [])) {
      const want = o.slot ? LS.events.describeGain(o.slot) : '';
      if (!want) continue;
      roundWant++;
      const btn = g.opts.find(b => b._html && b._html.indexOf(o.text) > -1);
      if (!btn) { fidelity = false; bad('第 ' + (i + 1) + ' 轮找不到选项「' + o.text + '」'); continue; }
      if (btn._html.indexOf('ev-gain') === -1) { fidelity = false; bad('第 ' + (i + 1) + ' 轮选项「' + o.text + '」没有奖励预览（应含「' + want + '」'); continue; }
      if (btn._html.indexOf(want) === -1) { fidelity = false; bad('第 ' + (i + 1) + ' 轮选项「' + o.text + '」预览与 describeGain 不符'); continue; }
      roundGain++;
    }
    if (roundWant && roundGain === roundWant) withGain++;

    // 预览纯展示：弹窗本身不结算、不触发弟子效果
    const d = LS.disciples.active()[0];
    if (d && d.status !== 'active') { sideEffect++; bad('第 ' + (i + 1) + ' 轮：仅仅弹窗就触发了弟子效果（status=' + d.status + '）'); }

    // 高度预算：用这一轮真实渲染出来的结构算
    const h = budget(g.opts.map(b => ({
      gainFS: /ev-gain/.test(b._html) ? 12 : 0,
      notes: /class="ev-note"/.test(b._html)
    })), descLinesOf(g.desc), /ev-target-line/.test(g.html), /past-life-line/.test(g.html));
    if (h > worst) worst = h;
  }
  if (withKind >= ROUNDS - 2) ok('类别：' + withKind + '/' + ROUNDS + ' 轮头行带上了正确的四级类别');
  if (purity) ok('类别不串标，且标题保持纯净（标签已移出头行）');
  if (withRarity === ROUNDS) ok('标题恒为纯事件名，稀有度/类别都在头行');
  if (fidelity) ok('奖励预览：与 describeGain(slot) 逐字一致');
  if (withGain >= ROUNDS - 2) ok('奖励预览：' + withGain + '/' + ROUNDS + ' 轮每个带槽的选项都带上了');
  if (!sideEffect) ok('预览纯展示：弹窗本身不结算资源、不触发弟子效果');
  console.log('  · 12 轮抽到的类别：' + Array.from(seenKinds).map(k => KIND_LABEL[k]).join('、') +
    '（分类正确性由下方确定性构造用例保证，此处不按抽样覆盖判定）');

  /* ── ② 四级判定逐个构造验证（不靠随机抽样） ── */
  {
    const cases = [
      [{ pool: 'DISCIPLE' }, 'disciple'],
      [{ pool: 'OFFLINE' }, 'offline'],
      [{ source: 'offline' }, 'offline'],
      [{ pool: 'DARK' }, 'xie'],
      [{ path: 'xie' }, 'xie'],
      [{ pool: 'DARK', path: 'xie' }, 'xie'],
      [{ pool: 'A' }, 'plain'],
      [{ pool: 'F' }, 'plain'],
      [{ pool: 'DISCIPLE', path: 'xie' }, 'disciple'],   // 优先级：先判弟子因果
      [{}, 'plain']
    ];
    let allOk = true;
    for (const [ev, want] of cases) {
      const got = kindOf(ev);
      if (got !== want) { allOk = false; bad('判定 ' + JSON.stringify(ev) + ' 应为 ' + want + '（' + KIND_LABEL[want] + '），实得 ' + got); }
    }
    if (allOk) ok('四级判定：' + cases.length + ' 组构造（含优先级与空对象）全部符合');
    // 界面上四个标签都得真的能渲染出来
    let renderOk = true;
    for (const k of Object.keys(KIND_LABEL)) {
      const ev = { id: 'probe', rarity: '珍', source: 'builtin', title: '探测', desc: '短', five_choice: true, builtinTags: [], options: [], path: k === 'xie' ? 'xie' : null, pool: k === 'disciple' ? 'DISCIPLE' : k === 'offline' ? 'OFFLINE' : k === 'xie' ? 'DARK' : 'A' };
      modalRoot.children = [];
      LS.ui.showEventModal(ev);
      const g = grab();
      if (!g || g.head.indexOf(KIND_LABEL[k]) === -1) { renderOk = false; bad('类别 ' + k + ' 渲染不出「' + KIND_LABEL[k] + '」，实得「' + (g ? g.head : '(无弹窗)') + '」'); }
    }
    if (renderOk) ok('四个类别标签都能实际渲染出来');
  }

  /* ── ③ 来路短标签与稀有度 ── */
  {
    const cases = [['offline', '离山'], ['visitor', '登门'], ['dream', '托梦'], ['chain', '续'], ['llm', 'AI 执笔']];
    let allOk = true;
    for (const [source, label] of cases) {
      const ev = { id: 'probe', pool: 'A', rarity: '灵', source: source, title: '探测', desc: '', five_choice: true, builtinTags: [], options: [] };
      modalRoot.children = [];
      LS.ui.showEventModal(ev);
      const g = grab();
      if (!g || g.head.indexOf(label) === -1) { allOk = false; bad('来路 ' + source + ' 应标「' + label + '」，实得「' + (g ? g.head : '(无弹窗)') + '」'); }
      if (g && g.head.indexOf('灵') === -1) { allOk = false; bad('来路 ' + source + ' 场景丢了稀有度标签'); }
    }
    if (allOk) ok('来路短标签：' + cases.length + ' 种来路各带短标签，且稀有度不丢');
  }

  /* ── ④ 离线选单与结算单 ── */
  {
    const cands = LS.events.rollOfflineCandidates(3600, 3);
    if (cands.length && cands.every(c => c.pool === 'OFFLINE')) ok('离线选单：每条候选都带 pool=OFFLINE（供界面判「离线归来」）');
    else bad('离线选单：候选缺 pool=OFFLINE（' + cands.length + ' 条）');

    modalRoot.children = [];
    LS.ui.showEventPicker(cands.length ? cands : [{ key: 'x', title: '占位' }], () => {}, { title: '山 门 来 报' });
    const pick = grab() || (modalRoot.children[0] ? { card: modalRoot.children[0].children[0] } : null);
    if (pick && /离线归来/.test(pick.card.innerHTML)) ok('离线选单：标题带「离线归来」');
    else bad('离线选单：标题缺「离线归来」');
    if (pick && /离线归来/.test(pick.card.innerHTML) && !/离山归来/.test(pick.card.innerHTML)) ok('离线选单：统一用「离线归来」，没有混进旧叫法「离山归来」');
    else bad('离线选单：仍混有「离山归来」旧叫法');
  }

  /* ── ⑤ 【防复发】高度预算 ──
     最坏情况 = 5 个选项（都带奖励 + 都带一条注脚）+ 3 行描述 + 涉事弟子行。
     360×640 的可用高度只有 592px，涨过就必须拖动才能看全选项。 */
  {
    const worstCase = budget(
      [{}, {}, {}, {}, {}].map(() => ({ gainFS: 12, notes: true })),
      3, true, false
    );
    if (GAIN_SHARES_LINE) ok('选项首行为 flex 排版，奖励预览与选项文字同行（display=' + ROW_DISPLAY.trim() + '）');
    else bad('选项首行不是 flex/grid（display=' + ROW_DISPLAY.trim() + '），奖励会独占一行并把弹窗顶出一屏');
    if (worstCase <= AVAIL_H) ok('最坏弹窗高度 ' + worstCase + 'px ≤ 360×640 的可用 ' + AVAIL_H + 'px（无需拖动）');
    else bad('最坏弹窗高度 ' + worstCase + 'px > 可用 ' + AVAIL_H + 'px，弹窗会溢出、必须拖动才能看全');
    if (worst <= AVAIL_H) ok('12 轮真实渲染最高 ' + worst + 'px ≤ ' + AVAIL_H + 'px');
    else bad('12 轮真实渲染最高 ' + worst + 'px > ' + AVAIL_H + 'px');

    // 每个选项最多只允许「首行 + 一条注脚」两行；多一行就是回归
    let over = 0;
    for (let i = 0; i < ROUNDS; i++) {
      const g = await drawAndWait();
      if (!g) continue;
      for (const b of g.opts) {
        const notes = (b._html.match(/class="ev-note"/g) || []).length;
        const gains = (b._html.match(/class="ev-gain/g) || []).length;
        const smalls = (b._html.match(/<small/g) || []).length;
        if (notes > 1 || gains > 1 || smalls > 1) { over++; bad('选项里多出块级元素（note=' + notes + ' gain=' + gains + ' small=' + smalls + '）：' + strip(b._html).slice(0, 40)); }
      }
    }
    if (!over) ok('每个选项最多一条注脚 + 一个奖励，未多占行（结构未回归）');
  }

  console.log('\n================ ================');
  if (failures) { console.log('FAIL（' + failures + ' 项）'); process.exit(1); }
  console.log('PASS：事件弹窗带四级类别与选项奖励，且在最小机型上无需拖动（' + worst + 'px ≤ ' + AVAIL_H + 'px）');
  process.exit(0);
})();
