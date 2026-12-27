/**
 * save.js —— 存档读写、版本迁移、自动存档调度、导出/导入。
 * 主档、备份、临时档相互独立；自动恢复前另行保留损坏的主档原文。
 */
(function (g) { 'use strict';
  g.LS = g.LS || {};

  // Chromium 可能让多个 file:// 文档共用同一片本机存储。
  // 1.0.1 的进度与灯河夜渡 1.0 和水墨版分开。主档、备份、临时档、Web Lock、设备设置都用同一前缀。
  const prefix = 'ls_ferry101_' + (g.LS.offlineOnly ? 'file_' : (g.location?.protocol === 'file:' ? 'source_' : 'web_'));
  const deviceKey = key => prefix + key;
  const KEY = deviceKey('lingshan_save_v1');
  const KEY_BACKUP = deviceKey('lingshan_save_backup');
  const KEY_TMP = deviceKey('lingshan_save_tmp');
  const KEYS = { main: KEY, tmp: KEY_TMP, backup: KEY_BACKUP, damaged: deviceKey('lingshan_save_damaged') };
  const SAVE_VERSION = 15;

  const MIGRATIONS = {
    // v1 → v2：补 突破失败体系（bt）/ 停滞彩蛋（stagnation）/ 事件队列（queue）
    1: (s) => {
      s.stagnation = s.stagnation || { since: Date.now(), fired_for_realm: -1 };
      s.bt = s.bt || { fail_streak: 0, fail_cooldown_until: 0 };
      if (s.event_state && !Array.isArray(s.event_state.queue)) s.event_state.queue = [];
      if (s.event_state) s.event_state.pending = false;
      s.v = 2;
      return s;
    },
    // v2 → v3：补 游戏历法（game_days）/ 本世起点（rebirth_at）
    2: (s) => {
      if (typeof s.game_days !== 'number' || !isFinite(s.game_days)) s.game_days = 0;
      if (!s.rebirth_at) s.rebirth_at = s.created_at || Date.now();
      s.v = 3;
      return s;
    },
    // v3 → v4：补 图鉴（collection/chain_seen）/ 建筑技能冷却（ability_cd）
    3: (s) => {
      if (!s.collection || typeof s.collection !== 'object') s.collection = {};
      if (!s.chain_seen || typeof s.chain_seen !== 'object') s.chain_seen = {};
      if (!s.ability_cd || typeof s.ability_cd !== 'object') s.ability_cd = {};
      s.v = 4;
      return s;
    },
    // v4 → v5：补 三世缘（karma_legacy）/ 山志碑林（chronicle_lines/steles）/ BGM 开关
    4: (s) => {
      if (!s.karma_legacy || typeof s.karma_legacy !== 'object') s.karma_legacy = {};
      if (!Array.isArray(s.chronicle_lines)) s.chronicle_lines = [];
      if (!Array.isArray(s.steles)) s.steles = [];
      if (s.settings && s.settings.music === undefined) s.settings.music = false;
      if (s.settings && s.settings.custom_music === undefined) s.settings.custom_music = false;
      if (s.bt && s.bt.visitor_effect === undefined) s.bt.visitor_effect = '';
      s.v = 5;
      return s;
    },
    // v5 → v6：丹药细分与丹毒，旧计数统一在 migrate 校验后换算。
    5: (s) => {
      if (!s.pill_stock || typeof s.pill_stock !== 'object') s.pill_stock = {};
      if (typeof s.pill_toxic !== 'number' || !isFinite(s.pill_toxic)) s.pill_toxic = 0;
      if (s.pill_toxic_flag === undefined) s.pill_toxic_flag = false;
      if (s.bt && s.bt.breakthrough_bonus === undefined) s.bt.breakthrough_bonus = 0;
      if (s.bt && s.bt.guaranteed === undefined) s.bt.guaranteed = false;
      s.v = 6;
      return s;
    },
    // v6 → v7：心魔种因（persistent_curses）/ 概念提示（seen_hints）
    6: (s) => {
      if (!Array.isArray(s.persistent_curses)) s.persistent_curses = [];
      if (!s.seen_hints || typeof s.seen_hints !== 'object') s.seen_hints = {};
      s.v = 7;
      return s;
    },
    // v7 → v8：仙途指要（help_seen）/ 建筑首购建议（first_afford_seen）/ 天气（weather_state）
    7: (s) => {
      if (!s.help_seen || typeof s.help_seen !== 'object') s.help_seen = {};
      if (!s.first_afford_seen || typeof s.first_afford_seen !== 'object') s.first_afford_seen = {};
      if (!s.weather_state) s.weather_state = { kind: 'clear', seed_day: -1 };
      s.v = 8;
      return s;
    },
    // v8 → v9：斗法体系（武器/功法/装备/好友/积分/战绩）
    8: (s) => {
      if (!Array.isArray(s.weapons_owned)) s.weapons_owned = [];
      if (!Array.isArray(s.techniques_owned)) s.techniques_owned = [];
      if (!s.equip || typeof s.equip !== 'object') s.equip = { weapon: null, technique: null };
      if (!Array.isArray(s.friends)) s.friends = [];
      if (typeof s.honor !== 'number' || !isFinite(s.honor)) s.honor = 0;
      if (!s.record || typeof s.record !== 'object') s.record = { win: 0, lose: 0 };
      s.v = 9;
      return s;
    },
    // v9 → v10：邪修双轨 + 弟子数组化；旧 disciple 保留为只读墓碑
    9: (s) => {
      if (s.path !== 'xie' && s.path !== 'zheng') s.path = 'zheng';
      if (typeof s.xuesha !== 'number' || !isFinite(s.xuesha)) s.xuesha = 0;
      if (typeof s.xie_chapter !== 'number' || !isFinite(s.xie_chapter)) s.xie_chapter = 0;
      if (typeof s.xie_idx !== 'number' || !isFinite(s.xie_idx)) s.xie_idx = 0;
      if (!s.xie_claimed || typeof s.xie_claimed !== 'object') s.xie_claimed = {};
      if (typeof s.xie_steles !== 'number' || !isFinite(s.xie_steles)) s.xie_steles = 0;
      if (!s.flags || typeof s.flags !== 'object') s.flags = {};
      if (!s.mo_realm || typeof s.mo_realm !== 'object') s.mo_realm = { index: 0, progress: 0 };
      if (typeof s.mo_realm.index !== 'number' || !isFinite(s.mo_realm.index)) s.mo_realm.index = 0;
      if (typeof s.mo_realm.progress !== 'number' || !isFinite(s.mo_realm.progress)) s.mo_realm.progress = 0;
      if (s.path !== 'xie') s.mo_realm = { index: 0, progress: 0 };
      if (!s.mo_buildings_level || typeof s.mo_buildings_level !== 'object') s.mo_buildings_level = {};
      if (!Array.isArray(s.mo_cards_owned)) s.mo_cards_owned = [];
      if (!Array.isArray(s.disciples)) s.disciples = [];
      if (s.disciple && s.disciple.recruited && !s.disciples.length) {
        const progress = Math.max(0, Math.min(100, Number(s.disciple.progress) || 0));
        s.disciples.push({
          id: 'legacy_d1',
          name: s.disciple.name || '首徒',
          root: s.disciple.root || s.spirit_root || { key: '真', element: '水' },
          stage: Math.min(3, Math.floor(progress / 33)),
          progress: progress,
          realm: Number(s.disciple.realm) || 0,
          agent: !!s.disciple.agent,
          traits: [{ key: 'zhonghou', revealed: true }, { key: 'qinmian', revealed: false }],
          skills: [{ id: 'hui_qi', revealed: true, used_in_battle: false }],
          suspicion: 0,
          mood: 'normal',
          events_log: [],
          betray_warned: false,
          status: 'active',
          fed: Number(s.disciple.fed) || 0
        });
      }
      if (!Array.isArray(s.disciple_revenge)) s.disciple_revenge = [];
      if (s.forced_revenge_battle !== null && (typeof s.forced_revenge_battle !== 'object' || !s.forced_revenge_battle.spec)) s.forced_revenge_battle = null;
      if (typeof s.disciple_recruit_at !== 'number' || !isFinite(s.disciple_recruit_at)) s.disciple_recruit_at = 0;
      s.v = 10;
      return s;
    },
    10: (s) => {
      if (s.path === 'xie') {
        const oldIndex = Number(s.mo_realm && s.mo_realm.index);
        const oldFinal = oldIndex === 5 || Number(s.mo_realm_index) === 5;
        if (oldFinal) {
          s.mo_realm = { index: 8, progress: 0 };
          s.mo_realm_index = 8;
          if (s.xie_chapter >= 6) {
            const oldClaims = s.xie_claimed || {};
            for (let i = 0; i < 4; i++) if (oldClaims['5_' + i]) oldClaims['8_' + i] = 1;
            s.xie_claimed = oldClaims;
            s.xie_chapter = 9;
          }
        } else {
          s.mo_realm = { index: Number.isFinite(oldIndex) ? Math.max(0, Math.min(4, oldIndex)) : 0, progress: 0 };
          s.mo_realm_index = s.mo_realm.index;
        }
        s.mo_realm_version = 2;
      }
      s.v = 11;
      return s;
    },
    11: (s) => {
      if (!Array.isArray(s.lineage)) s.lineage = [];
      if (s.generation_pending === undefined) s.generation_pending = false;
      if (s.inheritance === undefined) s.inheritance = null;
      if (s.successor_id === undefined) s.successor_id = null;
      if (Array.isArray(s.disciples)) {
        s.disciples.forEach(disciple => {
          if (!disciple.role) disciple.role = null;
          if (disciple.role) disciple.battle_selected = false;
          if (typeof disciple.role_ready_day !== 'number') disciple.role_ready_day = 0;
          if (!disciple.inherited_from) disciple.inherited_from = null;
          if (typeof disciple.inherited_generation !== 'number') disciple.inherited_generation = 0;
        });
      }
      s.v = 12;
      return s;
    },
    12: (s) => {
       if (Array.isArray(s.disciples)) s.disciples.forEach(disciple => {
        const oldXieTransmission = s.path === 'xie' && Array.isArray(disciple.skills) && disciple.skills.some(skill => skill.id === 'shi_xue');
        if (typeof disciple.demonic_initiated !== 'boolean') disciple.demonic_initiated = oldXieTransmission;
        if (typeof disciple.dao_initiated !== 'boolean') disciple.dao_initiated = false;
        if (disciple.transmit_path === undefined) disciple.transmit_path = oldXieTransmission ? 'xie' : null;
        if (disciple.transmit_skill_id === undefined) disciple.transmit_skill_id = oldXieTransmission ? 'shi_xue' : null;
        if (disciple.executed_at === undefined) disciple.executed_at = null;
        if (disciple.execution_path === undefined) disciple.execution_path = null;
        if (typeof disciple.execution_gain !== 'number') disciple.execution_gain = 0;
        if (disciple.disposition === undefined) disciple.disposition = null;
        if (disciple.transmit_legacy_inferred === undefined) disciple.transmit_legacy_inferred = !!oldXieTransmission;
      });
      s.v = 13;
      return s;
    },
    /* v13 → v14：弟子罪孽（2026-09-26）
       旧档没有 sin 字段，一律补 0 —— 不用怀疑/性情反推，那会把旧号直接判成罪人。 */
    13: (s) => {
      if (Array.isArray(s.disciples)) s.disciples.forEach(disciple => {
        if (typeof disciple.sin !== 'number' || !isFinite(disciple.sin)) disciple.sin = 0;
        // 取整：浮点罪孽会显示成「罪孽 0.00225…」，并在 59.6 时与深重线判定打架
        else disciple.sin = Math.max(0, Math.min(100, Math.round(disciple.sin)));
        if (typeof disciple.execution_sin !== 'number') disciple.execution_sin = null;
        if (typeof disciple.execution_guilty !== 'boolean') disciple.execution_guilty = null;
      });
      s.v = 14;
      return s;
    },
    /* v14 → v15：关押（2026-09-26）
       旧档一律不在狱中。jailed_until_day 用 game_days 记，写死 0 而不是
       用当前天数补——凭空把人关进去是最难查也最难玩的一类坏档。 */
    14: (s) => {
      if (Array.isArray(s.disciples)) s.disciples.forEach(disciple => {
        if (typeof disciple.jailed_until_day !== 'number' || !isFinite(disciple.jailed_until_day)) disciple.jailed_until_day = 0;
        else disciple.jailed_until_day = Math.max(0, disciple.jailed_until_day);
        if (typeof disciple.jail_count !== 'number' || !isFinite(disciple.jail_count)) disciple.jail_count = 0;
        if (typeof disciple.reform !== 'number' || !isFinite(disciple.reform)) disciple.reform = 0;
        if (typeof disciple.reformed !== 'boolean') disciple.reformed = false;
      });
      s.v = 15;
      return s;
    }
  };

  // undefined 表示尚未读档，null 表示读过且无主档。写前直接比较原文，不重复解析。
  let observed, recovery;
  let locked = '', externalLock = '', lastIssue = '';

  function fail(reason) { return { ok: false, reason }; }
  function record(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
  function objects(a) { return Array.isArray(a) && a.every(record); }
  function numbers(m) { return record(m) && Object.values(m).every(Number.isFinite); }

  // 资源和境界自 v1 就有，不能把仅带版本号的任意 JSON 补成空白存档。
  function validCore(s) {
    const bal = g.LS.BAL || {};
    const mo = record(s.mo_realm) ? s.mo_realm.index : s.mo_realm;
    const inRange = (n, realms) => Number.isInteger(n) && n >= 0 && (!realms || n < realms.length);
    return numbers(s.resources) && record(s.realm) &&
      ['lingqi', 'xiufu', 'lingshi', 'danyao', 'chuancheng'].some(k => k in s.resources) &&
      inRange(s.realm.index, bal.realms) &&
      (s.mo_realm === undefined || inRange(mo, bal.mo_realms)) &&
      (s.mo_realm_index === undefined || inRange(s.mo_realm_index, bal.mo_realms)) &&
      (s.path === undefined || s.path === 'zheng' || s.path === 'xie') &&
      ['lastSeen', 'last_seen_max', 'game_days', 'xuesha'].every(k => s[k] === undefined || Number.isFinite(s[k]));
  }

  // 恢复时会直接渲染这些内容。结算单和旧版的离线候选没有普通事件的选项。
  function validEvent(ev) {
    if (!record(ev)) return false;
    if (ev.kind === 'settle') {
      const p = ev.payload;
      return record(p) && numbers(p.gains) && [p.gap, p.secs, p.eff].every(Number.isFinite);
    }
    if (ev.kind === 'pick') {
      return objects(ev.candidates) && ev.candidates.length > 0 &&
        ev.candidates.every(c => typeof c.key === 'string' && typeof c.title === 'string');
    }
    return objects(ev.options) && ev.options.length > 0 &&
      (!ev.builtinTags || objects(ev.builtinTags)) &&
      ev.options.every(o => typeof o.key === 'string' && typeof o.text === 'string' && (!o.slot || record(o.slot)));
  }

  function validDisciple(d) {
    return record(d) && (d.skills == null || objects(d.skills)) && (d.traits == null || objects(d.traits)) &&
      (d.events_log == null || Array.isArray(d.events_log));
  }

  function validBattle(b) {
    if (b === null) return true;
    if (!record(b) || !['senior', 'shadow', 'trial', 'ambush'].includes(b.mode) ||
        !Number.isSafeInteger(b.round) || b.round < 0 || !record(b.weather) || typeof b.weather.text !== 'string') return false;
    // 第 0 回合只显示对阵牌，手牌尚未发放。之后只能从我方回合开始处恢复。
    if (b.round > 0 && (b.phase !== 'my' || b.busy)) return false;
    if (![b.my, b.op].every(side => record(side) && objects(side.hand) && Number.isFinite(side.hp) &&
        Number.isFinite(side.hpMax) && side.hpMax > 0 && Number.isFinite(side.qi) &&
        Number.isSafeInteger(side.qiMax) && side.qiMax > 0)) return false;
    // 行动点上限为境界序号加一，界面按它逐个画点，不能让异常值阻塞渲染。
    const bal = g.LS.BAL || {};
    const maxQi = Math.max((bal.realms || []).length, (bal.mo_realms || []).length);
    return (!maxQi || b.my.qiMax <= maxQi) && objects(b.my.handPool) &&
      (b.op.intent == null || record(b.op.intent)) &&
      (b.disciples == null || (Array.isArray(b.disciples) && b.disciples.every(validDisciple))) &&
      (b.pending_result == null || typeof b.pending_result.win === 'boolean');
  }

  function validCollections(s) {
    const events = s.event_state;
    if (!validBattle(s.battle_snapshot) || (s.weather_state != null && !record(s.weather_state))) return false;
    if (['ch', 'idx'].some(k => s.mainquest[k] != null && (!Number.isSafeInteger(s.mainquest[k]) || s.mainquest[k] < 0))) return false;
    if (!['collection', 'chain_seen', 'buildings', 'mo_buildings_level', 'pill_stock', 'ability_cd']
      .every(k => numbers(s[k]))) return false;
    const ids = [s.prestige.bought, s.deck, s.cards_owned, s.mo_cards_owned, s.weapons_owned, s.techniques_owned];
    return ids.every(a => Array.isArray(a) && a.every(id => typeof id === 'string')) &&
      objects(events.recent_ids) && objects(events.log) &&
      (events.open === null || validEvent(events.open)) &&
      (events.pending_event == null || validEvent(events.pending_event)) &&
      Array.isArray(events.queue) && events.queue.every(validEvent) &&
      objects(s.buffs) && s.buffs.every(b => [b.mult, b.click_mult].every(n => n == null || Number.isFinite(n))) &&
      objects(s.chains) && objects(s.friends) && s.disciples.every(validDisciple);
  }

  function fillDefaults(s) {
    const fresh = g.LS.state.NEW_STATE();
    for (const k in fresh) {
      if (s[k] === undefined) s[k] = fresh[k];
      else if (Array.isArray(fresh[k]) && !Array.isArray(s[k])) throw new Error(k);
      else if (record(fresh[k]) && !record(s[k]) && k !== 'mo_realm') throw new Error(k);
    }
    // 旧档灵根补发（null 是合法缺省，须显式补随机）
    if (!s.spirit_root && g.LS.state && g.LS.state.rollSpiritRoot) s.spirit_root = g.LS.state.rollSpiritRoot();
    for (const r in fresh.resources) if (s.resources[r] === undefined) s.resources[r] = 0;
    s.event_state = Object.assign({}, fresh.event_state, s.event_state || {});
    s.prestige = Object.assign({}, fresh.prestige, s.prestige || {});
    s.stats = Object.assign({}, fresh.stats, s.stats || {});
    s.settings = Object.assign({}, fresh.settings, s.settings || {});
    s.perm_bonus = Object.assign({}, fresh.perm_bonus, s.perm_bonus || {});
    s.pill = Object.assign({}, fresh.pill, s.pill || {});
    if (!Array.isArray(s.buffs)) s.buffs = [];
    if (!Array.isArray(s.chains)) s.chains = [];
    if (!Array.isArray(s.lineage)) s.lineage = [];
    if (s.generation_pending === undefined) s.generation_pending = false;
    if (s.inheritance === undefined) s.inheritance = null;
    if (s.successor_id === undefined) s.successor_id = null;
     if (Array.isArray(s.disciples)) s.disciples.forEach(disciple => {
       const oldXieTransmission = s.path === 'xie' && Array.isArray(disciple.skills) && disciple.skills.some(skill => skill.id === 'shi_xue');
       if (disciple.events_log == null) disciple.events_log = [];
       if (!disciple.role) disciple.role = null;
       if (disciple.role) disciple.battle_selected = false;
       if (typeof disciple.role_ready_day !== 'number') disciple.role_ready_day = 0;
       if (!disciple.inherited_from) disciple.inherited_from = null;
       if (typeof disciple.inherited_generation !== 'number') disciple.inherited_generation = 0;
       if (typeof disciple.demonic_initiated !== 'boolean') disciple.demonic_initiated = oldXieTransmission;
       if (typeof disciple.dao_initiated !== 'boolean') disciple.dao_initiated = false;
       if (disciple.transmit_path === undefined) disciple.transmit_path = oldXieTransmission ? 'xie' : null;
       if (disciple.transmit_skill_id === undefined) disciple.transmit_skill_id = oldXieTransmission ? 'shi_xue' : null;
       if (disciple.executed_at === undefined) disciple.executed_at = null;
      if (disciple.execution_path === undefined) disciple.execution_path = null;
      if (typeof disciple.execution_gain !== 'number') disciple.execution_gain = 0;
      if (disciple.disposition === undefined) disciple.disposition = null;
      // 罪孽：v14 起新增。每次读档都兜一遍，v13 及更早的档迁移后也不该是 undefined
      if (typeof disciple.sin !== 'number' || !isFinite(disciple.sin)) disciple.sin = 0;
      else disciple.sin = Math.max(0, Math.min(100, disciple.sin));
    });
    if (!Array.isArray(s.cards_owned)) s.cards_owned = (fresh.cards_owned || []).slice();
    if (!Array.isArray(s.deck)) s.deck = [];
    // v0.20 天赋多级迁移：旧「吐纳要诀·初悟/深入」合并为 tuna_yaojue 的等级（bought 重复计数）
    if (Array.isArray(s.prestige) === false && s.prestige && Array.isArray(s.prestige.bought)) {
      const b = s.prestige.bought;
      const nChuwu = b.filter(x => x === 'chuwu').length + b.filter(x => x === 'shenru').length;
      if (nChuwu > 0) {
        s.prestige.bought = b.filter(x => x !== 'chuwu' && x !== 'shenru');
        for (let i = 0; i < nChuwu; i++) s.prestige.bought.push('tuna_yaojue');
      }
    }
    if (!s.tags || typeof s.tags !== 'object') s.tags = {};
    if (!s.buildings || typeof s.buildings !== 'object') s.buildings = {};
    if (!s.building_stalls) s.building_stalls = {};
    return s;
  }

  function migrate(raw) {
    let s;
    try {
      s = JSON.parse(raw, (key, value) => {
        if (key === '__proto__' || (typeof value === 'number' && !Number.isFinite(value))) throw new Error(key);
        return value;
      });
    } catch (e) { return fail('parse'); }
    if (!record(s) || !Number.isInteger(s.v) || s.v < 1) return fail('no_version');
    if (s.v > SAVE_VERSION) return fail('future_version');
    try {
      const legacyPills = s.v < 6 || s.pill_stock === undefined;
      let guard = 0;
      while (s.v < SAVE_VERSION) {
        const m = MIGRATIONS[s.v];
        if (!m) throw new Error('missing migration ' + s.v);
        s = m(s);
        if (++guard > 50) throw new Error('migration loop');
      }
      if (!validCore(s)) return fail('invalid');
      fillDefaults(s);
      if (!validCollections(s)) return fail('invalid');
      if (s.ferry != null && !g.LS.ferryRules?.validBook(s.ferry)) return fail('invalid');
      // v6 起空库存也有意义，卖完、服完不能从残留旧计数反复补回。
      if (legacyPills && s.resources.danyao >= 1 && !Object.keys(s.pill_stock).length) {
        s.pill_stock['lingli_灵'] = Math.min(99, Math.floor(s.resources.danyao));
      }
      s.resources.danyao = 0;
      return { ok: true, state: s };
    } catch (e) { return fail('migrate'); }
  }

  function getBackup(source = 'backup') {
    if (!Object.prototype.hasOwnProperty.call(KEYS, source)) return fail('invalid');
    try {
      const raw = g.localStorage.getItem(KEYS[source]);
      return raw === null ? fail('empty') : { ok: true, raw };
    } catch (e) { return fail('storage'); }
  }

  function protect(reason) {
    locked = lastIssue = reason;
    return { ok: false, locked: true, reason };
  }

  function isReadOnly() { return !!(externalLock || locked); }

  // 外部调用只在本机明确打开后生效，不能由一份旧档或别人的存档授权。
  const aiPermission = deviceKey('lingshan_ai_opt_in');
  function allowAI(on) {
    if (isReadOnly() || g.LS.offlineOnly) return false;
    try {
      if (on) g.localStorage.setItem(aiPermission, '1');
      else g.localStorage.removeItem(aiPermission);
      return true;
    } catch (e) { return false; }
  }
  function hasAIPermission() {
    if (isReadOnly() || g.LS.offlineOnly) return false;
    try { return g.localStorage.getItem(aiPermission) === '1'; } catch (e) { return false; }
  }

  function load() {
    locked = '';
    lastIssue = externalLock;
    recovery = null;
    let reason = '';
    for (const source of ['main', 'tmp', 'backup']) {
      const entry = getBackup(source);
      if (entry.reason === 'storage') return protect('storage');
      if (source === 'main') observed = entry.ok ? entry.raw : null;
      if (!entry.ok) continue;
      const r = migrate(entry.raw);
      if (r.ok) {
        r.state.settings.llm_enabled = source === 'main' && r.state.settings.llm_enabled === true && hasAIPermission();
        if (source !== 'main') {
          recovery = { source, raw: entry.raw };
          lastIssue = 'recovered';
          r.recovered = source;
        }
        return r;
      }
      // 未来版本的主档不能降级，也不能用旧备份自动覆盖。
      if (r.reason === 'future_version' && source === 'main') return protect(r.reason);
      if (!reason || r.reason === 'future_version') reason = r.reason;
    }
    if (!reason) return { ok: false, fresh: true };
    return protect(reason === 'future_version' ? reason : 'corrupt');
  }

  function report(r) {
    const issue = r.ok ? '' : r.reason;
    if (issue !== lastIssue && issue !== 'locked') {
      lastIssue = issue;
      if (g.LS.ui && g.LS.ui.showSaveStatus) g.LS.ui.showSaveStatus(r);
    }
    return r;
  }

  // 另一标签页已持有写权限时，仍可读档、导出，但重新读档不能解除此锁。
  function lockWrites(reason = 'conflict') {
    externalLock = reason;
    return report(fail(reason));
  }

  // 所有写入都经过此处，包括卸载钩子、转生、导入和重置。
  function guardedWrite(action, reset = false) {
    if (externalLock) return fail(externalLock);
    if (locked && !(reset && (locked === 'future_version' || locked === 'corrupt'))) return fail(locked);
    try {
      const store = g.localStorage;
      const current = store.getItem(KEY);
      if (observed === undefined && current === null) observed = null;
      if (current !== observed || (recovery && store.getItem(KEYS[recovery.source]) !== recovery.raw)) {
        locked = 'conflict';
        return fail(locked);
      }
      return action(store);
    } catch (e) { return fail('storage'); }
  }

  function writeMain(raw, backup) {
    return guardedWrite(store => {
      if (recovery && observed !== null) {
        const damaged = store.getItem(KEYS.damaged);
        if (damaged !== null && damaged !== observed) return fail('corrupt');
        store.setItem(KEYS.damaged, observed);
      }
      // 已有临时档可能是仅存的可用副本。主档落盘前不动它，也不拿导入内容做恢复候选。
      const stage = !backup && store.getItem(KEY_TMP) === null;
      const oldBackup = backup && store.getItem(KEY_BACKUP);
      if (stage) store.setItem(KEY_TMP, raw);
      if (backup) store.setItem(KEY_BACKUP, backup);
      try {
        store.setItem(KEY, raw);
      } catch (e) {
        if (backup) {
          if (oldBackup === null) store.removeItem(KEY_BACKUP);
          else store.setItem(KEY_BACKUP, oldBackup);
        }
        if (stage) store.removeItem(KEY_TMP);
        throw e;
      }
      observed = raw;
      if (stage || (recovery && recovery.source === 'tmp')) {
        try { store.removeItem(KEY_TMP); } catch (e) { /* 已写好主档，下次仍优先读取它 */ }
      }
      recovery = null;
      return { ok: true };
    });
  }

  function save() {
    if (externalLock || locked) return fail(externalLock || locked);
    const s = g.LS.S;
    if (!s || s.v !== SAVE_VERSION || !validCore(s)) return report(fail('invalid'));
    const now = Date.now();
    const times = { lastSeen: now, last_seen_max: Math.max(s.last_seen_max || 0, now) };
    let raw;
    try { raw = JSON.stringify(Object.assign({}, s, times)); } catch (e) { return report(fail('invalid')); }
    const r = writeMain(raw);
    if (r.ok) Object.assign(s, times);
    return report(r);
  }

  function backupRaw(raw) {
    if (externalLock) return fail(externalLock);
    const check = migrate(raw);
    if (!check.ok) return check;
    const r = guardedWrite(store => {
      store.setItem(KEY_BACKUP, raw);
      if (store.getItem(KEY_BACKUP) !== raw) return fail('storage');
      if (recovery && recovery.source === 'backup') recovery.raw = raw;
      return { ok: true };
    });
    return r.ok ? r : report(r);
  }

  function exportToText() {
    const s = g.LS.S;
    return JSON.stringify({ ...s, settings: { ...s.settings, llm_enabled: false } });
  }

  function importFromText(str, options) {
    if (externalLock) return fail(externalLock);
    if (typeof str !== 'string' || !str.trim()) return fail('empty');
    const r = migrate(str.trim());
    if (!r.ok) return r;
    r.state.settings.llm_enabled = false;
    let result;
    try { result = writeMain(JSON.stringify(r.state), exportToText()); }
    catch (e) { return fail('invalid'); }
    if (result.ok) {
      g.LS.S = r.state;
      allowAI(false);
      g.LS.llm?.checkHealth?.();
      // 设置页即将刷新，旧页面的定时器和卸载钩子不能覆盖新档的离线起点。
      if (options && options.reload) locked = 'locked';
    }
    return report(result);
  }

  /** 每 30 秒自动存 + 三个页面钩子兜底（visibilitychange/pagehide/beforeunload） */
  function scheduleAutoSave() {
    setInterval(save, 30000);
    const hooks = ['pagehide', 'beforeunload'];
    for (const h of hooks) window.addEventListener(h, save);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') save();
    });
  }

  function resetAll() {
    const r = guardedWrite(store => {
      for (const key of [KEY_TMP, KEY_BACKUP, KEYS.damaged, aiPermission, KEY]) store.removeItem(key);
      locked = 'locked'; // 防止 reload 卸载时自动存档把旧档写回
      return { ok: true };
    }, true);
    return r.ok ? r : report(r);
  }

  g.LS.save = { KEY, SAVE_VERSION, deviceKey, isReadOnly, allowAI, save, load, migrate, getBackup, backupRaw, exportToText, importFromText, scheduleAutoSave, lockWrites, resetAll };
})(typeof window !== 'undefined' ? window : globalThis);
