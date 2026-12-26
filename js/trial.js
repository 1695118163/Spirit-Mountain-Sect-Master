/**
 * trial.js —— 试炼塔（PVE）：10 章×5 关 + 帝路 3 关。
 *  - 章解锁=境界≥章序；每关首通拿灵石锚定奖励+掉落；扫荡 90s 产量/次、5 次每小时；
 *  - 野怪=前缀名池×随机灵根×「境界≤章」牌池抽招；Boss/守关者=ai_cards 手配卡组；
 *  - 帝路禁扫荡，首通各得帝纹×1（大帝雷劫 p +0.02/枚）。
 *  - 魔道专属塔（2026-09-24）：血煞魔塔与正道同构（10 章×5 关，帝路共用）。
 *    敌人名池/章节名/教学/Boss 卡组走 levels.xie + ai_cards.trial_bosses_xie；
 *    普通关进度 key 带 x 前缀与正道分存（imperial_* 帝路进度仍共用）。
 * 战斗复用 battle.js v3 引擎（mode:'trial'，胜负回调回本模块结算）。
 */
(function (g) { 'use strict';
  g.LS = g.LS || {};

  const LV = () => g.LS.BAL.levels || {};
  const S = () => g.LS.S;
  const U = () => g.LS.util;
  const isXie = () => S().path === 'xie';

  /** 正魔各取自己的塔数据（魔道缺失时回落正道，保证旧档/异常数据不白屏） */
  function towerData() {
    const lv = LV();
    return isXie() && lv.xie && lv.xie.chapters ? lv.xie : lv;
  }
  function bossPool() {
    const ai = ((g.LS.BAL.cultivation || {}).battle_cards || {}).ai_cards || {};
    return isXie() && ai.trial_bosses_xie ? ai.trial_bosses_xie : ai.trial_bosses;
  }
  /** 普通关进度 key：正道 r_i（兼容旧存档）/ 魔道 xr_i；帝路 imperial_i 两侧共用 */
  function lvKey(chRealm, idx) { return (isXie() ? 'x' : '') + chRealm + '_' + idx; }
  function moRealmIndex() {
    const s = S();
    const currentRaw = s.mo_realm && typeof s.mo_realm === 'object' ? s.mo_realm.index : s.mo_realm;
    const current = Number(currentRaw);
    const legacy = Number(s.mo_realm_index);
    const n = Math.max(isFinite(current) ? current : 0, isFinite(legacy) ? legacy : 0);
    return isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
  }
  function maxMoRealm() {
    const realms = g.LS.BAL.mo_realms || [];
    return realms.length ? Math.max(0, realms.length - 1) : 0;
  }
  function currentTrialRealm() {
    if (isXie()) return moRealmIndex();
    return Math.max(0, Number(S().realm && S().realm.index) || 0);
  }
  function chapterUnlockRealm(ch) {
    const r = typeof ch === 'object' ? ch.realm : ch;
    if (!isXie()) return typeof ch === 'object' && ch.unlock_realm != null ? ch.unlock_realm : r;
    if (typeof ch === 'object' && ch.unlock_mo_realm != null) {
      const n = Number(ch.unlock_mo_realm);
      return isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
    }
    return Math.min(Math.max(0, Number(r) || 0), maxMoRealm());
  }

  function trialState() {
    const s = S();
    if (!s.trial) s.trial = { cleared: {}, sweeps: {} };
    if (!s.trial.cleared) s.trial.cleared = {};
    if (!s.trial.sweeps) s.trial.sweeps = {};
    return s.trial;
  }

  function chapterUnlocked(ch) { return currentTrialRealm() >= chapterUnlockRealm(ch); }
  function levelUnlocked(chRealm, idx) {
    if (idx === 1) return chapterUnlocked(chRealm);
    return !!trialState().cleared[lvKey(chRealm, idx - 1)];
  }
  function isCleared(ch, idx) {
    const realm = typeof ch === 'object' ? ch.realm : ch;
    return !!trialState().cleared[lvKey(realm, idx)];
  }
  function imperialUnlocked(idx) {
    if (isXie() ? moRealmIndex() < maxMoRealm() : currentTrialRealm() < 9) return false;
    if (idx == null || idx <= 1) return true;
    return !!trialState().cleared['imperial_' + (idx - 1)];
  }

  /** 挂机灵石锚定（甲§9）：首通 600s / 扫荡 90s 产量 */
  function anchorLingshi(seconds) {
    const eco = g.LS.economy;
    return Math.max(50, Math.floor(eco.computePerSecond('lingshi') * seconds));
  }

  /** 扫荡计数：现实小时窗口 5 次/关（key 与进度一致，帝路不扫荡） */
  function sweepLeft(ch, idx) {
    const st = trialState();
    const key = lvKey(typeof ch === 'object' ? ch.realm : ch, idx);
    const nowH = Math.floor(Date.now() / 3600000);
    const rec = st.sweeps[key];
    if (!rec || rec.h !== nowH) return 5;
    return Math.max(0, 5 - rec.n);
  }
  function sweepCount(ch, idx) {
    const st = trialState();
    const key = lvKey(typeof ch === 'object' ? ch.realm : ch, idx);
    const nowH = Math.floor(Date.now() / 3600000);
    const rec = st.sweeps[key];
    if (!rec || rec.h !== nowH) { st.sweeps[key] = { h: nowH, n: 1 }; return; }
    rec.n += 1;
  }

  /** 野怪生成：前缀名池 × 随机灵根 × 「境界≤章」牌池抽 4~5 招（乙§5.2）；ch 可为章节对象或境界数字
   *  魔道塔只抽 path==='xie' 的招式（与 battle.cardInPath 同口径），抽中即按其 dmg/shield/heal 退化施放 */
  function trialCardUnlock(c) {
    if (isXie()) return c.unlock_mo_realm != null ? c.unlock_mo_realm : (c.unlock_realm || 0);
    return c.unlock_realm || 0;
  }
  function buildMob(ch) {
    const LVd = towerData();
    const rawRealm = typeof ch === 'object' ? ch.realm : ch;
    const realmNum = Math.max(0, Number(rawRealm) || 0);
    const prefixes = LVd.mob_prefixes || ['山贼'];
    const name = prefixes[Math.floor(Math.random() * prefixes.length)];
    const els = ['金', '木', '土', '水', '火'];
    const el = els[Math.floor(Math.random() * els.length)];
    let pool = ((g.LS.BAL.cultivation || {}).battle_cards || {}).my_cards || [];
    if (isXie()) pool = pool.filter(c => c.path === 'xie');
    const apCap = realmNum + 1;
    const inRange = c => trialCardUnlock(c) <= realmNum && (c.cost || c.default || trialCardUnlock(c));
    let candidates = pool.filter(c => inRange(c) && (c.cost || 0) <= apCap);
    if (!candidates.length) candidates = pool.filter(inRange);
    if (!candidates.length) candidates = pool.filter(c => trialCardUnlock(c) <= 0);
    const moves = [];
    const n = 4 + Math.floor(Math.random() * 2);
    const shuffled = candidates.slice().sort(() => Math.random() - 0.5);
    for (const c of shuffled) {
      if (moves.length >= n) break;
      moves.push(Object.assign({}, c, {
        dmg: c.dmg || 0,
        shield: c.shield || 0,
        heal: c.heal || 0,
        el: c.el === 'root' ? el : (c.el || null),
        cd: c.cd || 0
      }));
    }
    return { name, realm: realmNum, element: el, moves, hpMult: 1 };
  }

  /** 开战：组装 op 交给 battle（mode:'trial'，胜负回调 trialSettle） */
  function fight(chRealm, idx) {
    const LVd = towerData();
    const ch = (LVd.chapters || []).find(x => x.realm === chRealm);
    if (!ch) return;
    const lv = ch.levels[idx - 1];
    if (!levelUnlocked(chRealm, idx)) { g.LS.ui.toast('先过前面一关'); return; }
    let spec;
    if (lv.kind === 'boss') {
      const boss = bossPool()[chRealm];
      spec = boss ? Object.assign({}, boss, { hpMult: lv.hpMult }) : buildMob(ch);
    } else {
      spec = buildMob(ch);
      spec.hpMult = lv.hpMult;
    }
    if (lv.teach && !S().seen_hints['trial_' + (isXie() ? 'x' : 't') + chRealm + '_' + idx]) {
      S().seen_hints['trial_' + (isXie() ? 'x' : 't') + chRealm + '_' + idx] = 1;
      g.LS.ui.toast((isXie() ? '【魔道手册】' : '【斗法手册】') + lv.teach, 5200);
    }
    g.LS.battle.startTrialFight(spec, { chRealm, idx, kind: lv.kind, drop: lv.drop, chapter: ch });
  }

  function fightImperial(idx) {
    const LVd = LV();
    const imp = (LVd.imperial || [])[idx - 1];
    if (!imp) return;
    if (!imperialUnlocked(idx)) { g.LS.ui.toast('先破前面的守关者'); return; }
    const boss = (((g.LS.BAL.cultivation || {}).battle_cards || {}).ai_cards || {}).imperial_guards[idx - 1];
    const spec = boss ? Object.assign({}, boss, { hpMult: imp.hpMult, realm: 10 }) : null;
    if (!spec) { g.LS.ui.toast('守关者数据缺失'); return; }
    g.LS.battle.startTrialFight(spec, { chRealm: 10, idx, kind: 'imperial', imperialIdx: idx, drop: { stele: 1 } });
  }

  /** 胜利结算（battle.js 回调）：首通锚定奖励+掉落；记录 cleared */
  function settle(ctx) {
    const s = S();
    const st = trialState();
    const xie = isXie();
    const coin = xie ? '魔晶' : '灵石';
    const key = (ctx.imperialIdx != null ? 'imperial_' + ctx.imperialIdx : lvKey(ctx.chRealm, ctx.idx));
    const first = !st.cleared[key];
    st.cleared[key] = true;
    const lines = [];
    let lingshi = 0;
    if (first) {
      lingshi = anchorLingshi((ctx.drop && ctx.drop.lingshi_seconds) || 600);
      s.resources.lingshi += lingshi;
      lines.push('首通！' + coin + ' +' + U().fmt(lingshi));
      if (ctx.drop && ctx.drop.stele) {
        s.diwen = (s.diwen || 0) + ctx.drop.stele;
        lines.push('得【帝纹】×' + ctx.drop.stele + '——大帝雷劫每重通过率 +2%/枚。');
      } else {
        // 掉落 roll：30% 功法/武器（本境可买档随机一件免费入囊）、50% 丹（珍品权重）、20% 空（甲§9）
        const roll = Math.random();
        const cul = g.LS.BAL.cultivation || {};
        if (roll < 0.3) {
          // 装备池按路线过滤：正道塔只掉正道兵器功法、魔道塔只掉魔兵魔典（原先两侧混掉）
          const gearPool = Math.random() < 0.5
            ? (cul.weapons || []).filter(x => (x.path || 'zheng') === (xie ? 'xie' : 'zheng'))
            : (cul.techniques || []).filter(x => (x.path || 'zheng') === (xie ? 'xie' : 'zheng'));
          const fitting = gearPool.filter(x => (x.unlock_realm != null ? x.unlock_realm : guessRealm(x)) <= ctx.chRealm && x.price);
          if (fitting.length) {
            const it = fitting[Math.floor(Math.random() * fitting.length)];
            const isWeapon = (cul.weapons || []).some(x => x.id === it.id);
            if (isWeapon) { s.weapons_owned = s.weapons_owned || []; s.weapons_owned.push(it.id); }
            else { s.techniques_owned = s.techniques_owned || []; s.techniques_owned.push(it.id); }
            lines.push('掉落【' + it.name + '】！已收入囊中。');
          }
        } else if (roll < 0.8) {
          const q = Math.random() < 0.5 ? '珍' : '灵';
          const granted = g.LS.economy.grantPill('qingxin', q, 1);
          lines.push(granted ? '掉落' + q + '品清心丹 ×' + granted + '。' : '库存已满，未能收下' + q + '品清心丹。');
        }
      }
    } else {
      lingshi = anchorLingshi(90);
      s.resources.lingshi += lingshi;
      lines.push('再胜一场，' + coin + ' +' + U().fmt(lingshi));
    }
    g.LS.save.save();
    return { lines, lingshi, first };
  }

  function guessRealm(item) { return 0; }

  /** 扫荡（已通关才可用） */
  function sweep(chRealm, idx) {
    if (!trialState().cleared[lvKey(chRealm, idx)]) { g.LS.ui.toast('先首通此关'); return; }
    if (sweepLeft(chRealm, idx) <= 0) { g.LS.ui.toast('此关本小时扫荡次数已用完（5 次/时）'); return; }
    sweepCount(chRealm, idx);
    const ls = anchorLingshi(90);
    S().resources.lingshi += ls;
    g.LS.save.save();
    return ls;
  }

  g.LS.trial = {
    chapterUnlocked, levelUnlocked, isCleared, imperialUnlocked, sweepLeft,
    fight, fightImperial, sweep, settle, anchorLingshi, buildMob, lvKey, isXie
  };
})(typeof window !== 'undefined' ? window : globalThis);
