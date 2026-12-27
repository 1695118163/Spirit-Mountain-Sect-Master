#!/usr/bin/env node
/**
 * smoke-disciple-panel.js —— 传承面板渲染冒烟测试（2026-09-25）
 * 方案三给弟子卡加了三块新内容（代价脚注 / 禁用原因 / 经历卷轴），都是整段
 * 字符串拼接，最容易出的错是运行期 undefined 与拼接断裂。这里用极简 DOM 桩
 * 真跑一遍 showDisciple()，断言生成的面板里确实有这些内容，且正魔两路都成立。
 *
 * 用法：node tools/smoke-disciple-panel.js   （退出码 0=PASS / 1=FAIL）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

/* ── 极简 DOM 桩：只实现传承面板这条路径真正用到的那几个方法 ── */
function makeEl(tag) {
  const el = {
    tagName: (tag || 'div').toUpperCase(),
    className: '', _html: '', textContent: '', style: {}, dataset: {},
    children: [], disabled: false, value: '',
    classList: {
      _s: new Set(),
      add(...c) { c.forEach(x => this._s.add(x)); },
      remove(...c) { c.forEach(x => this._s.delete(x)); },
      contains(c) { return this._s.has(c); },
      toggle(c, force) { const on = force === undefined ? !this._s.has(c) : !!force; if (on) this._s.add(c); else this._s.delete(c); return on; }
    },
    appendChild(c) { this.children.push(c); return c; },
    insertBefore(c) { this.children.unshift(c); return c; },
    removeChild(c) { this.children = this.children.filter(x => x !== c); return c; },
    _handlers: {},
    addEventListener(type, fn) { (this._handlers[type] = this._handlers[type] || []).push(fn); },
    fire(type, ev) { (this._handlers[type] || []).forEach(fn => fn(ev || { target: this, preventDefault() {}, stopPropagation() {} })); return (this._handlers[type] || []).length; },
    removeEventListener() {},
    /* 面板的绑定全是 [data-xxx] 形式：按 innerHTML 里出现的次数造出对应 stub。
       结果按选择器缓存，这样「渲染时绑定的」和「测试时取到的」是同一批对象，
       否则 fire() 找不到 handler。innerHTML 一旦重设就清缓存，模拟重新渲染。 */
    _qsa: {},
    querySelectorAll(sel) {
      if (this._qsa[sel]) return this._qsa[sel];
      const m = /^\[data-([\w-]+)\]$/.exec(sel);
      if (!m) return (this._qsa[sel] = []);
      const attr = 'data-' + m[1];
      const key = attr.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      const out = [];
      const re = new RegExp(attr + '="([^"]*)"', 'g');
      let r;
      while ((r = re.exec(this._html || ''))) {
        const el = makeEl('button');
        el.dataset[key] = r[1];
        out.push(el);
      }
      this._qsa[sel] = out;
      return out;
    },
    setAttribute() {}, removeAttribute() {}, getAttribute() { return null; },
    get firstChild() { return this.children[0] || null; },
    get lastChild() { return this.children[this.children.length - 1] || null; },
    set innerHTML(v) { this._html = v == null ? '' : String(v); this._qsa = {}; },
    get innerHTML() { return this._html; },
    /* querySelector 只支持 #id：确认卡（传功/处死/逐出/关押）都是用
       querySelector('#xxx-cancel') 绑按钮的，返回 null 的话那些分支根本点不开。
       同样按 innerHTML 里出现的次序造 stub 并缓存，保证 fire() 找得到 handler。 */
    querySelector(sel) {
      const m = /^#([\w-]+)$/.exec(sel || '');
      if (!m) return null;
      if (this._qsa[sel]) return this._qsa[sel];
      const out = [];
      const re = new RegExp('id="' + m[1] + '"', 'g');
      let r;
      while ((r = re.exec(this._html || ''))) out.push(makeEl('button'));
      this._qsa[sel] = out[0] || null;
      return this._qsa[sel];
    },
    focus() {}, blur() {}, click() {},
    getBoundingClientRect() { return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }; }
  };
  return el;
}
const modalRoot = makeEl('div');
globalThis.document = {
  documentElement: makeEl('html'),
  body: makeEl('body'),
  createElement: makeEl,
  createTextNode: (t) => ({ nodeValue: t }),
  getElementById: (id) => id === 'breakthrough-overlay' ? null : (id === 'modal-root' ? modalRoot : makeEl('div')),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {}, removeEventListener() {},
  readyState: 'complete'
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
globalThis.localStorage = {
  _d: {},
  getItem(k) { return Object.prototype.hasOwnProperty.call(this._d, k) ? this._d[k] : null; },
  setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; }
};
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', vibrate() {} }, configurable: true }); } catch (e) { /* node 已内置 navigator，忽略 */ }
globalThis.AudioContext = function () { return { createOscillator() { return { frequency: { value: 0 }, connect() {}, start() {}, stop() {} }; }, createGain() { return { gain: { value: 0 }, connect() {} }; }, destination: {}, close() {} }; };
globalThis.Image = function () { return { set src(v) {}, addEventListener() {} }; };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });

/* ── 装数据 ── */
const BAL = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'balance.json'), 'utf8'));
BAL.disciples = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'disciples.json'), 'utf8'));
const PILLS = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'pills.json'), 'utf8'));

for (const f of ['util.js', 'state.js', 'economy.js', 'realm.js', 'tick.js', 'path.js', 'events.js', 'battle.js', 'disciples.js', 'quest.js', 'ui.js']) {
  require(path.join(ROOT, 'js', f));
}
const LS = globalThis.LS;
LS.BAL = BAL;
LS.BAL.pills = PILLS;
LS.EVT = [];
LS.S = LS.state.NEW_STATE();
LS.save = { save() {}, load() {} };
LS.ui.initRefs();
LS.ui.toast = () => {};

const problems = [];
const ok = (m) => console.log('  ✓ ' + m);
const bad = (m) => { problems.push(m); console.log('  ✗ ' + m); };

/* ── 造几种典型弟子，覆盖面板的每条分支 ── */
function mk(over) {
  return Object.assign(LS.disciples.makeCandidate({ source: '冒烟' }), {
    status: 'active', stage: 2, progress: 40, realm: 1, suspicion: 20, mood: 'normal', fed: 3
  }, over || {});
}
function runPanel(label, route, disciples, resources) {
  LS.S.path = route;
  LS.S.disciples = disciples;
  LS.S.resources.lingshi = resources;
  LS.S.pill_stock = { lingli_ling: 2, huiqi_xi: 1 };
  LS.S.game_days = 100;
  modalRoot.children = [];
  modalRoot.innerHTML = '';
  let html = '';
  try {
    LS.ui.showDisciple();
    html = (modalRoot.children[0] && modalRoot.children[0].children[0] || {}).innerHTML || '';
  } catch (e) {
    bad(label + '：showDisciple() 抛错 —— ' + e.message);
    return '';
  }
  if (!html) { bad(label + '：面板 HTML 为空'); return ''; }
  return html;
}

console.log('== 传承面板渲染冒烟（方案三：代价脚注 / 禁用原因 / 经历卷轴） ==');

/* 1) 资源充足、性情仍有未显露：四个互动都可用，不应出现禁用原因行 */
{
  const d = mk({});
  // 只显露第一条，保留未显露项，问心/质问才有事可做
  d.traits.forEach((t, i) => { t.revealed = i < 1; });
  d.skills.forEach((sk, i) => { sk.revealed = i < 2; });
  d.events_log = [{ time: Date.now() - 3000, text: '问心照见：忠厚' }];
  const html = runPanel('资源充足', 'zheng', [d], 999999);
  if (html.indexOf('disciple-cost-note') > -1) ok('资源充足：代价脚注已渲染');
  else bad('资源充足：缺少代价脚注');
  if (html.indexOf('灵石开销') > -1) ok('正道：脚注资源名为「灵石开销」');
  else bad('正道：脚注资源名不是灵石');
  if (html.indexOf('disciple-log-toggle') > -1) ok('经历卷轴：折叠头已渲染');
  else bad('经历卷轴：缺少折叠头');
  if (html.indexOf('disciple-block-reason') === -1) ok('资源充足：不出现禁用原因行');
  else bad('资源充足：不该有禁用原因行 —— ' + (html.match(/disciple-block-reason">([^<]*)/) || [])[1]);
  ['试艺', '问心', '安抚', '质问'].forEach(a => {
    if (html.indexOf('>' + a + ' 2000') === -1 && html.indexOf('>' + a + ' 5000') === -1
      && html.indexOf('>' + a + ' 3000') === -1 && html.indexOf('>' + a + ' 1000') === -1) {
      bad('代价脚注缺「' + a + '」的数值');
    }
  });
  ok('代价脚注四项数值齐备（试艺/问心/安抚/质问）');
  ['exam', 'heart', 'appease', 'interrogate'].forEach(a => {
    if (new RegExp('data-d-' + a + '="[^"]+"[^>]*disabled').test(html)) bad('资源充足时 ' + a + ' 不应禁用');
  });
  ok('资源充足时四个互动按钮均未禁用');
}

/* 1b) 性情已全部显露：问心/质问应禁用并说明「已尽数明了」 */
{
  const d = mk({});
  d.traits.forEach(t => { t.revealed = true; });
  d.skills.forEach(sk => { sk.revealed = true; });
  const html = runPanel('性情尽显', 'zheng', [d], 999999);
  const reason = (html.match(/disciple-block-reason">([^<]*)/) || [])[1] || '';
  if (reason.indexOf('性情已尽数明了') > -1) ok('性情尽显：禁用原因点明「性情已尽数明了」');
  else bad('性情尽显：应报「性情已尽数明了」，实得「' + reason + '」');
  ['heart', 'interrogate'].forEach(a => {
    if (!new RegExp('data-d-' + a + '="[^"]+"[^>]*disabled').test(html)) bad('性情尽显时 ' + a + ' 未禁用');
  });
  ok('性情尽显：问心与质问均禁用');
}

/* 2) 资源为 0：四个互动都要禁用，且必须给出「不足」的具体差额 */
{
  const d = mk({});
  const html = runPanel('资源为零', 'zheng', [d], 0);
  const reason = (html.match(/disciple-block-reason">([^<]*)/) || [])[1] || '';
  if (reason.indexOf('灵石不足') > -1) ok('资源为零：给出「灵石不足」具体差额 —— ' + reason.slice(0, 40));
  else bad('资源为零：禁用原因缺失或含糊 —— 「' + reason + '」');
  ['exam', 'heart', 'appease', 'interrogate'].forEach(a => {
    if (!new RegExp('data-d-' + a + '="[^"]+"[^>]*disabled').test(html)) bad('资源为零时 ' + a + ' 未禁用');
  });
  ok('资源为零：四个互动按钮全部禁用');
}

/* 3) 进度为 0 但资源充足：应报「进度不足」而不是「灵石不足」 */
{
  const d = mk({ progress: 0 });
  const html = runPanel('进度为零', 'zheng', [d], 999999);
  const reason = (html.match(/disciple-block-reason">([^<]*)/) || [])[1] || '';
  if (reason.indexOf('修行进度不足') > -1) ok('进度为零：正确报「修行进度不足」');
  else bad('进度为零：应报进度不足，实得「' + reason + '」');
}

/* 4) 魔道：资源名 / 处死代价 / 传魔功代价都要走魔道口径 */
{
  const d = mk({ progress: 55, realm: 2, stage: 2 });
  const html = runPanel('魔道', 'xie', [d], 999999);
  if (html.indexOf('魔晶开销') > -1) ok('魔道：脚注资源名为「魔晶开销」');
  else bad('魔道：脚注资源名不是魔晶');
  // 处死按 {正,魔}×{有罪,无罪} 四格；面板读 executeSpec()，与引擎同源
  const ex = LS.disciples.executeSpec(d);
  if (html.indexOf('处死 修为+' + ex.gain) > -1) ok('魔道：处死脚注显示实得修为 ' + ex.gain + (ex.guilty ? '（有罪 ×' + ex.gainMult + '，另加血煞）' : '（无罪 ×' + ex.gainMult + '）'));
  else bad('魔道：处死脚注未显示实得修为 ' + ex.gain + '（' + (ex.guilty ? '有罪' : '无罪') + '）');
  if (html.indexOf('罪孽 ' + ex.sin) > -1) ok('魔道：卡片显示罪孽 ' + ex.sin + '/' + LS.disciples.sinSpec().max);
  else bad('魔道：卡片未显示罪孽');
  if (/修炼 ×[\d.]+/.test(html) && /性情 ×[\d.]+/.test(html)) ok('魔道：卡片显示术法强度的修炼与性情两段系数');
  else bad('魔道：卡片未显示术法强度系数');
  if (html.indexOf('dsp-act') > -1) ok('互动按钮已统一到 dsp-act 体系');
  else bad('互动按钮未使用 dsp-act');
  if (html.indexOf('icon-btn') === -1 && html.indexOf('danger-btn') === -1) ok('互动按钮不再混用 icon-btn / danger-btn');
  else bad('互动按钮仍混用 icon-btn / danger-btn');
  if (html.indexOf('传魔功') > -1) ok('魔道：传魔功按钮与代价出现');
  else bad('魔道：缺少传魔功');
  if (html.indexOf('血煞+30') > -1) ok('魔道：传魔功代价含血煞 +30');
  else bad('魔道：传魔功代价缺血煞 +30');
  if (html.indexOf('正') > -1) { /* 阶段名里可能含「正」字，忽略 */ }
}

/* 5) 正道处死代价必须是道心，不是修为 */
{
  const d = mk({ progress: 55, realm: 2, stage: 2 });
  const html = runPanel('正道处死', 'zheng', [d], 999999);
  if (html.indexOf('处死 道心−15') > -1) ok('正道：处死代价为道心 −15');
  else bad('正道：处死代价应为「道心−15」');
}

/* 6) 经历卷轴：默认收起只给条数，收起时不该铺开列表 */
{
  const d = mk({});
  d.events_log = [];
  for (let i = 0; i < 27; i++) d.events_log.push({ time: Date.now() - i * 60000, text: '第' + i + '件事' });
  const html = runPanel('经历', 'zheng', [d], 999999);
  if (html.indexOf('经历 27 条') > -1) ok('经历：折叠头显示总条数 27');
  else bad('经历：折叠头条数不对');
  if (html.indexOf('disciple-log-list') === -1) ok('经历：默认收起，未铺开条目');
  else bad('经历：默认应收起，不该直接渲染列表');
  if (html.indexOf('第0件事') === -1) ok('经历：收起时不泄漏条目内容');
  else bad('经历：收起时不应渲染条目文本');
  // 没有任何经历时给一句交代，而不是空白
  const bare = mk({});
  bare.events_log = [];
  const bareHtml = runPanel('无经历', 'zheng', [bare], 999999);
  if (bareHtml.indexOf('尚无经历可查') > -1) ok('经历：空经历给出交代文案');
  else bad('经历：空经历应有交代文案');
}

/* 7) 无弟子：空态不能崩 */
{
  const html = runPanel('空门下', 'zheng', [], 999999);
  if (html.indexOf('尚未收徒') > -1) ok('空门下：空态提示正常');
  else bad('空门下：空态提示缺失');
}

/* 8) 展开经历：点折叠头要真的铺开条目，并出现「展开全部」；再点「展开全部」铺满 */
{
  const d = mk({});
  d.events_log = [];
  for (let i = 0; i < 27; i++) d.events_log.push({ time: Date.now() - i * 60000, text: '第' + i + '件事' });
  runPanel('展开经历', 'zheng', [d], 999999);
  const card = modalRoot.children[0].children[0];
  const toggle = card.querySelectorAll('[data-d-log]')[0];
  if (!toggle) bad('经历：找不到折叠头按钮');
  else if (toggle.fire('click') === 0) bad('经历：折叠头没有绑定 click');
  else {
    const html2 = (modalRoot.children[0].children[0] || {}).innerHTML || '';
    if (html2.indexOf('disciple-log-list') > -1) ok('经历：点击后铺开条目列表');
    else bad('经历：点击后未铺开条目');
    // events_log 写入顺序是第0…26件，倒序后最前面是最新的第26件，默认 20 条即第26…7件
    if (html2.indexOf('第26件事') > -1 && html2.indexOf('第7件事') > -1 && html2.indexOf('第6件事') === -1) {
      ok('经历：条目按时间倒序，默认铺最新 20 条（第26…7件）');
    } else bad('经历：条目倒序或默认条数不对（应见第26件与第7件，不应见第6件）');
    if (/dl-when">\s*(刚刚|\d+ (?:分钟|个时辰|日)前)/.test(html2)) ok('经历：渲染出相对时间');
    else bad('经历：缺相对时间');
    if (html2.indexOf('展开全部 27 条') > -1) ok('经历：超过 20 条时出现「展开全部」');
    else bad('经历：超过 20 条应有「展开全部」');
    const shown = (html2.match(/dl-what/g) || []).length;
    if (shown === 20) ok('经历：默认只铺 20 条');
    else bad('经历：默认应铺 20 条，实为 ' + shown);
    const more = (modalRoot.children[0].children[0] || {}).querySelectorAll('[data-d-log-all]')[0];
    if (more && more.fire('click') > 0) {
      const html3 = (modalRoot.children[0].children[0] || {}).innerHTML || '';
      const all = (html3.match(/dl-what/g) || []).length;
      if (all === 27) ok('经历：「展开全部」铺开 27 条');
      else bad('经历：「展开全部」实铺 ' + all + ' 条');
      if (html3.indexOf('展开全部') === -1) ok('经历：铺满后不再显示「展开全部」');
      else bad('经历：铺满后仍显示「展开全部」');
    } else bad('经历：「展开全部」按钮未绑定 click');
  }
}

/* 9) 打开列表不扣药，点击特定品级后只消费所选丹药。 */
{
  const d = mk({ progress: 10, fed: 0 });
  d.events_log = [];
  LS.S.path = 'zheng';
  LS.S.disciples = [d];
  LS.S.resources.lingshi = 999999;
  LS.S.pill_stock = { lingli_灵: 2, jia_pozhang_仙: 1 };
  modalRoot.children = []; modalRoot.innerHTML = '';
  LS.ui.showDisciple();
  const feed = modalRoot.children[0].children[0].querySelectorAll('[data-d-feed]')[0];
  let choices;
  const create = document.createElement;
  document.createElement = tag => {
    const el = create(tag);
    el.isConnected = true;
    el.scrollIntoView = el.focus = () => {};
    const query = el.querySelector.bind(el);
    el.querySelector = sel => sel === 'button' ? el.children.find(c => c.tagName === 'BUTTON') : query(sel);
    return el;
  };
  if (feed) {
    feed.isConnected = true;
    feed.closest = sel => sel === '.disciple-card-actions' ? { after: el => { choices = el; } } : null;
  }
  if (!feed || feed.fire('click') === 0) bad('投喂：按钮未绑定 click');
  else {
    if (d.fed === 0 && LS.S.pill_stock.lingli_灵 === 2 && LS.S.pill_stock.jia_pozhang_仙 === 1) ok('投喂：只展开列表不扣库存');
    else bad('投喂：未选择就消耗丹药');
    const selected = choices && choices.children.find(c => c.dataset.feedPill === 'lingli_灵');
    if (!selected || !selected.fire('click')) bad('投喂：选择灵品按钮未生效');
    if (d.fed === 1) ok('投喂：弟子累计投喂 +1');
    else bad('投喂：fed 未增加，实为 ' + d.fed);
    const html = (modalRoot.children[0].children[0] || {}).innerHTML || '';
    if (html.indexOf('投喂 1 颗') > -1) ok('投喂：面板累计数已刷新');
    else bad('投喂：面板累计数未刷新');
    if (LS.S.pill_stock.jia_pozhang_仙 === 1 && LS.S.pill_stock.lingli_灵 === 1) ok('投喂：只消耗所选的一颗，保留仙品');
    else bad('投喂：消耗的品级或数量不符');
  }
  document.createElement = create;
}

console.log('\n== 怀疑风险仪表（P4） ==');
const B = LS.disciples.betraySpec();

/* 10) 低风险不画仪表：20 张卡不该都被零风险噪音占满
   注意：mk() 的词条是随机的，负面词条 betray_add 最高 +28，凑巧能��怀疑 0 的
   背刺分顶过 warn 线——所以这里必须显式钉一个低 betradd_add 的词条，否则这条断言是飘的。 */
{
  const d = mk({ suspicion: 0 });
  d.traits = [{ key: 'shanliang', revealed: true }, { key: 'ci_bei', revealed: true }];  // 善良 −15 / 慈悲 −16
  const score = LS.disciples.betrayScore(d);
  if (score < B.warn) ok('低风险夹具确定性：背刺分 ' + score + ' < ' + B.warn);
  else bad('低风险夹具不合格：背刺分 ' + score + ' ≥ ' + B.warn + '，断言会飘');
  const html = runPanel('低风险', 'zheng', [d], 999999);
  if (html.indexOf('disciple-risk') === -1) ok('低风险：不渲染风险仪表（不占版面）');
  else bad('低风险：不该渲染风险仪表');
  if (html.indexOf('怀疑 0') > -1) ok('低风险：仍保留「怀疑 0」文本');
  else bad('低风险：缺少怀疑文本');
}

/* 11) 过背刺线：出仪表、带双刻度、给出本路实际概率
   词条必须钉死：怀疑 70 不保证背刺分 ≥ warn，两条负面词条能拉低 40+ 点。 */
{
  const d = mk({ suspicion: 75 });
  // 忠厚 −12（已显露）+ 勤勉 −4（未显露）→ 75 − 16 = 59，稳在 warn(55) 与 leave(80) 之间
  d.traits = [{ key: 'zhonghou', revealed: true }, { key: 'qinmian', revealed: false }];
  const score = LS.disciples.betrayScore(d);
  if (score >= B.warn) ok('过线夹具确定性：背刺分 ' + score + ' ≥ ' + B.warn);
  else bad('过线夹具不合格：背刺分 ' + score + ' < ' + B.warn + '，断言会飘');
  const html = runPanel('过背刺线', 'zheng', [d], 999999);
  if (html.indexOf('disciple-risk') > -1) ok('过背刺线：渲染风险仪表');
  else bad('过背刺线：缺少风险仪表');
  if (html.indexOf('背刺分 ' + score) > -1) ok('风险仪表：显示背刺分 ' + score);
  else bad('风险仪表：背刺分不对（应含「背刺分 ' + score + '」）');
  const p = LS.disciples.betrayChance(score, false);
  if (html.indexOf('正道 ' + (p * 100).toFixed(1) + '%') > -1) ok('风险仪表：给出正道实际概率 ' + (p * 100).toFixed(1) + '%');
  else bad('风险仪表：正道概率缺失或不对（应含「正道 ' + (p * 100).toFixed(1) + '%」）');
  if ((html.match(/dr-tick/g) || []).length >= 2) ok('风险仪表：背刺线与离门线两条刻度都在');
  else bad('风险仪表：刻度不足两条');
  if (html.indexOf('dr-traits') > -1 && html.indexOf('未显露') > -1) ok('风险仪表：已显露词条逐条列、未显露给合计');
  else bad('风险仪表：词条贡献缺失');
  if (html.indexOf('尚未被怀疑至背刺') > -1) ok('风险仪表：未警告过时给出「首次只会迟疑」说明');
  else bad('风险仪表：缺首次迟疑说明');
  if (html.indexOf('is-leaving') === -1) ok('怀疑 70 < 离门线 80：不触发离门告警');
  else bad('怀疑 70 不该触发离门告警');
}

/* 12) 过离门线：告警高亮 + 文案说明会走 */
{
  const d = mk({ suspicion: 85 });
  d.traits.forEach(t => { t.revealed = true; });
  const html = runPanel('过离门线', 'zheng', [d], 999999);
  if (html.indexOf('is-leaving') > -1) ok('过离门线：风险仪表进入离门态');
  else bad('过离门线：应进入离门态');
  if (html.indexOf('随时可能离山而去') > -1) ok('过离门线：正道文案「随时可能离山而去」');
  else bad('过离门线：缺正道离门文案');
}

/* 13) 魔道：概率与离门文案都要走魔道口径 */
{
  const d = mk({ suspicion: 85 });
  d.traits.forEach(t => { t.revealed = true; });
  const html = runPanel('魔道风险', 'xie', [d], 999999);
  const score = LS.disciples.betrayScore(d);
  const p = LS.disciples.betrayChance(score, true);
  if (html.indexOf('魔道 ' + (p * 100).toFixed(1) + '%') > -1) ok('魔道：给出魔道实际概率 ' + (p * 100).toFixed(1) + '%');
  else bad('魔道：魔道概率缺失或不对（应含「魔道 ' + (p * 100).toFixed(1) + '%」）');
  if (html.indexOf('正道 ') === -1) ok('魔道：不再显示正道概率（只给本路）');
  else bad('魔道：不应显示正道概率');
  if (html.indexOf('随时可能叛出血池') > -1) ok('魔道：离门文案为「叛出血池」');
  else bad('魔道：离门文案应为「叛出血池」');
}

/* 14) betray_warned 已置位：如实说明「可解开心结」（5c 后安抚能复位该标记）
   同样要钉词条，否则怀疑 70 被随机负面词条拉低到 warn 以下、整块仪表不渲染。 */
{
  const d = mk({ suspicion: 75, betray_warned: true });
  d.traits = [{ key: 'zhonghou', revealed: true }, { key: 'qinmian', revealed: true }];
  const score = LS.disciples.betrayScore(d);
  if (score >= B.warn) ok('警告夹具确定性：背刺分 ' + score + ' ≥ ' + B.warn);
  else bad('警告夹具不合格：背刺分 ' + score + ' < ' + B.warn + '，断言会飘');
  const html = runPanel('已警告过', 'zheng', [d], 999999);
  if (html.indexOf('已警告过') > -1 && html.indexOf('解开心结') > -1) {
    ok('已警告过：说明「下次即真背刺」并给出解开心结的条件');
  } else bad('已警告过：缺少「解开心结」的说明');
  if (html.indexOf('安抚不能消除') > -1) bad('已警告过：文案仍写「安抚不能消除」，5c 后安抚已可复位');
  else ok('已警告过：不再声称「安抚不能消除」（与 5c 新语义一致）');
  if (html.indexOf('掌门气血 −' + (B.realDmgPct * 100).toFixed(0) + '%') > -1) ok('已警告过：给出真背刺的气血代价 −' + (B.realDmgPct * 100).toFixed(0) + '%');
  else bad('已警告过：缺真背刺代价数值');
  if (html.indexOf('怀疑 ' + B.moodDoubting + ' 以下') > -1) ok('已警告过：点明复位阈值（怀疑 < ' + B.moodDoubting + '）');
  else bad('已警告过：未点明复位阈值');
}

console.log('\n== 离门目标锁定（P2 逐错人回归） ==');

/* 15) 战后离门必须落在被背刺的那名弟子身上，不能打同门 */
{
  const a = mk({ suspicion: 75 }); a.id = 'A'; a.name = '甲';
  const b = mk({ suspicion: 85 }); b.id = 'B'; b.name = '乙';
  LS.S.path = 'zheng';
  LS.S.disciples = [a, b];
  LS.S.resources.lingshi = 999999;
  // 复刻 battle.js finish() 的战后序列：被背刺者 +10 怀疑后若过线则离门
  LS.disciples.addSuspicion(a.id, 10, '战后离心');
  if (a.suspicion >= B.leave) {
    LS.disciples.applyEvent('ds_li_men', { leave: true }, 'A', { suspicion_min: B.leave }, a.id);
  }
  if (a.status === 'expelled' && b.status === 'active') ok('逐错人回归：离门的是被背刺的甲，乙未被动');
  else bad('逐错人回归：期望甲离门乙留下，实得 甲=' + a.status + ' 乙=' + b.status);
  if (a.events_log.some(x => /疑心已绝|离山|叛出/.test(x.text))) ok('离门：写入 events_log（留痕）');
  else bad('离门：未写入 events_log');
  if ((a.disposition || {}).kind === 'leave') ok('离门：写入 disposition.kind=leave');
  else bad('离门：未写入 disposition');
  if (LS.S.disciple_revenge && LS.S.disciple_revenge.length) bad('离门：不应产生寻仇条目');
  else ok('离门：不产生寻仇条目（弟子自己走不受罚）');
}

console.log('\n== 离门抉择：玩家必须看得见每个按钮的代价 ==');
LS.EVT = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'data', 'events.json'), 'utf8'));
{
  const d = mk({ suspicion: 85 });
  LS.S.path = 'zheng';
  LS.S.disciples = [d];
  modalRoot.children = []; modalRoot.innerHTML = '';
  const ev = LS.events.eventById('ds_li_men');
  LS.ui.showEventModal(ev);
  const card = modalRoot.children[0] && modalRoot.children[0].children[0];
  const btns = (card && card.children) || [];
  const texts = btns.map(b => b.innerHTML || '').filter(t => /折心|由他|问个|共议|静观/.test(t));
  if (texts.length === 5) ok('离门抉择：五个选项全部渲染');
  else bad('离门抉择：只渲染了 ' + texts.length + ' 个选项');
  const L = LS.disciples.costSpec().leave;
  const all = texts.join(' ');
  if (all.indexOf('道心 −' + L.retainDaoxin) > -1) ok('「折心去追」标出正道代价 道心 −' + L.retainDaoxin);
  else bad('「折心去追」未标出代价');
  if (all.indexOf('疑心尽消') > -1) ok('「折心去追」标出效果「疑心尽消」');
  else bad('「折心去追」未标出效果');
  if (all.indexOf('疑心 −30') > -1) ok('「当面问个明白」标出 疑心 −30');
  else bad('「当面问个明白」未标出代价');
  if (all.indexOf('疑心 −15') > -1) ok('「召集门人共议」标出 疑心 −15');
  else bad('「召集门人共议」未标出代价');
  if ((all.match(/任其离去/g) || []).length === 2) ok('两个「离去」选项都标明不可挽回');
  else bad('「离去」选项未标明后果，出现 ' + (all.match(/任其离去/g) || []).length + ' 次');
  // 魔道口径
  LS.S.path = 'xie';
  modalRoot.children = []; modalRoot.innerHTML = '';
  LS.ui.showEventModal(LS.events.eventById('ds_li_men'));
  const xcard = modalRoot.children[0] && modalRoot.children[0].children[0];
  const xall = ((xcard && xcard.children) || []).map(b => b.innerHTML || '').join(' ');
  if (xall.indexOf('血煞 +' + LS.disciples.costSpec().leave.retainXuesha) > -1) ok('魔道：「折心去追」改标血煞 +' + LS.disciples.costSpec().leave.retainXuesha);
  else bad('魔道：「折心去追」未标出血煞代价');
  if (xall.indexOf('道心 −' + L.retainDaoxin) === -1) ok('魔道：不再标出道心代价');
  else bad('魔道：不应标出道心代价');
  LS.S.path = 'zheng';
}

console.log('\n== 事件身份标签与选项奖励预览 ==');
{
  const EVT = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'data', 'events.json'), 'utf8'));
  LS.EVT = EVT;
  const E = LS.events;
  // 池名取自 balance.json 的 pools[].name，这些名字本来就有、此前从未渲染过
  if (E.poolInfo('DISCIPLE').name === '弟子因果') ok('池名：DISCIPLE → 弟子因果');
  else bad('池名：DISCIPLE 取到「' + E.poolInfo('DISCIPLE').name + '」');
  if (E.poolInfo('DARK').name === '魔心暗涌') ok('池名：DARK → 魔心暗涌');
  else bad('池名：DARK 取错');
  if (E.poolInfo('A').name === '山门琐事') ok('池名：A → 山门琐事');
  else bad('池名：A 取错');
  if (E.poolInfo('NOPE').name === 'NOPE') ok('池名：未知池回落到 id，不报错');
  else bad('池名：未知池处理异常');

  /* 2026-09-26：事件标签从标题里搬进了 .ev-head-tags（与倒计时同行），
     所以要分开取 head 与 title，断言标签时看 head，断言标题纯净时看 title。 */
  function renderEvent(ev) {
    modalRoot.children = []; modalRoot.innerHTML = '';
    LS.ui.showEventModal(ev);
    const card = modalRoot.children[0] && modalRoot.children[0].children[0];
    const html = card ? card.innerHTML : '';
    return {
      html,
      card,
      head: (html.match(/<div class="ev-head-tags">([\s\S]*?)<\/div>/) || [])[1] || '',
      title: (html.match(/<div class="modal-title">([\s\S]*?)<\/div>/) || [])[1] || ''
    };
  }

  // 弟子因果：应带「弟子因果」类别 + 写明涉事弟子
  {
    const d = mk({ suspicion: 85 });
    LS.S.path = 'zheng';
    LS.S.disciples = [d];
    const ev = E.eventById('ds_li_men');
    if (ev && ev.target_disciple_id === d.id) ok('弟子事件：抽到即绑定落点（' + ev.target_disciple_id + ' === ' + d.id + '）');
    else bad('弟子事件：未绑定落点');
    const r = renderEvent(ev);
    if (r.head.indexOf('弟子因果') > -1) ok('标签：弟子事件标出「弟子因果」');
    else bad('标签：弟子事件缺类别（head=' + r.head.replace(/<[^>]+>/g, '|') + '）');
    if (r.card.innerHTML.indexOf('涉 ' + d.name) > -1) ok('标签：写明「涉 ' + d.name + '」');
    else bad('标签：未写明涉事弟子');
    if (r.title.indexOf('<span') === -1) ok('标签：标题保持纯净（标签都在头行，不挤占事件名）');
    else bad('标签：标题里又混进标签了');
  }
  // 魔道事件：应标「魔道事件」，且不再显示 balance.json 的池名
  {
    const dark = EVT.find(e => e.pool === 'DARK');
    const r = renderEvent(E.eventById(dark.id));
    if (r.head.indexOf('魔道事件') > -1) ok('标签：DARK 池事件标出「魔道事件」');
    else bad('标签：DARK 池缺「魔道事件」（head=' + r.head.replace(/<[^>]+>/g, '|') + '）');
  }
  // 普通事件
  {
    const a = EVT.find(e => e.pool === 'A');
    const r = renderEvent(E.eventById(a.id));
    if (r.head.indexOf('普通事件') > -1) ok('标签：普通事件标出「普通事件」');
    else bad('标签：普通事件缺「普通事件」（head=' + r.head.replace(/<[^>]+>/g, '|') + '）');
    // 池名（山门琐事/虚空见闻/魔心暗涌…）不该再出现在界面上：那是数据，不是玩家要读的信息
    const poolNames = (LS.BAL.pools || []).map(p => p.name).filter(Boolean);
    const leaked = poolNames.filter(n => r.html.indexOf(n) > -1);
    if (!leaked.length) ok('标签：balance.json 的池名一个都没漏到界面上（' + poolNames.length + ' 个全查）');
    else bad('标签：界面上仍显示池名 ' + leaked.join('/') + '，玩家看到的是数据不是信息');
    if (r.title.indexOf('魔道') === -1) ok('标签：普通事件不误标魔道');
    else bad('标签：普通事件被误标为魔道');
  }
  // 奖励预览的措辞映射：用合成槽做确定性断言。
  // 绝不能靠真实预掷去断言「一定出现某个槽型」——rollSlots 是随机的，
  // 断言会飘（实测 4 轮里有 2 轮抓不到 B/E 槽）。
  {
    const mkSlot = (type) => {
      if (type === 'A') return { type: 'A', res: 'lingshi', amount: 1234, rarity: '灵' };
      if (type === 'B') return { type: 'B', res: 'lingqi', amount: -567, rarity: '灵' };
      if (type === 'C') return { type: 'C', mult: 2.5, duration_s: 60, rarity: '珍' };
      if (type === 'D') return { type: 'D', pct: 0.03, rarity: '仙' };
      if (type === 'E') return { type: 'E', rarity: '珍' };
      return { type: 'F', duration_s: 120, rarity: '珍' };
    };
    const ev = {
      id: 'synthetic', title: '合成事件', desc: '测试用', rarity: '灵', source: 'builtin',
      pool: 'A', five_choice: true, builtinTags: [],
      options: ['A', 'B', 'C', 'D', 'E'].map((k, i) => ({
        key: k, text: '选项' + k, slot: mkSlot(['A', 'B', 'C', 'D', 'E'][i]), disciple_effect: null
      })).concat([{ key: 'F', text: '选项F', slot: mkSlot('F'), disciple_effect: null }])
    };
    const r = renderEvent(ev);
    const all = (r.card.children || []).map(b => b.innerHTML || '');
    const has = re => all.some(h => re.test(h));
    if (has(/ev-gain[^>]*>得 魔晶|ev-gain[^>]*>得 灵石/) || has(/ev-gain[^>]*>得 [^<]*\+/)) ok('预览措辞：A 槽标「得 +数值」');
    else bad('预览措辞：A 槽缺「得 +数值」');
    if (has(/ev-gain is-cost[^>]*>代价 /)) ok('预览措辞：B 槽标「代价 」且带 is-cost');
    else bad('预览措辞：B 槽未标「代价」');
    if (has(/ev-gain[^>]*>得 全局/) || has(/ev-gain[^>]*>得 点击增益/)) ok('预览措辞：C 槽标「得 」');
    else bad('预览措辞：C 槽措辞不对');
    if (has(/ev-gain[^>]*>得 永久加成/)) ok('预览措辞：D 槽标「得 永久加成」');
    else bad('预览措辞：D 槽措辞不对');
    if (has(/ev-gain[^>]*>因果已种下</)) ok('预览措辞：E 槽不加「得」字（叙事后果不是奖励）');
    else bad('预览措辞：E 槽仍加了「得」字');
    if (has(/ev-gain is-cost[^>]*>代价 产业异状/)) ok('预览措辞：F 槽标「代价 产业异状」');
    else bad('预览措辞：F 槽措辞不对');
    // 预览必须与 describeGain 的输出一致（玩家看到的就是点下去会拿到的）
    const mismatch = ev.options.filter(o => {
      // 2026-09-26：选项首行改成 <span class="ev-opt-row"><span class="ev-opt-text">文案</span>奖励</span>，
      // innerHTML 不再以选项文案开头，不能再用 indexOf(text)===0 定位，改成包含匹配
      const btn = all.find(h => h.indexOf(o.text) > -1) || '';
      const want = E.describeGain(o.slot);
      return want && btn.indexOf(want) === -1;
    });
    if (!mismatch.length) ok('预览保真：每个选项的预览文本与 describeGain 一致');
    else bad('预览保真：' + mismatch.length + ' 个选项的预览与实际结算不符 -> ' +
      mismatch.map(o => o.key + ' 期望含「' + E.describeGain(o.slot) + '」').join('; '));
  }
  // 真实事件：预览数量应等于可描述的槽数
  {
    const d = mk({ suspicion: 85 });
    LS.S.path = 'zheng';
    LS.S.disciples = [d];
    const ev = E.eventById('ds_li_men');
    const r = renderEvent(ev);
    const all = (r.card.children || []).map(b => b.innerHTML || '').join(' ');
    const gains = (all.match(/ev-gain/g) || []).length;
    const expect = ev.options.filter(o => o.slot && E.describeGain(o.slot)).length;
    if (gains === expect) ok('真实事件：预览数 ' + gains + ' 与可描述槽数 ' + expect + ' 一致');
    else bad('真实事件：预览数 ' + gains + ' ≠ 可描述槽数 ' + expect);
  }
  // 预览不产生副作用：不结算、不改资源
  {
    const d = mk({ suspicion: 85 });
    LS.S.path = 'zheng';
    LS.S.disciples = [d];
    LS.S.resources.lingqi = 12345;
    LS.S.resources.lingshi = 6789;
    const ev = E.eventById('ds_li_men');
    const before = JSON.stringify(LS.S.resources);
    renderEvent(ev);
    if (JSON.stringify(LS.S.resources) === before) ok('奖励预览：纯展示，未结算任何资源');
    else bad('奖励预览：竟然改动了资源（应纯展示）');
    if (d.status === 'active') ok('奖励预览：未触发弟子效果');
    else bad('奖励预览：竟然触发了弟子效果');
  }
}

/* 12) 关押（2026-09-26）：按钮恒现、罪孽条双刻度、禁闭/自新徽标 —— 正魔各验一遍 */
console.log('\n== 关押：按钮恒现 / 罪孽条双刻度 / 禁闭与自新徽标 ==');
{
  const CS = LS.disciples.costSpec().jail;
  const SIN = LS.disciples.sinSpec();
  // 罪孽 0 的人也要有关押按钮：不存在「罪孽不够所以按钮不出现」的门槛，
  // 冤狱是重罚（怀疑暴涨），不是禁用。按钮只在身份/战况/已在狱/盘缠上被挡。
  for (const sin of [0, SIN.jailMin - 1, SIN.jailMin, SIN.highThreshold, SIN.highThreshold + 10]) {
    const d = mk({ sin: sin });
    const html = runPanel('关押·罪孽' + sin, 'zheng', [d], 999999);
    if (html.indexOf('data-d-jail=') > -1) ok('罪孽 ' + sin + '：关押按钮照样在');
    else bad('罪孽 ' + sin + '：关押按钮不见了（不该有罪孽门槛）');
    if (html.indexOf('关押 罪孽−' + CS.calmSin) > -1) ok('罪孽 ' + sin + '：关押脚注写出消解 ' + CS.calmSin);
    else bad('罪孽 ' + sin + '：关押脚注缺消解数');
  }
  // 罪孽条：两道刻度恒画（冤狱线 / 深重线），且带自己的容器名，
  // 不能与背刺条（disciple-risk）混成同一个类——低风险时那个类必须不出现。
  {
    // 怀疑给到 90：扣掉善良 −15 与慈悲 −16 之后背刺分仍有 59，过 warn，
    // 背刺条也渲染，两条叠在一起正好数出 4 道刻度
    const d = mk({ sin: 45, suspicion: 90 });
    d.traits = [{ key: 'shanliang', revealed: true }, { key: 'ci_bei', revealed: true }];
    const html = runPanel('罪孽条', 'zheng', [d], 999999);
    if (html.indexOf('disciple-sinbar') > -1) ok('罪孽条：独立容器 disciple-sinbar 已渲染');
    else bad('罪孽条：未渲染');
    if (html.indexOf('罪孽 45') > -1) ok('罪孽条：读出 45');
    else bad('罪孽条：未读出罪孽 45');
    if (html.indexOf('冤狱线 ' + SIN.jailMin) > -1 && html.indexOf('深重线 ' + SIN.highThreshold) > -1) {
      ok('罪孽条：两道刻度（冤狱线 ' + SIN.jailMin + ' / 深重线 ' + SIN.highThreshold + '）都写在 title 上');
    } else bad('罪孽条：缺冤狱线或深重线刻度');
    if (html.indexOf('可关押') > -1) ok('罪孽条：45 落在可关押的一档');
    else bad('罪孽条：45 应标「可关押」');
    if (html.indexOf('disciple-risk') > -1) ok('怀疑 60：背刺条照常渲染，未被罪孽条顶替');
    else bad('怀疑 60：背刺条没渲染');
    if ((html.match(/dr-tick/g) || []).length >= 4) ok('罪孽条 + 背刺条：每条两道刻度，共 4 个刻度');
    else bad('刻度数量异常：' + (html.match(/dr-tick/g) || []).length);
  }
  // 罪孽 0 不画条（低噪不加行），罪孽深重标红
  {
    const zero = mk({ sin: 0, suspicion: 0 });
    zero.traits = [{ key: 'shanliang', revealed: true }, { key: 'ci_bei', revealed: true }];
    const h0 = runPanel('罪孽0', 'zheng', [zero], 999999);
    if (h0.indexOf('disciple-sinbar') === -1) ok('罪孽 0：不画罪孽条（省一行零值噪音）');
    else bad('罪孽 0：不该渲染罪孽条');
    if (h0.indexOf('disciple-risk') === -1) ok('低风险：背刺条同样不渲染（两条互不冒充）');
    else bad('低风险：背刺条被罪孽条顶替了渲染');
    const heavy = mk({ sin: 75, suspicion: 0 });
    const hh = runPanel('罪孽75', 'zheng', [heavy], 999999);
    if (hh.indexOf('disciple-sinbar is-heavy') > -1) ok('罪孽 75：条标 is-heavy');
    else bad('罪孽 75：未标 is-heavy');
    if (hh.indexOf('深重线以上') > -1) ok('罪孽 75：标出「深重线以上」');
    else bad('罪孽 75：未标深重线以上');
  }
  // 禁闭中：徽标写刑期与改造进度、整卡压暗、出战与任职被挡
  {
    const d = mk({ sin: 45, jailed_until_day: 100 + CS.days, jail_count: 1, reform: 1 });
    const html = runPanel('禁闭中', 'zheng', [d], 999999);
    if (html.indexOf('disciple-card is-jailed') > -1) ok('禁闭中：整卡标记 is-jailed');
    else bad('禁闭中：未标记 is-jailed');
    if (html.indexOf('禁闭 ' + CS.days + ' 日') > -1) ok('禁闭中：徽标写明刑期 ' + CS.days + ' 日');
    else bad('禁闭中：徽标缺刑期');
    if (html.indexOf('改造 1/' + CS.reformNeed) > -1) ok('禁闭中：徽标带改造进度 1/' + CS.reformNeed);
    else bad('禁闭中：徽标缺改造进度');
    if (html.indexOf('已自新') === -1) ok('未自新：不误挂「已自新」徽标');
    else bad('未自新：误挂「已自新」徽标');
  }
  // 自新出狱：罪孽已清零，但仍留「已自新」徽标（面板看得见这份成果）
  {
    const d = mk({ sin: 0, reformed: true, jail_count: 2 });
    const html = runPanel('已自新', 'zheng', [d], 999999);
    if (html.indexOf('已自新') > -1) ok('自新出狱：「已自新」徽标留存');
    else bad('自新出狱：缺「已自新」徽标');
    if (html.indexOf('data-d-jail=') > -1) ok('自新出狱：关押按钮恢复（清零后仍可再押）');
    else bad('自新出狱：关押按钮没恢复');
  }
  // 正魔两路：关押代价分流，文字不能串。costSpec 随道路变，两边各读一次。
  {
    const dz = mk({ sin: 45 }), dx = mk({ sin: 45 });
    const hz = runPanel('正道关押', 'zheng', [dz], 999999);
    const csZ = LS.disciples.costSpec().jail;
    const hx = runPanel('魔道关押', 'xie', [dx], 999999);
    const csX = LS.disciples.costSpec().jail;
    if (csZ.daoxinCost > 0 && csZ.xueshaCost === 0) ok('正道口径：只扣道心 ' + csZ.daoxinCost + '，血煞为 0');
    else bad('正道口径串了：道心 ' + csZ.daoxinCost + ' / 血煞 ' + csZ.xueshaCost);
    if (csX.xueshaCost > 0 && csX.daoxinCost === 0) ok('魔道口径：只扣血煞 ' + csX.xueshaCost + '，道心为 0');
    else bad('魔道口径串了：道心 ' + csX.daoxinCost + ' / 血煞 ' + csX.xueshaCost);
    // 判文案落在关押那一条 tip 上，不能用整页搜——逐出的脚注本来就有「道心 −」
    const jailTipOf = (h) => (h.match(/data-d-jail="[^"]*"[^>]*title="([^"]*)"/) || [])[1] || '';
    const tZ = jailTipOf(hz), tX = jailTipOf(hx);
    if (tZ.indexOf('道心 −' + csZ.daoxinCost) > -1) ok('正道：关押 tip 写明道心 −' + csZ.daoxinCost);
    else bad('正道：关押 tip 未写道心 −' + csZ.daoxinCost + '（取到「' + tZ.slice(0, 60) + '」）');
    if (tZ.indexOf('血煞') === -1) ok('正道：关押 tip 不提血煞');
    else bad('正道：关押 tip 串进了血煞');
    if (tX.indexOf('血煞 −' + csX.xueshaCost) > -1) ok('魔道：关押 tip 写明血煞 −' + csX.xueshaCost);
    else bad('魔道：关押 tip 未写血煞 −' + csX.xueshaCost + '（取到「' + tX.slice(0, 60) + '」）');
    if (tX.indexOf('道心') === -1) ok('魔道：关押 tip 不提道心');
    else bad('魔道：关押 tip 串进了道心');
    // 传魔功的同门罪孽（C 方案）要写进脚注，玩家才知道同门为何也涨罪孽
    if (hx.indexOf('同门罪孽 +' + SIN.transmitXieAdd) > -1) ok('魔道：传魔功脚注写明同门罪孽 +' + SIN.transmitXieAdd);
    else bad('魔道：传魔功脚注未写同门罪孽');
    const hzT = (hz.match(/data-d-transmit="[^"]*"[^>]*title="([^"]*)"/) || [])[1] || '';
    if (hzT.indexOf('同门罪孽') === -1) ok('正道：传道 tip 不提同门罪孽（正魔显式分流）');
    else bad('正道：传道 tip 不该提同门罪孽');
  }
  // 资源不足：按钮禁用并给出原因
  {
    const d = mk({ sin: 45 });
    const html = runPanel('关押缺钱', 'zheng', [d], 100);
    if (html.indexOf('关押：灵石不足') > -1) ok('灵石不足：关押禁用原因写明缺口');
    else bad('灵石不足：关押禁用原因缺失');
  }
}

/* 13) 关押确认卡：真点一次按钮，确认卡要按三档分别说话，且代价不串路 */
console.log('\n== 关押确认卡：点开一次看文案 ==');
{
  const CS = LS.disciples.costSpec().jail;
  const SIN = LS.disciples.sinSpec();
  // 面板按钮上挂了 click → showJailConfirm；这里从渲染出的 HTML 里找出那颗按钮并 fire
  const openConfirm = (label, route, d, resources) => {
    runPanel(label, route, [d], resources);
    const card = modalRoot.children[0] && modalRoot.children[0].children[0];
    if (!card) return '';
    const btns = card.querySelectorAll('[data-d-jail]');
    if (!btns.length) return '';
    btns[0].fire('click');
    const modal = modalRoot.children[modalRoot.children.length - 1];
    const inner = modal && modal.children[0];
    return (inner && inner.innerHTML) || '';
  };
  const plain = h => String(h).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

  // 冤狱档：必须把「怀疑暴涨」和背刺线/离门线一起摊开，玩家点了才不会措手不及
  {
    const d = mk({ sin: SIN.jailMin - 1, suspicion: 30 });
    const h = openConfirm('冤狱', 'zheng', d, 999999);
    const t = plain(h);
    if (!t) { bad('冤狱：确认卡未打开'); }
    else {
      if (t.indexOf('冤狱') > -1) ok('冤狱：确认卡点明这是冤狱');
      else bad('冤狱：确认卡未点明冤狱');
      if (t.indexOf('怀疑 +' + CS.suspicionLow) > -1) ok('冤狱：写明怀疑 +' + CS.suspicionLow);
      else bad('冤狱：未写明怀疑 +' + CS.suspicionLow + '（取到「' + t.slice(0, 120) + '」）');
      const B = LS.disciples.costSpec().betray;
      if (t.indexOf('背刺线 ' + B.warn) > -1 && t.indexOf('离门线 ' + B.leave) > -1) {
        ok('冤狱：背刺线 ' + B.warn + ' 与离门线 ' + B.leave + ' 一并给出');
      } else bad('冤狱：未给出背刺/离门线（点了才知道被反噬就太迟了）');
      if (t.indexOf('刑满自新') > -1) ok('冤狱：仍写明改造够了可自新（冤狱不等于死路）');
      else bad('冤狱：未提自新');
    }
  }
  // 据实档
  {
    const d = mk({ sin: 45 });
    const t = plain(openConfirm('据实', 'zheng', d, 999999));
    if (t.indexOf('押得') > -1 || t.indexOf('据实') > -1) ok('据实：确认卡认可这一押');
    else bad('据实：确认卡未认可这一押（取到「' + t.slice(0, 120) + '」）');
    if (t.indexOf('怀疑 +' + CS.suspicionMid) > -1) ok('据实：写明怀疑 +' + CS.suspicionMid);
    else bad('据实：未写明怀疑 +' + CS.suspicionMid);
    if (t.indexOf('背刺线') === -1) ok('据实：不必甩背刺线出来吓人（只有冤狱才需要）');
    else bad('据实：不该搬出背刺线');
  }
  // 重囚档
  {
    const d = mk({ sin: SIN.highThreshold + 5 });
    const t = plain(openConfirm('重囚', 'zheng', d, 999999));
    if (t.indexOf('罪证确凿') > -1) ok('重囚：点明罪证确凿');
    else bad('重囚：未点明罪证确凿（取到「' + t.slice(0, 120) + '」）');
    if (t.indexOf('怀疑 +' + CS.suspicionHigh) > -1) ok('重囚：写明怀疑 +' + CS.suspicionHigh + '（即无罚）');
    else bad('重囚：未写明怀疑 +' + CS.suspicionHigh);
  }
  // 正魔代价分流：确认卡上两路不能互串。costSpec 随道路变，数字按当时那路现取。
  {
    const hz = plain(openConfirm('正道代价', 'zheng', mk({ sin: 45 }), 999999));
    const csZ = LS.disciples.costSpec().jail;
    const hx = plain(openConfirm('魔道代价', 'xie', mk({ sin: 45 }), 999999));
    const csX = LS.disciples.costSpec().jail;
    if (hz.indexOf('道心 −' + csZ.daoxinCost) > -1) ok('正道确认卡：开销行有道心 −' + csZ.daoxinCost);
    else bad('正道确认卡：缺道心 −' + csZ.daoxinCost + '（取到「' + hz.slice(0, 160) + '」）');
    if (hz.indexOf('血煞') === -1) ok('正道确认卡：整卡不提血煞');
    else bad('正道确认卡：串进了血煞');
    if (hx.indexOf('血煞 −' + csX.xueshaCost) > -1) ok('魔道确认卡：开销行有血煞 −' + csX.xueshaCost);
    else bad('魔道确认卡：缺血煞 −' + csX.xueshaCost + '（取到「' + hx.slice(0, 160) + '」）');
    if (hx.indexOf('道心') === -1) ok('魔道确认卡：整卡不提道心');
    else bad('魔道确认卡：串进了道心');
    if (hz.indexOf('同门不受影响') > -1) ok('确认卡：写明关押不影响同门（同门反应归逐出与处死）');
    else bad('确认卡：未写明不影响同门');
  }
  // 取消按钮不该真的把人关进去
  {
    const d = mk({ sin: 45 });
    const before = { sin: d.sin, jailed: d.jailed_until_day };
    runPanel('取消', 'zheng', [d], 999999);
    const card = modalRoot.children[0] && modalRoot.children[0].children[0];
    const btns = card.querySelectorAll('[data-d-jail]');
    btns[0].fire('click');
    const modal = modalRoot.children[modalRoot.children.length - 1];
    const inner = modal && modal.children[0];
    if (inner) {
      const cancel = inner.querySelector('#jail-cancel');
      if (cancel) cancel.fire('click');
    }
    if (d.sin === before.sin && !d.jailed_until_day) ok('关押确认卡点「取消」不产生任何效果');
    else bad('点「取消」却改动了弟子：罪孽 ' + before.sin + ' → ' + d.sin);
  }
}

/* 14) 刑期停修的界面兑现（2026-09-26）：此前「停战停职停修」只兑现代理了停战，
       投喂/试艺/举荐/传功在狱中照样可点，而它们连 disabled 都没带——移动端
       只能靠 data-dsp-reason 的浮层读原因，这几个入口压根没给。 */
console.log('\n== 刑期停修：投喂/试艺/举荐/传功/岗位 在狱中的禁用与原因 ==');
{
  const CS = LS.disciples.costSpec().jail;
  const SIN = LS.disciples.sinSpec();
  const jailed = mk({ sin: 45, jailed_until_day: 100 + CS.days, jail_count: 1, reform: 1 });
  const free = mk({ sin: 45 });
  const plain = h => String(h).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

  // 同门同状态下这些按钮不该被禁用（守卫不能误伤）。
  // 必须先跑 free 的面板把它注册进 LS.S —— runPanel 会整体替换 state.disciples。
  runPanel('未禁闭', 'zheng', [free], 999999);
  for (const act of ['feed', 'exam', 'refer', 'transmit']) {
    if (!LS.disciples.blockReason(free.id, act)) ok('非禁闭者的 ' + act + ' 不被误禁');
    else bad('非禁闭者的 ' + act + ' 被误禁：' + LS.disciples.blockReason(free.id, act));
  }
  const html = runPanel('刑期停修', 'zheng', [jailed], 999999);

  // 引擎与界面必须给出同一套原因（都读 blockReason）
  for (const [label, act, keyword] of [['投喂', 'feed', '停修'], ['试艺', 'exam', '停修'], ['举荐', 'refer', '禁闭'], ['传道', 'transmit', '禁闭']]) {
    const reason = LS.disciples.blockReason(jailed.id, act);
    if (reason) ok('禁闭中 ' + label + ' 有禁用原因：「' + reason + '」');
    else bad('禁闭中 ' + label + ' 没有禁用原因（引擎漏了守卫）');
    if (reason && reason.indexOf(keyword) > -1) ok('禁闭中 ' + label + ' 的原因点明了「' + keyword + '」');
    else bad('禁闭中 ' + label + ' 的原因没点明「' + keyword + '」：「' + reason + '」');
  }
  // 界面：投喂与传道按钮要带 disabled + data-dsp-reason
  const btnOf = (h, attr) => (h.match(new RegExp('data-d-' + attr + '="[^"]*"[^>]*')) || [])[0] || '';
  const feedTag = btnOf(html, 'feed');
  if (/disabled/.test(feedTag) && /data-dsp-reason/.test(feedTag)) ok('禁闭中投喂按钮带 disabled 与 data-dsp-reason（移动端浮层可读）');
  else bad('禁闭中投喂按钮没带 disabled/reason：' + feedTag);
  const txTag = btnOf(html, 'transmit');
  if (/disabled/.test(txTag) && /data-dsp-reason/.test(txTag)) ok('禁闭中传道按钮带 disabled 与 data-dsp-reason');
  else bad('禁闭中传道按钮没带 disabled/reason：' + txTag);
  // 岗位下拉与出战勾选在狱中一并禁用
  const roleTag = (html.match(/<select data-d-role="[^"]*"[^>]*>/) || [])[0] || '';
  if (/disabled/.test(roleTag)) ok('禁闭中岗位下拉已禁用');
  else bad('禁闭中岗位下拉未禁用：' + roleTag);
  const atkTag = (html.match(/<input type="checkbox" data-d-battle="[^"]*"[^>]*>/) || [])[0] || '';
  if (/disabled/.test(atkTag)) ok('禁闭中出战勾选已禁用');
  else bad('禁闭中出战勾选未禁用：' + atkTag);
  // 下方禁用原因汇总行要覆盖新加的入口，否则移动端无从得知「这个人正在禁闭」
  const note = (html.match(/disciple-block-reason">([\s\S]*?)<\/div>/) || [])[1] || '';
  for (const kw of ['投喂：', '试艺：', '举荐：', '传道：']) {
    if (note.indexOf(kw) > -1) ok('禁用原因汇总行含「' + kw.replace('：', '') + '」');
    else bad('禁用原因汇总行缺「' + kw.replace('：', '') + '」：' + plain(note).slice(0, 120));
  }
  // 徽标要带改造进度，且门槛是 reform_need
  if (html.indexOf('改造 1/' + CS.reformNeed) > -1) ok('禁闭徽标带改造进度 1/' + CS.reformNeed);
  else bad('禁闭徽标缺改造进度');
  if (CS.reformNeed >= 2) ok('自新门槛为 ' + CS.reformNeed + ' 次（1 次即自新会让「改造」失去意义）');
  else bad('自新门槛仅 ' + CS.reformNeed + ' 次');
  if (CS.days >= 180) ok('刑期 ' + CS.days + ' 日（折合现实 ' + CS.days + ' 秒），够攒满 ' + CS.reformNeed + ' 次改造');
  else bad('刑期仅 ' + CS.days + ' 日，攒 ' + CS.reformNeed + ' 次改造做不完');

  /* 罪孽显示必须是整数：浮点会让标题栏显示「罪孽 0.0022500000000000003」，
     而同卡罪孽条取整成「罪孽 0」；59.6 时条里写 60 配「可关押」而脚注写 59.6 尚浅。 */
  const edge = mk({ sin: 59.6, suspicion: 0 });
  const he = runPanel('罪孽边界', 'zheng', [edge], 999999);
  const t = plain(he);
  if (!/罪孽 59\.6/.test(t)) ok('罪孽显示已取整（未出现 59.6 这类浮点）');
  else bad('罪孽显示仍是浮点：' + t.slice(0, 80));
  if (he.indexOf('罪孽 60') > -1) ok('59.6 显示为 60');
  else bad('59.6 未显示为 60');
  // 显示取整后必须与档位判定同侧：60 就该是深重档
  const real = LS.disciples.addSin(edge.id, 0.4, '探针');
  void real;
  if (LS.disciples.sinOf(edge) === 60 && LS.disciples.sinIsHeavy(edge)) {
    ok('罪孽记整后为 60，且判定为深重——显示与档位同侧');
  } else bad('罪孽记整后与档位判定不同侧：sin=' + LS.disciples.sinOf(edge) + ' heavy=' + LS.disciples.sinIsHeavy(edge));
  const hs = runPanel('罪孽60', 'zheng', [edge], 999999);
  if (hs.indexOf('深重线以上') > -1) ok('罪孽 60 的档位文案是「深重线以上」，与条上数字一致');
  else bad('罪孽 60 的档位文案与数字不一致');
  void SIN;
}

console.log('\n================ ================');
if (problems.length) {
  console.log('FAIL（' + problems.length + ' 项）:');
  for (const p of problems) console.log('  ✗ ' + p);
  process.exit(1);
} else {
  console.log('PASS：传承面板代价脚注 / 禁用原因 / 经历卷轴 / 怀疑风险仪表渲染正常（正魔两路）');
  process.exit(0);
}
