/**
 * tick.js —— 主循环、时间推进 advanceGame（在线/离线共用）、事件调度器、离线结算。
 * 正确性绝不依赖 tick 次数，只依赖时间戳：dt = (now - lastTick)/1000 一次性交给 advanceGame。
 */
(function (g) { 'use strict';
  g.LS = g.LS || {};

  const TICK_MS = 250;
  const CATCHUP_THRESHOLD_S = 300; // >300s 判定为休眠/挂起，走离线结算
  let lastTick = Date.now();
  let nextRenderAt = 0;
  let _timer = null;

  function BAL() { return g.LS.BAL; }
  function S() { return g.LS.S; }
  function effectiveRealmIndex() {
    const s = S();
    if (s.path === 'xie' && g.LS.path && g.LS.path.moIndex) return g.LS.path.moIndex();
    return Math.max(0, Number(s.realm && s.realm.index) || 0);
  }
  function nextXpNeed() {
    const s = S();
    if (s.path === 'xie' && g.LS.path && g.LS.path.moNeed) {
      const need = g.LS.path.moNeed(effectiveRealmIndex() + 1);
      return need && need.xiufu || 0;
    }
    const next = (BAL().realms || [])[effectiveRealmIndex() + 1];
    return next && next.need_xp || 1000;
  }

  /**
   * 唯一推进函数：在线与离线共用（离线唯一区别是 modeFactor 与丹药减半、颗数封顶）。
   * opts: { mode:'online'|'offline', efficiency:Number, maxPills:Number }
   */
  function advanceGame(dt, opts) {
    if (!(dt > 0)) return;
    const s = S();
    const bal = BAL();
    const eco = g.LS.economy;
    const mode = (opts && opts.mode) || 'online';
    const o = Object.assign({}, opts, { mode });
    if (mode === 'offline' && o.efficiency === undefined) o.efficiency = bal.offline.efficiency_base;

    s.resources.lingqi += eco.computePerSecond('lingqi', o) * dt;
    s.resources.xiufu += eco.computePerSecond('xiufu', o) * dt;
    s.resources.lingshi += eco.computePerSecond('lingshi', o) * dt;

    eco.pillTick(dt, {
      rateFactor: mode === 'offline' ? bal.offline.pill_online_rate : 1,
      maxPills: o.maxPills
    });

    if (mode === 'online') {
      s.stats.play_seconds += dt;
      eco.autoPillTick(Date.now()); // 元婴被动：自动服丹
      if (g.LS.quest && g.LS.quest.tickDisciple) g.LS.quest.tickDisciple();
      if (g.LS.disciples && g.LS.disciples.tick) g.LS.disciples.tick(dt);
    }
    const now = Date.now();
    // 游戏历法：现实 1 秒 = 游戏 day_per_second 天（在线离线同速，山中无甲子）
    const dps = (bal.game_time && bal.game_time.day_per_second) || 1;
    s.game_days = (s.game_days || 0) + dt * dps;
    /* 刑期结算放在 game_days 自增之后、且不分在线离线：早了会读上一帧的日期，
       只挂在线又会跟 game_days 的离线推进不同源（详见 disciples.settleSentences）。 */
    if (g.LS.disciples && g.LS.disciples.settleSentences) g.LS.disciples.settleSentences();
    if (g.LS.path && g.LS.path.tick) g.LS.path.tick(dt, o);
    if (g.LS.economy && g.LS.economy.xinmoDecay) g.LS.economy.xinmoDecay(now);
    if (g.LS.economy && g.LS.economy.toxicDecay) g.LS.economy.toxicDecay(dt); // 丹毒随时间消散
    // 前尘心障（丹瘾种因，转生不清）：道心被缓缓侵蚀
    if (Array.isArray(s.persistent_curses) && s.persistent_curses.indexOf('danyin') !== -1) {
      s.dao_heart = g.LS.util.clamp((s.dao_heart || 0) - 0.5 * (dt / 60), -100, 100);
    }
    // 修炼迟滞（可磨净的 debuff）：挂机消耗修为加速其消退
    const needXp = nextXpNeed();
    for (const bf of s.buffs) {
      if (bf.cure === 'xp' && bf.ts_end > now) {
        const burn = Math.min(s.resources.xiufu || 0, needXp * 0.001 * dt);
        if (burn > 0) {
          s.resources.xiufu -= burn;
          bf.ts_end -= 2500 * dt; // 每秒磨掉约 2.5 秒苦楚
        }
      }
    }
    g.LS.state.tickBuffs(Date.now());
    eco.clampAll();
  }

  /** 离线效率 = 50% 基础 + 护山阵/万魔坟 5%/级 + 护身符 3% + 身外化身 3%，封顶 eff_cap（0.85） */
  function offlineEfficiency() {
    const bal = BAL();
    const eco = g.LS.economy;
    let eff = bal.offline.efficiency_base
      + eco.bLevelPair('hushanzhen', 'wanmofen') * bal.offline.efficiency_per_level;
    eff += 0.03 * eco.talentLv('hushenfu') + 0.03 * eco.talentLv('shenwai_huashen');
    if (g.LS.disciples && g.LS.disciples.roleEffect) eff += g.LS.disciples.roleEffect('offline_eff');
    return Math.min(eff, bal.offline.eff_cap);
  }

  function doOfflineSettle(gapSec) {
    const bal = BAL();
    const eff = offlineEfficiency();
    const secs = Math.min(gapSec, bal.offline.cap_hours * 3600);
    const before = Object.assign({}, S().resources);
    const beforeXuesha = S().xuesha || 0;
    advanceGame(secs, { mode: 'offline', efficiency: eff, maxPills: bal.offline.pill_max_per_settle });
    const gains = {};
    for (const k in before) gains[k] = S().resources[k] - before[k];
    gains.xuesha = (S().xuesha || 0) - beforeXuesha;
    S().stats.offline_claimed += 1;
    // 离线期间不触发奇遇：结算后重排
    g.LS.events.scheduleNext();
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { gap: gapSec, secs, eff, gains, capped: gapSec > secs };
  }

  /** 页面加载时（boot.init）调用一次：按 lastSeen 结算离线收益 */
  function settleOffline() {
    const now = Date.now();
    let gap = (now - (S().lastSeen || now)) / 1000;
    if (!(gap > 0)) gap = 0;                            // 时钟回拨：判 0，不补不罚
    if (now < (S().last_seen_max || 0)) gap = 0;        // 高水位防篡改
    if (gap < BAL().offline.min_seconds) return null;
    return doOfflineSettle(gap);
  }

  /**
   * 停滞彩蛋：同一境界停留超过阈值 → 顿悟（好事，加修为+点击增益）
   * 或心魔（坏事，扣修为+产量减益）；练气/筑基只出好事。每境界每次停留只触发一次。
   */
  function stagnationTick(now) {
    const bal = BAL();
    const stg = bal.stagnation;
    if (!stg) return;
    const s = S();
    const st = s.stagnation || (s.stagnation = { since: now, fired_for_realm: -1 });
    const realmIndex = effectiveRealmIndex();
    if (st.fired_for_realm === realmIndex) return;
    const need = (stg.min_stay_s_by_realm || [])[realmIndex];
    if (!need || (now - st.since) / 1000 < need) return;
    st.fired_for_realm = realmIndex;
    st.since = now;
    const needXp = nextXpNeed();
    const good = realmIndex <= 1 || Math.random() < (stg.good_weight || 0.6); // 低境只出好事
    const T = (stg.texts || {});
    const eco = g.LS.economy;
    if (good) {
      const ins = stg.insight || {};
      const gain = needXp * g.LS.util.rand(ins.xp_pct_of_need_min || 0.3, ins.xp_pct_of_need_max || 0.5);
      s.resources.xiufu += gain;
      g.LS.state.addBuff({
        id: 'insight_click', mult: 1, click_mult: ins.click_buff_mult || 3,
        ts_end: now + (ins.click_buff_duration_s || 60) * 1000
      });
      if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('【顿悟】' + (T.insight_text || ''));
      if (g.LS.ui && g.LS.ui.pushLog) g.LS.ui.pushLog({ title: '顿悟', choice: '停滞中灵光一闪', gainText: '修为 +' + g.LS.util.fmt(gain) });
      g.LS.events.chronicle('insight', {});
    } else {
      const xm = stg.xinmo || {};
      const lose = s.resources.xiufu * g.LS.util.rand(xm.xp_lose_pct_min || 0.05, xm.xp_lose_pct_max || 0.15);
      s.resources.xiufu = Math.max(0, s.resources.xiufu - lose);
      g.LS.state.addBuff({
        id: 'xinmo_debuff', mult: xm.debuff_mult || 0.7,
        ts_end: now + g.LS.util.randInt(xm.debuff_duration_s_min || 60, xm.debuff_duration_s_max || 180) * 1000
      });
      if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('【心魔】' + (T.xinmo_text || ''));
      if (g.LS.ui && g.LS.ui.pushLog) g.LS.ui.pushLog({ title: '心魔', choice: '久困此境，道心蒙尘', gainText: '修为 -' + g.LS.util.fmt(lose) });
      g.LS.events.chronicle('xinmo', {});
    }
    eco.clampAll();
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
  }

  // 定时结算与绘制分离。不可见时仍按原逻辑算产出、事件和离线收益。
  function displayActive() {
    return (typeof document === 'undefined' || !document.hidden) && !g.LS.ferry?.isOpen();
  }
  function loopStep() {
    const now = Date.now();
    const dt = (now - lastTick) / 1000;
    lastTick = now;
    if (dt <= 0) {
      if (dt < 0) nextRenderAt = 0;
      return;
    }
    if (dt > CATCHUP_THRESHOLD_S) {
      // 休眠恢复与重新进游戏同一条归来链。结算单也排队，不能清掉玩家的未决抉择。
      const r = doOfflineSettle(dt);
      g.LS.events.queueOfflineReturn(r);
      if (displayActive() && g.LS.ui && g.LS.ui.renderAll) { nextRenderAt = now + TICK_MS; g.LS.ui.renderAll(); }
      return;
    }
    advanceGame(dt, { mode: 'online' }); // 后台节流的大 dt 全额补算（隐藏期间按在线效率累计）
    stagnationTick(now);
    g.LS.events.maybeTriggerEvent(now);
    if (now >= nextRenderAt) {
      nextRenderAt = now + TICK_MS;
      try {
        if (g.LS.quest) {
          /* 主线可领奖由右栏红点常亮指引（不弹 toast 刷屏） */
          const sd = g.LS.S;
          const agent = (sd.disciples || []).find(d => d.status === 'active' && d.agent);
          const agentRealm = sd.path === 'xie' ? (g.LS.path && g.LS.path.moIndex ? g.LS.path.moIndex() : ((sd.mo_realm || {}).index || 0)) : (sd.realm.index || 0);
          if (agent && agent.realm >= 4 && agentRealm >= 4 && !sd.generation_chosen && !sd.generation_pending && g.LS.ui && g.LS.ui.showGenerationChoice && (!g.LS.ui.isModalOpen || !g.LS.ui.isModalOpen())) {
            sd.generation_pending = true;
            if (g.LS.save && g.LS.save.save) g.LS.save.save();
            g.LS.ui.showGenerationChoice();
          }
        }
      } catch (e) {}
      if (displayActive() && g.LS.ui && g.LS.ui.renderAll) g.LS.ui.renderAll();
    }
  }

  function startLoop() {
    lastTick = Date.now();
    if (_timer) clearInterval(_timer);
    _timer = setInterval(loopStep, TICK_MS);
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  function onVisibilityChange() {
    // 不截断 lastTick。可见性和定时器谁先触发，谁消耗真实间隔；另一方只处理余量。
    if (document.visibilityState === 'visible') nextRenderAt = 0;
    loopStep();
    if (document.visibilityState === 'visible') g.LS.events.pumpQueue();
  }

  g.LS.tick = { TICK_MS, CATCHUP_THRESHOLD_S, startLoop, loopStep, advanceGame, settleOffline, doOfflineSettle, onVisibilityChange, offlineEfficiency, stagnationTick };
})(typeof window !== 'undefined' ? window : globalThis);
