/**
 * path.js —— 正邪路线、血煞、魔道建筑与独立魔道境界。
 */
(function (g) { 'use strict';
  g.LS = g.LS || {};

  function BAL() { return g.LS.BAL; }
  function S() { return g.LS.S; }
  function cfg() { return BAL().path || {}; }
  function xieCfg() { return cfg().xie || {}; }
  function realms() { return BAL().mo_realms || []; }
  function isXie() { return S().path === 'xie'; }

  function moIndex() {
    const s = S();
    const raw = s.mo_realm && typeof s.mo_realm === 'object' ? s.mo_realm.index : s.mo_realm;
    const current = Number(raw);
    const legacy = Number(s.mo_realm_index);
    const value = isFinite(current) ? current : (isFinite(legacy) ? legacy : 0);
    return Math.max(0, Math.min(realms().length - 1, Math.floor(value || 0)));
  }

  function clearRouteRoles(path) {
    if (!g.LS.disciples || !g.LS.disciples.roleDef) return;
    for (const disciple of g.LS.disciples.active()) {
      const def = g.LS.disciples.roleDef(disciple.role);
      if (disciple.role && (!def || (def.path && def.path !== path))) {
        disciple.role = null;
        disciple.role_ready_day = 0;
        disciple.battle_selected = false;
      }
    }
  }

  function addXuesha(amount) {
    const cap = (BAL().xuesha && BAL().xuesha.cap) || Number.MAX_SAFE_INTEGER;
    S().xuesha = g.LS.util.clamp((S().xuesha || 0) + amount, 0, cap);
    return S().xuesha;
  }

  function moRealm() {
    return realms()[moIndex()] || null;
  }

  function xinmoSuppress() {
    if (!isXie()) return 0;
    const index = moIndex();
    let total = 0;
    for (let i = 0; i <= index && i < realms().length; i++) total += realms()[i].xinmo_suppress || 0;
    const cap = xieCfg().xinmo_suppress_cap == null ? 0.70 : xieCfg().xinmo_suppress_cap;
    return Math.min(cap, total);
  }

  function xinmoPenalty(xinmo) {
    const value = xinmo == null ? (S().xinmo || 0) : xinmo;
    const base = value >= 85 ? 0.20 : (value >= 60 ? 0.12 : (value >= 30 ? 0.05 : 0));
    return base * (1 - xinmoSuppress());
  }

  function enterXie(deep) {
    const s = S(), enter = cfg().enter || {}, xc = xieCfg();
    if (isXie()) return { ok: false, msg: '你已在魔道之中。' };
    if (s.flags && s.flags[enter.refuse_flag || 'refused_dark']) return { ok: false, msg: '此世已亲手关上这扇门。' };
    if ((s.xinmo || 0) < (enter.xinmo_min || 50)) return { ok: false, msg: '心魔不足，还差 ' + Math.ceil((enter.xinmo_min || 50) - (s.xinmo || 0)) + ' 点。' };
    s.path = 'xie';
    clearRouteRoles('xie');
    s.mo_realm = { index: 0, progress: 0 };
    s.mo_realm_index = 0;
    s.mo_realm_version = 2;
    s.xie_chapter = Math.max(1, s.xie_chapter || 0);
    s.xie_idx = 0;
    s.xie_claimed = s.xie_claimed || {};
    s.xie_steles = (s.xie_steles || 0) + 1;
    if (deep && xc.deep_optional) {
      s.resources.xiufu = Math.max(0, (s.resources.xiufu || 0) * (1 - (xc.deep_daoxing_cost || 0)));
      s.xinmo = Math.max(s.xinmo || 0, xc.deep_xinmo || 85);
    }
    if (g.LS.events && g.LS.events.chronicle) g.LS.events.chronicle('xie_enter', { name: (realms()[0] || {}).name || '炼血' });
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { ok: true, msg: deep ? '血门洞开，你舍去三成修为，直坠入魔之境。' : '旧路在身后合拢。魔道第一阶：炼血。' };
  }

  function refuseDark() {
    const s = S(), flag = ((cfg().enter || {}).refuse_flag || 'refused_dark');
    s.flags = s.flags || {};
    s.flags[flag] = 1;
    return { ok: true, msg: '你熄了灯。此世，那人不会再来。' };
  }

  function exitXie() {
    const s = S(), exit = xieCfg().exit || {};
    if (!isXie()) return { ok: false, msg: '你本在正道，无俗可还。' };
    if ((s.xinmo || 0) > (exit.xinmo_max == null ? 29 : exit.xinmo_max)) return { ok: false, msg: '心魔未净，须降至 ' + exit.xinmo_max + ' 以下。' };
    s.path = 'zheng';
    clearRouteRoles('zheng');
    s.xuesha = 0;
    s.xinmo = 0;
    s.mo_buildings_level = {};
    s.mo_cards_owned = [];
    s.mo_cost_days = 0;
    const cul = BAL().cultivation || {};
    for (const kind of ['weapon', 'technique']) {
      const list = kind === 'weapon' ? (cul.weapons || []) : (cul.techniques || []);
      const equipped = list.find(item => item.id === (s.equip || {})[kind]);
      if (equipped && equipped.path === 'xie') s.equip[kind] = null;
    }
    if (g.LS.state && g.LS.state.changeDaoHeart) g.LS.state.changeDaoHeart(-(exit.daoxin_penalty || 0));
    if (g.LS.events && g.LS.events.chronicle) g.LS.events.chronicle('xie_exit', {});
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { ok: true, msg: '你封存魔道建筑，散尽血煞，重归正道。' };
  }

  function buildingDef(id) { return (BAL().mo_buildings || []).find(item => item.id === id) || null; }
  function buildingLevel(id) { return Number((S().mo_buildings_level || {})[id]) || 0; }
  function buildingUnlocked(def) {
    if (!def || !isXie()) return false;
    if (def.unlock_path && def.unlock_path !== S().path) return false;
    if (moIndex() < (def.unlock_mo_realm || 0)) return false;
    return true;
  }
  function buildingCost(id) {
    const def = buildingDef(id);
    if (!def) return null;
    const level = buildingLevel(id), out = {};
    for (const key in def.base_cost) {
      const growth = (def.cost_growth_by_resource && def.cost_growth_by_resource[key]) || def.cost_growth;
      out[key] = Math.floor(def.base_cost[key] * Math.pow(growth, level));
    }
    return out;
  }
  function canAfford(cost) {
    if (!cost) return false;
    for (const key in cost) {
      const value = key === 'xuesha' ? (S().xuesha || 0) : (S().resources[key] || 0);
      if (value < cost[key]) return false;
    }
    return true;
  }
  function buyBuilding(id) {
    const def = buildingDef(id), cost = buildingCost(id), s = S();
    if (!buildingUnlocked(def)) return { ok: false, msg: '尚未解锁这座魔道建筑。' };
    if (!canAfford(cost)) return { ok: false, msg: '魔晶或血煞不足。' };
    for (const key in cost) {
      if (key === 'xuesha') s.xuesha -= cost[key];
      else s.resources[key] -= cost[key];
    }
    s.mo_buildings_level = s.mo_buildings_level || {};
    s.mo_buildings_level[id] = buildingLevel(id) + 1;
    if (id === 'xueshafang' && s.ability_cd) delete s.ability_cd.ganji;
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { ok: true, msg: def.name + '升至 ' + s.mo_buildings_level[id] + ' 级。' };
  }

  function buyMoCard(id) {
    const s = S(), cards = ((((BAL().cultivation || {}).battle_cards || {}).my_cards) || []);
    const card = cards.find(item => item.id === id && item.path === 'xie');
    if (!isXie() || !card) return { ok: false, msg: '魔功不应现于此世。' };
    if ((card.unlock_mo_realm || 0) > moIndex()) return { ok: false, msg: '魔道境界尚不足以承受此术。' };
    if (card.default) return { ok: false, msg: '此术已烙入血脉。' };
    s.mo_cards_owned = s.mo_cards_owned || [];
    if (s.mo_cards_owned.indexOf(card.id) !== -1) return { ok: false, msg: '此术已经参悟。' };
    if ((s.resources.lingshi || 0) < (card.price || 0) || (s.xuesha || 0) < (card.xuesha_cost || 0)) return { ok: false, msg: '魔晶或血煞不足。' };
    s.resources.lingshi -= card.price || 0;
    s.xuesha -= card.xuesha_cost || 0;
    s.mo_cards_owned.push(card.id);
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { ok: true, msg: '已参悟「' + card.name + '」。' };
  }

  function buyMoEquipment(id, kind) {
    const s = S(), key = kind === 'technique' ? 'techniques' : 'weapons';
    const item = ((BAL().cultivation || {})[key] || []).find(entry => entry.id === id && entry.path === 'xie');
    if (!isXie() || !item) return { ok: false, msg: '魔物不应现于此世。' };
    if (!item.sold_at || buildingLevel(item.sold_at) <= 0) return { ok: false, msg: '对应魔道建筑尚未建成。' };
    const ownedKey = kind === 'technique' ? 'techniques_owned' : 'weapons_owned';
    s[ownedKey] = s[ownedKey] || [];
    if (s[ownedKey].indexOf(item.id) !== -1) { s.equip[kind] = item.id; return { ok: true, msg: '已装备「' + item.name + '」。' }; }
    if ((s.resources.lingshi || 0) < (item.price || 0) || (s.xuesha || 0) < (item.xuesha_cost || 0)) return { ok: false, msg: '魔晶或血煞不足。' };
    s.resources.lingshi -= item.price || 0;
    s.xuesha -= item.xuesha_cost || 0;
    s[ownedKey].push(item.id);
    s.equip[kind] = item.id;
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { ok: true, msg: '已购得并装备「' + item.name + '」。' };
  }

  function xueshaRate(opts) {
    if (!isXie()) return 0;
    if (g.LS.economy && g.LS.economy.computePerSecond) {
      return Math.max(0, Number(g.LS.economy.computePerSecond('xuesha', opts)) || 0);
    }
    let base = 0;
    for (const def of (BAL().mo_buildings || [])) {
      const rate = def.effects && def.effects.rate ? Number(def.effects.rate.xuesha || 0) : 0;
      if (rate > 0) base += rate * buildingLevel(def.id);
    }
    return base * ((moRealm() && moRealm().xuesha_rate_mult) || 1);
  }

  function growthMult() {
    if (!isXie()) return 1;
    return (moRealm() && moRealm().growth_mult) || 1;
  }

  function tick(dt, opts) {
    if (!(dt > 0) || !isXie()) return;
    const s = S();
    addXuesha(xueshaRate(opts) * dt);
    const banner = buildingDef('hunhfan');
    const perMin = banner && banner.effects ? (banner.effects.xinmo_per_min || 0) : 0;
    if (perMin && buildingLevel('hunhfan')) s.xinmo = Math.min(100, (s.xinmo || 0) + perMin * buildingLevel('hunhfan') * dt / 60);
    const cul = BAL().cultivation || {};
    const tech = (cul.techniques || []).find(item => item.id === (s.equip && s.equip.technique));
    if (tech && tech.path === 'xie' && tech.mo_cost && tech.mo_cost.daoxin_per_game_year) {
      const gt = BAL().game_time || {};
      const yearDays = (gt.months_per_year || 12) * (gt.days_per_month || 30);
      s.mo_cost_days = (s.mo_cost_days || 0) + dt * (gt.day_per_second || 1);
      while (s.mo_cost_days >= yearDays) {
        s.mo_cost_days -= yearDays;
        g.LS.state.changeDaoHeart(tech.mo_cost.daoxin_per_game_year);
      }
    }
  }

  function moNeed(index) {
    const targetIndex = Number(index);
    if (!isFinite(targetIndex)) return null;
    const target = realms()[Math.floor(targetIndex)];
    if (!target) return null;
    const normal = BAL().realms || [];
    const nextZheng = normal[Math.min(normal.length - 1, (S().realm.index || 0) + 1)] || normal[S().realm.index] || {};
    const baseNeed = Number(nextZheng.need_xp);
    return {
      xiufu: Math.max(1, Math.floor((isFinite(baseNeed) ? baseNeed : 1) * (target.need_xp_mult || 1))),
      xuesha: Math.max(0, Number(target.need_xuesha) || 0),
      targetIndex: Math.floor(targetIndex),
      targetName: target.name || ''
    };
  }
  function moBreakthroughRate() {
    const bc = xieCfg().breakthrough || {};
    const bt = S().bt || {};
    if (bt.guaranteed || (bt.fail_streak || 0) >= (bc.pity_success ?? 3) - 1) return 1;
    const base = bc.base == null ? 0.80 : bc.base;
    const penalty = g.LS.path && g.LS.path.xinmoPenalty ? g.LS.path.xinmoPenalty(S().xinmo || 0) : 0;
    const legacy = Number((S().heirloom || {}).bt_add || 0);
    // 破障丹、破障符与假丹均在封顶前计入。只查看成功率不消耗药力。
    const bonus = Number(bt.breakthrough_bonus || 0);
    const visitor = BAL().visitors?.[bt.visitor_effect + '_rate_add'] || 0;
    return Math.max(0.10, Math.min(bc.cap ?? 0.95, base - penalty + legacy + bonus + visitor));
  }
  function finishMoBreakthrough(targetIndex) {
    const target = realms()[targetIndex];
    if (!target) return { ok: false, msg: '已至天魔之巅。' };
    const s = S();
    s.mo_realm = { index: targetIndex, progress: 0 };
    s.mo_realm_index = targetIndex;
    s.mo_realm_version = 2;
    s.mo_pending_breakthrough = null;
    s.stats = s.stats || {};
    s.stats.breakthroughs = (s.stats.breakthroughs || 0) + 1;
    s.prestige = s.prestige || { lifetime_best_realm: 0 };
    s.prestige.lifetime_best_realm = Math.max(s.prestige.lifetime_best_realm || 0, targetIndex);
    s.bt = s.bt || {};
    s.bt.fail_streak = 0;
    s.bt.fail_cooldown_until = 0;
    if (g.LS.events && g.LS.events.chronicle) g.LS.events.chronicle('breakthrough', { name: target.name });
    if (targetIndex === realms().length - 1 && g.LS.events && g.LS.events.chronicle) g.LS.events.chronicle('xie_tribulation', {});
    const ids = (BAL().mo_buildings || []).filter(def => (def.unlock_mo_realm || 0) === targetIndex).map(def => def.id);
    if (g.LS.ui && g.LS.ui.markNewBuildings) g.LS.ui.markNewBuildings(ids);
    if (g.LS.ui && g.LS.ui.showMoUnlockGuide) setTimeout(() => {
      if (S() === s && isXie() && moIndex() === targetIndex) g.LS.ui.showMoUnlockGuide(targetIndex);
    }, 1500);
    return { ok: true, success: true, targetIndex, realmName: target.name, msg: '血祭功成，魔道进境至「' + target.name + '」。' };
  }
  function moBreakthrough(forceSuccess) {
    const s = S();
    if (!isXie()) return { ok: false, msg: '正道之身不可行血祭突破。' };
    const current = moIndex(), targetIndex = current + 1;
    const need = moNeed(targetIndex);
    if (!need) return { ok: false, msg: '已至天魔之巅。' };
    if (s.bt?.fail_cooldown_until > Date.now()) return { ok: false, msg: '血气未平，稍候再试。' };
    if ((s.resources.xiufu || 0) < need.xiufu || (s.xuesha || 0) < need.xuesha) return { ok: false, msg: '血祭所需修为或血煞不足。', need };
    const bc = xieCfg().breakthrough || {};
    const rate = moBreakthroughRate();
    s.bt = s.bt || {};
    const streak = s.bt.fail_streak || 0;
    s.bt.breakthrough_bonus = 0;
    s.bt.guaranteed = false;
    s.bt.visitor_effect = '';
    const success = !!forceSuccess || rate >= 1 || Math.random() < rate;
    if (success) {
      s.resources.xiufu = Math.max(0, s.resources.xiufu - need.xiufu);
      s.xuesha -= need.xuesha;
      return finishMoBreakthrough(targetIndex);
    }
    const keep = bc.fail_keep_xp_ratio == null ? 0.50 : bc.fail_keep_xp_ratio;
    s.resources.xiufu = Math.max(0, (s.resources.xiufu || 0) * keep);
    const lostXuesha = Math.ceil(need.xuesha / 2);
    s.xuesha = Math.max(0, (s.xuesha || 0) - lostXuesha);
    s.bt.fail_streak = streak + 1;
    s.bt.fail_cooldown_until = Date.now() + (bc.fail_cooldown_s == null ? 10 : bc.fail_cooldown_s) * 1000;
    s.mo_pending_breakthrough = null;
    return { ok: true, success: false, targetIndex, realmName: need.targetName, lostXuesha, msg: '血祭崩散，修为折半，血煞也折损。' };
  }
  function applyEventSpecial(ev, opt) {
    const s = S(), special = ev && ev.special;
    // 事件本体和当前选项各贡献一次。道心引发的额外心魔在选择时单独判定。
    const xinmo = (special?.xinmo || 0) + (opt?.xinmo_add || 0);
    if (xinmo) s.xinmo = Math.min(100, Math.max(0, (s.xinmo || 0) + xinmo));
    if (special) {
      if (special.next_xp_pct) {
        const next = isXie() ? moNeed(moIndex() + 1) : BAL().realms[s.realm.index + 1];
        const amount = isXie() ? (next && next.xiufu) : (next && next.need_xp);
        if (amount) s.resources.xiufu += amount * special.next_xp_pct;
      }
      if (special.lingshi_seconds) s.resources.lingshi += g.LS.economy.computePerSecond('lingshi') * special.lingshi_seconds;
      if (special.disciple_suspicion && g.LS.disciples) g.LS.disciples.addSuspicion(null, special.disciple_suspicion, ev.id);
    }
    const choice = opt && opt.special;
    const granted = choice?.free_pill ? g.LS.economy.grantPill('lingli', choice.free_pill, 1) : 0;
    // 血丹入库才承担它的丹毒。与赠丹无关的事件、选项代价照常结算。
    const toxic = choice?.free_pill && !granted ? 0 : choice?.toxic || 0;
    if (toxic) {
      if (g.LS.economy.addToxic) g.LS.economy.addToxic(toxic);
      else s.pill_toxic = (s.pill_toxic || 0) + toxic;
    }
    if (opt && opt.xuesha) addXuesha(opt.xuesha);
    if (opt && opt.next_xp_pct) {
      const next = isXie() ? moNeed(moIndex() + 1) : BAL().realms[s.realm.index + 1];
      const amount = isXie() ? (next && next.xiufu) : (next && next.need_xp);
      if (amount) s.resources.xiufu += amount * opt.next_xp_pct;
    }
    return { granted, toxic };
  }

  g.LS.path = {
    isXie, enterXie, refuseDark, exitXie, addXuesha, moIndex, moRealm, xinmoSuppress, xinmoPenalty,
    buildingDef, buildingLevel, buildingUnlocked, buildingCost, buyBuilding, buyMoCard, buyMoEquipment, xueshaRate, growthMult, tick,
    moNeed, moBreakthroughRate, moBreakthrough, applyEventSpecial
  };
})(typeof window !== 'undefined' ? window : globalThis);
