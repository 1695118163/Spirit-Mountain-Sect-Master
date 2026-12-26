/**
 * battle.js v3 —— 斗法引擎（杀戮尖塔式回合制选牌）：
 *  - 行动点 = 境界 + 1：手牌就是玩家在「招式录」里自配的卡组（8 槽：攻 3 · 五行 2 · 守 2 · 回 1），每回合整套在手、
 *    付不起/冷却中的置灰；出招按招式费用扣点，点用光后靠「调息 · 让招」回满（代价是白让一手）；
 *    （2026-09-21 玩家口径：删掉「每回合抽 8 张」，改回自己配卡组——买的秘籍/装备才真正进牌路）
 *    出一招即把回合交给对方（一回合仅此一招）；护盾只保当回合；对方 AI 先亮「意图」再出手，玩家据此决断；
 *  - 五行克制 ×1.25 / 被克 ×0.85，天时（雨助水行/雪寒）微调，丹毒每回合自伤（按气血百分比，每档 2%）；
 *  - 大师兄「凌云子」（金丹）为内置人机陪练；好友影子斗法由影子 AI 代打（通用卡组）。
 * 数据：data/cultivation.json battle_cards（我方牌库 / AI 卡组）；QTE 与自动对垒已移除。
 */
(function (g) { 'use strict';
  g.LS = g.LS || {};

  const CUL = () => (g.LS.BAL && g.LS.BAL.cultivation) || {};
  const CARDS = () => CUL().battle_cards || {};
  const S = () => g.LS.S;
  const U = () => g.LS.util;

  function effectiveRealmIndex() {
    const s = S();
    if (s.path === 'xie' && g.LS.path && g.LS.path.moIndex) return g.LS.path.moIndex();
    return Math.max(0, Number(s.realm && s.realm.index) || 0);
  }

  function effectiveRealmName(index, path) {
    const list = (path || S().path) === 'xie' ? (g.LS.BAL.mo_realms || []) : (g.LS.BAL.realms || []);
    return (list[index] || {}).name || '?';
  }

  /* ── 名片与影子（好友码体系） ── */

  function myDaoHao() {
    const s = S();
    return '灵曜' + U().numToCn(((g.LS.BAL.game_time || {}).start_year || 1) + Math.floor((s.created_at || 0) / 10000) % 900 + 1) + '·掌门';
  }

  function makeCard() {
    const s = S();
    return {
      v: 3,
      path: s.path,
      dao: myDaoHao(),
      realm: effectiveRealmIndex(),
      daoxin: s.dao_heart,
      weapon: s.equip.weapon,
      technique: s.equip.technique,
      honor: s.honor,
      record: s.record,
      spirit: s.spirit_root,
      pill_toxic: Math.floor(s.pill_toxic || 0),
      ts: Date.now()
    };
  }

  /** 名片 → 综合战力（0~100：境界底盘+武器锋锐+功法+丹毒惩罚） */
  function cardPower(card) {
    const bal = g.LS.BAL;
    const realmEdge = Math.pow(1.2, card.realm || 0);
    const w = (bal.cultivation.weapons || []).find(x => x.id === card.weapon);
    const sharp = w ? w.sharp : 5;
    const toxic = card.pill_toxic || 0;
    const toxicCut = Math.max(0.7, 1 - Math.floor(toxic / 10) * 0.03);
    return Math.round(Math.min(100, (realmEdge * 4 + sharp * 0.9 + 8) * toxicCut));
  }

  /* ── 五行克制（myEl 支持兼修数组：取最有利一行，两仪/混沌路数） ── */
  function elMultOne(myEl, opEl) {
    const wx = CUL().wuxing || {};
    if (myEl && opEl && wx.cycle && wx.cycle[myEl] === opEl) return wx.counter_mult || 1.25;
    if (myEl && opEl && wx.cycle && wx.cycle[opEl] === myEl) return wx.countered_mult || 0.85;
    return 1;
  }
  function elementMult(myEl, opEl) {
    if (Array.isArray(myEl)) {
      let best = 1;
      for (const e of myEl) best = Math.max(best, elMultOne(e, opEl));
      return best;
    }
    return elMultOne(myEl, opEl);
  }

  function currentWeatherMod() {
    const ws = (S().weather_state || {}).kind || 'clear';
    if (ws === 'rain') return { fire: 0.85, water: 1.15, text: '天时：细雨绵绵——水行招式顺手，火行受阻。' };
    if (ws === 'fog') return { text: '天时：晨雾锁山，招式难辨虚实。' };
    if (ws === 'snow') return { water: 1.1, fire: 0.9, text: '天时：落雪成霜，寒气助水行。' };
    return { text: '天时：晴，万里无云。' };
  }

  /* ── 斗法状态 ── */
  let active = null;   // { my, op, friend, weather, round, mode:'shadow'|'senior' }

  /* 回合初、弟子术后可继续操作；致命一击演出中刷新只补结算。
     埋伏战未分胜负时回到应对选择，胜负已定时保存结果以便在演出中断后补结算。 */
  function saveSnapshot() {
    if (!active || active.phase === 'finished') return;
    const snap = active.mode === 'ambush' && !active.pending_result ? null : JSON.parse(JSON.stringify(active));
    if (snap && snap.pending_result) {
      snap.phase = 'my';
      snap.busy = false;
    }
    S().battle_snapshot = snap;
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
  }
  function clearSnapshot() {
    if (S().battle_snapshot) S().battle_snapshot = null;
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
  }

  /** boot 调用：按存档快照恢复战斗（round>0 恢复战斗界面，round=0 恢复对阵确认页）。
     埋伏/寻仇只恢复已决战果，未决战由 events.maybeAmbush 重新拉起。 */
  function resumeBattle() {
    const snap = S().battle_snapshot;
     if (!snap || !snap.my || !snap.op || active) return false;
     if (snap.mode === 'ambush' && (!snap.pending_result ||
          !(snap.ambushCtx?.forced ? S().forced_revenge_battle : S().ambush?.pending))) {
       clearSnapshot();
       return false;
     }
     active = JSON.parse(JSON.stringify(snap)); // 深拷贝解耦：快照对象保持「回合初」不被后续进度污染
     if (active.pending_result) {
       const pending = active.pending_result;
       delete active.pending_result;
       finish(pending.win, []);
       return true;
     }
     if (active.my.hp <= 0 || active.op.hp <= 0) {
       active = null;
       S().battle_snapshot = null;
       if (g.LS.save && g.LS.save.save) g.LS.save.save();
       return false;
     }
    if (!(active.round >= 1)) {
      if (g.LS.ui && g.LS.ui.showBattleArena) openArena();
      return true;
    }
    // JSON 读档会拆开手牌与牌池的引用。沿用原顺序和补位结果，出牌冷却写回同一张牌。
    const pool = active.my.handPool || [];
    active.my.hand = active.my.hand.map(card => pool.find(c => c.id === card.id) || card);
    if (g.LS.ui && g.LS.ui.showBattleScreen) g.LS.ui.showBattleScreen(active.my, active.op);
    if (g.LS.ui && g.LS.ui.updateBattleRound) g.LS.ui.updateBattleRound(active.round, false);
    syncUI();
    if (g.LS.ui && g.LS.ui.showBattleIntent) g.LS.ui.showBattleIntent(intentText(active.op));
    if (active.op && active.op.intent && g.LS.battleFx && g.LS.battleFx.intent) g.LS.battleFx.intent('op', active.op.intent);
    return true;
  }

  /* ── 卡组构筑（皇室战争式）：四类各带 1 张，从已拥有中选 ── */
  const KINDS = ['attack', 'element', 'defense', 'heal'];
  const KIND_NAME = { attack: '攻式', element: '五行', defense: '守式', heal: '回式' };
  const XIE_KIND_NAME = { attack: '攻式', element: '劫掠', defense: '守式', heal: '血祭' };

  function cardInPath(c) {
    if (!c) return false;
    if (S().path !== 'xie') return c.path !== 'xie';
    const policy = ((((g.LS.BAL || {}).path || {}).xie || {}).battle_pool || 'replace');
    return policy === 'merge' || c.path === 'xie';
  }

  function moIndex() {
    if (g.LS.path && g.LS.path.moIndex) return g.LS.path.moIndex();
    const raw = S().mo_realm && typeof S().mo_realm === 'object' ? S().mo_realm.index : S().mo_realm;
    return Math.max(0, Number(raw) || 0);
  }

  function cardUnlocked(c) {
    if (!cardInPath(c)) return false;
    // 魔道卡按魔道境界解锁（user：参悟要求境界应按魔道阶，而非正道境界）
    if (c.path === 'xie') return (c.unlock_mo_realm || 0) <= moIndex();
    if ((c.unlock_realm || 0) > effectiveRealmIndex()) return false;
    return true;
  }

  /** 牌是否已参悟：默认牌 / cards_owned / 境界达标自动参悟（本命飞剑类） */
  function ownsCard(c) {
    if (!c || !cardUnlocked(c)) return false;
    const owned = c.path === 'xie' ? (S().mo_cards_owned || []) : (S().cards_owned || []);
    if (c.default || owned.indexOf(c.id) !== -1) return true;
    // 无价本命类：境界达标自动参悟。魔道按魔道阶数，正道按正道境界。
    if (c.path === 'xie') return !!((c.unlock_mo_realm != null) && moIndex() >= c.unlock_mo_realm && !c.price);
    return !!(c.unlock_realm && effectiveRealmIndex() >= c.unlock_realm);
  }

  /** 卡组槽位（乙§3.2）：攻3/五2/守2/回1 = 8 槽 */
  const KIND_LIMITS = { attack: 3, element: 2, defense: 2, heal: 1 };

  /** 出战卡组解析（2026-09-21 玩家自配口径）：S().deck 按类取前 N 张合法牌（8 槽）；
      poolArr 传手牌池时用其中带 dmgFinal 的副本；缺槽再自动补位（已参悟 + 境界达标 + 付得起，
      够格的不超槽数则全给、超过随机抽）——补位只是兜底，先认玩家自己配的那几张 */
  function resolveDeck(poolArr) {
    const s = S();
    const pool = poolArr || CARDS().my_cards || [];
    const deck = Array.isArray(s.deck) ? s.deck.slice() : [];
    const picked = [], counts = {};
    // 先按玩家在招式录中的全局顺序入池；这个顺序就是战斗手牌的位置。
    for (const id of deck) {
      const c = pool.find(x => x.id === id && cardUnlocked(x));
      if (!c || !ownsCard(c) || picked.indexOf(c) !== -1) continue;
      const limit = KIND_LIMITS[c.kind] || 1;
      if ((counts[c.kind] || 0) >= limit) continue;
      picked.push(c); counts[c.kind] = (counts[c.kind] || 0) + 1;
    }
    for (const kind of KINDS) {
      const limit = KIND_LIMITS[kind] || 1;
      let taken = counts[kind] || 0;
      // 槽位没填满：从「已拥有 + 境界达标 + 本境付得起（费用 ≤ 境界+1）」的牌里随机补位，
      // 按强度排序（伤害+护盾+回气，同分看费用），保证出战池尽量满 8 槽、且会带重手
      if (taken < limit) {
        const qiCap = effectiveRealmIndex() + 1;
        const auto = pool.filter(x => x.kind === kind && ownsCard(x) && cardUnlocked(x)
            && (x.cost || 0) <= qiCap && picked.indexOf(x) === -1);
        // 够格的牌不超过槽数就全给；多了就随机抽（洗牌取前 N）——不按强度挑，免得每局都是同样那几张
        for (let i = auto.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const t = auto[i]; auto[i] = auto[j]; auto[j] = t;
        }
        for (const c of auto) {
          if (taken >= limit) break;
          picked.push(c); taken += 1;
        }
      }
      // 这一类没有「已参悟 且 付得起」的牌 → 先空着：付不起的牌不进池（四类全空时见下方兜底）
    }
    // 极端兜底：四类都没凑出一张（存档异常等）→ 取全场费用最低的一张，保证手里有牌
    if (!picked.length) {
      const cheap = pool.slice().sort((x, y) => (x.cost || 0) - (y.cost || 0));
      if (cheap.length) picked.push(cheap[0]);
    }
    return picked;
  }

  /** 我方战斗单位：实时状态 + 出战手牌（境界≥4 解锁本命飞剑） */
  function buildMe() {
    const s = S();
    const realm = effectiveRealmIndex();
    const bal = g.LS.BAL;
    const w = (bal.cultivation.weapons || []).find(x => x.id === s.equip.weapon);
    const t = (bal.cultivation.techniques || []).find(x => x.id === s.equip.technique);
    const sharp = (w ? w.sharp : 5) + shopSharp();   // 市集「淬锋石」凿出的锋锐也算进去
    const rootMult = g.LS.state.spiritRootMult ? g.LS.state.spiritRootMult() : 1;
    // 气血整体下调 60%（2026-09-13 用户口径：一回合只出一招后，原血量让战斗过长）
    const hpMax = Math.round((80 + realm * 45 + sharp * 0.8) * 0.4 * Math.min(1.3, rootMult));
    // 手牌池＝「已参悟的招式 + 基础牌」全集；出战手牌由 resolveDeck 从 S().deck（招式录编成）取，
    // 空槽才从这里自动补位；行动点是「可驭招式上限」（2026-09-21 改回自配卡组）
    const handPool = (CARDS().my_cards || [])
      .filter(c => ownsCard(c) && cardUnlocked(c))
      .map(c => Object.assign({}, c, {
        dmgFinal: c.dmg ? Math.round((c.dmg + realm * 2 + (c.weapon ? sharp * 0.3 : 0)) * Math.min(1.25, rootMult)) : 0,
        // 武器牌五行随装备武器（兼修武器为数组，克制判定取最有利行）
        el: c.weapon ? (w ? w.element : null) : c.el
      }));
    return {
      dao: myDaoHao(), realm, realmName: effectiveRealmName(realm),
      weaponName: w ? w.name : '徒手', techName: t ? t.name : '粗浅吐纳',
      element: (s.spirit_root && s.spirit_root.element) || (t ? t.element : null),
      daoxin: s.dao_heart, toxic: Math.floor(s.pill_toxic || 0),
      hpMax, hp: hpMax, qi: realm + 1, qiMax: realm + 1, shield: 0,
      handPool, hand: [] // AP=境界+1（乙§2）：不再是每回合资源，而是可驭招式的费用上限
    };
  }

  /** 大师兄三档（2026-09-13 重定：以当前基础气血为「正常」，同门论道＝1.0 基准）
      难度靠两件事叠加：气血倍率 / 境界偏移（hard 再加每招 +2 伤，金丹前不升境不加伤）*/
  const SENIOR_TIERS = {
    easy:  { key: 'easy',  label: '师弟切磋', offset: -1, hpMult: 0.7,  dmgAdd: 0, desc: '低你一境的师弟陪练——气血七成，稳，胜负手筋基本不亏。' },
    equal: { key: 'equal', label: '同门论道', offset: 0,  hpMult: 1.0,  dmgAdd: 0, desc: '与你同境的同门——气血相当，有来有回，看意图出招可稳占上风。' },
    hard:  { key: 'hard',  label: '师兄指教', offset: +1, hpMult: 1.35, dmgAdd: 2, desc: '高你一境的师兄——气血多三成半，凶险；胜则论道积分更多，以下克上可留名碑林。' }
  };

  /** 对方战斗单位：大师兄（按档位：境界偏移/气血倍率/招式加成）或好友影子（通用卡组） */
  function buildOp(friend, isSenior, tierCfg) {
    const aiCfg = (CARDS().ai_cards || {})[isSenior ? 'lingyunzi' : 'generic'] || { moves: [] };
     const card = friend && friend.card ? friend.card : null;
     const cardPath = card && card.path || S().path;
     const bal = g.LS.BAL;
    // 大师兄境界随玩家档位偏移（0~9 夹取）；好友影子按名片境界。
    // 低境界（金丹前）hard 档不升境——AP 差 + 血差的复合碾压在数学上无解，改为同境强化版留活路
    let off = tierCfg.offset;
    if (off > 0 && effectiveRealmIndex() < 2) off = 0;
    const realm = isSenior ? Math.max(0, Math.min(9, effectiveRealmIndex() + off)) : (card ? card.realm : 0);
    const w = card ? (bal.cultivation.weapons || []).find(x => x.id === card.weapon) : null;
    const sharp = w ? w.sharp : 5;
    const base = (80 + realm * 45 + sharp * 0.8) * 0.4;   // 气血整体下调 60%（2026-09-13）
    const hpMax = isSenior ? Math.round(base * tierCfg.hpMult) : Math.round(base);
    const t = card ? (bal.cultivation.techniques || []).find(x => x.id === card.technique) : null;
    const realmName = effectiveRealmName(realm, cardPath);
    const dmgAdd = isSenior ? (effectiveRealmIndex() >= 2 ? (tierCfg.dmgAdd || 0) : 0) : 0;
    const hand = (aiCfg.moves || []).map(m => Object.assign({}, m, {
      dmgFinal: m.dmg ? m.dmg + realm * 2 + dmgAdd : 0,
      cdLeft: 0
    }));
    return {
      dao: isSenior ? (aiCfg.name || '凌云子') : ((friend && friend.dao) || (card && card.dao) || '无名道友'),
      title: isSenior ? (aiCfg.title || '大师兄') : '道友',
      realm, realmName,
      weaponName: w ? w.name : (isSenior ? '青锋剑' : '未知'),
      techName: t ? t.name : (isSenior ? '太上剑经' : '未知'),
      element: isSenior ? (aiCfg.moves || [])[0] && (aiCfg.moves[0].el || null) : (card && card.spirit && card.spirit.element) || (t ? t.element : null),
      daoxin: isSenior ? 60 : (card ? card.daoxin || 0 : 30),
      hpMax, hp: hpMax, qi: realm + 1, qiMax: realm + 1, shield: 0, hand, // 双方同构
      intent: null,
      tier: isSenior ? tierCfg.key : null
    };
  }

  /* ── 伤害结算：护盾先抵 → 气血；五行克制；天时。
     返回结构化事件（演出层按事件播动画/飘字）+ text（文字战报兜底） ── */
  function bloodOfferingMult(unit, card, defense) {
    if (!card || card.path !== 'xie') return 1;
    const cfg = CUL().battle || {};
    const perLayer = defense
      ? (cfg.blood_offering_defense_pct_per_layer || 0.1)
      : (cfg.blood_offering_attack_pct_per_layer || 0.12);
     return 1 + (unit.blood_offering || 0) * perLayer + (unit.blood_mark_turns > 0 ? (unit.blood_mark_value || 0) : 0);
  }

  function applyHit(src, dst, move, isMe) {
    move = Object.assign({}, move || {});
    const weather = active.weather;
    const incomingDamage = move.dmgFinal == null ? (move.dmg || 0) : move.dmgFinal;
    if (dst.evade_next && incomingDamage > 0) {
      const evade = dst.evade_next;
      evade.turns = (evade.turns || 1) - 1;
      if (evade.turns <= 0) delete dst.evade_next;
      if (Math.random() < (evade.chance || 0)) return { type: 'hit', side: isMe ? 'my' : 'op', target: isMe ? 'op' : 'my', name: move.name, el: move.el || null, dealt: 0, absorbed: 0, thornsDealt: 0, steal: 0, blockHeal: 0, reflected: 0, shieldBreakDamage: 0, evaded: true, pierce: !!move.pierce, text: '鬼影一晃，' + (isMe ? '对方' : '我方') + '的攻击落空。' };
      if (evade.delayOnHit) src.disciple_delayed = true;
    }
    let el = move.el;
    if (el === 'root') el = src.element;
    let mult = 1;
    let elMult = 1;
    let relTxt = '';
    if (el && dst.element) {
      elMult = elementMult(el, dst.element);
      mult *= elMult;
      relTxt = elMult > 1 ? ' 克制！' : (elMult < 1 ? ' 被克。' : '');
    }
    if (weather && weather.fire != null && el === '火') mult *= weather.fire;
    if (weather && weather.water != null && el === '水') mult *= weather.water;
    if (dst.break_mark && incomingDamage > 0) {
      move.pierce_ratio = Math.max(move.pierce_ratio || 0, dst.break_mark);
      dst.break_mark = 0;
      dst.break_mark_turns = 0;
    }
    if (dst.shieldAttrs && dst.shieldAttrs.first_hit_reduction && incomingDamage > 0) {
      mult *= 1 - dst.shieldAttrs.first_hit_reduction;
      dst.shieldAttrs.first_hit_reduction = 0;
    }
    const offeringMult = bloodOfferingMult(src, move, false);
    const variance = move.exact ? 1 : (0.92 + Math.random() * 0.16);
    const raw = Math.max(0, Math.round(incomingDamage * offeringMult * mult * variance));
    let dealt = 0, absorbed = 0, thornsDealt = 0, steal = 0, blockHeal = 0, reflected = 0, shieldBreakDamage = 0;
    const beforeShield = dst.shield || 0;
    const pierceRatio = move.pierce_ratio == null ? (move.pierce ? 1 : 0) : Math.max(0, Math.min(1, move.pierce_ratio));
    if (dst.shield_split_pending && incomingDamage > 0) { dst.shield_split_pending = false; dst.shield_split_amount = 0; }
    const shieldDamage = Math.min(dst.shield || 0, raw);
    const blockable = Math.max(0, Math.round(shieldDamage * (1 - pierceRatio)));
    if (dst.shield > 0 && blockable > 0) {
      absorbed = Math.min(dst.shield, blockable);
      dst.shield -= absorbed;
       const at = dst.shieldAttrs;
       if (at && at.thorns_pct && absorbed > 0) {
        thornsDealt = Math.max(1, Math.round(absorbed * at.thorns_pct / 100));
        src.hp = Math.max(0, src.hp - thornsDealt);
      }
      if (at && at.block_heal_pct && absorbed > 0) {
        blockHeal = Math.max(1, Math.round(absorbed * at.block_heal_pct / 100));
        dst.hp = Math.min(dst.hpMax, dst.hp + blockHeal);
      }
      if (at && at.hit_ap_drain && absorbed > 0) src.apBonus = (src.apBonus || 0) - at.hit_ap_drain;
      if (at && at.ap_tax && absorbed > 0) src.next_cost_delta = (src.next_cost_delta || 0) + at.ap_tax;
      if (at && at.full_block_refund && absorbed > 0 && dst.shield > 0) dst.apBonus = (dst.apBonus || 0) + at.full_block_refund;
       if (at && at.lock_break && absorbed > 0) src.shield = Math.max(0, src.shield - Math.round(src.shield * at.lock_break));
      if (at && at.break_true_damage && beforeShield > 0 && dst.shield <= 0) {
        shieldBreakDamage = Math.max(1, Math.round(dst.hpMax * at.break_true_damage));
        dst.hp = Math.max(0, dst.hp - shieldBreakDamage);
      }
    }
    dealt = raw - absorbed;
    if (move.capHp) dealt = Math.min(dealt, Math.max(0, dst.hp));
    dst.hp = Math.max(0, dst.hp - dealt);
    if (dst.reflect_pct && dst.reflect_turns > 0 && raw > 0) {
      reflected = Math.max(1, Math.round(raw * dst.reflect_pct));
      src.hp = Math.max(0, src.hp - reflected);
      dst.reflect_turns -= 1;
      if (dst.reflect_turns <= 0) dst.reflect_pct = 0;
    }
    if (dst.shield <= 0) dst.shieldAttrs = {};
    const markBonus = dst.disciple_mark_turns > 0 && (move.lifesteal_pct > 0 || move.skillKind === 'drain') ? (dst.disciple_mark_bonus || 0) : 0;
    const lifestealPct = (move.lifesteal_pct || 0) + (src.bonus_lifesteal || 0) + markBonus;
    if (dst.disciple_mark_turns > 0) {
      dst.disciple_mark_turns -= 1;
      if (dst.disciple_mark_turns <= 0) { dst.disciple_mark = false; dst.disciple_mark_bonus = 0; }
    }
    if (lifestealPct && dealt > 0) {
      const offeringSteal = 1 + 0.5 * (src.blood_offering || 0);
      steal = Math.max(1, Math.round(dealt * lifestealPct / 100 * offeringSteal));
      src.hp = Math.min(src.hpMax, src.hp + steal);
    }
    const parts = [];
    if (absorbed > 0) parts.push('被罡气挡下 ' + absorbed + ' 点');
    if (dealt > 0) parts.push('造成 ' + dealt + ' 点');
    else if (absorbed > 0) parts.push('未伤分毫');
    else parts.push('但被侧身避过');
    if (pierceRatio > 0 && dst.shield > 0) parts.push('（真伤破罡）');
    if (shieldBreakDamage > 0) parts.push('护盾崩裂反噬 ' + shieldBreakDamage + ' 点');
    if (thornsDealt > 0) parts.push('罡气反噬 ' + (isMe ? '你' : '对方') + ' ' + thornsDealt + ' 点');
    if (reflected > 0) parts.push('镜面反照 ' + reflected + ' 点');
    if (steal > 0) parts.push('化伤为气回复 ' + steal + ' 点');
    if (blockHeal > 0) parts.push('血罡反哺回复 ' + blockHeal + ' 点');
    return {
      type: 'hit', side: isMe ? 'my' : 'op', target: isMe ? 'op' : 'my',
      name: move.name, el, dealt, absorbed, thornsDealt, steal, blockHeal, reflected, shieldBreakDamage,
      evaded: false, pierce: pierceRatio > 0, pierceRatio: pierceRatio, elMult,
      text: (isMe ? '' : '对方') + '施放「' + move.name + '」' + relTxt + '，' + parts.join('、') + '。'
    };
  }

  function applyHeal(unit, amount, name, isMe) {
    const healed = Math.min(amount, unit.hpMax - unit.hp);
    unit.hp += healed;
    return {
      type: 'heal', side: isMe ? 'my' : 'op', target: isMe ? 'my' : 'op',
      name, amount: healed,
      text: (isMe ? '' : '对方') + '运转「' + name + '」，回复 ' + healed + ' 点气血。'
    };
  }

  function applyShield(unit, amount, name, isMe, attrs) {
    let finalAmount = Math.max(0, Math.round(amount));
    if (unit.shield_lock_next) {
      finalAmount = Math.max(0, Math.round(finalAmount * (1 - unit.shield_lock_next)));
      unit.shield_lock_next = 0;
    }
    unit.shield = (unit.shield || 0) + finalAmount;
    const mergedAttrs = Object.assign({}, unit.shieldAttrs || {});
    for (const key in (attrs || {})) if (attrs[key] != null && attrs[key] !== 0) mergedAttrs[key] = attrs[key];
    unit.shieldAttrs = mergedAttrs;
    return {
      type: 'shield', side: isMe ? 'my' : 'op', target: isMe ? 'my' : 'op',
      name, amount: finalAmount,
      text: (isMe ? '' : '对方') + '祭出「' + name + '」，凝起 ' + finalAmount + ' 点罡气护罩。'
    };
  }

  /** 事件 → 文字战报（舞台化后不再逐行滚动，仅作缓冲兜底） */
  function logEvents(evs) {
    const lines = (evs || []).map(e => e && e.text).filter(Boolean);
    if (lines.length && g.LS.ui && g.LS.ui.battleAppend) g.LS.ui.battleAppend(lines);
  }

  /** 血条归零：舞台上小人倒下 */
  function fallIfDead(side) {
    if (g.LS.battleFx && g.LS.battleFx.down) g.LS.battleFx.down(side);
  }

  /* ── AI 拟人策略 + 杀戮尖塔式意图预告 ── */
  function rollIntent(op) {
    const moves = op.hand;
    // 与玩家同一套行动条：点数不够任何一招时，这一手只能「调息」——本手不出招、CD 照常流转；
    // 回满放到 opTurn 里结算，所以青藤缚的 ap_drain（下次调息少回 1 点）在这里才真正生效
    if (!moves.some(m => (m.cost || 0) <= op.qi)) {
      op.hand.forEach(m => { if (m.cd && m.cdLeft > 0) m.cdLeft -= 1; });
      op.intent = { name: '调息', cost: 0, dmg: 0, shield: 0, heal: 0, rest: true };
      return;
    }
    // AI 与玩家同规则：意图招必须本回合行动点买得起、且不在 CD（否则退而选 0 费调息）
    const affordable = moves.filter(m => (m.cost || 0) <= op.qi && (m.cd || 0) === 0 || (m.cost || 0) <= op.qi && m.cdLeft <= 0);
    const usable = affordable.filter(m => (m.cd || 0) === 0 || m.cdLeft <= 0);
    const pool = usable.length ? usable : moves.filter(m => (m.cost || 0) <= op.qi).concat(moves.filter(m => (m.cost || 0) === 0));
    const big = pool.find(m => m.cd);
    let pick = null;
    const r = Math.random();
    const lowHp = op.hp / op.hpMax < 0.4;
    if (big && big.cdLeft <= 0 && r < 0.55) pick = big;
    else if (lowHp) {
      if (r < 0.34) pick = pool.find(m => m.heal) || pickAny(pool, 'dmg');
      else if (r < 0.6) pick = pool.find(m => m.shield) || pickAny(pool, 'dmg');
      else pick = pickAny(pool, 'dmg');
    } else {
      if (r < 0.5) pick = pickAny(pool, 'dmg');
      else if (r < 0.72) pick = pool.find(m => m.shield) || pickAny(pool, 'dmg');
      else if (r < 0.86) pick = pool.find(m => m.heal) || pickAny(pool, 'dmg');
      else pick = big || pickAny(pool, 'dmg');
    }
    pick = pick || pickAny(pool, 'dmg');
    // 池子彻底空（一条买得起的招都没有）：给一条 0 费调息，别让意图变成 undefined
    if (!pick) pick = { name: '调息', cost: 0, dmg: 0, shield: 0, heal: 0 };
    op.hand.forEach(m => { if (m.cd && m !== pick && m.cdLeft > 0) m.cdLeft -= 1; });
    if (pick && pick.cd) pick.cdLeft = pick.cd + 1;
    op.intent = Object.assign({}, pick);
  }
  function pickAny(pool, key) {
    const hits = pool.filter(m => m[key]);
    return hits.length ? hits[Math.floor(Math.random() * hits.length)] : (pool[0] || null);
  }
  function intentText(op) {
    const it = op.intent;
    if (!it) return '';
     if (!it.name) it.name = '调息';
     const revealed = active.intent_reveal ? '（意图已被窥破）' : '';
     if (it.rest) return '意图：调息 —— 这一手不出招，盘膝把行动点回满。' + revealed;
    if (it.dmg) {
      let el = it.el === 'root' ? op.element : it.el;
      const m = elementMult(el, active.my.element);
       const est = Math.round((it.dmgFinal == null ? (it.dmg || 0) : it.dmgFinal) * m);
      const extra = it.ap_drain ? '，下次调息 -' + it.ap_drain + ' 行动点' : '';
      return '意图：' + it.name + ' —— 约出 ' + est + ' 点杀招' + (m > 1 ? '（克你灵根，凶险！）' : '') + extra + '。';
    }
    if (it.shield) {
      const shieldEffects = [];
      if (it.thorns_pct) shieldEffects.push('反伤 ' + it.thorns_pct + '%');
      if (it.block_heal) shieldEffects.push('盾未破回气 ' + it.block_heal);
      if (it.block_heal_pct) shieldEffects.push('挡伤回血 ' + it.block_heal_pct + '%');
      return '意图：' + it.name + ' —— 将凝罡护体' + (shieldEffects.length ? '（' + shieldEffects.join('、') + '）' : '（攻势难破）') + '。';
    }
    if (it.heal) return '意图：' + it.name + ' —— 将调息回气。';
    return '意图：' + it.name + '。';
  }

  /** 天赋等级（bought 重复计数，与 economy 同口径） */
  function talentLv(id) { const b = S().prestige && S().prestige.bought; return b ? b.filter(x => x === id).length : 0; }

  /** 市集「淬锋石」凿出的永久锋锐加成（S().shop_sharp） */
  function shopSharp() {
    if (g.LS.state && g.LS.state.shopSharp) return g.LS.state.shopSharp();
    const v = S().shop_sharp;
    return typeof v === 'number' ? v : 0;
  }

  /** 战力评估（乙§2.3）：CP=100×2.05^境×装备锋锐系数×丹毒折损，事件判定/强敌/劫掠唯一出处 */
  function combatPower() {
    const s = S();
    const bal = g.LS.BAL;
    const w = (bal.cultivation.weapons || []).find(x => x.id === s.equip.weapon);
    const sharp = (w ? w.sharp : 5) + shopSharp();
    let cp = 100 * Math.pow(2.05, effectiveRealmIndex())
      * (1 + Math.min(0.6, sharp / 400))
      * Math.max(0.8, 1 - (s.pill_toxic || 0) * 0.002)
      * (1 + 0.03 * (s.prestige && s.prestige.count || 0)); // 转生加战力口子
    if (s.path === 'xie' && g.LS.path && g.LS.path.moRealm()) cp *= g.LS.path.moRealm().cp_mult || 1;
    return Math.round(cp);
  }

  /* ── 对阵牌 ── */
  const SHADOW_CFG = { offset: 0, hpMult: 1, dmgAdd: 0 }; // 好友影子档（无 tier 概念，v3 参数补位）
  function prepareBattle(friend) {
    if (active) { g.LS.ui.toast('一场斗法未竟——先了结此战，再会道友。'); return; }
    // 竞技门槛（乙§7）：化神以下禁与道友切磋（大师兄/试炼塔不限）
    if (effectiveRealmIndex() < 4) { g.LS.ui.toast('化神/化魔之境，方可与道友切磋——此前请以大师兄与试炼塔磨砺招式。'); return; }
    if (!friend.card) { g.LS.ui.toast('这位道友还没有递过名片'); return; }
    const my = buildMe();
    const op = buildOp(friend, false, SHADOW_CFG);
    active = { my, op, friend, weather: currentWeatherMod(), round: 0, mode: 'shadow' };
    saveSnapshot();
    openArena();
  }

  /** 试炼塔敌人（trial.js 组装 spec）：野怪/守关者按 spec 直接建单位 */
  function startTrialFight(spec, ctx) {
    if (active) { g.LS.ui.toast('正与人斗法——先了结此战，再入试炼。'); return; }
    const aiCfg = { name: spec.name || '野修', moves: spec.moves || [] };
    const op = buildOp(null, false, { offset: 0, hpMult: 1, dmgAdd: 0 });
    // 以 spec 覆盖（realm/element/moves/hpMult）
    op.dao = spec.name || '野修';
    op.realm = spec.realm != null ? spec.realm : op.realm;
    op.realmName = (g.LS.BAL.realms[op.realm] || {}).name || '?';
    op.element = spec.element || null;
    op.qiMax = op.realm + 1;
    op.qi = op.qiMax;
    const base = (80 + op.realm * 45 + 5 * 0.8) * 0.4;   // 气血整体下调 60%（2026-09-13）
    op.hpMax = Math.round(base * (spec.hpMult || 1));
    op.hp = op.hpMax;
    op.hand = (spec.moves || []).map(m => Object.assign({}, m, {
      path: m.path || (S().path === 'xie' ? 'xie' : undefined),
      dmgFinal: m.dmg ? m.dmg + op.realm * 2 : 0,
      cdLeft: 0
    }));
    active = { my: buildMe(), op, friend: { dao: op.dao }, weather: currentWeatherMod(), round: 0, mode: 'trial', trialCtx: ctx };
    saveSnapshot(); // 试炼战斗可刷新恢复（trialCtx 纯数据，胜利结算只触发一次）
    const info = {
      my: { dao: active.my.dao, realm: active.my.realmName, weapon: active.my.weaponName, tech: active.my.techName, el: active.my.element || '—', hp: active.my.hpMax, cards: (active.my.handPool || []).length },
      op: { dao: op.dao, realm: op.realmName, weapon: '未知', tech: '野修招式', el: op.element || '—', hp: op.hpMax },
      elRel: '', weather: active.weather.text, mode: 'trial'
    };
    const a = active;
    g.LS.ui.showBattleArena(info, () => beginFight(a));
  }

  /** 奇遇强敌（乙§6）：ambush 模式——败北按 cp_scale 走死亡链或掉灵石 */
  function startAmbushFight(spec, ctx) {
    if (active) { g.LS.ui.toast('正与人斗法——先了结此战，再赴埋伏。'); return false; }
    const op = buildOp(null, false, { offset: 0, hpMult: 1, dmgAdd: 0 });
    op.dao = spec.name || '邪修';
    op.realm = spec.realm != null ? spec.realm : op.realm;
    op.realmName = (g.LS.BAL.realms[op.realm] || {}).name || '?';
    op.element = spec.element || null;
    op.qiMax = op.realm + 1;
    op.qi = op.qiMax;
    const base = (80 + op.realm * 45 + 5 * 0.8) * 0.4;   // 气血整体下调 60%（2026-09-13）
    op.hpMax = Math.round(base * (spec.hpMult || 1));
    op.hp = op.hpMax;
    op.hand = (spec.moves || []).map(m => Object.assign({}, m, {
      path: m.path || (S().path === 'xie' ? 'xie' : undefined),
      dmgFinal: m.dmg ? m.dmg + op.realm * 2 + (spec.dmgAdd || 0) : 0,
      cdLeft: 0
    }));
    active = { my: buildMe(), op, friend: { dao: op.dao }, weather: currentWeatherMod(), round: 0, mode: 'ambush', ambushCtx: ctx };
    const a = active;
    g.LS.ui.showBattleArena({
      my: { dao: active.my.dao, realm: active.my.realmName, weapon: active.my.weaponName, tech: active.my.techName, el: active.my.element || '—', hp: active.my.hpMax, cards: (active.my.handPool || []).length },
      op: { dao: op.dao, realm: op.realmName, weapon: '凶相毕露', tech: '邪门歪道', el: op.element || '—', hp: op.hpMax },
      elRel: '', weather: active.weather.text, mode: 'ambush'
    }, () => beginFight(a));
    return true;
  }

  /** 挑战大师兄（三档人机陪练：easy 师弟 / equal 同门 / hard 师兄） */
  function challengeSenior(tier) {
    if (active) { g.LS.ui.toast('正与人斗法——先了结此战，再请师兄指教。'); return; }
    const tierCfg = SENIOR_TIERS[tier] || SENIOR_TIERS.equal;
    const my = buildMe();
    const op = buildOp(null, true, tierCfg);
    active = { my, op, friend: { dao: op.dao }, weather: currentWeatherMod(), round: 0, mode: 'senior', tier: tierCfg };
    saveSnapshot();
    openArena();
  }

  function openArena() {
    const a = active;
    const elRel = a.my.element && a.op.element ? (function () {
      const m = elementMult(a.my.element, a.op.element);
      return m > 1 ? '（灵根克制对方）' : (m < 1 ? '（灵根被克）' : '');
    })() : '';
    g.LS.ui.showBattleArena({
      my: { dao: a.my.dao, realm: a.my.realmName, weapon: a.my.weaponName, tech: a.my.techName, el: a.my.element || '—', hp: a.my.hpMax, cards: (a.my.handPool || []).length },
      op: { dao: a.op.dao, realm: a.op.realmName, weapon: a.op.weaponName, tech: a.op.techName, el: a.op.element || '—', hp: a.op.hpMax },
      elRel, weather: a.weather.text,
      mode: a.mode, senior: a.mode === 'senior',
      tierLabel: a.tier ? a.tier.label : '',
      tierDesc: a.tier ? a.tier.desc : ''
    }, () => beginFight(a));
  }

  function beginFight(a) {
    if (active !== a || a.round || a.phase === 'starting') return;
    a.phase = 'starting';
    a.my.blood_offering = 0;
    a.my.atk_buff_pct = 0;
    a.my.apBonus = 0;
    a.my.skillFlags = {};
    a.my.skillDots = [];
    a.my.shieldQueue = [];
    a.my.regen = [];
    a.my.next_cost_delta = 0;
    a.my.next_damage_bonus = 0;
    a.my.next_qi_refund = null;
    a.my.qi_reserve = 0;
    a.my.qi_reserve_turns = 0;
    a.my.echo_cards = null;
    a.my.kill_refund = 0;
    a.my.end_turn_heal = 0;
     a.my.shield_carry = 0;
     a.my.shield_carry_rate = 0;
     a.my.shield_carry_cap = 0;
     a.my.next_shield_carry = 0;
     a.op.skillDots = [];
     a.op.apBonus = 0;
     a.op.support_seal = 0;
    a.op.next_cost_delta = 0;
    a.disciples = g.LS.disciples && g.LS.disciples.battleParty ? g.LS.disciples.battleParty().map(d => JSON.parse(JSON.stringify(d))) : [];
     a.my.betrayed_once = false;
     delete a.pending_result;
     a.disciples.forEach(d => {
      (d.skills || []).forEach(skill => { skill.used_in_battle = false; });
    });
    g.LS.ui.showBattleScreen(a.my, a.op);
    syncUI();
    var startLine = '斗法开始——' + a.my.dao + ' 对 ' + a.op.dao + (a.mode === 'senior' ? '（大师兄指教）' : '') + '！';
    // 头一回踏进斗法：先把规矩讲一遍，点「知道了」才开打；此后不再弹（记在 seen_hints）
    if (!S().seen_hints) S().seen_hints = {};
    if (!S().seen_hints.battle_guide && g.LS.ui.showBattleGuide) {
      g.LS.ui.showBattleGuide(function () {
        if (active !== a || a.phase !== 'starting') return;
        // 点过「知道了」才算看过：半路关掉弹窗（等于没打），下次进来还会讲一遍
        S().seen_hints.battle_guide = 1;
        g.LS.save.save();
        g.LS.ui.battleLog(startLine);
        startTurn();
      });
      return;
    }
    g.LS.ui.battleLog(startLine);
    startTurn();
  }

  /* ── 手牌＝自配卡组（2026-09-21 玩家口径：删掉每回合抽 8 张）──
     每回合把招式录里那套牌整套摊在手上；行动点只决定「这一手能使得动哪几张」（付不起的置灰），
     出招依旧一回合一张。想带重手，就把坊市「秘传」的招买下来、编进卡组。 ── */
  function dealDeck(unit) {
    const deck = resolveDeck(unit.handPool || []);
    if (!deck.length) { // 极端兜底：卡组空且手牌池也空（存档异常）→ 给费用最低的一张，别让玩家无牌可动
      const cheap = (unit.handPool || []).slice().sort((x, y) => (x.cost || 0) - (y.cost || 0));
      if (cheap.length) deck.push(cheap[0]);
    }
    unit.hand = deck;
    return deck;
  }

  function startTurn() {
    const a = active;
    if (!a) return;
    a.round += 1;
    a.phase = 'my';
    a.busy = false;
    if (g.LS.ui.updateBattleRound) g.LS.ui.updateBattleRound(a.round, false);
    if (a.round === 1) a.my.qi = a.my.qiMax;
    if (a.my.apBonus) {
      a.my.qi = Math.min(a.my.qiMax, Math.max(0, a.my.qi + a.my.apBonus));
      a.my.apBonus = 0;
    }
    const evs = [];
    const carried = a.my.next_shield_carry || 0;
    const queued = Array.isArray(a.my.shieldQueue) ? a.my.shieldQueue.splice(0) : [];
    a.my.shield = carried;
    a.my.shieldAttrs = {};
    a.my.next_shield_carry = 0;
     a.my.shield_split_pending = false;
     a.my.shield_split_amount = 0;
     a.my.shield_carry_rate = 0;
     a.my.shield_carry_cap = 0;
     const pending = [];
    for (const item of queued) {
      if (!item || !item.amount) continue;
      if ((item.due || 0) <= a.round) a.my.shield += item.amount;
      else pending.push(item);
    }
    a.my.shieldQueue = pending;
    if (Array.isArray(a.my.regen)) {
      const regen = a.my.regen.splice(0);
      for (const item of regen) {
        if (!item || item.turns <= 0) continue;
        const ev = applyHeal(a.my, item.amount, '生生不息', true);
        ev.text = '旧势回响，回复 ' + ev.amount + ' 点气血。';
        evs.push(ev);
        item.turns -= 1;
        if (item.turns > 0) a.my.regen.push(item);
      }
    }
    if (a.my.qi_reserve && a.my.qi_reserve_turns > 0) {
      a.my.qi = Math.min(a.my.qiMax, a.my.qi + a.my.qi_reserve);
      a.my.qi_reserve_turns -= 1;
      if (a.my.qi_reserve_turns <= 0) a.my.qi_reserve = 0;
    }
    a.my.cards_played_round = 0;
    (a.my.handPool || []).forEach(c => { if (c._cdLeft > 0) c._cdLeft -= 1; });
    dealDeck(a.my);
    rollIntent(a.op);
    if (Array.isArray(a.op.skillDots) && a.op.skillDots.length) {
      const dots = a.op.skillDots.splice(0);
      for (const dot of dots) {
        if (!dot || dot.turns <= 0) continue;
        const damage = Math.min(a.op.hp, Math.max(1, Math.round(dot.amount)));
        a.op.hp -= damage;
        if (dot.lifesteal > 0) {
          const heal = Math.max(1, Math.round(damage * dot.lifesteal));
          a.my.hp = Math.min(a.my.hpMax, a.my.hp + heal);
          evs.push({ type: 'poison', side: 'op', target: 'op', dealt: damage, text: '持续邪术灼蚀 ' + damage + ' 点，并反哺 ' + heal + ' 点。' });
        } else {
          evs.push({ type: 'poison', side: 'op', target: 'op', dealt: damage, text: '持续邪术灼蚀 ' + damage + ' 点。' });
        }
        dot.turns -= 1;
        if (dot.turns > 0) a.op.skillDots.push(dot);
      }
    }
    const endgame = (CUL().battle || {}).endgame || {};
    if (endgame.exhaust_on && a.round >= (endgame.exhaust_start_round || 13)) {
      const pct = Math.min(endgame.exhaust_cap || 0.3, a.round * (endgame.exhaust_pct_per_round || 0.03));
      const myBurn = Math.max(1, Math.round(a.my.hpMax * pct));
      const opBurn = Math.max(1, Math.round(a.op.hpMax * pct));
      a.my.hp -= myBurn;
      a.op.hp -= opBurn;
      evs.push({ type: 'poison', side: 'my', target: 'my', dealt: myBurn, text: '久战不决，气机枯竭——' + a.my.dao + '气血 -' + myBurn + '。' });
      evs.push({ type: 'poison', side: 'op', target: 'op', dealt: opBurn, text: '久战不决，气机枯竭——' + a.op.dao + '气血 -' + opBurn + '。' });
      if (g.LS.ui.updateBattleRound) g.LS.ui.updateBattleRound(a.round, true);
    }
    const poisonResist = a.my.poison_resist_turns > 0 ? Math.floor(a.my.poison_resist || 0) : 0;
    const toxic = Math.max(0, Math.floor(a.my.toxic || 0) - poisonResist);
    if (toxic >= 10) {
      const dot = Math.max(1, Math.min(12, Math.round(a.my.hpMax * 0.02 * Math.floor(toxic / 10) * (a.my.poison_damage_mult || 1))));
      a.my.hp -= dot;
      evs.push({ type: 'poison', side: 'my', target: 'my', dealt: dot, text: '丹毒发作，' + a.my.dao + '气血翻涌（-' + dot + '）。' });
    }
    if (a.my.poison_ward_turns > 0) {
      a.my.poison_ward_turns -= 1;
      if (a.my.poison_ward_turns <= 0) a.my.poison_damage_mult = 1;
    }
    if (a.my.blood_mark_turns > 0) {
      a.my.blood_mark_turns -= 1;
      if (a.my.blood_mark_turns <= 0) a.my.blood_mark_value = 0;
    }
    if (a.my.poison_resist_turns > 0) {
      a.my.poison_resist_turns -= 1;
      if (a.my.poison_resist_turns <= 0) a.my.poison_resist = 0;
    }
    logEvents(evs);
    if (evs.length && g.LS.battleFx) g.LS.battleFx.float('my', '-' + (evs[0].dealt || 0), 'poison');
    if (a.my.hp <= 0) { fallIfDead('my'); finish(false, []); return; }
    if (a.op.hp <= 0) { fallIfDead('op'); finish(true, []); return; }
    if (a.round === 1 && (a.my.hand || []).length && !a.my.hand.some(c => cardCost(a.my, c) <= a.my.qi)) {
      g.LS.ui.toast('行动点不足——手头的招都使不动了，先点「调息 · 让招」把行动点回满。', 4600);
    }
    saveSnapshot();
    g.LS.ui.showBattleIntent(intentText(a.op));
    if (a.op.intent && g.LS.battleFx) g.LS.battleFx.intent('op', a.op.intent);
    syncUI();
  }

  /** 我方出招：一回合只放一招，放完立刻把回合交给对方（2026-09-13 用户口径） */
  function cardCost(unit, card) {
    return Math.max(0, (card && card.cost || 0) + (unit && unit.next_cost_delta || 0));
  }

  function clearNextCardEffects(unit) {
    if (!unit) return;
    unit.next_cost_delta = 0;
    unit.next_damage_bonus = 0;
    unit.next_qi_refund = null;
    unit.kill_refund = 0;
  }

  function cardHpCost(unit, card) {
    if (!unit || !card || !card.hp_cost_pct) return 0;
    // 魔道耗血按施放瞬间的当前气血结算，并始终保留 1 点气血，避免残血时只能调息。
    return Math.max(0, Math.min(unit.hp - 1, Math.max(1, Math.round(unit.hp * card.hp_cost_pct / 100))));
  }

  function canPayCard(card, unit) {
    unit = unit || (active && active.my);
    if (!unit || !card) return false;
    return !card.hp_cost_pct || unit.hp > 0;
  }

  function skillState(unit) {
    if (!unit.skillFlags) unit.skillFlags = {};
    if (!Array.isArray(unit.skillDots)) unit.skillDots = [];
    if (!Array.isArray(unit.shieldQueue)) unit.shieldQueue = [];
    if (!Array.isArray(unit.regen)) unit.regen = [];
    return unit.skillFlags;
  }

  function skillInt(value, mult) { return Math.max(1, Math.round((Number(value) || 0) * (mult || 1))); }
  function skillPct(value, unit, mult) { return Math.max(1, Math.round((unit.hpMax || 0) * (Number(value) || 0) * (mult || 1))); }
  function skillNote(evs, text, side) { evs.push({ type: 'note', side: side || 'my', target: side || 'my', text: text }); }
  function skillHeal(a, amount, def, evs) {
    const requested = Math.max(0, Math.round(amount));
    const ev = applyHeal(a.my, requested, def.name, true);
    ev.skillKind = def.kind;
    ev.mechanic = def.mechanic;
    ev.text = '施「' + def.name + '」，回复 ' + ev.amount + ' 点气血。';
    evs.push(ev);
    return { requested: requested, actual: ev.amount, overflow: Math.max(0, requested - ev.amount), missing: Math.max(0, a.my.hpMax - a.my.hp) };
  }
  function skillQi(a, amount, def, evs) {
    const requested = Math.max(0, Math.round(amount));
    const before = a.my.qi;
    a.my.qi = Math.min(a.my.qiMax, a.my.qi + requested);
    const actual = a.my.qi - before;
    evs.push({ type: 'qi', skillKind: 'qi', mechanic: def.mechanic, side: 'my', target: 'my', name: def.name, amount: actual, requested: requested, text: '施「' + def.name + '」，行动点 +' + actual + (actual < requested ? '（已达上限）' : '') + '。' });
    return actual;
  }
  function skillShield(a, amount, def, evs, attrs) {
    const oldAttrs = a.my.shieldAttrs || {};
    const ev = applyShield(a.my, Math.max(1, Math.round(amount)), def.name, true, Object.assign({}, oldAttrs, attrs || {}));
    ev.skillKind = def.kind;
    ev.mechanic = def.mechanic;
    ev.text = '施「' + def.name + '」，凝起 ' + ev.amount + ' 点护盾。';
    evs.push(ev);
    return ev.amount;
  }
  function skillCleanse(a, amount, def, evs) {
    const requested = Math.max(1, Math.round(amount));
    const before = a.my.toxic || 0;
    const actual = Math.max(0, Math.min(before, requested));
    a.my.toxic = before - actual;
    const toxicBefore = Number(S().pill_toxic) || 0;
    S().pill_toxic = Math.max(0, toxicBefore - actual);
    g.LS.quest?.recordToxicClear?.(toxicBefore);
    evs.push({ type: 'cleanse', skillKind: def.kind, mechanic: def.mechanic, side: 'my', target: 'my', name: def.name, amount: actual, requested: requested, text: '施「' + def.name + '」，丹毒 -' + actual + (actual < requested ? '（已清空）' : '') + '。' });
    return actual;
  }
  function skillHit(a, amount, healPct, def, evs, opts) {
    const move = Object.assign({ name: def.name, dmgFinal: Math.max(1, Math.round(amount)), lifesteal_pct: Math.round((Number(healPct) || 0) * 100), exact: true, capHp: true, path: def.path, skillKind: def.kind, mechanic: def.mechanic }, opts || {});
    const ev = applyHit(a.my, a.op, move, true);
    ev.skillKind = def.kind;
    ev.mechanic = def.mechanic;
    ev.text = '施「' + def.name + '」，造成 ' + ev.dealt + ' 点伤害' + (ev.absorbed ? '，护盾挡下 ' + ev.absorbed + ' 点' : '') + (ev.steal ? '，反哺 ' + ev.steal + ' 点' : '') + '。';
    evs.push(ev);
    return ev;
  }
  function skillQueueShield(unit, amount, due) {
    if (!Array.isArray(unit.shieldQueue)) unit.shieldQueue = [];
    unit.shieldQueue.push({ amount: Math.max(1, Math.round(amount)), due: Number(due) || 0 });
  }
  function skillRegen(unit, amount, turns) {
    if (!Array.isArray(unit.regen)) unit.regen = [];
    unit.regen.push({ amount: Math.max(1, Math.round(amount)), turns: Math.max(1, turns || 1) });
  }
  function skillDot(unit, amount, turns, lifesteal) {
    if (!Array.isArray(unit.skillDots)) unit.skillDots = [];
    unit.skillDots.push({ amount: Math.max(1, Math.round(amount)), turns: Math.max(1, turns || 1), lifesteal: Number(lifesteal) || 0 });
  }
  function skillBlood(unit, amount) {
    const max = Number((CUL().battle || {}).blood_offering_max_layers) || 5;
    unit.blood_offering = Math.min(max, (unit.blood_offering || 0) + Math.max(0, Math.round(amount)));
  }
  function skillDelay(a, evs, text) {
    a.op.disciple_delayed = true;
    evs.push({ type: 'delay', skillKind: 'delay', side: 'op', target: 'op', name: '镇魂', amount: 1, text: text || '镇住敌手下一手。' });
  }
  function skillSupportIntent(intent) { return !!(intent && (intent.heal || intent.shield)); }
  function skillAttackIntent(intent) { return !!(intent && intent.dmg && !intent.rest); }

  function runDiscipleSkill(a, disciple, def, mult, evs) {
    const p = def.params || {}, m = a.my, o = a.op, ratio = m.hp / Math.max(1, m.hpMax);
    skillState(m);
    const healBase = scale => skillHeal(a, skillPct(def.base * (scale == null ? 1 : scale), m, mult), def, evs);
    const shieldBase = (scale, attrs) => skillShield(a, skillPct(def.base * (scale == null ? 1 : scale), m, mult), def, evs, attrs);
    const qiBase = scale => skillQi(a, skillInt(def.base * (scale == null ? 1 : scale), mult), def, evs);
    const cleanseBase = scale => skillCleanse(a, skillInt(def.base * (scale == null ? 1 : scale), mult), def, evs);
    const addBlood = amount => skillBlood(m, amount);
    const nextCost = value => { m.next_cost_delta = (m.next_cost_delta || 0) + value; };
    const nextDamage = value => { m.next_damage_bonus = (m.next_damage_bonus || 0) + value; };
    const intent = o.intent;
    switch (def.mechanic) {
      case 'heal_overflow_shield': { const r = healBase(); if (r.overflow) skillShield(a, Math.min(skillPct(p.shield_cap, m, 1), Math.round(r.overflow * (p.convert || 0.5))), def, evs); break; }
      case 'heal_low_hp_overflow': healBase(); if (ratio < (p.threshold || 0.4)) skillShield(a, skillPct(p.shield || 0.03, m, 1), def, evs); break;
      case 'heal_toxin_cleansing': if ((m.toxic || 0) > 0) skillCleanse(a, skillInt(p.cleanse || 2, mult), def, evs); m.poison_ward_turns = Math.max(m.poison_ward_turns || 0, p.turns || 1); m.poison_damage_mult = Math.min(m.poison_damage_mult || 1, p.poison_reduce || 0.5); healBase(0.67); break;
      case 'heal_regrowth': healBase(); skillRegen(m, skillPct(p.regen || 0.03, m, 1), p.turns || 1); break;
      case 'heal_cost_refund': { const r = healBase(0.65); if (r.overflow) nextCost(-(p.refund || 1)); break; }
      case 'heal_emergency_cleanse': if (ratio < (p.threshold || 0.35)) skillCleanse(a, skillInt(p.cleanse || 3, mult), def, evs); healBase(0.7); break;
      case 'heal_missing_regen': healBase(1 + (1 - ratio) * (p.missing_bonus || 0.01) * 10); skillRegen(m, skillPct((p.regen || 0.02) * (1 + (1 - ratio)), m, 1), p.turns || 1); break;
      case 'heal_emergency_ap': healBase(0.7); if (ratio < (p.threshold || 0.3)) skillQi(a, skillInt(p.ap || 1, mult), def, evs); break;
      case 'heal_death_shield': healBase(0.55); if (ratio < (p.threshold || 0.35)) skillShield(a, skillPct(p.shield || 0.06, m, 1), def, evs); break;
      case 'heal_lifesteal': healBase(0.6); m.bonus_lifesteal = (m.bonus_lifesteal || 0) + (p.lifesteal || 0) * 100; break;
      case 'heal_blood_mark': healBase(0.67); m.blood_mark_turns = Math.max(m.blood_mark_turns || 0, (p.turns || 2) + 1); m.blood_mark_value = Math.max(m.blood_mark_value || 0, p.mark || 0.1); break;
      case 'shield_carry': { const amount = shieldBase(1); m.shield_carry_rate = p.carry || 0.5; m.shield_carry_cap = amount; break; }
      case 'shield_first_hit': shieldBase(1, { first_hit_reduction: p.reduction || 0.25 }); break;
      case 'shield_split': { const next = p.next == null ? 0.5 : p.next; shieldBase(1 - next); m.shield_split_pending = true; m.shield_split_amount = skillPct(def.base * next, m, mult); break; }
      case 'shield_hit_ap_drain': shieldBase(1, { hit_ap_drain: p.drain || 1 }); break;
      case 'shield_grow': shieldBase(1); for (let i = 1; i <= (p.turns || 2); i++) skillQueueShield(m, skillPct(p.next || 0.05, m, 1), a.round + i); break;
      case 'shield_full_block_refund': shieldBase(1, { full_block_refund: p.refund || 1 }); break;
      case 'shield_convert_heal': shieldBase(1, { block_heal_pct: (p.convert || 0.2) * 100 }); break;
      case 'shield_thorns_fire': shieldBase(1, { thorns_pct: (p.thorns || 0.18) * 100 }); break;
      case 'shield_hp_cost': { const floorHp = Math.max(1, p.min_hp || 1); const cost = Math.min(Math.max(0, m.hp - floorHp), Math.round(m.hp * (p.cost || 0.05))); m.hp -= cost; shieldBase(1 + (p.cost || 0.05), { first_hit_reduction: 0 }); skillNote(evs, '血遁甲耗损当前气血，护罩凝成。'); break; }
      case 'shield_lock_break': shieldBase(1, { lock_break: p.lock || 0.25 }); o.shield_lock_next = p.lock || 0.25; break;
      case 'shield_lifesteal': shieldBase(1, { block_heal_pct: (p.convert || 0.15) * 100 }); m.bonus_lifesteal = (m.bonus_lifesteal || 0) + (p.lifesteal || 0) * 100; break;
      case 'shield_ap_tax': shieldBase(1, { ap_tax: p.tax || 1 }); break;
      case 'shield_duration': shieldBase(1); for (let i = 1; i <= (p.turns || 2); i++) skillQueueShield(m, skillPct(p.next || 0.05, m, 1), a.round + i); break;
      case 'shield_break_true_damage': shieldBase(1, { break_true_damage: p.break_damage || 0.05 }); break;
      case 'qi_loan': skillQi(a, skillInt(p.immediate || 1, mult), def, evs); nextCost(-(p.next_discount || 1)); break;
      case 'qi_refund': qiBase(); m.next_qi_refund = { threshold: p.threshold || 2, amount: p.refund || 1 }; break;
      case 'qi_low_hp_boost': skillQi(a, skillInt(ratio < (p.threshold || 0.5) ? p.low || 3 : p.high || 2, mult), def, evs); if (ratio >= (p.threshold || 0.5)) nextDamage(p.next_damage || 0.1); break;
      case 'qi_echo': qiBase(); m.echo_cards = { threshold: p.threshold || 3, amount: p.refund || 1, progress: 0 }; break;
      case 'qi_healthy_discount': if (ratio >= 0.5) { nextCost(-(p.healthy_discount || 2)); skillNote(evs, '玄鹤渡借风，下一张招式费用降低。'); } else skillQi(a, skillInt(p.low_qi || 2, mult), def, evs); break;
      case 'qi_hp_for_kill_refund': { const cost = Math.min(Math.max(0, m.hp - 1), Math.round(m.hp * (p.hp_cost || 0.05))); m.hp -= cost; m.kill_refund = cost * (p.refund == null ? 1 : p.refund); qiBase(); break; }
      case 'qi_reserve': skillQi(a, skillInt(Math.max(1, def.base - (p.reserve || 1)), mult), def, evs); m.qi_reserve = (m.qi_reserve || 0) + (p.reserve || 1); m.qi_reserve_turns = Math.max(m.qi_reserve_turns || 0, p.turns || 1); break;
      case 'qi_blood_low_hp': skillQi(a, skillInt(ratio < (p.low_threshold || 0.4) ? def.base : def.base - 1, mult), def, evs); addBlood(p.blood || 1); if (ratio < (p.low_threshold || 0.4)) skillCleanse(a, skillInt(p.cleanse || 2, mult), def, evs); break;
      case 'qi_hp_burn': { const cost = Math.min(Math.max(0, m.hp - 1), Math.round(m.hp * (p.cost || 0.05))); m.hp -= cost; skillQi(a, skillInt(p.gain || 4, mult), def, evs); nextCost(-1); break; }
      case 'qi_blood_stack': skillQi(a, skillInt(p.gain || 1, mult), def, evs); addBlood(p.blood || 1); break;
      case 'qi_breath_heal': skillQi(a, 1, def, evs); m.end_turn_heal = (m.end_turn_heal || 0) + skillPct(p.heal || 0.02, m, 1); break;
      case 'qi_card_refund': skillQi(a, skillInt(p.gain || 3, mult), def, evs); m.next_qi_refund = { threshold: p.threshold || 2, amount: p.refund || 1 }; break;
      case 'qi_conditional_cleanse': skillQi(a, skillInt(ratio < 0.5 ? p.low || 4 : p.high || 2, mult), def, evs); skillCleanse(a, skillInt(p.cleanse || 3, mult), def, evs); break;
      case 'cleanse_poison_resist': cleanseBase(); m.poison_resist = (m.poison_resist || 0) + (p.resist || 2); m.poison_resist_turns = Math.max(m.poison_resist_turns || 0, p.turns || 1); break;
      case 'cleanse_to_shield': { const amount = cleanseBase(); const shield = Math.min(skillPct(p.shield_cap || 0.04, m, 1), Math.round(amount * (p.per_toxin || 0.01) * m.hpMax)); if (shield > 0) skillShield(a, shield, def, evs); break; }
      case 'cleanse_poison_ward': cleanseBase(); m.poison_ward_turns = Math.max(m.poison_ward_turns || 0, p.turns || 2); m.poison_damage_mult = Math.min(m.poison_damage_mult || 1, p.reduce || 0.5); break;
      case 'cleanse_reflect': cleanseBase(); m.reflect_pct = Math.max(m.reflect_pct || 0, p.reflect || 0.25); m.reflect_turns = Math.max(m.reflect_turns || 0, p.turns || 1); break;
      case 'cleanse_reflect_demonic': cleanseBase(); m.reflect_pct = Math.max(m.reflect_pct || 0, p.reflect || 0.4); m.reflect_turns = Math.max(m.reflect_turns || 0, p.turns || 1); addBlood(1); break;
      case 'cleanse_poison_attack': { const amount = skillCleanse(a, skillInt(p.cleanse || def.base, mult), def, evs); if (amount > 0) skillHit(a, skillPct(Math.min(0.05, amount * (p.attack_per_toxin || 0.002)), o, mult), 0, def, evs); break; }
      case 'cleanse_to_ap': { const amount = cleanseBase(); skillQi(a, Math.floor(amount / 2) * (p.per_two || 1), def, evs); skillHeal(a, skillPct(p.heal || 0.02, m, 1), def, evs); break; }
      case 'cleanse_to_ap_heal': { const amount = cleanseBase(); skillQi(a, Math.floor(amount / 2) * (p.per_two || 1), def, evs); skillHeal(a, skillPct(p.heal || 0.02, m, 1), def, evs); break; }
      case 'cleanse_break_mark': cleanseBase(); o.break_mark = Math.max(o.break_mark || 0, p.mark || 0.2); o.break_mark_turns = Math.max(o.break_mark_turns || 0, p.turns || 1); break;
      case 'delay_intent_guard': if (skillAttackIntent(intent)) skillDelay(a, evs, '敌势正盛，镇魂印锁住下一手。'); else { o.apBonus = (o.apBonus || 0) - (p.ap_drain || 1); skillNote(evs, '敌手另有所图，行动点被削去。', 'op'); } break;
      case 'delay_reveal_intent': skillDelay(a, evs, '听风识窥见敌势，下一手费用被压低。'); a.intent_reveal = Math.max(a.intent_reveal || 0, p.reveal || 2); o.next_cost_delta = (o.next_cost_delta || 0) - (p.discount || 1); break;
      case 'delay_true_damage': skillDelay(a, evs, '落星指镇住敌手，星火直落。'); skillHit(a, skillPct(p.damage || 0.04, o, 1), 0, def, evs, { pierce: true }); break;
      case 'delay_break_shield': skillDelay(a, evs, '朝印镇魂并削开护盾。'); o.shield = Math.max(0, o.shield - Math.round(o.shield * (p.break || 0.3))); break;
      case 'delay_shield_break_ap': skillDelay(a, evs, '破魂钉锁住敌手并削其护盾。'); o.shield = Math.max(0, o.shield - Math.round(o.shield * (p.break || 0.2))); o.apBonus = (o.apBonus || 0) - (p.drain || 1); break;
      case 'delay_evade': m.evade_next = { chance: p.chance || 0.35, turns: 1, delayOnHit: true }; skillNote(evs, '鬼影遁留下残影，下一轮有机会避开敌手。'); break;
      case 'delay_boost_next': skillDelay(a, evs, '万鬼压阵，下一张攻击招式将被增幅。'); nextDamage(p.boost || 0.15); break;
      case 'delay_support_seal': if (skillSupportIntent(intent)) { o.support_seal = p.support_reduce || 0.5; skillNote(evs, '落雁封住了敌手的支援意图。', 'op'); } else skillDelay(a, evs, '落雁封锁住敌手下一手。'); break;
      case 'delay_predict_refund': skillDelay(a, evs, '镜演天机记下敌势，下一张牌结算后返还行动点。'); m.next_qi_refund = { threshold: 0, amount: p.refund || 1 }; break;
      case 'delay_start_ap_lock': skillDelay(a, evs, '落魄锁封住敌手起手。'); o.apBonus = (o.apBonus || 0) - (p.ap_lock || 1); break;
      case 'delay_intent_tax': skillDelay(a, evs, '天魔看破敌手，敌手下一手被强行截断。'); if (!(intent && (intent.cost || 0) >= (p.tax || 2))) o.apBonus = (o.apBonus || 0) - (p.tax || 2); break;
      case 'delay_steal_support': if (skillSupportIntent(intent)) { o.support_seal = Math.min(o.support_seal || 1, 1 - (p.steal || 0.25)); o.shield = Math.max(0, o.shield - Math.round((o.shield || 0) * (p.steal || 0.25))); skillNote(evs, '魔沼缚足窃取了敌手的支援。', 'op'); } else skillDelay(a, evs, '魔沼缚足锁住敌手。'); break;
      case 'drain_shield_blood': { const ev = skillHit(a, skillPct(def.base, o, mult), def.heal_pct, def, evs); if (ev.absorbed) addBlood(Math.max(1, Math.round(ev.absorbed / Math.max(1, m.hpMax) * 10 * ((p.shield_blood || 0.01) / 0.01)))); break; }
      case 'drain_consume_blood': { const consume = Math.min(m.blood_offering || 0, p.consume || 1); m.blood_offering = Math.max(0, (m.blood_offering || 0) - consume); skillHit(a, skillPct(def.base * (1 + consume * (p.bonus || 0.08)), o, mult), def.heal_pct, def, evs); if (consume) skillNote(evs, '血煞化入这一击。'); break; }
      case 'drain_mark_steal': skillHit(a, skillPct(def.base, o, mult), def.heal_pct, def, evs); o.disciple_mark = true; o.disciple_mark_turns = p.turns || 2; o.disciple_mark_bonus = (p.bonus || 0.08) * 100; break;
      case 'drain_burn': skillHit(a, skillPct(def.base, o, mult), def.heal_pct, def, evs); skillDot(o, skillPct(p.burn || 0.04, o, 1), p.turns || 2, 0.1); break;
      case 'drain_pierce': skillHit(a, skillPct(def.base, o, mult), def.heal_pct, def, evs, { pierce_ratio: p.pierce || 0.5 }); break;
      case 'drain_poison': skillHit(a, skillPct(def.base, o, mult), def.heal_pct, def, evs); skillDot(o, skillPct(p.poison || 0.03, o, 1), p.turns || 2, 0.15); break;
      case 'drain_execute': { const execute = o.hp / Math.max(1, o.hpMax) <= (p.threshold || 0.25); skillHit(a, skillPct(def.base * (execute ? p.multiplier || 2 : 1), o, mult), def.heal_pct, def, evs, { pierce_ratio: execute ? 0.5 : 0 }); if (execute) skillNote(evs, '断命咒抓住破绽，伤害翻倍！'); break; }
      default: throw new Error('未接入的弟子术法机制: ' + def.mechanic);
    }
    if (def.kind === 'drain' && g.LS.disciples) {
      g.LS.disciples.addSuspicion(disciple.id, def.suspicion || 0, def.name);
      // 夺血类术法每次施展都算一条人命：这是罪孽最主要的来源，
      // 也就是处死时「有罪/无罪」两档的分水岭
      const D = g.LS.disciples;
      if (D.sinSpec) D.addSin(disciple.id, D.sinSpec().drainSkillAdd, '施展「' + def.name + '」');
    }
  }

  /* 术法强度系数：三段相乘后受 cap 封顶。分段返回是为了让战斗 tooltip 能写清
     「修炼 ×1.20 · 性情 ×1.15」——玩家据此知道该投喂丹药还是去刷性情。
     系数本身与结算读同一份（disciples.skillPowerSpec），不存在两处各算一遍。 */
  function discipleSkillBreakdown(disciple, skillDef) {
    const D = g.LS.disciples;
    const sp = (D && D.skillPowerSpec) ? D.skillPowerSpec() : { affinityMult: 1.12, cap: 0 };
    const cultivation = (D && D.cultivationMult) ? D.cultivationMult(disciple) : 1;
    const trait = (D && D.traitMult) ? D.traitMult(disciple) : 1;
    const traits = (disciple && disciple.traits) || [];
    let affinity = 1;
    if (skillDef && skillDef.affinity) {
      const hit = traits.some(t => t && t.revealed && skillDef.affinity.indexOf(t.key) !== -1);
      if (hit) affinity = skillDef.affinity_mult || sp.affinityMult || 1.12;
    }
    let mult = cultivation * trait * affinity;
    const cap = sp.cap > 0 ? sp.cap : Infinity;
    const capped = mult > cap;
    if (capped) mult = cap;
    return { mult: mult, cultivation: cultivation, trait: trait, affinity: affinity, capped: capped, cap: cap };
  }
  function discipleSkillMult(disciple, skillDef) {
    return discipleSkillBreakdown(disciple, skillDef).mult;
  }

  function discipleSkillText(def, info, unit) {
    if (!def) return '';
    const bd = (info && typeof info === 'object')
      ? info
      : { mult: (typeof info === 'number' ? info : 1), cultivation: 1, trait: (typeof info === 'number' ? info : 1) };
    const mult = bd.mult || 1;
    const p = def.params || {};
    const n = Math.max(1, Math.round((unit && unit.hpMax || 0) * (def.base || 0) * mult));
    let primary = '';
    if (def.kind === 'heal') primary = '基础回复 ' + n + ' 点气血';
    else if (def.kind === 'shield') primary = '基础护盾 ' + n + ' 点';
    else if (def.kind === 'qi') {
      let value = def.base;
      if (def.mechanic === 'qi_loan') value = p.immediate;
      else if (def.mechanic === 'qi_low_hp_boost') value = p.low;
      else if (def.mechanic === 'qi_healthy_discount') value = p.low_qi;
      else if (def.mechanic === 'qi_reserve') value = Math.max(1, def.base - (p.reserve || 1));
      else if (def.mechanic === 'qi_blood_stack') value = p.gain;
      else if (def.mechanic === 'qi_hp_burn') value = p.gain;
      else if (def.mechanic === 'qi_breath_heal') value = 1;
      else if (def.mechanic === 'qi_card_refund') value = p.gain;
      else if (def.mechanic === 'qi_conditional_cleanse') value = p.high;
      primary = '基础行动点 +' + Math.max(1, Math.round((Number(value) || 1) * mult));
    } else if (def.kind === 'cleanse') primary = '基础丹毒 -' + Math.max(1, Math.round((def.base || 0) * mult));
    else if (def.kind === 'delay') primary = '控制敌手下一手';
    else if (def.kind === 'drain') primary = '基础夺血 ' + (def.base * 100).toFixed(0) + '%';
    // 系数拆开写：修炼与性情是两条独立的养成线，玩家要能一眼看出该补哪条
    const parts = [];
    if (bd.cultivation && Math.abs(bd.cultivation - 1) > 0.01) parts.push('修炼 ×' + bd.cultivation.toFixed(2));
    if (bd.trait && Math.abs(bd.trait - 1) > 0.01) parts.push('性情 ×' + bd.trait.toFixed(2));
    if (bd.affinity && Math.abs(bd.affinity - 1) > 0.01) parts.push('相性 ×' + bd.affinity.toFixed(2));
    const suffix = parts.length ? '（' + parts.join(' · ') + (bd.capped ? ' · 已封顶' : '') + '）' : '';
    return (primary ? primary + '；' : '') + (def.desc || '施展一门独立弟子术。') + suffix;
  }

  // 师徒出手共用超时保护。切回前台时，超时和迟到的演出回调只允许其一推进原战斗。
  function playEffect(a, side, card, evs, done, delay = 420) {
    let settled = false;
    let watchdog;
    const after = () => {
      if (settled || active !== a) return;
      settled = true;
      clearTimeout(watchdog);
      a.busy = false;
      a.busySince = 0;
      syncHP();
      done();
    };
    watchdog = setTimeout(after, 6000);
    if (g.LS.battleFx) g.LS.battleFx.play(side, card, evs, after, () => {
      if (!settled && active === a) syncHP();
    });
    else setTimeout(after, delay);
  }

  function useDiscipleSkill(slotIdx, skillId) {
    const a = active;
    if (!a || a.busy || a.phase !== 'my') return { ok: false, msg: '此刻无法传令。' };
    const disciple = (a.disciples || [])[slotIdx];
    const skill = disciple && (disciple.skills || []).find(item => item.id === skillId && item.revealed);
    const def = skill && g.LS.disciples && g.LS.disciples.skillDef(skill.id);
    if (!disciple || !skill || !def) return { ok: false, msg: '此术尚未显露。' };
    if (def.path === 'xie' && S().path !== 'xie') return { ok: false, msg: '魔道术法只能血祭之时施展。' };
    if (skill.used_in_battle || disciple.battle_betrayed || disciple.skill_blocked_round === a.round) return { ok: false, msg: '此战已无法再用这道弟子术。' };
    const bd = discipleSkillBreakdown(disciple, def), mult = bd.mult, evs = [];
    const skillCard = { id: def.id, name: def.name, kind: def.kind, path: def.path, mechanic: def.mechanic, el: null, skillKind: def.kind };
     runDiscipleSkill(a, disciple, def, mult, evs);
     if (!evs.length) skillNote(evs, def.name + '的独立机制已经展开。');
     if (a.op.hp <= 0 || a.my.hp <= 0) a.pending_result = { win: a.op.hp <= 0 };
     else delete a.pending_result;
     skill.used_in_battle = true;
     a.busy = false;
     a.phase = 'my';
     saveSnapshot();
     a.busy = true;
     a.phase = 'resolving-my';
    logEvents(evs);
    syncUI({ skipHP: true });
    playEffect(a, 'my', skillCard, evs, () => {
      a.phase = 'my';
      syncUI();
      if (a.op.hp <= 0) { fallIfDead('op'); finish(true, []); }
      else if (a.my.hp <= 0) { fallIfDead('my'); finish(false, []); }
    }, 180);
    return { ok: true, disciple: disciple.name, skill: def.name, desc: discipleSkillText(def, bd, a.my) };
  }

  function maybeBetray(a) {
    const cfg = ((g.LS.BAL.disciple || {}).betray) || {};
    if (!a || a.my.betrayed_once || a.my.hp >= a.my.hpMax * (cfg.trigger_hp_pct || 0.3)) return null;
    for (const disciple of a.disciples || []) {
      if (disciple.battle_betrayed) continue;
      const suspicion = g.LS.disciples ? g.LS.disciples.betrayScore(disciple) : (disciple.suspicion || 0);
      // 判定线读 balance.json 的 betray.warn_threshold（缺项回落 55），不再硬编码
      let chance = U().clamp((suspicion - (cfg.warn_threshold == null ? 55 : cfg.warn_threshold)) / 200, 0, cfg.per_battle_cap || 0.25);
      if (S().path === 'xie') chance = Math.min(cfg.per_battle_cap || 0.25, chance * (cfg.path_xie_mult || 1.5));
      if (Math.random() >= chance) continue;
      a.my.betrayed_once = true;
      a.betrayDiscipleId = disciple.id;
      // warn_only_first：true = 首次只迟疑不出手（并置标记，心结解开后可复位）；
      //                  false = 一出手就是真背刺，没有迟疑这一档
      if (cfg.warn_only_first !== false && !disciple.betray_warned) {
        disciple.betray_warned = true;
        disciple.skill_blocked_round = a.round;
        const text = disciple.name + '握紧了手里的东西，又松开了。';
        logEvents([{ type: 'note', side: 'my', text }]);
        if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast(text, 4200);
        return { warned: true, disciple };
      }
      const damage = Math.max(1, Math.round(a.my.hpMax * (cfg.real_dmg_pct || 0.1)));
      a.my.hp -= damage;
      disciple.battle_betrayed = true;
      logEvents([{ type: 'hit', side: 'op', target: 'my', name: '背刺', dealt: damage, text: disciple.name + '骤然背刺，掌门气血 -' + damage + '。' }]);
      if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('【背刺】' + disciple.name + '反戈一击！', 4200);
      syncHP();
      return { betrayed: true, damage, disciple };
    }
    return null;
  }

  function playCard(idx) {
    const a = active;
    if (!a || a.busy || a.phase !== 'my') return;
     const card = a.my.hand[idx];
     if (!card) return;
     a.my.end_turn_heal = 0;
     const cost = cardCost(a.my, card);
    if (a.my.qi < cost) { g.LS.ui.toast('行动点不足——此招需 ' + cost + ' 点，先「调息 · 让招」回满'); return; }
    if ((card._cdLeft || 0) > 0) return;
    if (!canPayCard(card, a.my)) { g.LS.ui.toast('气血已尽，无法催动此招。'); return; }
    const betrayal = maybeBetray(a);
    if (betrayal && betrayal.betrayed && a.my.hp <= 0) { fallIfDead('my'); finish(false, []); return; }
    if (!canPayCard(card, a.my)) { syncUI(); return; }
    a.busy = true;
    a.phase = 'resolving-my';
    a.busySince = Date.now();
    a.my.qi -= cost;
    const hpCost = cardHpCost(a.my, card);
    if (hpCost) a.my.hp -= hpCost;
    if (card.cd) card._cdLeft = card.cd + 1; // 出招进 CD（下回合 startTurn -1 抵消）
    if (card.ap_next) a.my.apBonus = (a.my.apBonus || 0) + card.ap_next;
    const cardToPlay = Object.assign({}, card);
    if (card.dmg && a.my.next_damage_bonus) cardToPlay.dmgFinal = Math.round((card.dmgFinal || card.dmg || 0) * (1 + a.my.next_damage_bonus));
    const evs = [];
    if (hpCost) evs.push({ type: 'note', side: 'my', text: a.my.dao + '以气血催招（-' + hpCost + '）。' });
    if (card.blood_offering_gain) {
      const maxLayers = (CUL().battle && CUL().battle.blood_offering_max_layers) || 5;
      a.my.blood_offering = Math.min(maxLayers, (a.my.blood_offering || 0) + card.blood_offering_gain);
      a.my.atk_buff_pct = Math.max(a.my.atk_buff_pct || 0, card.atk_buff_pct || 0);
      evs.push({ type: 'note', side: 'my', text: '血祭叠至 ' + a.my.blood_offering + ' 层，攻式与守式同时增强。' });
    }
    if (cardToPlay.dmg) evs.push(applyHit(a.my, a.op, cardToPlay, true));
    if (card.heal) evs.push(applyHeal(a.my, card.heal, card.name, true));
    if (card.shield) {
      const shieldMult = bloodOfferingMult(a.my, card, true);
      evs.push(applyShield(a.my, Math.round(card.shield * shieldMult), card.name, true, { thorns_pct: card.thorns_pct || 0, block_heal: card.block_heal || 0, block_heal_pct: card.block_heal_pct || 0 }));
    }
    if (card.ap_drain) { a.op.apBonus = (a.op.apBonus || 0) - card.ap_drain; evs.push({ type: 'note', side: 'op', text: '青藤缠身——' + a.op.dao + '下回合约少一分行功。' }); }
    if (!card.dmg && !card.heal && !card.shield && !card.blood_offering_gain) evs.push({ type: 'note', side: 'my', text: a.my.dao + '运功调整气息。' });
    a.my.cards_played_round = (a.my.cards_played_round || 0) + 1;
    const qiRefund = a.my.next_qi_refund;
    a.my.next_qi_refund = null;
    if (qiRefund && cost >= (qiRefund.threshold || 0)) {
      a.my.qi = Math.min(a.my.qiMax, a.my.qi + qiRefund.amount);
      evs.push({ type: 'qi', side: 'my', target: 'my', name: '回息', amount: 1, text: '回息流转，行动点返还。' });
    }
    if (a.my.echo_cards) {
      a.my.echo_cards.progress = (a.my.echo_cards.progress || 0) + 1;
      if (a.my.echo_cards.progress >= a.my.echo_cards.threshold) {
        a.my.qi = Math.min(a.my.qiMax, a.my.qi + a.my.echo_cards.amount);
        a.my.echo_cards = null;
        evs.push({ type: 'qi', side: 'my', target: 'my', name: '玄门回响', amount: 1, text: '玄门三叩，三招之后行动点回流。' });
      }
    }
    if (a.my.kill_refund) {
      if (a.op.hp <= 0) {
        const refund = Math.min(a.my.kill_refund, Math.max(0, a.my.hpMax - a.my.hp));
        a.my.hp += refund;
        evs.push({ type: 'heal', side: 'my', target: 'my', name: '授命回返', amount: refund, text: '授命符感应杀伐，所耗气血归还 ' + refund + ' 点。' });
      }
      a.my.kill_refund = 0;
    }
    a.my.next_cost_delta = 0;
    a.my.next_qi_refund = null;
    a.my.kill_refund = 0;
    if (card.dmg) a.my.next_damage_bonus = 0;
    if (a.op.hp <= 0 || a.my.hp <= 0) {
      a.pending_result = { win: a.op.hp <= 0 };
      saveSnapshot();
    }
    logEvents(evs);
    syncUI({ skipHP: true });   // 手牌/行动点立刻更新；血条等打到身上
    playEffect(a, 'my', card, evs, () => {
      if (a.op.hp <= 0) { fallIfDead('op'); finish(true, []); return; }
      if (a.my.hp <= 0) { fallIfDead('my'); finish(false, []); return; }
      opTurn(); // 一招既出，回合交给对方
    });
  }

  /** 玩家点「调 息」：不出招，行动点回满——代价是白让一手给对方 */
  function endTurn() {
    const a = active;
    if (!a) return;
    if (a.busy || a.phase !== 'my') { g.LS.ui.toast('这一手尚在结算，请稍候。'); return; }
    a.my.qi = a.my.qiMax;
    a.my.apBonus = 0;
    const breathHeal = a.my.end_turn_heal || 0;
    a.my.end_turn_heal = 0;
    const evs = [{ type: 'note', side: 'my', text: a.my.dao + '盘膝调息，行动点复满。' }];
    if (breathHeal > 0) {
      const heal = applyHeal(a.my, breathHeal, '调息回气', true);
      evs.push(heal);
    }
    clearNextCardEffects(a.my);
    logEvents(evs);
    if (g.LS.battleFx) g.LS.battleFx.float('my', '调 息', 'shield');
    syncUI();
    opTurn();
  }

  function opTurn() {
    const a = active;
    if (!a) return;
    a.busy = true;
    a.phase = 'op';
    a.busySince = Date.now();
     const intent = a.op.intent ? Object.assign({}, a.op.intent) : null;
     const wasDelayed = !!a.op.disciple_delayed;
     const enemyBonus = a.op.apBonus || 0;
     const enemyCost = intent ? cardCost(a.op, intent) : 0;
     const supportFactor = a.op.support_seal || 1;
     if (!wasDelayed) {
       if (enemyBonus) a.op.qi = Math.max(1, a.op.qi + enemyBonus);
       a.op.apBonus = 0;
       a.op.next_cost_delta = 0;
       a.op.support_seal = 0;
     }
     a.op.shield = 0;
     const evs = [];
     let enemyAttacked = false;
     if (wasDelayed) {
       a.op.disciple_delayed = false;
       if (intent && intent.cd && Array.isArray(a.op.hand)) {
         const skipped = a.op.hand.find(card => card.id === intent.id);
         if (skipped && skipped.cdLeft > 0) skipped.cdLeft -= 1;
       }
       evs.push({ type: 'delay', skillKind: 'delay', side: 'op', target: 'op', name: '镇魂', amount: 1, text: a.op.dao + '神魂受镇，这一手未能出招。' });
     } else if (!intent || intent.rest || enemyCost > a.op.qi) {
       a.op.qi = a.op.qiMax;
       a.op.apBonus = 0;
      evs.push({ type: 'note', side: 'op', text: a.op.dao + '按剑不动，盘膝调息——行动点复满，这一手不出招。' });
    } else {
      a.op.qi -= enemyCost;
      if (intent.dmg) {
        enemyAttacked = true;
        evs.push(applyHit(a.op, a.my, intent, false));
      }
      if (intent.heal) evs.push(applyHeal(a.op, Math.round(intent.heal * supportFactor), intent.name, false));
      if (intent.shield) evs.push(applyShield(a.op, Math.round(intent.shield * supportFactor), intent.name, false, { thorns_pct: intent.thorns_pct || 0, block_heal: intent.block_heal || 0, block_heal_pct: intent.block_heal_pct || 0 }));
      if (!intent.dmg && !intent.heal && !intent.shield) evs.push({ type: 'note', side: 'op', text: a.op.dao + '按剑不动，调息蓄势。' });
    }
    if (!enemyAttacked && a.my.reflect_turns > 0) {
      a.my.reflect_turns -= 1;
      if (a.my.reflect_turns <= 0) a.my.reflect_pct = 0;
    }
    if (!enemyAttacked && a.my.evade_next) {
      a.my.evade_next.turns -= 1;
      if (a.my.evade_next.turns <= 0) delete a.my.evade_next;
    }
     if (a.my.shield > 0) {
       const carried = a.my.shield_carry_rate > 0 ? Math.ceil(Math.min(a.my.shield, a.my.shield_carry_cap || a.my.shield) * a.my.shield_carry_rate) : 0;
       a.my.next_shield_carry = Math.max(carried, a.my.shield_split_pending ? (a.my.shield_split_amount || 0) : 0);
     } else a.my.next_shield_carry = 0;
     a.my.shield_carry = 0;
     a.my.shield_carry_rate = 0;
     a.my.shield_carry_cap = 0;
     a.my.shield_split_pending = false;
     a.my.shield_split_amount = 0;
     a.intent_reveal = 0;
    if (a.my.shield > 0 && a.my.shieldAttrs && a.my.shieldAttrs.block_heal) {
      const h = a.my.shieldAttrs.block_heal;
      a.my.hp = Math.min(a.my.hpMax, a.my.hp + h);
      evs.push({ type: 'heal', side: 'my', target: 'my', name: '罡气未破', amount: h, text: '罡气未破——' + a.my.dao + '借势回气 ' + h + ' 点。' });
    }
    if (a.my.hp <= 0 || a.op.hp <= 0) {
      a.pending_result = { win: a.my.hp > 0 };
      saveSnapshot();
    }
    logEvents(evs);
    g.LS.ui.showBattleIntent('');
    syncUI({ skipHP: true });
    playEffect(a, 'op', intent || { name: '调息' }, evs, () => {
      if (a.my.hp <= 0) { fallIfDead('my'); finish(false, []); return; }
      if (a.op.hp <= 0) { fallIfDead('op'); finish(true, []); return; }
      setTimeout(() => { if (active === a) startTurn(); }, 260);
    });
  }

  /** 只刷「气血 / 罡气」——出招时延后到招式打到身上那一刻再调（用户口径 2026-09-13） */
  function syncHP() {
    const a = active;
    if (!a) return;
    g.LS.ui.updateBattleHP(Math.max(0, Math.ceil(a.my.hp)), a.my.hpMax, Math.max(0, Math.ceil(a.op.hp)), a.op.hpMax);
    g.LS.ui.updateBattleShields(a.my.shield, a.op.shield);
    // 舞台护罩跟着罡气走：>0 起罩、减少时涟漪、归零碎裂
    if (g.LS.battleFx && g.LS.battleFx.setShield) {
      g.LS.battleFx.setShield('my', a.my.shield);
      g.LS.battleFx.setShield('op', a.op.shield);
    }
  }

  function syncUI(opts) {
    const a = active;
    if (!a) return;
    if (!(opts && opts.skipHP)) syncHP();   // 出招流程里传 {skipHP:true}，改由演出命中时刷
    const battleCfg = CUL().battle || {};
    const offeringLayers = a.my.blood_offering || 0;
    g.LS.ui.updateBattleQi(a.my.qi, a.my.qiMax, S().path === 'xie' ? offeringLayers : null, battleCfg.blood_offering_max_layers || 5);
    g.LS.ui.renderBattleHands((a.my.hand || []).map((c, i) => ({
      idx: i, name: c.name, cost: cardCost(a.my, c), desc: c.desc || '',
      dmg: c.dmg ? Math.round(c.dmgFinal * bloodOfferingMult(a.my, c, false)) : 0,
      heal: c.heal || 0,
      shield: c.shield ? Math.round(c.shield * bloodOfferingMult(a.my, c, true)) : 0,
      hpCostPct: c.hp_cost_pct || 0,
      lifestealPct: c.lifesteal_pct || 0,
      blockHealPct: c.block_heal_pct || 0,
      blockHeal: c.block_heal || 0,
      thornsPct: c.thorns_pct || 0,
      apDrain: c.ap_drain || 0,
      apNext: c.ap_next || 0,
      atkBuffPct: c.atk_buff_pct || 0,
      pierce: !!c.pierce,
      bloodOfferingGain: c.blood_offering_gain || 0,
      bloodOffering: offeringLayers,
      bloodOfferingMax: battleCfg.blood_offering_max_layers || 5,
      el: c.el === 'root' ? (a.my.element || '五行') : (c.el || null),
      cdLeft: c._cdLeft || 0,
       disabled: a.my.qi < cardCost(a.my, c) || (c._cdLeft || 0) > 0 || !canPayCard(c, a.my)
    })));
    if (g.LS.ui.renderDiscipleSkills) g.LS.ui.renderDiscipleSkills((a.disciples || []).map((disciple, slotIdx) => ({
      slotIdx, name: disciple.name, betrayed: !!disciple.battle_betrayed, blocked: disciple.skill_blocked_round === a.round,
       skills: (disciple.skills || []).filter(skill => {
         if (!skill.revealed || skill.id !== disciple.battle_skill_id) return false;
         const def = g.LS.disciples && g.LS.disciples.skillDef(skill.id);
         return !def || !def.path || def.path === S().path;
       }).map(skill => {
        const def = g.LS.disciples && g.LS.disciples.skillDef(skill.id);
        return {
          id: skill.id,
          name: def ? def.name : skill.id,
          desc: def ? discipleSkillText(def, discipleSkillBreakdown(disciple, def), a.my) : '',
          used: !!skill.used_in_battle
        };
      })
    })));
  }

  // 与战斗结果一起写档。只处理这一场对应的拦路事件，避免清掉另一种未决遭遇。
  function clearEncounter(ctx) {
    const s = S();
    if (ctx?.forced) s.forced_revenge_battle = null;
    else if (s.ambush) s.ambush.pending = null;
  }

  function settleAmbush(ctx, won) {
    const s = S();
    clearEncounter(ctx);
    const coin = s.path === 'xie' ? '魔晶' : '灵石';
    const name = ctx.name || '来敌';
    let message;
    if (won) {
      const gain = Math.max(50, Math.floor(g.LS.economy.computePerSecond('lingshi') * 180));
      s.resources.lingshi += gain;
      s.xinmo = Math.min(100, (s.xinmo || 0) + 5);
      if (s.path === 'xie') {
        g.LS.path?.addXuesha?.(g.LS.BAL.xuesha?.sources?.kill_ambush || 0);
        if (ctx.forced && s.xie_stats) s.xie_stats.revenge_kill = (s.xie_stats.revenge_kill || 0) + 1;
      }
      message = '击退' + name + '，' + coin + ' +' + U().fmt(gain) + '，心魔 +5。';
    } else {
      // 沿用当前实装的败北惩罚。没有告知致命风险的战斗不会触发额外死亡判定。
      const lost = Math.floor(s.resources.lingshi * 0.2);
      s.resources.lingshi -= lost;
      message = '不敌' + name + '，损失' + coin + ' ' + U().fmt(lost) + '。';
    }
    g.LS.save?.save?.();
    g.LS.ui.toast(message, 4200);
    g.LS.ui.renderAll?.();
  }

  function finish(win, lines) {
    const a = active;
    if (!a || a.phase === 'finished') return;
    a.phase = 'finished';
    a.busy = true;
    if (g.LS.ui.lockBattleControls) g.LS.ui.lockBattleControls();
    // 只在内存中清快照，和实际战果一起落盘，避免先写一份胜负都丢失的中间存档。
    S().battle_snapshot = null;
    syncHP();   // 收尾时血条归位（最后一击可能没走完整演出）
    const diff = Math.max(0, (a.op.realm || 0) - effectiveRealmIndex());
    const cfg = CUL().battle || {};
     for (const disciple of a.disciples || []) {
      if (g.LS.disciples) {
        g.LS.disciples.revealAfterBattle(disciple.id);
        const real = g.LS.disciples.byId(disciple.id);
        if (real) {
          real.betray_warned = !!disciple.betray_warned;
          // 回写之后重算一次复位规则：战中可能已被安抚/消疑降到生疑线以下，
          // 这次回写是权威值，但不该把「心结已解」又变回「已警告过」
          if (g.LS.disciples.syncBetrayWarn) g.LS.disciples.syncBetrayWarn(real);
        }
      }
      delete disciple.skill_blocked_round;
      delete disciple.battle_betrayed;
     }
    if (a.betrayDiscipleId && g.LS.disciples) {
      const disciple = g.LS.disciples.byId(a.betrayDiscipleId);
      if (disciple) {
        g.LS.disciples.addSuspicion(disciple.id, 10, '战后离心');
        // 离门门槛读 betray.leave_threshold。弟子要走时交给 deferLeave 入队一个
        // 真抉择（折心去追 / 只消疑心 / 由他离去），不当场把人变没。
        const leaveAt = g.LS.disciples.betraySpec ? g.LS.disciples.betraySpec().leave : 80;
        if (disciple.suspicion >= leaveAt) {
          g.LS.disciples.deferLeave(disciple.id, '战后离心');
        }
      }
    }
    let honor = 0;
    if (win) {
      if (a.mode !== 'trial') {
        honor = (cfg.win_honor_base || 12) + diff * (cfg.win_honor_per_realm_diff || 6);
        S().honor += honor;
      }
      if (a.mode === 'senior') {
        const key = S().path === 'xie' ? 'senior_xie' : 'senior_zheng';
        S().record[key] = (S().record[key] || 0) + 1;
      }
      S().record.win += 1;
      g.LS.state.changeDaoHeart(cfg.dao_win || 2);
      lines.push('胜负已分——' + a.my.dao + '招式连绵压制，胜！');
      if (diff >= 2) {
        if (!S().chronicle_lines) S().chronicle_lines = [];
        S().chronicle_lines.push(U().fmtGameDate(S().game_days || 0) + '，与' + (a.op.dao || '道友') + '论道，以下克上，一战成名。');
      }
    } else {
      S().record.lose += 1;
      g.LS.state.changeDaoHeart(cfg.dao_lose != null ? cfg.dao_lose : -3);
      lines.push('胜负已分——' + a.op.dao + '技高一筹，' + a.my.dao + '拱手认负，来日再战。');
    }
    g.LS.ui.battleAppend(lines);
    // 终局必须同步结算，不能留给下一次界面计时器。
    if (a.mode === 'ambush' && a.ambushCtx) {
      const ctx = a.ambushCtx;
      // 奇遇战没有走普通 showBattleResult 分支；先卸下斗法弹窗，
      // 否则胜利回调结束后会留下一个 active 已清空、无法继续操作的战斗界面。
      if (g.LS.ui && g.LS.ui.removeModals) g.LS.ui.removeModals();
      // 主循环可能在下一帧重新弹出未决埋伏，须在本次结算内同步处理战果与持久化标记。
      active = null;
      const callback = win ? ctx.onWin : ctx.onLose;
      if (typeof callback === 'function') callback();
      else settleAmbush(ctx, win);
      return;
    }
    const tctx = a.trialCtx;
    let trialLines = null;
    if (win && tctx && g.LS.trial) {
      const r = g.LS.trial.settle(tctx);
      trialLines = r.lines;
    }
     g.LS.ui.battleAppend(trialLines || []);
     if (g.LS.save && g.LS.save.save) g.LS.save.save();
     setTimeout(() => {
      if (active !== a) return;
      g.LS.ui.showBattleResult(win, {
        honor, diff, hpLeft: Math.max(0, Math.ceil(a.my.hp)),
        senior: a.mode === 'senior',
        trial: trialLines ? trialLines.join('<br>') : ''
      });
      active = null;
    }, 600);
  }

  function skip() { if (active) endTurn(); }
  function abort() {
    // 取消对阵只离开确认页。拦路与寻仇仍须返回原选择，不能无代价清除。
    S().battle_snapshot = null;
    active = null;
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
  }
  function flee() {
    if (!active || active.pending_result || active.phase === 'finished') return { ok: false };
    const s = S();
    const lostLingshi = Math.max(0, Math.ceil((s.resources.lingshi || 0) * 0.1));
    const lostXuesha = s.path === 'xie' ? Math.max(0, Math.ceil((s.xuesha || 0) * 0.1)) : 0;
    s.resources.lingshi = Math.max(0, (s.resources.lingshi || 0) - lostLingshi);
    if (lostXuesha) s.xuesha = Math.max(0, (s.xuesha || 0) - lostXuesha);
    s.record.lose = (s.record.lose || 0) + 1;
    // 逃跑即放弃本场：清战斗快照与埋伏/寻仇持久化标记，防刷新后重弹或残留
    s.battle_snapshot = null;
    if (active.mode === 'ambush') {
      clearEncounter(active.ambushCtx);
    }
    active = null;
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { ok: true, lingshi: lostLingshi, xuesha: lostXuesha };
  }

  g.LS.battle = {
    makeCard, cardPower, elementMult, myDaoHao,
    prepareBattle, challengeSenior, playCard, useDiscipleSkill, endTurn, skip, abort, flee,
    resolveDeck, ownsCard, cardInPath, cardUnlocked, cardHpCost, canPayCard, bloodOfferingMult, KINDS, KIND_NAME, XIE_KIND_NAME, KIND_LIMITS, SENIOR_TIERS, combatPower, talentLv, startTrialFight, startAmbushFight, resumeBattle, saveSnapshot, clearSnapshot,
    discipleSkillMult, discipleSkillBreakdown, discipleSkillText,
    get active() { return active; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
