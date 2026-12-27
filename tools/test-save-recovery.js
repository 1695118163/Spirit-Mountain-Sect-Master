#!/usr/bin/env node
'use strict';
// 每个 VM 模拟一个标签页，只读游戏代码和配置，存档全部放在内存中。
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const scripts = ['util', 'state', 'save', 'realm'].map(name =>
  new vm.Script(read('js/' + name + '.js'), { filename: name + '.js' }));
const balance = read('data/balance.json');
const MAIN = 'ls_ferry101_web_lingshan_save_v1', TMP = 'ls_ferry101_web_lingshan_save_tmp', BACKUP = 'ls_ferry101_web_lingshan_save_backup';

function storage(seed = {}) {
  const data = new Map(Object.entries(seed));
  return {
    data,
    getItem(key) { return data.get(key) ?? null; },
    setItem(key, value) {
      if (key === this.full) throw new Error('QuotaExceededError');
      data.set(key, String(value));
    },
    removeItem(key) { data.delete(key); }
  };
}

function tab(store = storage(), route = 'zheng', offlineOnly = false) {
  const hooks = {}, status = [];
  const page = vm.createContext({
    localStorage: store, console, setInterval() {},
    addEventListener(name, fn) { hooks[name] = fn; },
    document: { addEventListener() {} }
  });
  page.window = page;
  if (offlineOnly) { page.LS = { offlineOnly: true }; page.location = { protocol: 'file:' }; }
  for (const script of scripts) script.runInContext(page);
  const game = page.LS;
  game.BAL = JSON.parse(balance);
  game.S = game.state.NEW_STATE();
  game.S.path = route;
  game.ui = { showSaveStatus(r) { status.push(r.ok ? 'ok' : r.reason); } };
  game.save.scheduleAutoSave();
  return { game, store, page, hooks, status, save: game.save };
}

for (const pathName of ['zheng', 'xie']) {
  test(pathName + ' · 离线单文件的主档、备份、临时档、异常原文和锁均与原版分离', () => {
    const store = storage(), original = tab(store, pathName);
    original.game.S.stats.clicks = 875;
    assert.ok(original.save.save().ok);
    for (const key of [TMP, BACKUP, 'ls_ferry101_web_lingshan_save_damaged', 'ls_ferry1_file_lingshan_save_v1', 'ls_ferry1_file_lingshan_save_backup', 'ls_ferry1_file_lingshan_save_tmp', 'ls_offline_lingshan_save_v1', 'lingshan_save_v1']) store.setItem(key, '应保留');
    const old = [...store.data];
    const copy = tab(store, pathName, true);
    assert.notEqual(copy.save.KEY, MAIN);
    assert.equal(copy.save.load().fresh, true);
    assert.ok(copy.save.importFromText(original.save.exportToText()).ok);
    copy.game.S.stats.clicks++;
    assert.ok(copy.save.save().ok);
    assert.equal(tab(store, pathName, true).save.load().state.stats.clicks, 876);
    assert.ok(copy.save.resetAll().ok);
    assert.deepEqual([...store.data], old);
  });

  test(pathName + ' · 新档、旧档导入、离线版与只读页均不能自动同意外部调用', () => {
    const { game, store, save } = tab(storage(), pathName);
    assert.equal(game.S.settings.llm_enabled, false);
    game.S.settings.llm_enabled = true;
    const old = JSON.stringify(game.S);
    assert.ok(save.save().ok);
    assert.equal(tab(store, pathName).save.load().state.settings.llm_enabled, false);
    assert.equal(save.allowAI(true), true);
    assert.equal(tab(store, pathName).save.load().state.settings.llm_enabled, true);
    assert.equal(JSON.parse(save.exportToText()).settings.llm_enabled, false);
    const reader = tab(store, pathName);
    reader.save.lockWrites('other_tab');
    assert.equal(reader.save.allowAI(true), false);
    assert.equal(reader.save.load().state.settings.llm_enabled, false);
    assert.equal(tab(store, pathName, true).save.allowAI(true), false);
    assert.ok(save.importFromText(old).ok);
    assert.equal(game.S.settings.llm_enabled, false);
    assert.equal(tab(store, pathName).save.load().state.settings.llm_enabled, false);
  });
}

function attachBattle({ page, game }) {
  let start;
  const noop = () => {};
  page.setTimeout = noop;
  game.BAL.cultivation = JSON.parse(read('data/cultivation.json'));
  Object.assign(game.ui, {
    showBattleArena(info, begin) { assert.equal(typeof info.weather, 'string'); start = begin; },
    showBattleScreen: noop, updateBattleHP: noop, updateBattleShields: noop, updateBattleQi: noop,
    updateBattleRound: noop, renderBattleHands: noop, renderDiscipleSkills: noop, showBattleIntent: noop, battleLog: noop
  });
  vm.runInContext(read('js/battle.js'), page);
  return () => start();
}

for (const route of ['zheng', 'xie']) {
  const initial = tab(undefined, route).game.S;
  const raw = changes => JSON.stringify({ ...initial, ...changes });
  const current = raw({ game_days: 45 });
  const backup = raw({ game_days: 22 });
  const future = raw({ v: initial.v + 1 });

  test(route + ' 拒绝无效导入，保留当前进度和旧备份', () => {
    for (const bad of ['{', '{}', '{"v":15}', future, raw({ v: 1.5 }), raw({ resources: null }),
      raw({ resources: { lingqi: 'abc' } }), raw({ realm: [] }), raw({ disciples: [null] }),
      raw({ prestige: { bought: false } }), raw({ event_state: { queue: {} } })]) {
      const { game, save, store } = tab(storage({ [MAIN]: current, [BACKUP]: backup }));
      game.S = save.load().state;
      const before = game.S;
      assert.equal(save.importFromText(bad).ok, false);
      assert.equal(game.S, before);
      assert.equal(store.getItem(BACKUP) === backup, true, '旧备份被覆盖');
      assert.equal(store.getItem(MAIN) === current, true, '当前存档被覆盖');
    }
  });

  test(route + ' 支持旧版本迁移并保留道途和进度', () => {
    const { save } = tab();
    const old = route === 'xie'
      ? { v: 10, path: route, mo_realm: { index: 5 }, xuesha: 23 }
      : { v: 1, disciple: { recruited: true, name: '首徒' } };
    const result = save.migrate(JSON.stringify({ ...old, resources: { lingqi: 37 }, realm: { index: 2 } }));
    assert.equal(result.ok, true);
    assert.equal(result.state.v, save.SAVE_VERSION);
    assert.equal(result.state.path, route);
    assert.equal(result.state.resources.lingqi, 37);
    if (route === 'xie') assert.equal(result.state.mo_realm.index, 8);
    else assert.equal(result.state.disciples[0].jailed_until_day, 0);
  });

  test(route + ' 拒绝加载后会卡住的事件、战斗快照和数值容器', () => {
    const { save } = tab();
    const bad = [
      { realm: { index: 999 } }, { mo_realm: { index: 999 } }, { mo_realm_index: -1 },
      { collection: { A01: {} } }, { buildings: { tunafa: '一' } }, { deck: [{}] },
      { event_state: { open: {} } }, { event_state: { log: [null] } },
      { event_state: { queue: [null] } }, { event_state: { queue: [{ options: [{}] }] } },
      { event_state: { queue: [{ kind: 'settle', payload: {} }] } },
      { event_state: { queue: [{ kind: 'pick', candidates: [] }] } },
      { mainquest: { ch: -1, idx: 1 } }, { weather_state: 'rain' },
      { buffs: [{ id: 'pill', mult: '2', ts_end: Date.now() + 10000 }] },
      { disciples: [{ status: 'active', jailed_until_day: 1, events_log: {} }] },
      { battle_snapshot: { my: { hand: 'bad' }, op: {} } }
    ];
    for (const patch of bad) assert.equal(save.migrate(raw(patch)).ok, false, JSON.stringify(patch));
    const events = {
      open: { title: '奇遇', options: [{ key: 'A', text: '看看' }] },
      queue: [
        { kind: 'settle', payload: { gains: { lingqi: 5 }, gap: 65, secs: 65, eff: 0.5 } },
        { kind: 'pick', gap: 65, candidates: [{ key: 'a', title: '旧版离线奇遇' }] }
      ]
    };
    assert.equal(save.migrate(raw({ event_state: events })).ok, true);
  });

  test(route + ' 缺天气的对阵快照不能覆盖进度，已有坏档回退备份', () => {
    const bad = raw({ battle_snapshot: { mode: 'senior', round: 0, my: { hp: 10, hand: [] }, op: { hp: 12, hand: [] } } });
    const { save, game, store } = tab(storage({ [MAIN]: current, [BACKUP]: backup }));
    game.S = save.load().state;
    const before = game.S;
    assert.equal(save.importFromText(bad, { reload: true }).ok, false);
    assert.equal(game.S, before);
    assert.equal(store.getItem(MAIN), current);
    assert.equal(store.getItem(BACKUP), backup);
    const damaged = tab(storage({ [MAIN]: bad, [BACKUP]: backup }));
    attachBattle(damaged);
    const result = damaged.save.load();
    assert.equal(result.recovered, 'backup');
    damaged.game.S = result.state;
    assert.equal(damaged.game.battle.resumeBattle(), false);
    assert.equal(damaged.save.getBackup('main').raw, bad);
  });

  test(route + ' 真实对阵页空手与首回合快照均能恢复，损坏的关键字段除外', () => {
    const t = tab(undefined, route);
    attachBattle(t);
    t.game.battle.challengeSenior('easy');
    assert.equal(t.game.S.battle_snapshot.my.hand.length, 0);
    const arena = tab(t.store);
    const begin = attachBattle(arena);
    arena.game.S = arena.save.load().state;
    assert.equal(arena.game.battle.resumeBattle(), true);
    assert.equal(arena.game.battle.active.round, 0);
    begin();
    const fight = tab(t.store);
    attachBattle(fight);
    fight.game.S = fight.save.load().state;
    assert.equal(fight.game.battle.resumeBattle(), true);
    assert.equal(fight.game.battle.active.round, 1);
    assert.equal(fight.game.S.path, route);
    const snap = fight.game.S.battle_snapshot;
    for (const fields of [
      { weather: undefined }, { weather: null }, { op: { ...snap.op, intent: 'bad' } }, { phase: 'op' },
      { disciples: [{ skills: {} }] }, { my: { ...snap.my, handPool: {} } },
      { my: { ...snap.my, qiMax: 1000000000 } }, { pending_result: { win: 'yes' } }
    ]) {
      assert.equal(fight.save.migrate(raw({ battle_snapshot: { ...snap, ...fields } })).ok, false);
    }
  });

  test(route + ' 需刷新的导入不允许旧页面重写离线时间和事件', () => {
    const { save, game, store, hooks } = tab(storage({ [MAIN]: current }));
    game.S = save.load().state;
    const imported = raw({ lastSeen: 100, last_seen_max: 100, game_days: 71 });
    assert.equal(save.importFromText(imported, { reload: true }).ok, true);
    game.S.game_days = 99;
    hooks.beforeunload();
    hooks.pagehide();
    const loaded = tab(store).save.load().state;
    assert.equal(loaded.lastSeen, 100);
    assert.equal(loaded.game_days, 71);
    assert.equal(loaded.path, route);
    assert.equal(JSON.parse(save.getBackup().raw).game_days, 45);
  });

  test(route + ' 先主档，再临时档，再备份，恢复前不改原始数据', () => {
    for (const main of ['{', null]) {
      for (const tmp of [current, 'bad']) {
        const store = storage({ [TMP]: tmp, [BACKUP]: backup });
        if (main !== null) store.setItem(MAIN, main);
        const { save, game, status } = tab(store);
        const before = new Map(store.data);
        const r = save.load();
        assert.equal(r.ok, true);
        assert.equal(r.recovered, tmp === current ? 'tmp' : 'backup');
        assert.equal(r.state.game_days, tmp === current ? 45 : 22);
        assert.equal(r.state.path, route);
        assert.deepEqual(store.data, before);
        game.S = r.state;
        assert.equal(save.save().ok, true);
        assert.deepEqual(status, ['ok'], '恢复后第一次成功落盘应清除提示');
        assert.equal(JSON.parse(store.getItem(MAIN)).game_days, r.state.game_days);
        if (main !== null) assert.equal(save.getBackup('damaged').raw, main);
        if (tmp !== current) assert.equal(save.getBackup('tmp').raw, tmp);
        assert.equal(save.getBackup().raw, backup);
      }
    }
    const { save } = tab(storage({ [MAIN]: current, [TMP]: backup }));
    assert.equal(save.load().state.game_days, 45);
  });

  test(route + ' 未来版本及无可恢复备份时锁写，原文仍可导出', () => {
    for (const main of [future, 'bad']) {
      const store = storage({ [MAIN]: main, [BACKUP]: main === future ? backup : 'old' });
      const { save, hooks } = tab(store);
      const before = new Map(store.data);
      assert.equal(save.load().locked, true);
      assert.equal(save.getBackup('main').raw, main);
      assert.equal(save.save().ok, false);
      assert.equal(save.importFromText(current).ok, false);
      hooks.pagehide();
      assert.deepEqual(store.data, before);
    }
  });

  test(route + ' 备份与主档写入失败都不得提交导入，成功可恢复原进度', () => {
    const { game, save, store } = tab(storage({ [MAIN]: current, [BACKUP]: backup }));
    game.S = save.load().state;
    game.S.game_days++;
    const before = game.S;
    for (const key of [BACKUP, MAIN]) {
      store.full = key;
      assert.equal(save.importFromText(backup).ok, false);
      assert.equal(game.S, before);
      assert.equal(store.getItem(MAIN), current);
      assert.equal(store.getItem(BACKUP), backup);
      assert.equal(store.getItem(TMP), null);
    }
    store.full = null;
    assert.equal(save.importFromText(backup).ok, true);
    assert.equal(game.S.game_days, 22);
    assert.equal(save.importFromText(save.getBackup().raw).ok, true);
    assert.equal(game.S.game_days, 46);
    assert.equal(game.S.path, route);
  });

  test(route + ' 旧页面卸载不得覆盖另一页面的存档、导入或重置', () => {
    for (const operation of ['save', 'import', 'reset']) {
      const store = storage({ [MAIN]: current });
      const a = tab(store), b = tab(store);
      for (const t of [a, b]) t.game.S = t.save.load().state;
      a.game.S.game_days++;
      if (operation === 'save') a.save.save();
      if (operation === 'import') a.save.importFromText(backup);
      if (operation === 'reset') a.save.resetAll();
      const after = new Map(store.data);
      b.hooks.pagehide();
      assert.equal(b.save.save().reason, 'conflict');
      assert.equal(b.save.importFromText(current).reason, 'conflict');
      assert.equal(b.save.resetAll().reason, 'conflict');
      assert.deepEqual(store.data, after);
      assert.deepEqual(b.status, ['conflict']);
    }
  });

  test(route + ' 转生备份保存当下进度，禁止访问存储时无需读取原档', () => {
    const { save, game, page } = tab(storage({ [MAIN]: current }));
    game.S = save.load().state;
    game.S.game_days++;
    game.realm.doRebirth(true);
    assert.equal(JSON.parse(save.getBackup().raw).game_days, 46);
    Object.defineProperty(page, 'localStorage', { get() { throw new Error('SecurityError'); } });
    assert.doesNotThrow(() => game.realm.doRebirth(true));
  });

  test(route + ' 仅备份写失败时，主动转生及传承保留本世，死亡仍按原规则结算', () => {
    const { game, save, store, page } = tab(storage({ [MAIN]: current, [BACKUP]: backup }));
    const s = game.S = save.load().state;
    s.resources.lingqi = 128;
    s.realm.index = game.BAL.prestige.unlock_realm_index;
    s.mo_realm.index = game.BAL.mo_realms.length - 1;
    assert.equal(save.save().ok, true);
    const before = save.exportToText();
    const data = new Map(store.data);
    store.full = BACKUP;
    assert.equal(game.realm.doRebirth(true), false);
    assert.equal(game.realm.doRebirth(), false);
    assert.equal(game.realm.doRebirth(true, { inheritance: { ending: 'keep' } }), false);
    assert.equal(game.S, s);
    assert.equal(save.exportToText(), before);
    assert.deepEqual(store.data, data);
    // 模拟帝劫全败，走真实的死亡判定与强制转生链。
    s.realm.index = 9;
    s.resources.xiufu = game.BAL.realms[10].need_xp;
    vm.runInContext(read('js/economy.js'), page);
    vm.runInContext('Math.random = () => 0.999', page);
    assert.equal(game.realm.doBreakthrough(), false);
    assert.equal(game.S.prestige.count, 1);
    assert.equal(game.S.resources.lingqi, 0);
    assert.equal(store.getItem(BACKUP), backup);
  });

  test(route + ' 外部只读锁在读档前后均有效，阻止自动保存、导入、备份和重置', () => {
    const { game, save, store, hooks, status } = tab(storage({ [MAIN]: current, [BACKUP]: backup }));
    const before = new Map(store.data);
    save.lockWrites();
    game.S = save.load().state;
    assert.equal(game.S.game_days, 45);
    assert.equal(save.getBackup().raw, backup);
    hooks.pagehide();
    assert.equal(save.save().reason, 'conflict');
    assert.equal(save.importFromText(backup).reason, 'conflict');
    assert.equal(save.backupRaw(current).reason, 'conflict');
    assert.equal(save.resetAll().reason, 'conflict');
    assert.deepEqual(store.data, before);
    assert.deepEqual(status, ['conflict']);
  });
}

test('隐私模式与存储禁用只启用临时进度', () => {
  for (const mode of ['getter', 'read', 'none']) {
    const { page, save } = tab();
    const denied = () => { throw new Error('SecurityError'); };
    if (mode === 'getter') Object.defineProperty(page, 'localStorage', { get: denied });
    if (mode === 'read') page.localStorage.getItem = denied;
    if (mode === 'none') page.localStorage = null;
    assert.equal(save.load().reason, 'storage');
    assert.equal(save.save().ok, false);
    assert.equal(save.importFromText(save.exportToText()).ok, false);
    assert.equal(save.getBackup().ok, false);
  }
});

test('空间不足提示一次，恢复可写时撤销提示，重置后不再写回', () => {
  const { save, game, store, status, hooks } = tab();
  const last = game.S.lastSeen = 100;
  store.full = MAIN;
  assert.equal(save.save().ok, false);
  assert.equal(game.S.lastSeen, last);
  hooks.pagehide();
  assert.equal(store.getItem(MAIN), null);
  assert.deepEqual(status, ['storage']);
  store.full = null;
  assert.equal(save.save().ok, true);
  assert.deepEqual(status, ['storage', 'ok']);
  assert.equal(save.resetAll().ok, true);
  hooks.pagehide();
  assert.equal(store.data.size, 0);
});
