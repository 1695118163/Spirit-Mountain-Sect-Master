#!/usr/bin/env node
'use strict';
// 只用全新的内存档。用固定分位枚举成败阈值，避开随机抽样的波动。
const assert = require('node:assert/strict');
const { test } = require('node:test');
for (const part of ['util', 'state', 'economy', 'realm', 'path', 'events']) require('../js/' + part + '.js');
const { LS } = global;
const B = LS.BAL = { ...require('../data/balance.json'), pills: require('../data/pills.json'),
  cultivation: require('../data/cultivation.json') };
LS.EVT = require('../data/events.json');
LS.CHAINS = require('../data/chains.json').chains;

function fresh(route = 'zheng', difficulty = 'normal') {
  const s = LS.S = LS.state.NEW_STATE();
  LS.ui = {};
  s.path = route;
  s.settings.difficulty = difficulty;
  s.relics = { mingdao: true };
  s.realm.index = route === 'zheng' ? 6 : 1; // 正道合体→大乘，魔道以筑基为底
  s.mo_realm.index = s.mo_realm_index = 6;  // 魔骨→劫胎
  s.resources.xiufu = route === 'zheng' ? B.realms[7].need_xp : LS.path.moNeed(7).xiufu;
  s.xuesha = 800;
  return s;
}
function roll(values, action) {
  const saved = Math.random;
  let i = 0;
  Math.random = () => values[i++] ?? 0.999;
  try { return action(); } finally { Math.random = saved; }
}
function attempt(draw, opts) {
  const dark = LS.S.path === 'xie';
  return roll(dark ? [draw] : [0.99, draw],
    () => dark ? LS.path.moBreakthrough().success : LS.realm.doBreakthrough(opts));
}
function take(id, quality) {
  LS.economy.grantPill(id, quality, 1);
  assert(LS.economy.consumePill(id, quality).ok);
}

test('正道三档难度与三种策略各计入一次，灵石奖励独立结算', () => {
  for (const [diff, normal] of [['easy', 80], ['normal', 70], ['hard', 60]]) {
    for (const [tactic, offset] of [['steady', 10], ['normal', 0], ['bold', -10]]) {
      let successes = 0;
      for (let i = 0; i < 100; i++) {
        const s = fresh('zheng', diff);
        assert.equal(Math.round(LS.realm.breakthroughRate(B.realms[7]) * 100), normal);
        if (attempt((i + 0.5) / 100, { tactic })) {
          successes++;
          assert.equal(s.resources.lingshi, Math.floor(B.realms[7].reward_lingshi * B.breakthrough.tactics[tactic].reward_mult));
        }
      }
      assert.equal(successes, normal + offset, diff + '/' + tactic);
    }
  }
});

test('走火后死亡判定方向正确，固定 0.235 仅困难档碎刀', () => {
  for (const [diff, risk] of [['easy', 9], ['normal', 19], ['hard', 29]]) {
    let broken = 0;
    for (let i = 0; i < 100; i++) {
      const s = fresh('zheng', diff);
      const death = (i + 0.5) / 100;
      assert.equal(roll([0.99, 0.99, 0.01, 0.8, death], () => LS.realm.doBreakthrough()), false);
      assert(s.buffs.some(b => b.id === 'qihuo_debuff'));
      if (s.relics.mingdao_broken) broken++;
      if (i === 23) assert.equal(!!s.relics.mingdao_broken, diff === 'hard');
    }
    assert.equal(broken, risk);
  }
});

for (const route of ['zheng', 'xie']) {
  const dark = route === 'xie';
  test(route + ' 服丹可助破境，魔道普通加成有上限，渡厄丹必成', () => {
    for (const id of ['pozhang', 'dushu']) {
      const s = fresh(route);
      take(id, id === 'pozhang' ? '珍' : '仙');
      if (dark) {
        assert.deepEqual([s.resources.xiufu, s.xuesha], [5400, 800]);
        assert.equal(LS.path.moBreakthroughRate(), id === 'pozhang' ? 0.9 : 1);
      }
      if (id === 'pozhang') assert.equal(s.bt.breakthrough_bonus, 0.3);
      else assert.equal(s.bt.guaranteed, true);
      assert(attempt(id === 'pozhang' ? 0.85 : 0.999));
      assert.equal(s.resources.xiufu, 0);
      if (dark) assert.equal(s.xuesha, 0);
      assert.deepEqual([s.bt.breakthrough_bonus, s.bt.guaranteed], [0, false]);
    }
  });

  test(route + ' 未达门槛、冷却中、缺道具、已满境都不消耗药力或访客效果', () => {
    const refuse = () => {
      const before = JSON.stringify(LS.S);
      if (dark) assert.equal(LS.path.moBreakthrough().ok, false);
      else assert.equal(LS.realm.doBreakthrough({ usePill: true }), false);
      assert.equal(JSON.stringify(LS.S), before);
    };
    const s = fresh(route);
    Object.assign(s.bt, { guaranteed: true, breakthrough_bonus: 0.3, visitor_effect: 'boost' });
    s.pill_stock['pozhang_灵'] = 1;
    s.resources.xiufu--;
    refuse();
    s.resources.xiufu++;
    s.bt.fail_cooldown_until = Date.now() + 30000;
    refuse();
    s.bt.fail_cooldown_until = 0;
    if (dark) s.xuesha--;
    else s.pill_stock = {};
    refuse();
    s.xuesha = 10000;
    s.pill_stock['pozhang_灵'] = 1;
    s.realm.index = B.realms.length - 1;
    s.mo_realm.index = B.mo_realms.length - 1;
    refuse();
  });

  test(route + ' 失败消耗一次，下次加成不重复，第三次尝试兑现保底', () => {
    const s = fresh(route);
    const need = s.resources.xiufu;
    take('pozhang', '珍');
    assert.equal(attempt(0.99, { tactic: 'bold' }), false);
    assert.equal(s.bt.breakthrough_bonus, 0);
    assert.equal(s.bt.fail_streak, 1);
    assert.equal(s.resources.xiufu, need / 2);
    if (dark) assert.equal(s.xuesha, 400);
    for (let i = 2; i <= 3; i++) {
      s.resources.xiufu = need;
      s.xuesha = 800;
      s.bt.fail_cooldown_until = 0;
      assert.equal(attempt(i === 2 ? 0.85 : 0.999), i === 3);
    }
    assert.equal(s.bt.fail_streak, 0);
    assert.equal(s.stats.breakthroughs, 1);
  });

  test(route + ' 真实访客的护法和搅局只影响下一次普通突破', () => {
    for (const effect of ['boost', 'disturb']) {
      const s = fresh(route);
      const entry = B.visitors.entries.find(v => v.options.some(o => o.effect === effect));
      LS.state.addTag(entry.karma, entry.stance, 1);
      const ev = roll([0, 0], () => LS.events.maybeVisitor(dark ? 'offline' : 'breakthrough'));
      s.event_state.open = ev;
      LS.events.chooseOption(ev.options.find(o => o.effect === effect).key, ev);
      assert.equal(s.bt.visitor_effect, effect);
      const threshold = (dark ? 0.8 : 0.7) + (effect === 'boost' ? 0.05 : -0.05);
      assert.equal(attempt(threshold), effect === 'boost');
      assert.equal(s.bt.visitor_effect, '');
    }
  });
}

test('天劫只判一次，动画中不能再冲，后续药力不受迟到或重复回调影响', () => {
  for (const success of [true, false]) {
    const s = fresh();
    s.resources.xiufu += B.realms[8].need_xp;
    const xp = s.resources.xiufu;
    s.pill_stock = { 'pozhang_凡': 1, 'pozhang_珍': 1 };
    let finish;
    LS.ui.playTribulation = (win, done) => { assert.equal(win, success); finish = done; };
    // 常规 70% + 护法 15% − 兵行险着 10%，护法只消耗一颗。
    assert.equal(attempt(success ? 0.74 : 0.76, { usePill: true, tactic: 'bold' }), success);
    assert.equal(LS.realm.canBreakthrough(), false);
    assert.equal(LS.realm.doBreakthrough({ usePill: true }), false);
    assert.deepEqual(s.pill_stock, { 'pozhang_珍': 1 });
    s.bt.breakthrough_bonus = 0.2;
    s.bt.guaranteed = true;
    roll([], finish);
    finish();
    assert.equal(s.realm.index, success ? 7 : 6);
    assert.equal(s.stats.breakthroughs, success ? 1 : 0);
    assert.equal(s.resources.xiufu, success ? B.realms[8].need_xp : xp / 2);
    assert.equal(s.resources.lingshi, success ? B.realms[7].reward_lingshi * 2 : 0);
    assert.deepEqual([s.bt.breakthrough_bonus, s.bt.guaranteed], [0.2, true]);
  }
});

test('帝劫九雷独立判定，保留普通必成，名刀容错和劫伤仅结算一次', () => {
  for (const win of [true, false]) {
    const s = fresh();
    s.realm.index = 9;
    s.resources.xiufu = B.realms[10].need_xp;
    s.bt.guaranteed = true;
    s.bt.visitor_effect = 'disturb';
    s.bt.fail_streak = 2;
    assert.equal(LS.realm.emperorOdds().p, 0.7);
    take('dushu', '仙');
    assert.equal(s.bt.breakthrough_bonus, 0.3);
    let finish, failure;
    LS.ui.playEmperorTribulation = (p, results, survived, done, layers) => {
      assert.equal(p, 0.85);
      assert.equal(layers, 3);
      assert.equal(results.length, 9);
      assert.equal(survived, win);
      finish = done;
    };
    LS.ui.showFailOverlay = (...args) => { failure = args; };
    const rolls = [...Array(win ? 6 : 5).fill(0.84), ...Array(win ? 3 : 4).fill(0.86)];
    assert.equal(roll(rolls, () => LS.realm.doBreakthrough({ tactic: 'bold' })), win);
    assert.equal(LS.realm.doBreakthrough(), false);
    assert.equal(s.bt.breakthrough_bonus, 0);
    finish();
    finish();
    assert.equal(s.bt.guaranteed, true);
    assert.equal(s.bt.visitor_effect, 'disturb');
    assert.equal(s.realm.index, win ? 10 : 9);
    assert.equal(!!s.relics.mingdao_broken, !win);
    assert.equal(s.resources.lingshi, win ? B.realms[10].reward_lingshi * 2 : 0);
    assert.equal(s.resources.xiufu, win ? 0 : B.realms[10].need_xp * 0.7 * 0.7 * 0.7);
    if (!win) assert.equal(failure[2], false, '帝劫失败没有走火减产');
  }
});

test('换档后旧天劫和帝劫动画均不得修改新旧存档', () => {
  for (const idx of [6, 9]) {
    const old = fresh();
    old.realm.index = idx;
    old.resources.xiufu = B.realms[idx + 1].need_xp;
    let finish;
    LS.ui.playTribulation = (ok, done) => { finish = done; };
    LS.ui.playEmperorTribulation = (p, results, ok, done) => { finish = done; };
    roll([], () => LS.realm.doBreakthrough());
    const afterStart = JSON.stringify(old);
    const current = fresh();
    const before = JSON.stringify(current);
    finish();
    assert.equal(JSON.stringify(old), afterStart);
    assert.equal(JSON.stringify(current), before);
  }
});

test('魔心初动每幕按原选项加 12 心魔，深潜在选择前核对 75 门槛', () => {
  for (const initial of [30, 51]) {
    const s = fresh();
    s.realm.index = 2;
    s.xinmo = initial;
    assert(LS.events.maybeStartDarkChain());
    for (let i = 1; i <= 2; i++) {
      const ev = s.event_state.open;
      LS.events.chooseOption('A', ev);
      LS.events.chooseOption('A', ev);
      LS.events.pumpQueue();
      assert.equal(s.xinmo, initial + 12 * i);
    }
    const final = s.event_state.open;
    LS.events.chooseOption('B', final);
    if (initial === 30) {
      assert.equal(s.event_state.open, final);
      assert.equal(s.xinmo, 54);
      assert.equal(s.path, 'zheng');
      LS.events.chooseOption('A', final);
    }
    assert.equal(s.path, 'xie');
    assert.equal(s.xinmo, initial + 36);
  }
});

test('单独调用、事件本体、选项和道心四种场景的心魔增量', () => {
  const s = fresh('xie');
  const ev = { id: 'fixture', title: '试验', special: { xinmo: 5 },
    options: [{ key: 'A', text: '试验', xinmo_add: 12, daoxin: -2 }] };
  LS.path.applyEventSpecial(null, ev.options[0]);
  assert.equal(s.xinmo, 12);
  LS.path.applyEventSpecial(ev, ev.options[0]);
  assert.equal(s.xinmo, 29);
  s.event_state.open = ev;
  roll([0], () => LS.events.chooseOption('A', ev));
  assert.equal(s.xinmo, 29 + 5 + 12 + 6);
  LS.path.applyEventSpecial(ev, { xinmo_add: 100 });
  assert.equal(s.xinmo, 100);
  LS.path.applyEventSpecial(null, { xinmo_add: -120 });
  assert.equal(s.xinmo, 0);
});

test('魔道五则奇遇全部选项保留原表额外收支，与预掷奖励各兑现一次', () => {
  const events = LS.EVT.filter(ev => ev.path === 'xie' && ev.options.some(o => o.xuesha || o.xinmo_add || o.next_xp_pct));
  assert.equal(events.length, 5);
  for (const raw of events) {
    for (const opt of raw.options) {
      const s = fresh('xie');
      s.resources.xiufu = 0;
      const slots = raw.options.map(() => ({ type: 'A', res: 'xuesha', amount: 7 }));
      const ev = LS.events.buildBuiltinFinal(raw, slots);
      const choice = ev.options.find(c => c.text === opt.text);
      assert.notEqual(choice.key, 'C', 'C 留作超时离去');
      s.event_state.open = ev;
      LS.events.chooseOption(choice.key, ev);
      LS.events.chooseOption(choice.key, ev);
      assert.equal(s.xuesha, 800 + 7 + (opt.xuesha || 0), opt.text);
      assert.equal(s.xinmo, opt.xinmo_add || 0, opt.text);
      assert.equal(s.resources.xiufu, 5400 * (opt.next_xp_pct || 0), opt.text);
    }
  }
});

for (const route of ['zheng', 'xie']) {
  test(route + ' 狐妖赠礼按实际入库提示，镜中血影未收丹时不额外积毒', () => {
    for (const id of ['huyao', 'dark_mirror']) {
      for (const stock of [0, 98, 99]) {
        const s = fresh(route);
        const messages = [], logs = [];
        LS.ui = { toast: text => messages.push(text), pushLog: row => logs.push(row.gainText) };
        s.pill_stock['lingli_凡'] = stock;
        LS.state.addTag('huyao', '缘', 1);
        const mirror = id === 'dark_mirror';
        roll(Array(60).fill(0.01), () => {
          const ev = mirror ? LS.events.eventById(id) : LS.events.maybeVisitor('offline');
          s.event_state.open = ev;
          LS.events.chooseOption('A', ev);
        });
        const got = Math.min(99 - stock, mirror ? 1 : 5);
        assert.equal(s.pill_stock['lingli_凡'], stock + got);
        assert.equal(s.pill_toxic, mirror && got ? 5 : 0);
        assert.equal(s.xinmo, mirror ? 12 : 0);
        const text = messages.at(-1);
        assert.equal(text, logs.at(-1));
        if (got) assert(text.includes('得灵力丹' + got + '颗'));
        else assert(!text.includes('得灵力丹'));
        if (!got || (!mirror && got < 5)) assert(text.includes('已满') && text.includes('未能入库'));
      }
    }
  });
}
