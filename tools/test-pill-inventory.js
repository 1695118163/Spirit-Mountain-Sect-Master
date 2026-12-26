#!/usr/bin/env node
'use strict';
// 仅使用合成进度和内存存档，走实际迁移、坊市、建筑、弟子及主线接口。
const assert = require('node:assert/strict');
const { test } = require('node:test');
const store = new Map();
globalThis.localStorage = {
  getItem: key => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: key => store.delete(key)
};
for (const name of ['util', 'state', 'save', 'path', 'economy', 'market', 'disciples', 'quest', 'trial']) require('../js/' + name);
const g = globalThis.LS, eco = g.economy;
g.BAL = require('../data/balance.json');
for (const name of ['story', 'pills', 'disciples', 'cultivation']) g.BAL[name] = require('../data/' + name + '.json');

function fresh(route = 'zheng', realm = 4) {
  const s = g.S = g.state.NEW_STATE();
  s.path = route;
  s.realm.index = s.mo_realm.index = s.mo_realm_index = realm;
  return s;
}

function reload(state = g.S) {
  const r = g.save.migrate(JSON.stringify(state));
  assert.ok(r.ok, r.reason);
  return g.S = r.state;
}

function legacy() {
  const s = fresh('zheng', 6);
  s.v = 5;
  s.resources.danyao = 5;
  delete s.pill_stock;
  return reload();
}

test('v5 丹药只能整批出售一次，卖完读档不再补回', () => {
  const s = legacy();
  assert.equal(eco.pillTotal(), 5);
  assert.ok(g.market.sellPill('lingli', '灵').ok);
  assert.equal(s.resources.lingshi, 40);
  assert.equal(eco.pillTotal(), 0);
  assert.equal(reload().resources.danyao, 0);
  assert.equal(eco.pillTotal(), 0);
  assert.ok(!g.market.sellPill('lingli', '灵').ok);
});

test('诛仙剑阵扣除 5 颗后不能继续用同一批丹', () => {
  const s = legacy();
  s.resources.lingshi = 50000000;
  assert.ok(eco.buyBuilding('zhuxianjianzhen'));
  assert.equal(s.buildings.zhuxianjianzhen, 1);
  assert.equal(eco.pillTotal(), 0);
  assert.ok(!eco.canAfford({ danyao: 5 }));
  assert.equal(eco.consumePillStock(5), 0);
});

test('已升级档以分品库存为准，缺失整个库存时才补旧计数', () => {
  for (const stock of [undefined, {}, { 'qingxin_珍': 1 }]) {
    const s = fresh();
    s.resources.danyao = 5;
    s.pill_stock = stock;
    reload();
    assert.equal(eco.pillTotal(), stock === undefined ? 5 : (stock['qingxin_珍'] || 0));
    eco.consumePillStock(5);
    reload();
    assert.equal(eco.pillTotal(), 0);
    assert.equal(g.S.resources.danyao, 0);
  }
});

test('奇遇的扣丹与满仓奖励反映实际入出库数量', () => {
  fresh();
  eco.grantPill('lingli', '灵', 2);
  const effect = amount => g.state.applyEffect({ type: amount > 0 ? 'A' : 'B', res: 'danyao', amount });
  assert.equal(effect(-5).delta, -2);
  assert.equal(eco.pillTotal(), 0);
  assert.equal(effect(-1).delta, 0);
  assert.equal(effect(110).delta, 99);
  assert.equal(eco.pillTotal(), 99);
});

for (const route of ['zheng', 'xie']) {
  // 分别覆盖仅单种满、仅总仓满、两者均满和最后一个空位。
  for (const [count, total] of [[99, 99], [98, 999], [99, 999], [98, 998]]) {
    test(route + ' · 试炼首通库存 ' + count + '/99、' + total + '/999', () => {
      const s = fresh(route);
      eco.grantPill('qingxin', '灵', count);
      for (const cat of g.BAL.pills.pills) {
        if (cat.id !== 'qingxin') eco.grantPill(cat.id, '灵', total - eco.pillTotal());
      }
      assert.equal(eco.pillTotal(), total);
      const ctx = { chRealm: 0, idx: 1 };
      const random = Math.random;
      let result;
      try {
        Math.random = () => 0.51;
        result = g.trial.settle(ctx);
      } finally {
        Math.random = random;
      }
      const got = count < 99 && total < 999 ? 1 : 0;
      assert.ok(result.first && result.lingshi > 0);
      assert.equal(s.resources.lingshi, result.lingshi);
      assert.equal(s.pill_stock['qingxin_灵'], count + got);
      assert.equal(eco.pillTotal(), total + got);
      assert.equal(s.stats.pills_total, total + got);
      assert.match(result.lines.join(' '), got ? /灵品清心丹 ×1/ : /已满/);
      assert.equal(g.trial.settle(ctx).first, false);
      assert.equal(eco.pillTotal(), total + got);
    });
  }

  for (const status of ['已满', '禁闭', '临近上限']) {
    test(route + ' · 投喂' + status + '的弟子只按实际增量处理', () => {
      const s = fresh(route);
      const d = { id: 'probe', name: '试子', status: 'active', progress: status === '已满' ? 100 : 99.75,
        realm: 2, fed: 3, jailed_until_day: status === '禁闭' ? s.game_days + 2 : 0 };
      s.disciples = [d];
      eco.grantPill('lingli', '仙', 1);
      const before = { ...d };
      const r = g.quest.feedDisciple('lingli', '仙', d.id);
      if (status === '临近上限') {
        assert.ok(r.ok);
        assert.equal(r.gain, 0.25);
        assert.match(r.msg, /\+0\.25%/);
        assert.equal(d.fed, 4);
        assert.equal(d.progress, 100);
        assert.equal(eco.pillTotal(), 0);
      } else {
        assert.ok(!r.ok);
        assert.equal(eco.pillTotal(), 1);
        assert.ok(g.disciples.blockReason(d.id, 'feed'));
        assert.ok(!g.disciples.feed(d.id, '仙').ok);
        assert.deepEqual(d, before);
      }
    });
  }

  test(route + ' · 清心丹按品级定额排毒、解除迟滞，不误报境界或丹毒减半', () => {
    const s = fresh(route, 0);
    s.pill_toxic = 65;
    s.buffs = ['chidun_debuff', 'qihuo_debuff', 'xinmo_debuff', 'pill_toxic_debuff', 'event_buff'].map(id => ({ id }));
    eco.grantPill('qingxin', '灵', 1);
    const r = eco.consumePill('qingxin', '灵');
    assert.ok(r.ok);
    assert.equal(s.pill_toxic, 50);
    assert.doesNotMatch(r.msg, /减半|境界不符/);
    assert.deepEqual(s.buffs.map(b => b.id), ['event_buff']);
  });

  test(route + ' · 洗髓丹清零、清攻心，保留永久增益和真实清毒记录', () => {
    for (const before of [0, 65]) {
      const s = fresh(route);
      s.pill_toxic = before;
      s.pill_toxic_flag = before > 0;
      s.buffs = [{ id: 'pill_toxic_debuff' }, { id: 'event_buff' }];
      eco.grantPill('xisui', '珍', 1);
      assert.ok(eco.consumePill('xisui', '珍').ok);
      assert.equal(s.pill_toxic, 0);
      assert.equal(s.pill_toxic_flag, false);
      assert.equal(s.perm_bonus.all, before ? 0.03 : 0.06);
      assert.deepEqual(s.buffs.map(b => b.id), ['event_buff']);
      assert.equal(!!reload().mainquest.toxic_cleared, before > 0);
    }
  });

  test(route + ' · 灵力丹手动和自动的越阶、丹毒、倍率与副作用一致', () => {
    for (const [q, toxic] of [['珍', 0], ['灵', 50]]) {
      const run = auto => {
        const s = fresh(route, 3);
        s.pill_toxic = toxic;
        eco.grantPill('lingli', q, 5);
        assert.ok(auto ? eco.autoPillTick(Date.now()) : eco.consumePill('lingli', q).ok);
        assert.equal(eco.pillTotal(), 4);
        return [s.pill_toxic, s.buffs[0].mult];
      };
      const manual = run(false);
      assert.deepEqual(manual, toxic ? [53, 1.5] : [1.5, 2.4]);
      assert.deepEqual(run(true), manual);
    }
  });

  test(route + ' · 自动门槛、低品优先、冷却和保留四颗', () => {
    const s = fresh(route, 2);
    eco.grantPill('lingli', '灵', 4);
    eco.grantPill('lingli', '凡', 1);
    assert.ok(!eco.autoPillTick(Date.now()));
    s.realm.index = s.mo_realm.index = s.mo_realm_index = 3;
    assert.ok(eco.autoPillTick(Date.now()));
    assert.deepEqual(s.pill_stock, { 'lingli_灵': 4 });
    s.buffs = [];
    eco.grantPill('lingli', '灵', 1);
    assert.ok(!eco.autoPillTick(Date.now()));
    s.pill.last_serve_at -= 301000;
    assert.ok(eco.autoPillTick(Date.now()));
    s.buffs = [];
    s.pill.last_serve_at -= 301000;
    assert.ok(!eco.autoPillTick(Date.now()));
    assert.equal(eco.pillTotal(), 4);
  });
}

test('灵力丹同类不叠乘，低品不抢高品，其他药效不受影响', () => {
  const s = fresh();
  s.buffs = [{ id: 'pill_prod', mult: 1.3, ts_end: Date.now() + 50000 }];
  eco.grantPill('lingli', '珍', 2);
  eco.grantPill('lingli', '凡', 5);
  assert.ok(eco.consumePill('lingli', '珍').ok);
  assert.ok(eco.consumePill('lingli', '珍').ok);
  assert.deepEqual(s.buffs.map(b => b.mult), [1.3, 4]);
  assert.ok(!eco.autoPillTick(Date.now()));
  assert.ok(!eco.consumePill('lingli', '凡').ok);
  assert.equal(eco.pillTotal(), 5);
  assert.equal(s.pill_toxic, 2);
  s.buffs[1].ts_end = Date.now() - 1;
  assert.ok(eco.autoPillTick(Date.now()));
  assert.deepEqual(s.buffs.map(b => b.mult), [1.3, 2]);
});

test('旧版自动药效能识别，手动强效替换后读档不再自动抢服', () => {
  const s = fresh();
  s.buffs = [{ id: 'pill', mult: 3, ts_end: Date.now() + 30000 }];
  eco.grantPill('lingli', '凡', 5);
  eco.grantPill('lingli', '珍', 1);
  assert.ok(!eco.autoPillTick(Date.now()));
  assert.ok(!eco.consumePill('lingli', '凡').ok);
  assert.ok(eco.consumePill('lingli', '珍').ok);
  const restored = reload();
  assert.equal(restored.buffs.length, 1);
  assert.equal(restored.buffs[0].pill_id, 'lingli');
  assert.equal(restored.buffs[0].mult, 4);
  assert.ok(!eco.autoPillTick(Date.now()));
  assert.equal(eco.pillTotal(), 5);
});

test('万宗来朝在 400 分或转生一次达标，两路只能领取一次', () => {
  for (const [honor, count] of [[400, 0], [0, 1]]) {
    const s = fresh();
    s.honor = 399;
    assert.equal(g.quest.claim(6, 2), null);
    s.honor = honor;
    s.stats.prestige_count = count;
    assert.equal(g.quest.taskState(6, 2), 'claimable');
    assert.ok(g.quest.claim(6, 2));
    const restored = reload();
    restored.honor = 400;
    restored.stats.prestige_count = 1;
    assert.equal(g.quest.claim(6, 2), null);
    assert.equal(restored.resources.lingshi, 10000);
    assert.equal(g.quest.checkTask({ check: ['stat', 'prestige_count', 1] }), true);
  }
});
