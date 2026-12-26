#!/usr/bin/env node
'use strict';
// 只用进程内存档与可控时钟。真实调用抽卡、离线生产、存读档、转生，不请求外部服务。
const assert = require('node:assert/strict');
const storage = new Map(), jobs = new Map();
let now = 1800000000000, seq = 0;
Date.now = () => now;
Math.random = () => 0.34;
global.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key)
};
global.document = { visibilityState: 'visible', addEventListener() {} };
global.setInterval = () => ++seq; // 主循环由用例手动推进，模拟浏览器挂起。
global.clearInterval = () => {};
global.setTimeout = (fn, ms) => {
  jobs.set(++seq, { at: now + ms, fn });
  return seq;
};
global.clearTimeout = id => jobs.delete(id);
function advance(ms) {
  const end = now + ms;
  while (jobs.size) {
    const [id, task] = [...jobs].sort((a, b) => a[1].at - b[1].at)[0];
    if (task.at > end) break;
    jobs.delete(id);
    now = Math.max(now, task.at);
    task.fn();
  }
  now = end;
}

for (const mod of ['util', 'state', 'economy', 'realm', 'path', 'save', 'events', 'tick']) {
  require('../js/' + mod + '.js');
}
const LS = global.LS, events = LS.events;
LS.BAL = require('../data/balance.json');
LS.BAL.offline_events = require('../data/offline_events.json');
LS.BAL.pills = require('../data/pills.json');
LS.EVT = require('../data/events.json');
LS.CHAINS = require('../data/chains.json').chains;
let occupied = false, shown = [];
LS.ui = {
  isModalOpen: () => occupied,
  showEventModal: ev => shown.push(ev.id),
  showOfflinePopup: () => shown.push('offline:settle'),
  showAmbushModal: () => shown.push('ambush')
};
function fresh(path) {
  storage.clear();
  jobs.clear();
  document.visibilityState = 'visible';
  occupied = false;
  shown = [];
  LS.save.load();
  LS.S = LS.state.NEW_STATE();
  LS.S.path = path;
  LS.S.buildings.lingtian = 1;
  LS.S.mo_buildings_level.xuechi = 1;
  LS.llm = { isHealthy: () => false };
  LS.tick.startLoop();
  return LS.S.event_state;
}
function reload() {
  const result = LS.save.load();
  assert(result.ok && !result.recovered, '应直接载入主档');
  LS.S = result.state;
  events.resumeAfterReload();
  return LS.S.event_state;
}
const card = id => ({ id, title: id, source: 'builtin', options: [{ key: 'A', text: '过问' }] });
const ids = st => [st.open, ...st.queue].filter(Boolean).map(ev => ev.id);

function queues(path) {
  let st = fresh(path);
  st.open = card('0');
  st.queue = ['1', '2', '3'].map(card);
  occupied = true;
  for (let i = 0; i < 4; i++) {
    LS.save.save();
    st = reload();
    assert.deepEqual(ids(st), ['0', '1', '2', '3']);
  }
  advance(125000);
  assert.deepEqual(shown, []);
  occupied = false;
  advance(2000);
  events.pumpQueue();
  assert.deepEqual(shown, ['0'], '轮询不得重开当前事件');
  const first = st.open;
  events.chooseOption('A', first);
  advance(800);
  events.chooseOption('A', first);
  assert.deepEqual(ids(st), ['1', '2', '3'], '上个弹窗的重复点击不得影响新弹窗');
  occupied = true;
  events.deferOpen(st.open);
  advance(500);
  occupied = false;
  advance(2000);
  assert.deepEqual(shown, ['0', '1', '1'], '碰撞只重展一次，不吞下一条');

  st = fresh(path);
  LS.S.realm.index = 2;
  LS.S.xinmo = 70;
  LS.S.forced_revenge_battle = { spec: {} };
  st.queue.push(card('waiting'));
  events.resumeAfterReload();
  events.maybeTriggerEvent(now);
  assert.deepEqual(shown, ['ambush'], '待决寻仇应先于候场事件和新剧情');
  LS.S.forced_revenge_battle = null;
  advance(2000);
  assert.deepEqual(shown, ['ambush', 'waiting']);

  st = fresh(path);
  st.open = card('current');
  st.queue = [card('old'), card('middle'), card('recent')];
  const leave = events.eventById('ds_li_men');
  leave.leave_target_id = 'disciple-1';
  events.enqueueCritical(leave, true);
  events.enqueueCritical(card('important'), true);
  const receipt = { gap: 7200, secs: 7200, eff: 0.5, gains: {} };
  events.queueOfflineReturn(receipt);
  events.queueOfflineReturn(receipt);
  const protectedIds = ids(st).filter(id => !['old', 'middle', 'recent'].includes(id));
  assert.equal(protectedIds.filter(id => id === 'offline:settle').length, 1);
  events.drawEvent();
  advance(2999);
  assert(ids(st).includes('old'));
  advance(1);
  assert(!ids(st).includes('old') && ids(st).includes('middle') && ids(st).includes('recent'));
  assert.deepEqual(ids(st).filter(id => protectedIds.includes(id)), protectedIds);
  assert.equal(st.queue.length, protectedIds.length - 1 + 3);
  assert.deepEqual(ids(reload()), ids(st));
}

function sleepRecovery(path) {
  for (const seconds of [299, 300, 7200, 36000]) {
    const st = fresh(path);
    st.open = card('current');
    document.visibilityState = 'hidden';
    LS.tick.onVisibilityChange();
    now += seconds * 1000;
    document.visibilityState = 'visible';
    LS.tick.onVisibilityChange();
    LS.tick.loopStep();
    const cap = LS.BAL.offline.cap_hours * 3600;
    assert.equal(LS.S.game_days, Math.min(seconds, cap) * LS.BAL.game_time.day_per_second);
    assert.equal(LS.S.stats.offline_claimed, seconds > 300 ? 1 : 0);
    assert.deepEqual(shown, [], '休眠恢复不能抢掉当前抉择');
    if (seconds <= 300) continue;
    const receipt = st.queue[0].payload;
    assert.equal(receipt.gap, seconds);
    assert.equal(receipt.secs, Math.min(seconds, cap));
    assert.equal(receipt.capped, seconds > cap);
    assert(receipt.gains[path === 'xie' ? 'xuesha' : 'lingqi'] > 0);
    const days = LS.S.game_days;
    const restored = reload();
    assert.deepEqual(ids(restored), ids(st));
    assert.equal(LS.tick.settleOffline(), null);
    assert.equal(LS.S.game_days, days, '刷新不得再次发放离线产出');
    events.chooseOption('A', restored.open);
    advance(800);
    assert.equal(restored.open.kind, 'settle');
    events.chooseOption('C');
    assert.equal(restored.open.kind, 'settle', '旧计时器不得替玩家关闭结算单');
  }
  fresh(path);
  document.visibilityState = 'hidden';
  now += 3600000;
  LS.tick.loopStep();
  assert.deepEqual(shown, []);
  document.visibilityState = 'visible';
  LS.tick.onVisibilityChange();
  assert.deepEqual(shown, ['offline:settle']);
  assert.equal(LS.S.stats.offline_claimed, 1);
  fresh(path);
  now -= 60000;
  LS.tick.loopStep();
  assert.equal(LS.S.game_days, 0);
  now += 1000;
  LS.tick.loopStep();
  assert.equal(LS.S.game_days, LS.BAL.game_time.day_per_second, '时钟回拨后仍应正常修行');
}

async function callbacks(path) {
  for (const [index, promised] of ['灵', '珍', '仙'].entries()) {
    fresh(path);
    LS.S.prestige.bought = Array(index + 1).fill('qianshijiyuan');
    LS.S.prestige.first_event_after_rebirth = true;
    assert.equal(events.rollRarity(), promised);
    events.drawEvent();
    const picked = reload().open.rarity;
    const ranks = LS.BAL.events.rarity.keys;
    assert.equal(LS.S.prestige.first_event_after_rebirth, ranks.indexOf(picked) < ranks.indexOf(promised),
      '前世机缘达到承诺品质后只兑现一次，库存不足顺延');
  }

  let st = fresh(path);
  events.drawEvent();
  const draft = st.pending_event;
  assert(draft);
  st = reload();
  advance(3000);
  assert.deepEqual(st.open, draft);
  assert.deepEqual(shown, [draft.id]);
  assert.equal(LS.S.stats.events_fallback, 1);

  fresh(path);
  events.drawEvent();
  LS.realm.doRebirth(true);
  advance(3000);
  assert.deepEqual(ids(LS.S.event_state), []);
  assert.equal(LS.S.stats.events_fallback, 0, '转生不继承旧预告');

  fresh(path);
  let resolve;
  LS.S.settings.llm_enabled = true; // 此用例模拟玩家明确启用后尚未完成的请求
  LS.llm = {
    isHealthy: () => true, buildHistoryPayload: () => ({}),
    requestEvent: () => new Promise(done => { resolve = done; })
  };
  events.drawEvent();
  advance(3000);
  assert.equal(typeof resolve, 'function');
  LS.S = LS.state.NEW_STATE();
  resolve(null);
  await new Promise(done => setImmediate(done));
  assert.deepEqual(ids(LS.S.event_state), []);
  assert.equal(LS.S.stats.events_fallback, 0, '旧请求不得干扰读入的新档');

  st = fresh(path);
  st.open = card('A06');
  events.chooseOption('A', st.open);
  const followUp = st.queue[0];
  assert(followUp && followUp.source === 'chain');
  st = reload();
  advance(800);
  assert.deepEqual(shown, [followUp.id], '续幕间隙刷新后只展示一次');
  LS.S.ambush = { pending: { spec: {} } };
  events.maybeAmbush(now);
  assert.deepEqual(shown, [followUp.id], '埋伏不能抢占当前事件');
  st.open = { ...card('refusal'), options: [{ key: 'C', text: '熄灯相辞', action: 'refuse_dark' }] };
  events.chooseOption('C', st.open);
  assert.equal(st.log[0].choice, '熄灯相辞');
  assert(LS.S.chronicle_lines.at(-1).includes('熄灯相辞'));
}

(async () => {
  for (const route of ['zheng', 'xie']) {
    queues(route);
    sleepRecovery(route);
    await callbacks(route);
    console.log('PASS: ' + route + ' 满队列、连续刷新、休眠结算、跨世回调、真实选项记录');
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
