/**
 * realm.js —— 境界表查询、境界乘算、突破判定与执行、解锁集合、转生。
 */
(function (g) { 'use strict';
  g.LS = g.LS || {};

  function BAL() { return g.LS.BAL; }
  function S() { return g.LS.S; }
  function heirloomValue(key) {
    const value = Number((S().heirloom || {})[key]);
    return isFinite(value) ? value : 0;
  }

  function realmInfo(i) {
    i = i === undefined ? S().realm.index : i;
    return BAL().realms[i] || null;
  }

  /** 境界总乘算 = 各段 mult_passive 叠乘（练气×1、筑基后×2、金丹后×2×3…） */
  function realmMult() {
    const realms = BAL().realms;
    let m = 1;
    for (let k = 1; k <= S().realm.index; k++) {
      if (realms[k]) m *= realms[k].mult_passive;
    }
    return m;
  }

  function nextRealm() { return BAL().realms[S().realm.index + 1] || null; }

  // 动画只接收本次已判定的结果。重复回调、读档或转生都不能再触发一次冲关。
  const animating = new WeakMap();
  function afterTribulation(next, settle) {
    const owner = S(), route = owner.path;
    const finish = () => {
      if (animating.get(owner) !== finish) return;
      animating.delete(owner);
      if (S() !== owner || owner.path !== route || owner.realm.index + 1 !== next.index) return;
      settle();
    };
    animating.set(owner, finish);
    return finish;
  }

  function canBreakthrough() {
    const next = nextRealm();
    if (!next || next.need_xp == null) return false;
    const s = S();
    if (animating.has(s)) return false;
    if (s.bt && s.bt.fail_cooldown_until > Date.now()) return false; // 失败后调息冷却
    return s.resources.xiufu >= next.need_xp;
  }

  /** 普通冲关基础成功率，已包含难度、道心、心魔与传承。策略和一次性加成另计。 */
  function breakthroughRate(next, difficulty = g.LS.economy?.difficultyCfg?.() || {}) {
    const s = S();
    const bt = BAL().breakthrough || {};
    let rate = (bt.success_rate_by_realm && bt.success_rate_by_realm[next.index] != null)
      ? bt.success_rate_by_realm[next.index] : 1;
    if (rate < 1 && bt.dao_heart_bonus) {
      if (S().dao_heart > bt.dao_heart_bonus.high) rate += bt.dao_heart_bonus.pct;
      else if (S().dao_heart < bt.dao_heart_bonus.low) rate -= bt.dao_heart_bonus.pct;
    }
    if (rate < 1 && g.LS.path) rate -= g.LS.path.xinmoPenalty(s.xinmo || 0);
    // 难度修正：困难档冲关更凶险，简单档更稳
    if (rate < 1) rate += difficulty.fail_rate_add || 0;
    rate += heirloomValue('bt_add');
    return Math.max(0.1, Math.min(1, rate));
  }

  /* ── 保命装与死亡链（甲 §6/§8 + 乙批驳三的统一入口） ── */
  function relicOf(id) { const r = S().relics; return !!(r && r[id] && !r[id + '_broken'] && !(id === 'huanhunjia' && r.huanhunjia_used)); }
  function getTalentLv(id) { const b = S().prestige && S().prestige.bought; return b ? b.filter(x => x === id).length : 0; }
  function xinmoOf() { const v = S().xinmo; return typeof v === 'number' ? v : 0; }
  function diwenCount() { const v = S().diwen; return typeof v === 'number' ? v : 0; }
  function causeText(cause) {
    return ({ tribulation: '殒于天劫', emperor: '殒于帝劫', battle: '殒于邪修之手', event: '身死道消' })[cause] || '身死道消';
  }

  /** 死亡判定链：名刀（碎裂免死、降级）→ 还魂甲（一世一次、降级）→ 真死（强制转生）。
   *  cause: 'tribulation'|'emperor'|'battle'|'event'；返回 'mingdao'|'huanhun'|'death' */
  function resolveDeath(cause) {
    const s = S();
    s.relics = s.relics || {};
    if (s.relics.mingdao && !s.relics.mingdao_broken) {
      s.relics.mingdao_broken = true;
      if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('【名刀·司命】替主碎裂——刀鸣如泣，这一劫，免了！（花半价可重铸）');
      return 'mingdao';
    }
    if (s.relics.huanhunjia && !s.relics.huanhunjia_used) {
      s.relics.huanhunjia_used = true;
      if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('【九转还魂甲】裹住魂光——肉身虽陨，你从死亡里硬生生走了回来！（一世一次）');
      return 'huanhun';
    }
    if (g.LS.events && g.LS.events.chronicle) g.LS.events.chronicle('event', { title: causeText(cause), choice: '形神俱灭' });
    if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast(causeText(cause) + '——形神俱灭，堕入轮回。传承点照常结算。');
    doRebirth(true, { death: true });
    return 'death';
  }

  /** 组合数（九重雷劫过率用） */
  function combi(n, k) { let r = 1; for (let i = 0; i < k; i++) r = r * (n - i) / (i + 1); return r; }
  /** 落空不超过 miss 道的概率（p = 每道过率） */
  function binomAtMost(n, miss, p) {
    let acc = 0;
    for (let k = 0; k <= miss; k++) acc += combi(n, k) * Math.pow(1 - p, k) * Math.pow(p, n - k);
    return acc;
  }

  /** 帝劫数值（面板与引擎唯一出处，不消耗任何状态；extraBonus 供面板试算破障丹） */
  function emperorOdds(extraBonus) {
    const s = S();
    const tb = (BAL().breakthrough && BAL().breakthrough.tribulation) || {};
    let p = tb.base_p != null ? tb.base_p : 0.70;
    if (s.bt && s.bt.breakthrough_bonus) p += s.bt.breakthrough_bonus;
    p += getTalentLv('tiandao_qin') * 0.04 + diwenCount() * 0.02;
    const xm = xinmoOf();
    if (xm >= 85) p -= 0.20; else if (xm >= 60) p -= 0.12; else if (xm >= 30) p -= 0.06;
    if (extraBonus) p += extraBonus;
    p = Math.max(0.55, Math.min(tb.cap != null ? tb.cap : 0.85, p));
    const strikes = tb.strikes || 9;
    const layers = (tb.death_layers || 2) + (relicOf('mingdao') ? 1 : 0);
    return { p: p, strikes: strikes, layers: layers, pass: binomAtMost(strikes, layers, p),
             perStrikeLoss: tb.per_strike_xp_loss != null ? tb.per_strike_xp_loss : 0.3, hasMingdao: relicOf('mingdao') };
  }

  /** 大帝单独判定每道天雷，容错及丹药增益沿用本次出关时的面板口径。 */
  function emperorTribulation(next, odds, rewardMult) {
    const s = S();
    const p = odds.p;
    const allowLayers = odds.layers;
    const results = [];
    for (let i = 0; i < odds.strikes; i++) results.push(Math.random() < p);
    const fails = results.filter(x => !x).length;
    const survived = fails <= allowLayers;
    const finish = afterTribulation(next, () => {
      if (survived) {
        settleBreakthrough(next, true, { rewardMult });
      } else {
        // 帝劫失败最多结算三层劫伤，不附加普通冲关的走火减产。
        const layers = Math.min(fails, 3);
        for (let i = 0; i < layers; i++) s.resources.xiufu *= 1 - odds.perStrikeLoss;
        const how = resolveDeath('emperor');
        if (how === 'death') return; // 强制转生已发生
        const cooldown = BAL().breakthrough?.fail_cooldown_s ?? 30;
        s.bt.fail_streak = (s.bt.fail_streak || 0) + 1;
        s.bt.fail_cooldown_until = Date.now() + cooldown * 1000;
        const text = '天雷落空 ' + fails + ' 道，结算 ' + layers + ' 层劫伤。' +
          (how === 'mingdao' ? '名刀碎裂护你一命' : '还魂甲裹魂还阳') + '，回飞升境重整旗鼓。';
        g.LS.ui?.showFailOverlay?.('帝 劫 未 渡', text, false, { xpLeft: Math.floor(s.resources.xiufu), cooldown });
        if (g.LS.save) g.LS.save.save();
      }
    });
    if (g.LS.ui && g.LS.ui.playEmperorTribulation) g.LS.ui.playEmperorTribulation(p, results, survived, finish, odds.layers);
    else finish();
    return survived;
  }

  function doBreakthrough(opts) {
    if (!canBreakthrough()) return false;
    const next = nextRealm();
    const s = S();
    const bal = BAL();
    const bt = bal.breakthrough || {};
    const now = Date.now();

    // 先查齐所有门槛，再一次性结算护法与已经服下的丹药。缺丹或冷却中不扣任何加成。
    let pillBonus = 0;
    if (opts?.usePill) {
      const order = bal.pills?.quality?.keys || ['劣', '凡', '灵', '珍', '仙'];
      const key = order.map(q => 'pozhang_' + q).find(k => s.pill_stock?.[k] >= 1);
      if (!key || !bt.pill_guard) return false;
      s.pill_stock[key] -= 1;
      if (s.pill_stock[key] <= 0) delete s.pill_stock[key];
      pillBonus = bt.pill_guard.rate_add || 0;
    }
    s.bt = s.bt || {};
    const tactic = bt.tactics?.[opts?.tactic || 'normal'];
    const rewardMult = tactic?.reward_mult ?? 1;
    const odds = next.index >= 10 && !opts?.skipTribulation ? emperorOdds(pillBonus) : null;
    const dfc = g.LS.economy?.difficultyCfg?.() || {};
    let rate = breakthroughRate(next, dfc) + (tactic?.rate_add || 0) + pillBonus + (s.bt.breakthrough_bonus || 0);
    // 旧档或换道可能带着普通必成进入帝劫。帝劫不适用也不扣除这次保底。
    const guaranteed = !odds && !!s.bt.guaranteed;
    s.bt.breakthrough_bonus = 0;
    if (guaranteed) s.bt.guaranteed = false;
    // 故人护法或搅局只影响下一次普通突破，不改变帝劫的逐道过率。
    if (!odds && s.bt.visitor_effect) {
      rate += bal.visitors?.[s.bt.visitor_effect + '_rate_add'] || 0;
      s.bt.visitor_effect = '';
    }
    // 元婴起，普通冲关可能被心魔侵扰。帝劫的心魔惩罚已在 emperorOdds 中计算。
    let xinmoHit = false;
    const xmCfg = bal.xinmo || {};
    const effectiveXinmo = (s.xinmo || 0) * (1 - (g.LS.path ? g.LS.path.xinmoSuppress() : 0));
    const xinmoChance = (xmCfg.intrusion_base || 0.05)
      + (xmCfg.intrusion_xinmo_add || 0.10) * Math.min(1, effectiveXinmo / (xmCfg.intrusion_cap_xinmo || 60))
      + (dfc.qihuo_add || 0);
    if (!odds && next.index >= 3 && !guaranteed && !opts?.skipTribulation && Math.random() < Math.max(0.05, xinmoChance)) {
      xinmoHit = true;
      rate -= xmCfg.intrusion_rate_penalty || 0.15;
      if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('冲关在即，一缕心魔悄然缠上识海——这一关，格外凶险。');
    }
    rate = Math.max(0.05, Math.min(1, rate));
    if (!guaranteed && (s.xinmo || 0) >= 85 && !opts?.skipTribulation
        && Math.random() < (xmCfg.rage_chance || 0.15)) {
      s.resources.xiufu *= 1 - (xmCfg.rage_xiufu_loss_pct || 0.5);
      s.bt.fail_cooldown_until = now + (bt.fail_cooldown_s || 30) * 1000;
      if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('心魔暴走，修为骤失一半，冲关被迫中断。');
      if (g.LS.save && g.LS.save.save) g.LS.save.save();
      return false;
    }
    if (odds) return emperorTribulation(next, odds, rewardMult);
    const streak = s.bt.fail_streak || 0;
    const success = !!opts?.forceSuccess || guaranteed || streak >= (bt.pity_success || 3) - 1 || Math.random() < rate;
    const attempt = { rewardMult, streak, xinmoHit, dfc, skipDeath: opts?.skipDeath };
    const settle = () => settleBreakthrough(next, success, attempt);

    if (next.index >= 2 && g.LS.ui?.playTribulation && !opts?.skipTribulation) {
      g.LS.ui.playTribulation(success, afterTribulation(next, settle));
      return success;
    }
    return settle();
  }

  function settleBreakthrough(next, success, { rewardMult, streak, xinmoHit, dfc, skipDeath }) {
    const s = S(), bal = BAL(), bt = bal.breakthrough || {}, now = Date.now();
    if (!success) {
      // ── 失败分支（数值代价显式呈现给玩家） ──
      s.resources.xiufu = Math.max(0, s.resources.xiufu * (bt.fail_keep_xp_ratio != null ? bt.fail_keep_xp_ratio : 0.5));
      s.bt.fail_streak = streak + 1;
      s.bt.fail_cooldown_until = now + (bt.fail_cooldown_s || 30) * 1000;
      const texts = (bal.stagnation && bal.stagnation.texts) || {};
      let isQihuo = false;
      if (bt.qihuo) {
        let q = (bt.qihuo.base_chance || 0.25) + next.index * (bt.qihuo.chance_growth_per_realm || 0.05);
        if (dfc.qihuo_add) q += dfc.qihuo_add; // 难度修正：困难档更容易走火
        q = Math.max(0, Math.min(q, bt.qihuo.max_chance || 0.5));
        if (Math.random() < q) {
          // 护心镜（市集所备）：真要走火时挡下这一劫——修为照扣（上面失败那半已扣），走火免落、debuff 不落，镜子碎（用后即销）。
          // 注意必须在这里拦：debuff 一旦加进 buffs 就撤不掉了，镜子会变成白碎。
          if (typeof s.huxinjing === 'number' && s.huxinjing > 0) {
            s.huxinjing -= 1;
            if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('【护心镜】替你受了这一记真气逆冲——镜子碎裂，走火免落（余 ' + s.huxinjing + ' 面）。', 4200);
          } else {
            isQihuo = true;
            s.resources.xiufu *= (1 - (bt.qihuo.xp_loss_ratio || 0.5));
            g.LS.state.addBuff({
              id: 'qihuo_debuff',
              mult: bt.qihuo.debuff_mult || 0.5,
              ts_end: now + g.LS.util.randInt(bt.qihuo.debuff_duration_s_min || 120, bt.qihuo.debuff_duration_s_max || 300) * 1000
            });
          }
        }
      }
      const title = isQihuo ? (texts.qihuo_title || '走火入魔') : (texts.fail_title || '突破未成');
      const text = isQihuo ? (texts.qihuo_text || '') : (texts.fail_text || '');
      // 难度配置是成功率修正，作用于走火后的死亡风险时方向相反。
      if (isQihuo && next.index >= 2 && next.index < 10 && !skipDeath) {
        const dc = bt.death || {};
        let dr = (dc.base != null ? dc.base : 0.05) + next.index * (dc.per_realm != null ? dc.per_realm : 0.02);
        const xm = xinmoOf();
        dr *= (dc.xinmo_mult || [1, 2, 3])[xm >= 85 ? 2 : (xm >= 60 ? 1 : 0)];
        dr -= dfc.fail_rate_add || 0;
        if (Math.random() < Math.max(0, dr)) {
          const how = resolveDeath('tribulation');
          if (how === 'death') return false; // 形神俱灭：强制转生已发生
          if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('在生死一线走了回来——但伤势已定，修为十不存一。');
        }
      }
      const details = {
        xpLeft: Math.floor(s.resources.xiufu),
        qihuo: isQihuo,
        cooldown: Math.ceil((bt.fail_cooldown_s || 30))
      };
      if (g.LS.ui && g.LS.ui.showFailOverlay) g.LS.ui.showFailOverlay(title, text, isQihuo, details);
      // 修炼迟滞（轻档 debuff，可用修为磨净或清心丹）：普通失败三成概率落下病根
      if (!isQihuo && Math.random() < 0.30) {
        g.LS.state.addBuff({ id: 'chidun_debuff', mult: 0.8, cure: 'xp|pill', ts_end: now + 300 * 1000 });
        if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('落下了病根：修炼迟滞（产量−20%）。可用修为温养冲刷，或服清心丹。');
      }
      if (g.LS.ui && g.LS.ui.pushLog) {
        g.LS.ui.pushLog({ title, choice: '冲关' + next.name + '失利', gainText: isQihuo ? '真气逆行，产量受挫' : '修为保留过半，稍作调息' });
      }
      if (g.LS.events) g.LS.events.chronicle(isQihuo ? 'qihuo' : 'event', { title, choice: '冲关失利' });
      if (g.LS.save && g.LS.save.save) g.LS.save.save();
      return false;
    }

    // ── 成功分支 ──
    // 只消耗本次突破门槛；提前积攒出的溢出修为带入下一境界。
    s.resources.xiufu = Math.max(0, s.resources.xiufu - next.need_xp);
    s.realm.index = next.index;
    const weapon = ((bal.cultivation || {}).weapons || []).find(item => item.id === s.equip.weapon);
    if (weapon && weapon.path === 'xie' && weapon.mo_cost && weapon.mo_cost.xinmo_per_breakthrough) {
      s.xinmo = Math.min(100, (s.xinmo || 0) + weapon.mo_cost.xinmo_per_breakthrough);
    }
    s.prestige.lifetime_best_realm = Math.max(s.prestige.lifetime_best_realm, next.index);
    if (s.bt) s.bt.fail_streak = 0;
    if (s.stagnation) { s.stagnation.since = now; s.stagnation.fired_for_realm = -1; } // 停滞计时重置
    if (g.LS.events) g.LS.events.chronicle('breakthrough', { name: next.name });
    // 飞升：本世山志刻碑
    if ((next.traits || []).indexOf('ascension') !== -1 && g.LS.events) g.LS.events.carveStele();
    if (next.reward_lingshi) s.resources.lingshi += Math.floor(next.reward_lingshi * rewardMult);
    s.stats.breakthroughs += 1;
    // 心魔被压下的余韵
    if (xinmoHit && g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('心魔在气海翻腾——你咬牙把它压了下去，有惊无险。');
    // 境界引导：破境后逐屏交代这层新开了什么。过场是「点击才关」的，
    // 所以先轮询等它关掉，再弹向导（别让两张大图叠一起）。
    if (g.LS.ui && g.LS.ui.showRealmUnlockGuide) {
      const waitOverlay = () => {
        if (S() !== s || s.realm.index !== next.index || s.path === 'xie') return;
        if (document.getElementById('breakthrough-overlay')) { setTimeout(waitOverlay, 400); return; }
        g.LS.ui.showRealmUnlockGuide(next.index);
      };
      setTimeout(waitOverlay, 1200);
    }
    // 新解锁建筑标记（卡片"新"角标置顶 30 秒）
    if (g.LS.ui && g.LS.ui.markNewBuildings) g.LS.ui.markNewBuildings(next.unlock_buildings || []);
    if (g.LS.ui && g.LS.ui.showBreakthroughOverlay) {
      const bt2 = (bal.realm_break_text || []).find(x => x.index === next.index);
      const gain = Math.floor(next.reward_lingshi * rewardMult);
      const gainText = gain ? '灵石 +' + g.LS.util.fmt(gain) : '';
      g.LS.ui.showBreakthroughOverlay(bt2 ? bt2.text : next.name, gainText, next.index);
    }
    if (g.LS.ui && g.LS.ui.pushLog) {
      const gain2 = Math.floor(next.reward_lingshi * rewardMult);
      g.LS.ui.pushLog({ title: '破境 · ' + next.name, choice: '境界精进', gainText: gain2 ? '灵石 +' + g.LS.util.fmt(gain2) : '' });
    }
    // 飞升 / 化神解锁转生的说明已并入破境向导（见 showRealmUnlockGuide），此处不再重复弹
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return true;
  }

  function unlockedBuildingIds() {
    if (S().path === 'xie' && g.LS.path && g.LS.path.moIndex) return BAL().mo_buildings.filter(b => (b.unlock_mo_realm || 0) <= g.LS.path.moIndex()).map(b => b.id);
    return BAL().buildings.filter(b => b.unlock_realm <= S().realm.index).map(b => b.id);
  }

  function unlockedEventPools() {
    const index = S().path === 'xie' && g.LS.path && g.LS.path.moIndex ? g.LS.path.moIndex() : S().realm.index;
    return BAL().pools.filter(p => p.unlock_realm <= index).map(p => p.id);
  }

  /* ── 转生 ── */

  function canRebirth() {
    const s = S();
    if (s.path === 'xie') return ((s.mo_realm || {}).index || 0) >= ((BAL().mo_realms || []).length - 1); // 魔道：晋至天魔方可轮回
    return s.realm.index >= (BAL().prestige.unlock_realm_index || 4); // 正道：修至化神方可轮回
  }

  /** 传承点 = floor( 10 × n × (n+1) ÷ 2 × 0.8^次数 )，n=本次最高境界段数；渡劫被动 ×1.2 */
  function rebirthGain() {
    const s = S();
    const f = BAL().prestige.points_formula;
    const n = (s.prestige.lifetime_best_realm || 0) + 1;
    const dim = Math.max(f.dimin_floor || 0.5, Math.pow(f.dimin, s.prestige.count || 0));
    let pts = Math.floor(f.base * n * (n + 1) / 2 * dim);
    const legacyPoints = heirloomValue('points_mult');
    if (legacyPoints > 0) pts = Math.floor(pts * legacyPoints);
    if (s.prestige.lifetime_best_realm >= 8) pts = Math.floor(pts * (f.dujie_mult || 1.2)); // 渡劫被动
    if (s.prestige.lifetime_best_realm >= 10) pts = Math.floor(pts * (f.dadi_mult || 1.3)); // 大帝被动（与渡劫叠乘）
    // 魔碑加成属于实际到账额。预览和转生只用这一处计算，避免预览少算或结算重复乘。
    if (s.path === 'xie') pts = Math.floor(pts * (1 + (BAL().path?.xie?.rebirth_gain_per_entry || 0) * (s.xie_steles || 0)));
    return pts;
  }

  function backupForRebirth(death) {
    // 取转生前的即时进度。不要把上一次自动存档或损坏的主档写进备份。
    let saved = false;
    try { saved = !!g.LS.save?.backupRaw?.(JSON.stringify(S())).ok; }
    catch (e) { /* 无法序列化时也保留本世 */ }
    if (g.LS.ui && g.LS.ui.toast) {
      const failed = death ? '本世未能备份，仍按原规则转生。' : '备份失败，本世进度已保留。请先导出存档并检查存储空间。';
      g.LS.ui.toast(saved ? '本世存档已封存备份（设置页可导出留档）。' : failed);
    }
    return saved;
  }

  function doRebirth(force, opts) {
    const bal = BAL();
    if (!force && !canRebirth()) return false;
    const gain = rebirthGain();
    const s = S();
    // force 还用于代际传承，只能绕过境界门槛。唯有真正死亡才必须继续结算。
    const death = opts && opts.death === true;
    if (typeof document !== 'undefined' && !backupForRebirth(death) && !death) return false;

    if (!s.karma_legacy) s.karma_legacy = {};
    Object.keys(s.tags || {}).forEach(k => {
      const t = s.tags[k];
      if (t && t.weight >= 1) {
        const leg = s.karma_legacy[k] || { worlds: 0, last_stance: t.stance };
        leg.worlds += 1;
        leg.last_stance = t.stance;
        s.karma_legacy[k] = leg;
      }
    });
    if (g.LS.events) g.LS.events.carveStele();
    g.LS.events && g.LS.events.chronicle && g.LS.events.chronicle('rebirth', {});

    const fresh = g.LS.state.NEW_STATE();
    if (Array.isArray(s.persistent_curses) && s.persistent_curses.length) {
      const redeemed = s.prestige.lifetime_best_realm >= 8 && s.dao_heart >= 50;
      if (redeemed) {
        const idx = s.persistent_curses.indexOf('danyin');
        if (idx !== -1) s.persistent_curses.splice(idx, 1);
        if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('前尘心障，随这一世的证道烟消云散。');
      } else {
        fresh.persistent_curses = s.persistent_curses.slice();
        if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('心障随记忆一同转世——来世需以身证道方解。');
      }
    }

    const keepPrestige = s.prestige;
    const keepTags = s.tags;
    const keepDao = s.dao_heart;
    const keepStats = s.stats;
    const keepSettings = s.settings;
    fresh.created_at = s.created_at;
    fresh.realm.index = 0;
    fresh.path = 'zheng';
    fresh.prestige = keepPrestige;
    fresh.prestige.count += 1;
    fresh.prestige.prestige_count = fresh.prestige.count;
    fresh.stats = keepStats;
    fresh.stats.prestige_count = fresh.prestige.count;
    fresh.tags = keepTags;
    fresh.dao_heart = keepDao;
    fresh.settings = keepSettings;
    fresh.seen_update = s.seen_update || '';
    // 夜渡图录跟随账号进度，轮回不会重置首渡奖励，未完成的航线也保留。
    fresh.ferry = s.ferry || null;
    fresh.collection = s.collection || {};
    fresh.chain_seen = s.chain_seen || {};
    fresh.steles = s.steles || [];
    fresh.chronicle_lines = s.chronicle_lines || [];
    fresh.karma_legacy = s.karma_legacy || {};
    fresh.xie_steles = s.xie_steles || 0;
    fresh.lineage = Array.isArray(s.lineage) ? s.lineage.slice(-50) : [];
    fresh.inheritance = null;
    fresh.heirloom = null;
    fresh.successor_id = null;
    fresh.prestige.lifetime_best_realm = 0;
    fresh.prestige.first_event_after_rebirth = fresh.prestige.bought.indexOf('qianshijiyuan') !== -1;
    fresh.prestige.points += gain;
    fresh.prestige.total_points += gain;
    fresh.rebirth_at = Date.now();

    const succession = opts && opts.inheritance;
    if (succession && g.LS.disciples && g.LS.disciples.makeSuccessor) {
      const source = succession.source || g.LS.disciples.active()[0];
      const heir = g.LS.disciples.makeSuccessor(source, succession, (s.generation || 0) + 1);
      if (heir) {
        fresh.generation = (s.generation || 0) + 1;
        fresh.heirloom = Object.assign({}, succession.heirloom || {});
        fresh.inheritance = {
          generation: fresh.generation,
          path: s.path,
          source_id: source && source.id || null,
          heir_name: heir.name,
          trait: succession.trait || null,
          skill: succession.skill || null,
          ending: succession.ending || null
        };
        fresh.successor_id = heir.id;
        fresh.disciples = [heir];
        fresh.lineage.push({
          generation: fresh.generation,
          path: s.path,
          heir: heir.name,
          trait: succession.trait || null,
          skill: succession.skill || null,
          ending: succession.ending || null,
          dao_heart: Math.round(s.dao_heart || 0)
        });
      }
    }

    const capLv = fresh.prestige.bought.filter(x => x === 'chushiziben').length;
    if (capLv > 0) {
      const capTable = [[500, 100], [2500, 800], [10000, 3000]];
      const [qi0, ls0] = capTable[Math.min(capLv, 3) - 1];
      fresh.resources.lingqi += qi0;
      fresh.resources.lingshi += ls0;
    }
    if (fresh.heirloom && Number(fresh.heirloom.qi_mult) > 0) fresh.resources.lingqi *= fresh.heirloom.qi_mult;
    fresh.spirit_root = g.LS.state.rollSpiritRoot ? g.LS.state.rollSpiritRoot(succession && succession.heirloom && succession.heirloom.root_luck || 0) : fresh.spirit_root;
    g.LS.S = fresh;
    if (fresh.disciples.length && g.LS.disciples && g.LS.disciples.syncLegacy) g.LS.disciples.syncLegacy();
    if (g.LS.ui && g.LS.ui.pushLog) g.LS.ui.pushLog({ title: '转世', choice: bal.texts.rebirth_after_log, gainText: '传承点 +' + gain });
    if (g.LS.ui && g.LS.ui.renderAll) g.LS.ui.renderAll();
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return gain;
  }

  g.LS.realm = {
    realmInfo, realmMult, canBreakthrough, doBreakthrough, breakthroughRate, emperorOdds,
    unlockedBuildingIds, unlockedEventPools,
    canRebirth, rebirthGain, doRebirth
  };
})(typeof window !== 'undefined' ? window : globalThis);
