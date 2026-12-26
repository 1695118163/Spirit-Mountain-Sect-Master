#!/usr/bin/env node
'use strict';
// 每个页面在独立 VM 内运行。仅共享内存存档，手工驱动特效与定时器以覆盖后台延迟和重复回调。
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const scripts = ['util', 'state', 'economy', 'save', 'quest', 'disciples', 'trial', 'battle'].map(name =>
  new vm.Script(read('js/' + name + '.js'), { filename: name + '.js' }));
const bal = JSON.parse(read('data/balance.json'));
for (const name of ['cultivation', 'disciples', 'levels', 'story', 'pills']) bal[name] = JSON.parse(read('data/' + name + '.json'));

function page(route, store = new Map()) {
  const fx = [], timers = [], results = [];
  const ctx = vm.createContext({
    localStorage: {
      getItem: key => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: key => store.delete(key)
    },
    setTimeout(fn, ms) { const timer = { fn, ms }; timers.push(timer); return timer; },
    clearTimeout(timer) { if (timer) timer.cancelled = true; }
  });
  vm.runInContext('Math.random = () => 0.5', ctx);
  for (const script of scripts) script.runInContext(ctx);
  const g = ctx.LS, b = g.battle;
  g.BAL = bal;
  g.economy.computePerSecond = () => 0;
  g.ui = {
    showBattleArena(info, start) { this.start = start; }, showBattleScreen() {},
    updateBattleHP() {}, updateBattleShields() {}, updateBattleQi() {}, showBattleIntent() {},
    renderBattleHands(cards) { this.cards = cards; }, battleLog() {}, battleAppend() {}, toast() {},
    showBattleResult(win) { results.push(win); }, lockBattleControls() { this.locked = true; }
  };
  g.battleFx = { intent() {}, float() {}, play(side, card, events, done) { fx.push(done); } };
  const loaded = g.save.load();
  assert.ok(!loaded.locked, '应可读取合法战斗存档');
  const s = g.S = loaded.state || g.state.NEW_STATE();
  if (loaded.fresh) {
    s.path = route;
    s.realm.index = s.mo_realm.index = s.mo_realm_index = 7;
    s.resources.lingshi = 1000;
    s.seen_hints.battle_guide = 1;
    s.cards_owned = ['zhuifengjian'];
    s.mo_cards_owned = ['mo_zhuifengjian'];
    s.deck = route === 'xie' ? s.mo_cards_owned.slice() : s.cards_owned.slice();
  } else b.resumeBattle();
  return {
    g, b, s, fx, results,
    reload: () => page(route, store),
    start() { b.challengeSenior('hard'); g.ui.start(); return b.active; },
    run(ms) {
      const timer = timers.find(t => !t.cancelled && t.ms === ms);
      assert.ok(timer, '缺少待执行计时器 ' + ms);
      timer.cancelled = true;
      timer.fn();
    }
  };
}

for (const route of ['zheng', 'xie']) {
  test(route + ' · 刷新后出牌与连续游玩的冷却一致', () => {
    for (const refresh of [false, true]) {
      let p = page(route);
      const deck = p.start().my.hand.map(c => c.id).join(',');
      if (refresh) p = p.reload();
      const a = p.b.active;
      assert.equal(a.my.hand.map(c => c.id).join(','), deck);
      assert.equal(a.my.hand[0].cd, 1);
      a.op.intent = { rest: true };
      p.b.playCard(0);
      p.fx.shift()();
      p.fx.shift()();
      p.run(260);
      assert.equal(a.round, 2);
      assert.equal(a.my.hand[0]._cdLeft, 1);
      assert.ok(p.g.ui.cards[0].disabled);
      p.b.playCard(0);
      assert.equal(a.my.qi, 5);
    }
  });

  for (const win of [true, false]) {
    for (const forced of [true, false]) {
      test(route + (forced ? ' · 寻仇' : ' · 埋伏') + (win ? '胜' : '负') + ' · 演出时刷新仅结算一次', () => {
        const p = page(route);
        const spec = p.g.trial.buildMob(7), info = { spec, name: '山外来客', forced, cpScale: 1.45 };
        p.s.ambush = { pending: forced ? null : info };
        p.s.forced_revenge_battle = forced ? info : null;
        p.b.startAmbushFight(spec, { name: info.name, forced, cpScale: info.cpScale });
        p.g.ui.start();
        const a = p.b.active;
        if (win) {
          a.op.hp = 1;
          p.b.playCard(0);
        } else {
          a.my.hp = 1;
          a.op.intent = a.my.hand[0];
          a.op.qi = a.my.qiMax;
          p.b.endTurn();
        }
        assert.equal(win ? a.op.hp : a.my.hp, 0);
        const reloaded = p.reload();
        for (const current of [reloaded, reloaded.reload()]) {
          const { s, b } = current;
          assert.equal(b.active, null);
          assert.equal(s.record.win, Number(win));
          assert.equal(s.record.lose, Number(!win));
          assert.equal(s.xinmo, win ? 5 : 0);
          assert.equal(s.resources.lingshi, win ? 1050 : 800);
          assert.equal(s.ambush.pending, null);
          assert.equal(s.forced_revenge_battle, null);
          assert.equal(s.battle_snapshot, null);
        }
      });
    }
    function lastMove(p) {
      p.g.trial.fight(0, 1);
      p.g.ui.start();
      const a = p.b.active;
      if (win) {
        a.op.hp = 1;
        p.b.playCard(0);
      } else {
        a.my.hp = 1;
        a.op.intent = a.my.hand[0];
        a.op.qi = a.my.qiMax;
        p.b.endTurn();
      }
      assert.equal(win ? a.op.hp : a.my.hp, 0);
    }

    test(route + (win ? ' · 试炼胜' : ' · 试炼败') + '，结算后不可再逃跑或重复结算', () => {
      const p = page(route);
      lastMove(p);
      const done = p.fx.shift();
      done();
      done();
      assert.equal(p.b.flee().ok, false);
      assert.ok(p.g.ui.locked);
      p.b.endTurn();
      p.b.playCard(0);
      p.b.saveSnapshot();
      p.run(600);
      assert.deepEqual(p.results, [win]);
      assert.equal(p.b.active, null);
      assert.equal(p.s.battle_snapshot, null);
      assert.equal(p.s.record.win, Number(win));
      assert.equal(p.s.record.lose, Number(!win));
      assert.equal(p.s.resources.lingshi, win ? 1050 : 1000);
    });

    test(route + (win ? ' · 击杀' : ' · 败北') + '演出中刷新仍能完成一次结算', () => {
      const p = page(route);
      lastMove(p);
      const next = p.reload();
      assert.equal(next.s.record.win, Number(win));
      assert.equal(next.s.record.lose, Number(!win));
      assert.equal(next.s.resources.lingshi, win ? 1050 : 1000);
      assert.equal(next.b.flee().ok, false);
      const again = next.reload();
      assert.equal(again.b.active, null);
      assert.equal(again.s.record.win + again.s.record.lose, 1);
      assert.equal(again.s.resources.lingshi, next.s.resources.lingshi);
    });
  }

  test(route + ' · 试炼不发论道积分，只有同路线师兄战才能完成师兄任务', () => {
    const p = page(route);
    const done = (game, xie) => xie ? game.quest.checkXieTask({ check: ['senior', 1] })
      : game.quest.checkTask({ check: ['senior_win', 1] });
    for (let i = 0; i < 2; i++) {
      p.g.trial.fight(0, 1);
      p.g.ui.start();
      p.b.active.op.hp = 1;
      p.b.playCard(0);
      p.fx.shift()();
      p.run(600);
      assert.equal(p.s.honor, 0);
      assert.equal(done(p.g, route === 'xie'), false);
    }
    p.start().op.hp = 1;
    p.b.playCard(0);
    p.fx.shift()();
    assert.ok(p.s.honor > 0);
    const { g } = p.reload();
    assert.equal(done(g, route === 'xie'), true);
    assert.equal(done(g, route !== 'xie'), false);
  });

  test(route + ' · 旧战的换轮回调不能改动新战斗', () => {
    const p = page(route);
    p.start().op.intent = { rest: true };
    p.b.endTurn();
    p.fx.shift()();
    assert.ok(p.b.flee().ok);
    const second = p.start();
    p.run(260);
    assert.equal(second.round, 1);
  });

  test(route + ' · 旧战的战报回调不能改动新战斗', () => {
    const p = page(route);
    p.start().op.hp = 1;
    p.b.playCard(0);
    p.fx.shift()();
    p.b.abort();
    const current = p.start();
    p.run(600);
    assert.ok(p.b.active === current);
    assert.equal(p.results.length, 0);
  });

  for (const forced of [false, true]) {
    test(route + (forced ? ' · 强制寻仇' : ' · 普通埋伏') + '返回保留原敌，胜利同步清除标记', () => {
      const p = page(route);
      const spec = p.g.trial.buildMob(7), info = { spec };
      p.s.ambush = { pending: forced ? null : info };
      p.s.forced_revenge_battle = forced ? info : null;
      const pending = () => p.s.forced_revenge_battle || p.s.ambush.pending;
      let wins = 0;
      const callbacks = { onWin() {
        wins++;
        p.s.forced_revenge_battle = p.s.ambush.pending = null;
        p.g.save.save();
      } };
      p.b.startAmbushFight(spec, callbacks);
      p.b.abort();
      assert.equal(pending(), info);
      assert.equal(p.s.resources.lingshi, 1000);
      p.b.startAmbushFight(spec, callbacks);
      p.g.ui.start();
      p.b.active.op.hp = 1;
      p.b.playCard(0);
      p.fx.shift()();
      assert.equal(wins, 1);
      assert.equal(pending(), null);
      assert.equal(p.b.active, null);
      assert.equal(p.reload().s.record.win, 1);
    });
  }
}

test('魔道 · 弟子术致命时，迟到的第二次特效通知不重复发奖', () => {
  const p = page('xie');
  const d = p.g.disciples.makeCandidate({ path: 'xie' });
  p.s.disciples = [Object.assign(d, {
    status: 'active', battle_selected: true, battle_skill_id: 'duan_ming',
    skills: [{ id: 'duan_ming', revealed: true }], traits: []
  })];
  p.start().op.hp = 1;
  assert.ok(p.b.useDiscipleSkill(0, 'duan_ming').ok);
  const done = p.fx.shift();
  done();
  done();
  assert.equal(p.s.record.win, 1);
  assert.ok(!p.b.flee().ok);
});
