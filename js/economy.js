/**
 * economy.js —— 经济引擎：产量计算（唯一出口 computePerSecond）、成本公式、买卖建筑、支付/发放、
 * 吐纳点击、炼丹推进、传承兑换。
 *
 * computePerSecond 乘算顺序（全游戏唯一实现，禁另写第二份）：
 *   第1步 基础产量  base = Σ_b 建筑b.count × rate[res]        （F 类停产建筑跳过）
 *   第2步 建筑自身平加（本作无独立 flat 项，预留）
 *   第3步 境界被动  × realmMult()
 *   第4步 永久加成  × (1 + perm_bonus.all + perm_bonus[res])
 *   第5步 传承加成  × prestigeMult(res)
 *   第6步 临时Buff  × Π buff.mult（按 S.buffs 数组顺序遍历，杜绝浮点顺序歧义）
 *   第7步 模式系数  × modeFactor（online=1；offline=离线效率）
 * 平加（flat）一律并入第 1~2 步，乘算从第 3 步开始且顺序永不动。
 * 修为特殊：每秒修为 = 灵气每秒产量(含 mode) × 0.1 × 修为加成（剑冢/洞府/悟性）。
 */
(function (g) { 'use strict';
  g.LS = g.LS || {};

  function BAL() { return g.LS.BAL; }
  function S() { return g.LS.S; }
  function bLevel(id) {
    const normal = S().buildings && S().buildings[id];
    if (normal) return normal;
    return (S().path === 'xie' && S().mo_buildings_level && S().mo_buildings_level[id]) || 0;
  }
  /** 正魔镜像建筑对：魔道路线取魔道那座，正道路径逐字保持原 id（2026-09-24 接线） */
  function bLevelPair(zhengId, xieId) {
    return bLevel(S().path === 'xie' ? xieId : zhengId);
  }
  function moRealmIndex() {
    const s = S();
    const currentRaw = s.mo_realm && typeof s.mo_realm === 'object' ? s.mo_realm.index : s.mo_realm;
    const current = Number(currentRaw);
    const legacy = Number(s.mo_realm_index);
    const n = Math.max(isFinite(current) ? current : 0, isFinite(legacy) ? legacy : 0);
    return isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
  }
  function abilityBuildingDef(bId) {
    const bal = BAL();
    const defs = S().path === 'xie' ? (bal.mo_buildings || []) : (bal.buildings || []);
    return defs.find(x => x.id === bId) || null;
  }
  function abilityLevel(bId) {
    const s = S();
    const levels = s.path === 'xie' ? (s.mo_buildings_level || {}) : (s.buildings || {});
    return Math.max(0, Number(levels[bId]) || 0);
  }
  function abilityUnlocked(bId, def) {
    const building = def || abilityBuildingDef(bId);
    if (!building) return false;
    if (S().path === 'xie') {
      if (g.LS.path && g.LS.path.buildingUnlocked) return g.LS.path.buildingUnlocked(building);
      return moRealmIndex() >= (building.unlock_mo_realm || 0);
    }
    return Math.max(0, Number(S().realm && S().realm.index) || 0) >= (building.unlock_realm || 0);
  }
  function productionBuildings() {
    const bal = BAL();
    return S().path === 'xie' ? (bal.mo_buildings || []) : bal.buildings;
  }

  function hasPrestige(id) { return S().prestige.bought.indexOf(id) !== -1; }
  /** 天赋等级 = bought 中出现次数（多级天赋：每级重算，甲§4陷阱①） */
  function talentLv(id) { const b = S().prestige.bought; return b ? b.filter(x => x === id).length : 0; }
  /** 代际传承加成（四选一结局，保一世） */
  function heirloomOf() { return S().heirloom || null; }
  function heirloomValue(key) {
    const value = Number((heirloomOf() || {})[key]);
    return isFinite(value) ? value : 0;
  }
  function roleValue(key) {
    return g.LS.disciples && g.LS.disciples.roleEffect ? g.LS.disciples.roleEffect(key) : 0;
  }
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

  function realmBaseMult() {
    if (g.LS.realm && g.LS.realm.realmMult) return g.LS.realm.realmMult();
    const realms = BAL().realms || [];
    let m = 1;
    for (let k = 1; k <= (S().realm.index || 0); k++) if (realms[k]) m *= realms[k].mult_passive;
    return m;
  }

  function realmMultSafe() {
    let m = realmBaseMult();
    if (S().path === 'xie' && g.LS.path && g.LS.path.growthMult) m *= g.LS.path.growthMult();
    return m;
  }

  /** 第5步：传承对资源的乘算（灵根·木→灵气类建筑、灵根·金→灵石类建筑；悟性→修为在 xiuMult 内） */
  function prestigeMult(res) {
    let m = 1;
    if (res === 'lingqi') m *= 1 + 0.10 * talentLv('linggen_mu');
    if (res === 'lingshi') m *= 1 + 0.10 * talentLv('linggen_jin');
    return m;
  }

  /** 修为获取总加成：剑冢/魔冢 +10%/级、洞府/血府 +25%/级（乘算）、悟性 ×1.5、功法契合灵根 ×1.08 */
  function xiuMult() {
    let m = 1;
    m *= 1 + 0.1 * bLevelPair('jianzhong', 'xuezhuang');
    m *= 1 + 0.25 * bLevelPair('dongfu', 'xuefu');
    m *= 1 + 0.12 * talentLv('wuxing');
    m *= techFitMult();
    m *= gearXpMult(); // 装备修为词条（甲§5：佩戴中的武器/功法 bonus.xp_mult 加算）
    if (heirloomValue('xp_mult')) m *= heirloomValue('xp_mult');
    m *= 1 + roleValue('xp_mult');
    return m;
  }

  /** 装备修为词条：佩戴中的武器+功法 bonus.xp_mult 加算（全套 ≈ +63% 上限设计） */
  function gearXpMult() {
    const s = S();
    const cul = BAL().cultivation || {};
    let add = 0;
    const w = (cul.weapons || []).find(x => x.id === s.equip.weapon);
    const t = (cul.techniques || []).find(x => x.id === s.equip.technique);
    if (w && w.bonus && w.bonus.xp_mult) add += w.bonus.xp_mult;
    if (t && t.bonus && t.bonus.xp_mult) add += t.bonus.xp_mult;
    return 1 + add;
  }

  /** 功法五行契合：装备功法（兼修任一行亦算）与灵根五行一致 → 修为 ×1.08（数据 cultivation.wuxing.tech_fit_mult） */
  function techFitMult() {
    const s = S();
    if (!s.spirit_root || !s.spirit_root.element) return 1;
    const cul = (BAL().cultivation || {});
    const mult = (cul.wuxing && cul.wuxing.tech_fit_mult) || 1.08;
    const t = (cul.techniques || []).find(x => x.id === s.equip.technique);
    if (!t || !t.element) return 1;
    const els = Array.isArray(t.element) ? t.element : [t.element];
    return els.indexOf(s.spirit_root.element) !== -1 ? mult : 1;
  }

  function stalled(id, now) {
    const st = S().building_stalls;
    return !!(st && st[id] && st[id] > now);
  }

  /**
   * 唯一产量出口。opts: { mode:'online'|'offline', efficiency:Number }
   * 返回 每秒产量（xiufu 为每秒修为；danyao 为理论颗/秒，实际产出走 pillTick）。
   */
  function computePerSecond(resId, opts) {
    const bal = BAL(), s = S();
    const now = (opts && opts.now) || Date.now();
    const mode = (opts && opts.mode) || 'online';
    const modeFactor = mode === 'offline' ? (opts && opts.efficiency) || 0.5 : 1;

    if (resId === 'chuancheng') return 0;

    if (resId === 'danyao') {
      const n = bLevelPair('liandanlu', 'lianxuedanlu');
      if (!n) return 0;
      return n / pillInterval();
    }

    if (resId === 'xiufu') {
      const qiRate = computePerSecond('lingqi', opts);
      const sr = (S().spirit_root && g.LS.state.spiritRootMult) ? g.LS.state.spiritRootMult() : 1;
      return qiRate * bal.xiuwei_rate_factor * xiuMult() * difficultyCfg().xp_mult * sr;
    }

    // 第1步：基础产量
    let base = 0;
    for (const b of productionBuildings()) {
      const rate = b.effects && b.effects.rate && b.effects.rate[resId];
      if (!rate) continue;
      if (stalled(b.id, now)) continue; // F 类建筑异常：停产
      base += bLevel(b.id) * rate;
    }

    // 第2.5步：建筑全局乘算（藏经阁/诛仙剑阵 all_mult_per_level，乘算层）
    let allMult = 1;
    for (const b of productionBuildings()) {
      const am = b.effects && (b.effects.all_mult_per_level || b.effects.perm_all_pct);
      if (am && bLevel(b.id) > 0 && !stalled(b.id, now)) allMult *= 1 + am * bLevel(b.id);
    }

    // 第3~6步：乘算层
    let v = base;
    v *= allMult;
    v *= realmMultSafe();
    v *= 1 + (s.perm_bonus.all || 0) + (s.perm_bonus[resId] || 0);
    v *= prestigeMult(resId);
    if (resId === 'lingqi') v *= 1 + roleValue('qi_mult');
    if (resId === 'lingshi') v *= 1 + roleValue('stone_mult');
    if (resId === 'xuesha') v *= 1 + roleValue('xuesha_mult');
    // 丹毒惩罚：每 10 点丹毒 −3% 产量，封顶 −30%；前尘心障（丹瘾种因）再 −15%
    const toxic = s.pill_toxic || 0;
    if (toxic > 0) {
      const tp = (bal.pills && bal.pills.quality && bal.pills.quality.toxic_penalty) || { per_10_points: 0.03, cap: 0.30 };
      v *= 1 - Math.min(tp.cap || 0.30, Math.floor(toxic / 10) * tp.per_10_points);
    }
    if (Array.isArray(s.persistent_curses) && s.persistent_curses.length) v *= 0.85;
    for (const buff of s.buffs) {
      if (buff.mult && buff.ts_end > now) v *= buff.mult;
    }
    // 第7步：模式系数
    v *= modeFactor;
    return v;
  }

  /* ── 点击产量 ── */

  function prestigeClickMult() {
    let m = 1;
    m *= Math.pow(1.5, talentLv('tuna_yaojue'));
    return m;
  }

  function clickMult(now) {
    now = now || Date.now();
    let m = 1 + 0.1 * bLevel('lingshoulan');
    m *= realmBaseMult();
    m *= 1 + (S().perm_bonus.all || 0);
    for (const buff of S().buffs) {
      if (buff.ts_end <= now) continue;
      if (buff.mult) m *= buff.mult;
      if (buff.click_mult) m *= buff.click_mult;
    }
    m *= prestigeClickMult();
    if (heirloomValue('click_mult')) m *= heirloomValue('click_mult');
    return m;
  }

  /** 吐纳点击灵气 = (1 + 吐纳法等级) × 点击乘算 */
  function clickQiGain(now) {
    const bal = BAL();
    const tunafa = bal.buildings[0];
    const level = bLevelPair('tunafa', 'xuechi');
    const base = bal.click.qi_base + (tunafa.effects.click_qi_per_level || 0) * level;
    return base * clickMult(now);
  }

  /** 吐纳点击修为 = 0.5 × 吐纳法等级 × 修为加成 × buff（不乘境界叠乘：境界被动作用于全局产量，点击修为自成线性成长线） */
  function clickXpGain(now) {
    now = now || Date.now();
    const lv = bLevelPair('tunafa', 'xuechi');
    if (!lv) return 0;
    const sr = (S().spirit_root && g.LS.state.spiritRootMult) ? g.LS.state.spiritRootMult() : 1;
    let m = BAL().click.xp_per_tunafa_level * lv * difficultyCfg().xp_mult * sr;
    if (S().path === 'xie' && g.LS.path && g.LS.path.growthMult) m *= g.LS.path.growthMult();
    m *= xiuMult() * (1 + (S().perm_bonus.all || 0) + (S().perm_bonus.xiufu || 0));
    for (const buff of S().buffs) {
      if (buff.ts_end > now && buff.mult) m *= buff.mult;
    }
    return m;
  }

  /** 吐纳一次：返回 {qi, xp} 实际入账 */
  function breath() {
    const s = S();
    const now = Date.now();
    const qi = clickQiGain(now);
    const xp = clickXpGain(now);
    s.resources.lingqi += qi;
    s.resources.xiufu += xp;
    s.stats.clicks += 1;
    return { qi, xp };
  }

  /* ── 成本与支付 ── */

  /** 单价：首级成本 × 增长系数^已拥有数 */
  function buildingCost(bId) {
    const b = BAL().buildings.find(x => x.id === bId);
    const n = bLevel(bId);
    const out = {};
    for (const res in b.base_cost) {
      out[res] = Math.floor(b.base_cost[res] * Math.pow(b.cost_growth, n));
    }
    return out;
  }

  /** 批量 k 的总价 = 等比求和：base × g^n × (g^k - 1) / (g - 1) */
  function bulkCost(bId, k) {
    const b = BAL().buildings.find(x => x.id === bId);
    const n = bLevel(bId);
    const grow = b.cost_growth;
    const out = {};
    for (const res in b.base_cost) {
      out[res] = Math.floor(b.base_cost[res] * Math.pow(grow, n) * (Math.pow(grow, k) - 1) / (grow - 1));
    }
    return out;
  }

  function canAfford(costMap) {
    const s = S();
    for (const res in costMap) {
      if (res === 'danyao') {
        if (pillTotal() < costMap[res]) return false;
      } else if ((s.resources[res] || 0) < costMap[res]) return false;
    }
    return true;
  }

  function pay(costMap) {
    const s = S();
    for (const res in costMap) {
      if (res === 'danyao') {
        consumePillStock(costMap[res]);
      } else {
        s.resources[res] = (s.resources[res] || 0) - costMap[res];
      }
    }
  }

  function grant(resId, amount) {
    const s = S();
    if (!(resId in s.resources)) return;
    s.resources[resId] = (s.resources[resId] || 0) + amount;
  }

  function costText(costMap) {
    const bal = BAL();
    const nameOf = (id) => { const r = bal.resources.find(x => x.id === id); return r ? r.name : id; };
    return Object.keys(costMap).map(res => g.LS.util.fmt(costMap[res]) + ' ' + nameOf(res)).join(' + ');
  }

  function buyBuilding(bId) {
    const cost = buildingCost(bId);
    if (!canAfford(cost)) return false;
    pay(cost);
    S().buildings[bId] = bLevel(bId) + 1;
    // 升级坊市：赶集冷却立即刷新（用户提议「升级刷新」）
    if (bId === 'fangshi' && S().ability_cd) delete S().ability_cd.ganji;
    if (g.LS.ui && g.LS.ui.renderBuildings) g.LS.ui.renderBuildings();
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return true;
  }

  /* ── 炼丹 ── */

  /** 炼丹产出间隔（秒）= 60 ÷ (1 + 0.2×药园等级) ÷ (丹道心得?1.5:1)
   *  药园 ↔ 血药园 镜像（魔道取血药园） */
  function pillInterval() {
    const bal = BAL();
    let itv = bal.pill.base_interval_s;
    itv /= 1 + 0.2 * bLevelPair('yaoyuan', 'xueyaoyuan');
    if (talentLv('dandao')) itv /= 1 + 0.15 * talentLv('dandao');
    itv /= 1 + roleValue('pill_speed');
    return itv;
  }

  /** 魔丹窟（炼血炉）每颗丹耗血煞（「以血煞为薪」）；取建筑配置，缺省 2/颗 */
  function moDanluXueshaCost() {
    const def = (BAL().mo_buildings || []).find(b => b.id === 'lianxuedanlu') || {};
    const per = (def.effects || {}).xuesha_cost_per_pill;
    return Math.max(1, per == null ? 2 : per);
  }

  /**
   * 炼丹推进。opts: { rateFactor:1 在线 / 0.5 离线, maxPills: 上限（离线 20），efficiency }
   * 燃料：正道炼丹炉耗灵气（每颗 cost_lingqi_per_pill）；魔道魔丹窟耗血煞
   *（魔道建筑不产灵气，若沿用灵气计费会永久停炉）。燃料不足则暂停，progress 保留。
   */
  function pillTick(dt, opts) {
    const bal = BAL(), s = S();
    const n = bLevelPair('liandanlu', 'lianxuedanlu');
    if (!n || dt <= 0) return { produced: 0 };
    const xie = s.path === 'xie';
    const rateFactor = (opts && opts.rateFactor) || 1;
    const maxPills = (opts && opts.maxPills) || Infinity;
    let produced = 0;
    s.pill = s.pill || { progress_s: 0 };
    s.pill.progress_s += dt * rateFactor * n;
    const itv = pillInterval();
    while (produced < maxPills && s.pill.progress_s >= itv) {
      const fuel = xie ? moDanluXueshaCost() : (bal.pill.cost_lingqi_per_pill || 0);
      if (fuel <= 0 || (xie ? (s.xuesha || 0) : (s.resources.lingqi || 0)) < fuel) break;
      if (pillRoom() <= 0) break;
      const out = rollPillOutput();
      const granted = grantPill(out.id, out.quality, 1);
      if (!granted) break;
      if (xie) s.xuesha -= fuel;
      else s.resources.lingqi -= fuel;
      s.pill.progress_s -= itv;
      produced += granted;
    }
    if (s.pill.progress_s > itv * 2) s.pill.progress_s = itv; // 防异常膨胀
    return { produced };
  }

  function isLingliBuff(buff) {
    // 旧版自动服丹用 pill；未标明丹种的旧 pill_prod 也可能来自锈灵丹。
    return buff.id === 'pill' || (buff.id === 'pill_prod' && buff.pill_id === 'lingli');
  }

  /** 快捷服灵力丹：低品质先用，已有药效时不自动消耗。 */
  function servePill() {
    const bal = BAL(), s = S();
    const now = Date.now();
    if (!s.pill_stock) return false;
    if (now - (s.pill.last_serve_at || 0) < bal.pill.serve_cooldown_s * 1000) return false;
    if (s.buffs.some(b => isLingliBuff(b) && b.ts_end > now)) return false;
    for (const q of ['凡', '灵', '珍', '仙']) {
      if (!(s.pill_stock[pillStockKey('lingli', q)] >= 1)) continue;
      if (!consumePill('lingli', q).ok) return false;
      s.pill.last_serve_at = now;
      return true;
    }
    return false;
  }

  /** 炼丹产出：按权重 roll 丹药种类与品质入库（种类权重表在 pills.json output_weights） */
  function rollPillOutput() {
    const cfg = BAL().pills || {};
    const weights = cfg.output_weights || { lingli: 40, juqi: 25, ningshen: 10, qingxin: 8, pozhang: 5, xisui: 3, huanling: 4, bidust: 2, hugu: 2, yuanhang: 1 };
    const ids = Object.keys(weights);
    const id = g.LS.util.weightedPick(ids, k => weights[k]);
    const cat = pillCat(id);
    return cat ? { id, quality: rollPillQuality() } : { id: 'lingli', quality: '灵' };
  }

  /** 元婴被动：自动服丹（灵力丹库存 ≥5 时每 5 分钟自动服 1 颗） */
  function autoPillTick(now) {
    const bal = BAL(), s = S();
    if (effectiveRealmIndex() < 3) return false; // 元婴(index3)解锁
    if (pillCount('lingli') < bal.pill.auto_serve_threshold) return false;
    if (now - (s.pill.last_serve_at || 0) < bal.pill.auto_serve_interval_s * 1000) return false;
    return servePill();
  }

  /* ── 传承兑换 ── */

  /** 天赋等级：bought 中出现次数（多级天赋，每级重算） */

  function upgradeState(u) {
    const p = S().prestige;
    const lv = talentLv(u.id);
    const maxLv = u.max_lv || 1;
    if (lv >= maxLv) return 'bought';
    const cost = (u.costs && u.costs[lv]) != null ? u.costs[lv] : u.cost;
    if (u.requires && p.bought.indexOf(u.requires) === -1) return 'locked';
    if (p.points < cost) return 'poor';
    return 'ok';
  }

  function buyUpgrade(uId) {
    const bal = BAL(), s = S();
    const u = bal.prestige.upgrades.find(x => x.id === uId);
    if (!u) return false;
    const st = upgradeState(u);
    if (st !== 'ok') return false;
    const lv = talentLv(uId);
    const cost = (u.costs && u.costs[lv]) != null ? u.costs[lv] : u.cost;
    s.prestige.points -= cost;
    s.prestige.spent += cost;
    s.prestige.bought.push(uId);
    if (g.LS.ui && g.LS.ui.renderPermList) g.LS.ui.renderPermList();
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return true;
  }

  /* ── 邪修行为：前期引念可主动积累心魔，重邪行仍需心魔达到门槛 ── */

  /** 心魔邪行冷却倍率：炼魂窟每级 ×0.8（魔道路线生效，正道无此建筑 → 恒 1） */
  function xinmoCooldownMult() {
    const def = (BAL().mo_buildings || []).find(b => b.id === 'lianhungu') || {};
    const per = (def.effects || {}).xinmo_cd_mult;
    const lv = S().path === 'xie' ? bLevel('lianhungu') : 0;
    return lv > 0 && per ? Math.pow(per, lv) : 1;
  }

  function fmtValue(value) {
    return g.LS.util && g.LS.util.fmt ? g.LS.util.fmt(value) : String(value);
  }
  function xinmoResourceValue(res) {
    const s = S();
    if (res === 'xuesha') return Number(s.xuesha) || 0;
    return Number(s.resources && s.resources[res]) || 0;
  }
  function xinmoResourceName(res) {
    if (res === 'xuesha') return '血煞';
    if (res === 'lingshi' && S().path === 'xie') return '魔晶';
    const item = (BAL().resources || []).find(x => x.id === res);
    return item ? item.name : res;
  }
  function xinmoCost(cfg) {
    const out = {};
    const source = cfg.cost;
    if (source && typeof source === 'object' && !Array.isArray(source)) {
      if (source.currency && source.amount != null) {
        const amount = Number(source.amount);
        if (isFinite(amount) && amount > 0) out[source.currency] = Math.floor(amount);
      }
      for (const res in source) {
        if (res === 'currency' || res === 'amount') continue;
        const amount = Number(source[res]);
        if (isFinite(amount) && amount > 0) out[res] = Math.floor(amount);
      }
      if (Object.keys(out).length) return out;
    }
    const currency = cfg.currency || cfg.resource || 'lingshi';
    let price = Number(typeof source === 'number' ? source : cfg.price);
    if (!isFinite(price) || price <= 0) {
      const base = Number(cfg.base_price);
      price = isFinite(base) && base > 0 ? base / 2 : 0;
    }
    if (isFinite(price) && price > 0) out[currency] = Math.floor(price);
    return out;
  }
  function scaleXinmoCost(cost, count, total) {
    if (count >= total) return Object.assign({}, cost);
    const out = {};
    for (const res in cost) out[res] = Math.max(1, Math.ceil(cost[res] * count / total));
    return out;
  }
  function xinmoCanPay(cost) {
    for (const res in cost) if (xinmoResourceValue(res) < cost[res]) return false;
    return true;
  }
  function xinmoPay(cost) {
    const s = S();
    for (const res in cost) {
      if (res === 'xuesha') s.xuesha = Math.max(0, (Number(s.xuesha) || 0) - cost[res]);
      else {
        s.resources = s.resources || {};
        s.resources[res] = Math.max(0, (Number(s.resources[res]) || 0) - cost[res]);
      }
    }
  }
  function prepareHeishi(cfg) {
    const requestedRaw = cfg.quantity != null ? cfg.quantity : cfg.pills;
    const requested = Math.max(1, Math.floor(Number(requestedRaw) || 2));
    const ids = Array.isArray(cfg.pill_ids) ? cfg.pill_ids
      : (Array.isArray(cfg.pool) ? cfg.pool
        : (Array.isArray(cfg.pills) ? cfg.pills : ['xiuling', 'zhuoyuan', 'qingxin']));
    const qualities = Array.isArray(cfg.qualities) ? cfg.qualities
      : (cfg.quality ? [cfg.quality] : ['劣', '凡']);
    const id = ids[Math.floor(Math.random() * ids.length)] || 'lingli';
    const quality = qualities[Math.floor(Math.random() * qualities.length)] || '凡';
    const room = Math.min(pillRoom(), pillKeyRoom(id, quality));
    const count = Math.min(requested, room);
    if (count <= 0) return { ok: false, msg: '丹药库存已满。' };
    const cost = xinmoCost(cfg);
    if (!Object.keys(cost).length) return { ok: false, msg: '黑市尚未标出价格。' };
    const actualCost = scaleXinmoCost(cost, count, requested);
    if (!xinmoCanPay(actualCost)) {
      const need = Object.keys(actualCost).map(res => fmtValue(actualCost[res]) + ' ' + xinmoResourceName(res)).join(' + ');
      return { ok: false, msg: '黑市价 ' + need + '，货币不足。' };
    }
    return { ok: true, id, quality, count, cost: actualCost };
  }
  function xinmoAct(actId) {
    const s = S(), bal = BAL();
    const cfg = bal.xinmo && bal.xinmo.acts && bal.xinmo.acts[actId];
    if (!cfg) return { ok: false, msg: '查无此道' };
    const xm = Number(s.xinmo) || 0;
    const minRealm = cfg.min_realm == null ? 0 : cfg.min_realm;
    const realmIndex = Math.max(0, Number(s.realm && s.realm.index) || 0);
    if (realmIndex < minRealm) {
      const realm = (bal.realms || [])[minRealm];
      return { ok: false, msg: '境界不足，需达到「' + (realm ? realm.name : minRealm) + '」。' };
    }
    const unlockXinmo = cfg.unlock_xinmo == null ? ((bal.xinmo && bal.xinmo.unlock) || 30) : cfg.unlock_xinmo;
    if (xm < unlockXinmo) return { ok: false, msg: '心魔不足（心魔 ≥' + unlockXinmo + ' 解锁）' };
    s.xinmo_cd = s.xinmo_cd || {};
    const now = Date.now();
    if (s.xinmo_cd[actId] && s.xinmo_cd[actId] > now) {
      const left = Math.ceil((s.xinmo_cd[actId] - now) / 60000);
      return { ok: false, msg: cfg.name + ' 气机未复（还需 ' + left + ' 分钟）' };
    }
    const heishi = actId === 'heishi' ? prepareHeishi(cfg) : null;
    if (heishi && !heishi.ok) return heishi;
    const cd = Number(cfg.cd_s) || 0;
    s.xinmo_cd[actId] = now + xinmoCooldownMult() * cd * 1000;
    const xinmoGain = Number(cfg.xinmo) || 0;
    s.xinmo = Math.min(100, xm + xinmoGain);
    if (cfg.no_decay_s) s.xinmo_no_decay_until = Math.max(s.xinmo_no_decay_until || 0, now + cfg.no_decay_s * 1000);
    s.xie_stats = s.xie_stats || {};
    s.xie_stats[actId] = (s.xie_stats[actId] || 0) + 1;
    if (g.LS.path && g.LS.path.addXuesha && BAL().xuesha && BAL().xuesha.sources) g.LS.path.addXuesha(BAL().xuesha.sources[actId] || 0);
    const lines = [cfg.name + '——心魔 +' + xinmoGain + '（现 ' + Math.floor(s.xinmo || 0) + '）'];
    s.resources = s.resources || {};
    if (cfg.xiufu_pct) {
      const next = bal.realms[realmIndex + 1];
      const xp = next && next.need_xp ? Math.max(1, Math.floor(next.need_xp * cfg.xiufu_pct)) : 0;
      if (xp) { s.resources.xiufu = (Number(s.resources.xiufu) || 0) + xp; lines.push('修为 +' + g.LS.util.fmt(xp)); }
    }
    if (cfg.daoxin) {
      if (g.LS.state && g.LS.state.changeDaoHeart) g.LS.state.changeDaoHeart(cfg.daoxin);
      lines.push('道心 ' + cfg.daoxin);
    }
    if (actId === 'lve') {
      const ls = Math.max(50, Math.floor(computePerSecond('lingshi') * (120 + Math.random() * 120) * (1 + xm / 100)));
      s.resources.lingshi = (Number(s.resources.lingshi) || 0) + ls;
      const next = bal.realms[realmIndex + 1];
      const xp = next && next.need_xp ? Math.floor(next.need_xp * 0.03) : 0;
      s.resources.xiufu = (Number(s.resources.xiufu) || 0) + xp;
      lines.push('劫得灵石 +' + g.LS.util.fmt(ls) + (xp ? '，夺修为 +' + g.LS.util.fmt(xp) : ''));
    } else if (actId === 'xueji') {
      if (g.LS.state && g.LS.state.addBuff) g.LS.state.addBuff({ id: 'xueji_buff', mult: 2, ts_end: now + 120000 });
      lines.push('血祭功成——全局产量 ×2（120 秒）。鼎中呜咽，你权当没听见。');
    } else if (actId === 'heishi') {
      xinmoPay(heishi.cost);
      const granted = grantPill(heishi.id, heishi.quality, heishi.count);
      const cat = pillCat(heishi.id);
      const name = cat ? cat.name : heishi.id;
      const paid = Object.keys(heishi.cost).map(res => fmtValue(heishi.cost[res]) + ' ' + xinmoResourceName(res)).join(' + ');
      lines.push('黑市购得' + granted + ' 颗' + heishi.quality + '品' + name + '，' + paid + '，来路不明，服前三思。');
    }
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { ok: true, msg: lines.join('；') };
  }
  function xinmoDecay(now) {
    // 惰性自然消退：间隔与每次衰减量都由 balance.xinmo 驱动。
    const s = S();
    if (typeof s.xinmo !== 'number' || s.xinmo <= 0) return;
    now = now || Date.now();
    if (now < (s.xinmo_no_decay_until || 0)) { s.xinmo_ts = now; return; }
    if (!s.xinmo_ts) { s.xinmo_ts = now; return; }
    const cfg = BAL().xinmo || {};
    const interval = cfg.decay_ms_per_year || 120000;
    const periods = Math.floor((now - s.xinmo_ts) / interval);
    if (periods > 0) {
      s.xinmo = Math.max(0, s.xinmo - periods * (cfg.decay_per_game_year == null ? 0.5 : cfg.decay_per_game_year));
      s.xinmo_ts += periods * interval;
    }
  }

  /* ── 防护 ── */

  function clampAll() {
    const bal = BAL(), s = S();
    const ceiling = bal.sim && bal.sim.value_ceiling ? bal.sim.value_ceiling : (bal.value_ceiling || 9e15);
    for (const res in s.resources) {
      let v = s.resources[res];
      if (!isFinite(v)) { console.warn('[灵山掌门] 非有限值资源已钳制：' + res); v = 0; }
      if (v < 0) v = 0;
      if (v > ceiling) v = ceiling;
      s.resources[res] = v;
    }
    if (g.LS.path) s.xuesha = g.LS.util.clamp(Number(s.xuesha) || 0, 0, (bal.xuesha && bal.xuesha.cap) || 100000);
    if (!isFinite(s.pill.progress_s)) s.pill.progress_s = 0;
  }

  /* ── 建筑主动技能（开炉/赶集） ── */

  function abilityDef(bId) {
    const bal = BAL();
    return (bal.active_abilities && bal.active_abilities[bId]) || null;
  }

  function abilityCooldownLeft(bId) {
    const def = abilityDef(bId);
    const s = S();
    if (!def) return Infinity;
    const until = (s.ability_cd && s.ability_cd[def.key]) || 0;
    return Math.max(0, until - Date.now());
  }

  function abilityOutput(def) {
    if (def && def.pill_id) return { id: def.pill_id, quality: def.quality || (g.LS.util && g.LS.util.weightedPick ? rollPillQuality() : '灵') };
    if (!g.LS.util || typeof g.LS.util.weightedPick !== 'function') return { id: 'lingli', quality: '灵' };
    return rollPillOutput();
  }
  function useAbility(bId) {
    const def = abilityDef(bId);
    const s = S();
    if (!def) return { ok: false, reason: '无此技能' };
    const building = abilityBuildingDef(bId);
    if (!abilityUnlocked(bId, building)) return { ok: false, reason: '未解锁' };
    if (abilityLevel(bId) < 1) return { ok: false, reason: '尚未建造' };
    if (abilityCooldownLeft(bId) > 0) return { ok: false, reason: '冷却中' };
    const bal = BAL();
    s.ability_cd = s.ability_cd || {};
    if (def.key === 'kailu') {
      const xie = s.path === 'xie';
      const furnaces = xie ? bLevel('lianxuedanlu') : bLevel('liandanlu');
      const fuel = xie ? Number(def.fuel_per_pill || moDanluXueshaCost()) : Number(bal.pill.cost_lingqi_per_pill || 0);
      const available = xie ? (Number(s.xuesha) || 0) : (Number(s.resources && s.resources.lingqi) || 0);
      const want = Math.max(1, Math.floor(Number(def.pills) || 5) + Math.floor(furnaces / 2));
      const byFuel = fuel > 0 ? Math.floor(available / fuel) : 0;
      const planned = Math.min(want, byFuel, pillRoom());
      if (planned <= 0) return { ok: false, reason: pillRoom() <= 0 ? '丹药库存已满' : (xie ? '血煞不足' : '灵气不足') };
      let made = 0;
      let attempts = 0;
      while (made < planned && attempts < planned * 4) {
        const out = abilityOutput(def);
        attempts += 1;
        const granted = grantPill(out.id, out.quality, 1);
        if (!granted) {
          if (def && def.pill_id) break;
          continue;
        }
        made += granted;
      }
      if (!made) return { ok: false, reason: pillRoom() <= 0 ? '丹药库存已满' : (xie ? '血煞不足' : '灵气不足') };
      if (xie) s.xuesha -= made * fuel;
      else {
        s.resources = s.resources || {};
        s.resources.lingqi = (Number(s.resources.lingqi) || 0) - made * fuel;
      }
      s.ability_cd[def.key] = Date.now() + (Number(def.cooldown_s) || 0) * 1000;
      if (g.LS.save && g.LS.save.save) g.LS.save.save();
      return { ok: true, msg: (xie ? '魔丹窟血煞翻涌，得丹 ' : '丹炉轰然作响，得丹 ') + made + ' 颗' };
    }
    if (def.key === 'ganji') {
      s.event_state = s.event_state || {};
      s.event_state.next_event_at = Date.now() + (Number(def.next_event_in_s) || 30) * 1000;
      s.ability_cd[def.key] = Date.now() + (Number(def.cooldown_s) || 0) * 1000;
      if (g.LS.save && g.LS.save.save) g.LS.save.save();
      return { ok: true, msg: '弟子下山张罗，奇遇将至' };
    }
    return { ok: false, reason: '未知技能' };
  }

  /* ── 丹药细分：库存 / 服用 / 丹毒（数据在 data/pills.json） ── */

  function pillCat(id) { return ((BAL().pills || {}).pills || []).find(p => p.id === id) || null; }
  /** 难度配置（简单/正常/困难）：xp_mult 修为倍率、fail_rate_add 突破成功率修正、qihuo_add 走火概率修正 */
  function difficultyCfg() {
    const all = BAL().difficulty || {};
    return all[(S().settings && S().settings.difficulty) || 'normal'] || all.normal || { xp_mult: 2.0, fail_rate_add: 0, qihuo_add: 0 };
  }

  const FALLBACK_QUALITY = {
    keys: ['劣', '凡', '灵', '珍', '仙'],
    effect_mult: { 劣: 1.0, 凡: 1.0, 灵: 1.5, 珍: 2.0, 仙: 2.5 },
    toxic_by_quality: { 劣: 8, 凡: 6, 灵: 3, 珍: 1, 仙: 0 },
    toxic_decay_per_minute: 1,
    toxic_penalty: { per_10_points: 0.03, cap: 0.30, poisoning_threshold: 60, poisoning_mult: 0.75, poisoning_duration_s: 300 }
  };
  function pillQualityCfg() { return (BAL().pills || {}).quality || FALLBACK_QUALITY; }
  function pillStockKey(id, q) { return id + '_' + q; }
  function pillStockCap() {
    const cap = Number(BAL().pill && BAL().pill.stock_cap);
    return isFinite(cap) && cap >= 0 ? Math.floor(cap) : 999;
  }
  function ensurePillStock() {
    const s = S();
    if (!s.pill_stock || typeof s.pill_stock !== 'object' || Array.isArray(s.pill_stock)) s.pill_stock = {};
    return s.pill_stock;
  }
  function pillTotal() {
    const st = ensurePillStock();
    return Object.keys(st).reduce((a, k) => {
      const n = Number(st[k]);
      return a + (isFinite(n) && n > 0 ? Math.floor(n) : 0);
    }, 0);
  }
  function pillRoom() { return Math.max(0, pillStockCap() - pillTotal()); }
  function pillKeyRoom(id, quality) {
    const st = ensurePillStock();
    const current = Math.max(0, Math.floor(Number(st[pillStockKey(id, quality)]) || 0));
    return Math.max(0, Math.min(99, pillStockCap()) - current);
  }
  function pillCount(id) {
    const st = ensurePillStock();
    return Object.keys(st).filter(k => k.indexOf(id + '_') === 0).reduce((a, k) => {
      const n = Number(st[k]);
      return a + (isFinite(n) && n > 0 ? Math.floor(n) : 0);
    }, 0);
  }
  function consumePillStock(n) {
    const target = Math.max(0, Math.floor(Number(n) || 0));
    if (!target) return 0;
    const st = ensurePillStock();
    let left = target;
    const order = ['劣', '凡', '灵', '珍', '仙'];
    for (const quality of order) {
      for (const key of Object.keys(st)) {
        if (!key.endsWith('_' + quality)) continue;
        const take = Math.min(left, Math.max(0, Math.floor(Number(st[key]) || 0)));
        if (!take) continue;
        st[key] -= take;
        left -= take;
        if (st[key] <= 0) delete st[key];
        if (!left) return target;
      }
    }
    return target - left;
  }
  function grantPill(id, quality, n) {
    const count = Math.max(0, Math.floor(Number(n) || 0));
    if (!count) return 0;
    const st = ensurePillStock();
    const key = pillStockKey(id, quality);
    const current = Math.max(0, Math.floor(Number(st[key]) || 0));
    const room = Math.min(count, pillKeyRoom(id, quality), pillRoom());
    if (room <= 0) return 0;
    st[key] = current + room;
    const s = S();
    s.stats = s.stats || {};
    s.stats.pills_total = (s.stats.pills_total || 0) + room;
    return room;
  }
  function rollPillQuality() {
    const q = pillQualityCfg();
    if (!q) return '灵';
    const weights = { 凡: 60, 灵: 25, 珍: 12, 仙: 3 };
    return g.LS.util.weightedPick(q.keys, k => weights[k] || 0);
  }

  /** 丹毒累积 + 攻心判定（每次服丹/获得低品丹药时调用） */
  function addToxic(n) {
    if (!n) return;
    const s = S();
    const q = pillQualityCfg();
    const tp = q.toxic_penalty || {};
    s.pill_toxic = (s.pill_toxic || 0) + n;
    if (!s.pill_toxic_flag && s.pill_toxic >= (tp.poisoning_threshold || 60)) {
      s.pill_toxic_flag = true;
      g.LS.state.addBuff({ id: 'pill_toxic_debuff', mult: tp.poisoning_mult || 0.75, ts_end: Date.now() + (tp.poisoning_duration_s || 300) * 1000 });
      if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast((q.texts && q.texts.poisoning_toast) || '丹毒攻心！');
    }
  }

  /** 服用一颗丹：应用效果、累积丹毒、可能丹毒攻心 */
  function consumePill(id, quality) {
    const cat = pillCat(id);
    const s = S();
    if (!cat) return { ok: false, reason: '查无此丹' };
    quality = quality || '灵';
    const key = pillStockKey(id, quality);
    if (!s.pill_stock || !(s.pill_stock[key] >= 1)) return { ok: false, reason: '没有这味' + quality + '品' + cat.name };
    const q = pillQualityCfg() || { effect_mult: { 灵: 1 }, toxic_by_quality: { 灵: 3 } };
    let em = q.effect_mult[quality] || 1;
    const now = Date.now();
    const bal = BAL();
    let msg = quality + '品' + cat.name + '入腹';
    // 境界匹配（凡人设定：境界不符药性有隐患）——低于建议境界段：药效打折丹毒加重
    const fit = (q.fit_realms || {})[quality];
    let mismatch = false;
    if (!cat.fit_exempt && fit && (effectiveRealmIndex() < fit[0] || effectiveRealmIndex() > fit[1])) {
      mismatch = true;
      em *= ((q.mismatch || {}).effect_mult) || 0.6;
      msg += '（境界不符，药力十存六七）';
    }
    // 丹毒 ≥50：体质已差，所有丹的增益效果减半
    const toxicBefore = s.pill_toxic || 0;
    const toxicDamped = toxicBefore >= 50;
    if (cat.category !== 'cure' && toxicDamped && em > 1) {
      em *= 0.5;
      msg += '（丹毒缠身，药效减半）';
    }
    // 丹种自带丹毒（劣品丹的 toxic_add 覆盖品质默认）
    let toxicGain = (cat.toxic_add != null ? cat.toxic_add : ((q.toxic_by_quality || {})[quality] || 0)) * (mismatch ? ((q.mismatch || {}).toxic_mult) || 1.5 : 1);

    if (id === 'lingli') {
      if (s.buffs.some(b => isLingliBuff(b) && b.ts_end > now && b.mult > cat.effect.mult * em)) {
        return { ok: false, reason: '已有更强的灵力丹药效，待药力散尽后再服。' };
      }
      s.buffs = s.buffs.filter(b => !isLingliBuff(b));
    }
    s.pill_stock[key] -= 1;
    if (s.pill_stock[key] <= 0) delete s.pill_stock[key];
    switch (cat.category) {
      case 'prod': {
        const mult = cat.effect.mult * em;
        g.LS.state.addBuff({ id: 'pill_prod', pill_id: id, mult, ts_end: now + cat.effect.duration_s * 1000 });
        msg += '，产量 ×' + mult.toFixed(1) + '（' + cat.effect.duration_s + ' 秒）';
        break;
      }
      case 'xp': {
        const need = nextXpNeed();
        const span = cat.effect.xp_pct_of_need_max - cat.effect.xp_pct_of_need_min;
        const gain = need * (cat.effect.xp_pct_of_need_min + Math.random() * span) * em;
        s.resources.xiufu += gain;
        msg += '，修为 +' + g.LS.util.fmt(gain);
        break;
      }
      case 'breakthrough': {
        s.bt.breakthrough_bonus = (s.bt.breakthrough_bonus || 0) + cat.effect.rate_add * em;
        msg += '，下次冲关成功率 +' + Math.round(cat.effect.rate_add * em * 100) + '%';
        break;
      }
      case 'cure': {
        // 清心丹按品质显式净排毒（甲§1）：豁免境界不符与丹毒减半——「去病」不被「病」打折，永不净增毒
        const bq = cat.effect_by_quality && cat.effect_by_quality[quality];
        let reduce, xadd = 0;
        if (bq) {
          reduce = bq.toxic_reduce;
          xadd = bq.toxic_add || 0;
          if (bq.xinmo_reduce && typeof s.xinmo === 'number') {
            const xinmoReduce = s.xinmo >= 60 ? bq.xinmo_reduce * 0.5 : bq.xinmo_reduce;
            s.xinmo = Math.max(0, s.xinmo - xinmoReduce);
          }
        } else {
          reduce = cat.effect.toxic_reduce * em;
        }
        s.pill_toxic = Math.max(0, (s.pill_toxic || 0) - reduce);
        toxicGain = xadd; // 清心丹积毒以本表为准（劣品 +5、凡品 +2）
        const before = s.buffs.length;
        s.buffs = s.buffs.filter(bf => !['qihuo_debuff', 'xinmo_debuff', 'pill_toxic_debuff', 'chidun_debuff'].includes(bf.id));
        msg += '，丹毒 −' + reduce + (xadd ? '（药性驳杂，反积 ' + xadd + ' 毒）' : '') + (s.buffs.length < before ? '，神台复明' : '');
        break;
      }
      case 'perm': {
        const cap = ((bal.events.effect.D.cap_pct) || 100) / 100;
        const add = cat.effect.perm_all_pct * em;
        s.perm_bonus.all = g.LS.util.clamp((s.perm_bonus.all || 0) + add, 0, cap);
        msg += '，永久产量 +' + Math.round(add * 100) + '%';
        break;
      }
      case 'click': {
        g.LS.state.addBuff({ id: 'pill_click', mult: 1, click_mult: cat.effect.click_mult * em, ts_end: now + cat.effect.duration_s * 1000 });
        msg += '，点击 ×' + (cat.effect.click_mult * em).toFixed(0) + '（' + cat.effect.duration_s + ' 秒）';
        break;
      }
      case 'shield': {
        g.LS.state.addBuff({ id: 'pill_shield', mult: 1, ts_end: now + cat.effect.duration_s * 1000 });
        msg += '，邪祟暂避（' + cat.effect.duration_s + ' 秒）';
        break;
      }
      case 'heal': {
        s.building_stalls = {};
        msg += '，产业气机尽复';
        break;
      }
      case 'fortune': {
        s.event_state.next_event_at = now + cat.effect.next_event_in_s * 1000;
        msg += '，机缘将至';
        break;
      }
      case 'insight': {
        const need = nextXpNeed();
        const gain = need * 0.4 * em;
        s.resources.xiufu += gain;
        g.LS.state.addBuff({ id: 'insight_click', mult: 1, click_mult: 3, ts_end: now + 60000 });
        msg += '，豁然贯通，修为 +' + g.LS.util.fmt(gain);
        break;
      }
      case 'luck': {
        const qi = Math.max(100, computePerSecond('lingqi') * 120 * em);
        const ls = Math.max(50, computePerSecond('lingshi') * 120 * em);
        s.resources.lingqi += qi;
        s.resources.lingshi += ls;
        msg += '，灵气 +' + g.LS.util.fmt(qi) + '，灵石 +' + g.LS.util.fmt(ls);
        break;
      }
      case 'lingshi': {
        // 浊元丹：一笔灵石进项，附带浊气 debuff
        const span = cat.effect.lingshi_seconds_max - cat.effect.lingshi_seconds_min;
        const ls = Math.max(50, computePerSecond('lingshi') * (cat.effect.lingshi_seconds_min + Math.random() * span) * em);
        s.resources.lingshi += ls;
        msg += '，灵石 +' + g.LS.util.fmt(ls);
        if (cat.curse_debuff) {
          g.LS.state.addBuff({ id: 'zhuoyuan_debuff', mult: cat.curse_debuff.mult, ts_end: now + cat.curse_debuff.duration_s * 1000 });
        }
        break;
      }
      case 'rescue': {
        // 天元/渡厄丹：当前境界 index≤8 时下次冲关必成；渡劫（index8）冲飞升（index9）天道考验，改大幅 +30%
        const curIdx = effectiveRealmIndex();
        if (curIdx <= (cat.effect.guarantee_max_index || 8)) {
          s.bt.guaranteed = true;
          msg += '，下次冲关必成';
        } else {
          s.bt.breakthrough_bonus = (s.bt.breakthrough_bonus || 0) + (cat.effect.rate_add_high || 0.30);
          msg += '，天道面前丹力有穷——下次冲关大幅 +30%';
        }
        // 丹瘾种因：转生也不清，须来世以身证道（碑林记一世渡劫以上）化解
        if (cat.effect.danyin_curse) {
          if (!Array.isArray(s.persistent_curses)) s.persistent_curses = [];
          if (s.persistent_curses.indexOf('danyin') === -1) {
            s.persistent_curses.push('danyin');
            msg += '；然药力逆天，丹瘾已种——转世亦随行，唯以身证道可解';
          }
        }
        break;
      }
      default:
        msg += '。';
    }

    // 丹毒：丹种覆盖值优先（劣品丹），否则按品质累积，可能丹毒攻心
    if (cat.effect?.toxic_clear) {
      s.pill_toxic = 0;
      s.buffs = s.buffs.filter(b => b.id !== 'pill_toxic_debuff');
      msg += '，丹毒清零';
    } else if (toxicGain) addToxic(toxicGain);
    // 凡、劣品清心丹会反积丹毒，按最终结果判断。
    if (cat.category === 'cure' || cat.effect?.toxic_clear) {
      if (s.pill_toxic < 30) s.pill_toxic_flag = false;
      g.LS.quest?.recordToxicClear?.(toxicBefore);
    }
    return { ok: true, msg };
  }

  /** 丹毒随时间缓慢消散（主循环每 250ms 调） */
  function toxicDecay(dtSec) {
    const s = S();
    const q = pillQualityCfg();
    if (!q || !s.pill_toxic) return;
    const perMin = q.toxic_decay_per_minute || 1;
    const before = s.pill_toxic;
    s.pill_toxic = Math.max(0, before - (dtSec / 60) * perMin);
    if (s.pill_toxic === 0) g.LS.quest?.recordToxicClear?.(before);
    if (s.pill_toxic < 30) s.pill_toxic_flag = false;
  }

  g.LS.economy = {
    computePerSecond, xiuMult, prestigeMult, realmMultSafe, realmBaseMult,
    clickMult, clickQiGain, clickXpGain, breath,
    buildingCost, bulkCost, canAfford, pay, grant, costText, buyBuilding,
    pillInterval, pillTick, moDanluXueshaCost, servePill, autoPillTick,
    upgradeState, buyUpgrade, hasPrestige, talentLv, gearXpMult, xinmoAct, xinmoDecay, bLevel, bLevelPair, clampAll,
    abilityDef, abilityCooldownLeft, useAbility,
    pillCat, pillQualityCfg, pillTotal, pillCount, consumePillStock, grantPill, rollPillQuality, rollPillOutput, consumePill, addToxic, toxicDecay, difficultyCfg, heirloomOf, heirloomValue, roleValue,};
})(typeof window !== 'undefined' ? window : globalThis);
