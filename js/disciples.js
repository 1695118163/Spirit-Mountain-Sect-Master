/**
 * disciples.js —— 多弟子招募、成长揭示、词条漂移与处置。
 */
(function (g) { 'use strict';
  g.LS = g.LS || {};

  function BAL() { return g.LS.BAL; }
  function DATA() { return BAL().disciples || { names: [], traits: [], skills: [], drift: [] }; }
  function CFG() { return BAL().disciple || {}; }
  function S() { return g.LS.S; }

  /* ── 传承代价单一来源（2026-09-25）──────────────────────────────────────
     balance.json 的 disciple 段是首选口径；这里的 COST_DEFAULT 只是配置缺项
     时的兜底，引擎与 ui.js 共用同一份，避免「面板写 2000、引擎扣 1800」。
     tools/audit-effects.js 的 B2b 段会核对 balance.json 与本表是否漂移。 */
  const COST_DEFAULT = {
    ask_heart: { lingshi_cost: 5000, progress_cost: 10 },
    exam: { lingshi_cost: 2000, progress_cost: 5, progress_reward: 10 },
    appease: { lingshi_cost: 3000, suspicion: 20 },
    interrogate: { lingshi_cost: 1000, suspicion: 10 },
    execute: {
      zheng: { daoxin_cost: 15, suspicion_other: 10 },
      xie: { progress_mult: 10, realm_mult: 100, stage_mult: 0, suspicion_other: 10 }
    },
    /* 罪孽：处死的正负收益判定线 + 关押的三档判定（balance.json disciple.sin 为准，这里只兜底） */
    sin: {
      max: 100, high_threshold: 60, jail_min: 30, per_day: 0.003,
      drain_skill_add: 6, witness_add: 8, calm_by_heart: 5,
      transmit_xie_add: 6, dark_recruit_add: 10,
      zheng: { guilty_daoxin: 3, guilty_suspicion_other: -10, innocent_suspicion_other: 18 },
      xie: { guilty_gain_mult: 1.6, guilty_xuesha: 30, innocent_gain_mult: 0.5 }
    },
    /* 关押（2026-09-26）：罪孽 30~60 那一段既不宜杀也不宜放，押后罪孽消解，
       刑期内改造够了便是自新出狱。罪孽低于冤狱线而关押就不是「据实处置」而是
       冤狱，怀疑暴涨。刑期/消解/回升/三档怀疑/自新门槛全在这里，ui.js 一个数也不写。
       刑期 240 日 = 240 现实秒（day_per_second=1）：90 日跨不过一个事件弹窗，
       「改造→自新」那条正向路径基本拿不到。reform_need 3 次，且**没有**「刑满时
       怀疑已低也算一次」的兜底——那条兜底据实档/重囚档恒中，会把门槛架空成 1。 */
    jail: {
      days: 240, lingshi_cost: 8000, calm_sin: 20, regain_sin: 10,
      suspicion_low: 30, suspicion_mid: 8, suspicion_high: 0,
      reform_need: 3,
      zheng: { daoxin: 3 }, xie: { xuesha: 60 }
    },
    expel: { daoxin_cost: 5, revenge_chance: 0.5, revenge_delay_days: 240 },
    transmit: { min_stage: 1, zheng: { suspicion: 8 }, xie: { suspicion: 20, xuesha: 30 } },
    leave: { retain_daoxin: 8, retain_xuesha: 200, calm_suspicion: 30, calm_suspicion_soft: 15 },
    betray: {
      suspicion_max: 100, warn: 55, trigger_hp: 0.3, cap: 0.25, real_dmg_pct: 0.1, xie_mult: 1.5,
      warn_only_first: true, mood_doubting: 40, mood_resentful: 80, leave: 80
    },
    trial: { base: 3000, per_head: 250 },
    refer_cooldown_days: 180,
    feed_progress: { '劣': 0.5, '凡': 1, '灵': 2, '珍': 4, '仙': 8 }
  };
  /* 怀疑与背刺的判定线，全部来自 betrayal 配置，代码里不再出现 40/50/55/80 字面量。
     betrayal 段缺项时才回落到这里，tools/audit-effects.js 的 B2b 段核对是否漂移。 */
  const BETRAY_DEFAULT = COST_DEFAULT.betray;
  /* 读一个代价数值：balance.json 优先，缺项回落 COST_DEFAULT。
     只有「键不存在 / 为空 / 非数字」才算缺项 —— 显式配的 0 是有效值
     （如 execute.xie.stage_mult），不能当成缺项，否则会被兜底值顶掉。 */
  function cost(table, key, fallback) {
    const raw = table ? table[key] : undefined;
    if (raw === undefined || raw === null || raw === '') return fallback;
    const value = Number(raw);
    return value === value ? value : fallback;
  }
  function interactCfg(name) { return (CFG().interactions || {})[name] || {}; }

  /* ── 术法强度系数单一来源（2026-09-26）──────────────────────────────────
     过去 battle.js 的 discipleSkillMult 把「技能 base × 已显露词条 × 相性」
     揉成一个裸系数，战斗结算与战斗 tooltip 各自算一遍，修炼进度完全不参与。
     现在三段分开读、分开显示：
       修炼 cultivation  弟子 progress(0~100) 映射 1.0 → 1.35
       性情 trait        按路翻转极性（见 SKILL_POWER_DEFAULT.desc）
       相性 affinity     术法与词条相性
     再乘以 cap 封顶，防止多词条 + 高修为叠出失控数字。
     battle.js 与 ui.js 都读这里，tools/audit-effects.js 会核对与 balance.json 是否漂移。 */
  const SKILL_POWER_DEFAULT = {
    cultivation_base: 1.0, cultivation_max: 1.35,
    trait_flip: 0.6, affinity_mult: 1.12, cap: 2.5
  };
  function skillPowerSpec() {
    const sp = CFG().skill_power || {};
    return {
      cultivationBase: cost(sp, 'cultivation_base', SKILL_POWER_DEFAULT.cultivation_base),
      cultivationMax: cost(sp, 'cultivation_max', SKILL_POWER_DEFAULT.cultivation_max),
      traitFlip: cost(sp, 'trait_flip', SKILL_POWER_DEFAULT.trait_flip),
      affinityMult: cost(sp, 'affinity_mult', SKILL_POWER_DEFAULT.affinity_mult),
      cap: cost(sp, 'cap', SKILL_POWER_DEFAULT.cap)
    };
  }

  /* 修炼进度 → 术法强度系数。progress 是 0~100 的修行进度（挂机自涨、投喂丹药加速、
     试艺/问心会扣），此前它只管「能揭示几个词条」，对战斗力毫无贡献。 */
  function cultivationMult(disciple) {
    const sp = skillPowerSpec();
    const p = Math.max(0, Math.min(100, Number((disciple && disciple.progress) || 0)));
    return sp.cultivationBase + (sp.cultivationMax - sp.cultivationBase) * (p / 100);
  }

  /* 已显露性情 → 术法强度系数，**按路翻转极性**：
       正道：正面词条（善良/聪慧/慈悲…）加成，负面词条（凶狠/嗜杀/血性…）减益
       魔道：负面词条加成，正面词条减益
     同一批 20 个词条在两路含义相反，重开一局魔道就是另一套人物。
     减益用 trait_flip 软化（默认取 skill_mult 的 -0.6 次幂），否则 3 个负面词条
     在魔道是 ×1.7、正道是 ×0.7，落差过大。未显露的词条不计入。 */
  function traitMult(disciple) {
    const sp = skillPowerSpec();
    const xie = routeOf() === 'xie';
    let mult = 1;
    for (const t of (disciple && disciple.traits) || []) {
      if (!t || !t.revealed) continue;
      const def = traitDef(t.key);
      if (!def || !def.skill_mult) continue;
      if ((def.polarity > 0) !== xie) mult *= def.skill_mult;          // 同路极性 → 加益
      else mult *= Math.pow(def.skill_mult, -sp.traitFlip);            // 异路极性 → 软化减益
    }
    return mult;
  }

    /* ── 罪孽（2026-09-26）──────────────────────────────────────────────────
     处死机制此前读不到任何「这人有多坏」的量：怀疑是弟子对掌门的疑心，
     不是弟子的罪；心魔/道心都是掌门自己的。所以处死只能是「正道恒亏、魔道恒赚」，
     玩家照着数字点就是了。现在给弟子一个罪孽 0~100，凑出四格正负收益。 */
  function sinSpec() {
    const s = CFG().sin || {}, d = COST_DEFAULT.sin, z = s.zheng || {}, x = s.xie || {};
    return {
      max: cost(s, 'max', d.max),
      highThreshold: cost(s, 'high_threshold', d.high_threshold),
      /* 冤狱线：罪孽低于它而关押就不是「据实处置」而是冤狱，怀疑暴涨。
         判三档与判处死有罪用的是同一条 highThreshold，只多一条 jail_min。 */
      jailMin: cost(s, 'jail_min', d.jail_min),
      perDay: cost(s, 'per_day', d.per_day),
      drainSkillAdd: cost(s, 'drain_skill_add', d.drain_skill_add),
      witnessAdd: cost(s, 'witness_add', d.witness_add),
      calmByHeart: cost(s, 'calm_by_heart', d.calm_by_heart),
      transmitXieAdd: cost(s, 'transmit_xie_add', d.transmit_xie_add),
      darkRecruitAdd: cost(s, 'dark_recruit_add', d.dark_recruit_add),
      zheng: {
        guiltyDaoxin: cost(z, 'guilty_daoxin', d.zheng.guilty_daoxin),
        guiltySuspicionOther: cost(z, 'guilty_suspicion_other', d.zheng.guilty_suspicion_other),
        innocentSuspicionOther: cost(z, 'innocent_suspicion_other', d.zheng.innocent_suspicion_other)
      },
      xie: {
        guiltyGainMult: cost(x, 'guilty_gain_mult', d.xie.guilty_gain_mult),
        guiltyXuesha: cost(x, 'guilty_xuesha', d.xie.guilty_xuesha),
        innocentGainMult: cost(x, 'innocent_gain_mult', d.xie.innocent_gain_mult)
      }
    };
  }
  /* 罪孽的唯一读入口。取整放在这里而不是只放在写入处：旧档（v14 之前的浮点
     罪孽）与任何直接写字段的代码都可能留下小数，而显示、深重线判定、冤狱线
     判定、事件选人全都走这个函数——在这里取整，「显示 60 / 判定 59.6 尚浅」
     这类打架就结构性地不可能发生。 */
  function sinOf(disciple) {
    if (!disciple) return 0;
    return Math.round(Math.max(0, Math.min(sinSpec().max, Number(disciple.sin) || 0)));
  }
  /* 罪孽是否「深重」。阈值与展示、判定、面板文案共用同一个 highThreshold。 */
  function sinIsHeavy(disciple) { return sinOf(disciple) >= sinSpec().highThreshold; }
  /* 关押的完整口径。band 决定用哪一档怀疑：冤狱 / 据实 / 重囚。
     正魔两路代价各自成键，面板脚注与二次确认卡都从这里取。 */
  function jailSpec(disciple) {
    const cfg = interactCfg('jail'), d = COST_DEFAULT.jail, s = sinSpec(), path = routeOf();
    const sin = sinOf(disciple);
    const heavy = sin >= s.highThreshold;
    const wrongful = sin < s.jailMin;
    const band = heavy ? 'heavy' : (wrongful ? 'low' : 'mid');
    return {
      path: path,
      band: band,
      sin: sin,
      /* 冤狱线与深重线一起端出来，罪孽条据此画两道刻度 */
      jailMin: s.jailMin, highThreshold: s.highThreshold,
      days: cost(cfg, 'days', d.days),
      cost: cost(cfg, 'lingshi_cost', d.lingshi_cost),
      calmSin: cost(cfg, 'calm_sin', d.calm_sin),
      regainSin: cost(cfg, 'regain_sin', d.regain_sin),
      suspicion: band === 'heavy' ? cost(cfg, 'suspicion_high', d.suspicion_high)
        : (band === 'low' ? cost(cfg, 'suspicion_low', d.suspicion_low) : cost(cfg, 'suspicion_mid', d.suspicion_mid)),
      reformNeed: cost(cfg, 'reform_need', d.reform_need),
      daoxinCost: path === 'xie' ? 0 : cost((cfg.zheng || {}), 'daoxin', d.zheng.daoxin),
      xueshaCost: path === 'xie' ? cost((cfg.xie || {}), 'xuesha', d.xie.xuesha) : 0
    };
  }
  function addSin(id, amount, cause) {
    const disciple = byId(id);
    if (!disciple || !amount) return 0;
    const s = sinSpec();
    const before = sinOf(disciple);
    /* 取整写回：罪孽是整数语义，addSin 是罪孽的唯一写入口。tickSin 直接写
       disciple.sin（自己已取整），这里再取一次是为了挡住将来有人传进浮点
       （例如把 per_day 直接喂给 addSin），那会让显示与阈值判定打架。 */
    disciple.sin = Math.round(Math.max(0, Math.min(s.max, before + Number(amount))));
    if (cause) disciple.events_log.push({ time: Date.now(), text: cause + '：罪孽 ' + (amount >= 0 ? '+' : '') + Math.round(amount) });
    return disciple.sin;
  }
  function addSinToOthers(excludeId, amount, cause) {
    for (const d of active()) if (d.id !== excludeId) addSin(d.id, amount, cause);
  }

  /* 处死的完整收益/代价口径（按 {正,魔} × {有罪,无罪} 四格）。
     引擎、二次确认卡、面板脚注都读这里，避免三处各写一套。 */
  function executeSpec(disciple) {
    const path = routeOf(), s = sinSpec(), d = COST_DEFAULT.execute;
    const guilty = sinIsHeavy(disciple);
    const ex = executeCfg(path);
    const baseGain = executeGain(disciple);
    if (path === 'xie') {
      const gainMult = guilty ? s.xie.guiltyGainMult : s.xie.innocentGainMult;
      return {
        path: path, guilty: guilty, sin: sinOf(disciple),
        daoxinCost: 0,
        suspicionOther: cost(ex, 'suspicion_other', d.xie.suspicion_other),
        gain: Math.floor(baseGain * gainMult),
        gainMult: gainMult,
        xuesha: guilty ? s.xie.guiltyXuesha : 0
      };
    }
    return {
      path: path, guilty: guilty, sin: sinOf(disciple),
      // 有罪则道心由罚转为赏（斩立决正人心），无罪照旧罚
      daoxinCost: guilty ? -s.zheng.guiltyDaoxin : cost(ex, 'daoxin_cost', d.zheng.daoxin_cost),
      suspicionOther: guilty ? s.zheng.guiltySuspicionOther : s.zheng.innocentSuspicionOther,
      gain: 0, gainMult: 1, xuesha: 0
    };
  }
  function executeCfg(path) { return (interactCfg('execute')[path] || {}); }
  function transmitCfg(path) { return (CFG().transmit || {})[path] || {}; }
  function routeOf() { return S().path === 'xie' ? 'xie' : 'zheng'; }

  /* 弟子经历卷轴是对玩家可见的文案，不能拿内部 id 当因果写进去（会露出
     「ds_bei_fuyu：怀疑 +15」这种）。这里把事件 id 翻成事件标题；
     翻不到就退回「山中因果」，宁可含糊也不要给玩家看调试串。 */
  function eventCause(eventId) {
    if (!eventId) return '山中因果';
    const ev = (g.LS.EVT || []).find(item => item && item.id === eventId);
    if (ev && typeof ev.title === 'string' && ev.title) return ev.title;
    return '山中因果';
  }

  /* 背刺与离门的判定线：引擎、事件抽取、面板三处共用同一份口径。
     warn 是背刺概率的起点（低于它概率恒为 0），leave 是离门的怀疑门槛。 */
  function betraySpec() {
    const b = CFG().betray || {};
    return {
      suspicionMax: cost(b, 'suspicion_max', BETRAY_DEFAULT.suspicion_max),
      warn: cost(b, 'warn_threshold', BETRAY_DEFAULT.warn),
      triggerHp: cost(b, 'trigger_hp_pct', BETRAY_DEFAULT.trigger_hp),
      cap: cost(b, 'per_battle_cap', BETRAY_DEFAULT.cap),
      realDmgPct: cost(b, 'real_dmg_pct', BETRAY_DEFAULT.real_dmg_pct),
      xieMult: cost(b, 'path_xie_mult', BETRAY_DEFAULT.xie_mult),
      warnOnlyFirst: b.warn_only_first !== false,
      moodDoubting: cost(b, 'mood_doubting', BETRAY_DEFAULT.mood_doubting),
      moodResentful: cost(b, 'mood_resentful', BETRAY_DEFAULT.mood_resentful),
      leave: cost(b, 'leave_threshold', BETRAY_DEFAULT.leave)
    };
  }

  /* 给定背刺分，算当前道路下的单次背刺概率。cap 之上两路同值——面板据此
     告知玩家魔道的 ×1.5 在高怀疑时会被上限夹住，不另写文案解释。 */
  function betrayChance(score, isXie) {
    const s = betraySpec();
    let p = (score - s.warn) / 200;
    if (p < 0) p = 0;
    if (p > s.cap) p = s.cap;
    if (isXie) p = Math.min(s.cap, p * s.xieMult);
    return p;
  }

  /* 宗门试炼办赛开销：ui.js 与引擎共用，避免两处各写一份 3000 + n * 250。 */
  function trialCost() {
    const t = COST_DEFAULT.trial;
    const cfg = CFG().trial_cost || {};
    return Math.max(0, Math.round(cost(cfg, 'base', t.base) + active().length * cost(cfg, 'per_head', t.per_head)));
  }

  /* 处死该弟子在当前道路下能夺得的修为（正道为 0，界面据此说明「无收益」）。 */
  function executeGain(disciple) {
    if (!disciple || routeOf() !== 'xie') return 0;
    const cfg = executeCfg('xie');
    return Math.max(0, Math.floor((disciple.progress || 0) * cost(cfg, 'progress_mult', COST_DEFAULT.execute.xie.progress_mult)
      + (disciple.realm || 0) * cost(cfg, 'realm_mult', COST_DEFAULT.execute.xie.realm_mult)
      + (disciple.stage || 0) * cost(cfg, 'stage_mult', COST_DEFAULT.execute.xie.stage_mult)));
  }

  /* 面板用的完整代价口径：正魔两路都从这里取，ui.js 不再出现任何代价字面量。 */
  function costSpec() {
    const path = routeOf(), d = COST_DEFAULT, cfg = CFG();
    const ex = executeCfg(path), tx = transmitCfg(path), heart = CFG().ask_heart || {};
    const growth = cfg.growth || {};
    return {
      path: path,
      res: interactionResourceName(),
      resKey: 'lingshi',
      betray: betraySpec(),
      leave: (function () {
        const lf = CFG().leave || {}, d = COST_DEFAULT.leave;
        return {
          retainDaoxin: cost(lf, 'retain_daoxin', d.retain_daoxin),
          retainXuesha: cost(lf, 'retain_xuesha', d.retain_xuesha),
          calm: cost(lf, 'calm_suspicion', d.calm_suspicion),
          calmSoft: cost(lf, 'calm_suspicion_soft', d.calm_suspicion_soft)
        };
      })(),
      exam: {
        cost: cost(interactCfg('exam'), 'lingshi_cost', d.exam.lingshi_cost),
        progress: cost(interactCfg('exam'), 'progress_cost', d.exam.progress_cost),
        reward: cost(interactCfg('exam'), 'progress_reward', d.exam.progress_reward)
      },
      heart: {
        cost: cost(heart, 'lingshi_cost', d.ask_heart.lingshi_cost),
        progress: cost(heart, 'progress_cost', d.ask_heart.progress_cost)
      },
      appease: {
        cost: cost(interactCfg('appease'), 'lingshi_cost', d.appease.lingshi_cost),
        suspicion: cost(interactCfg('appease'), 'suspicion', d.appease.suspicion)
      },
      interrogate: {
        cost: cost(interactCfg('interrogate'), 'lingshi_cost', d.interrogate.lingshi_cost),
        suspicion: cost(interactCfg('interrogate'), 'suspicion', d.interrogate.suspicion)
      },
      transmit: {
        label: cost(tx, 'label', 0) || (path === 'xie' ? '传魔功' : '传道'),
        minStage: cost(cfg.transmit || {}, 'min_stage', d.transmit.min_stage),
        suspicion: cost(tx, 'suspicion', 0),
        xuesha: path === 'xie' ? cost(tx, 'xuesha', 0) : 0
      },
      execute: {
        daoxinCost: path === 'xie' ? 0 : cost(ex, 'daoxin_cost', d.execute.zheng.daoxin_cost),
        suspicionOther: cost(ex, 'suspicion_other', d.execute[path].suspicion_other)
      },
      /* 关押三档（冤狱/据实/重囚）随罪孽变，代价正魔分路。ui.js 读它写脚注与确认卡。 */
      jail: (function () {
        const j = jailSpec(null);
        return {
          days: j.days, cost: j.cost, calmSin: j.calmSin, regainSin: j.regainSin,
          suspicionLow: cost(interactCfg('jail'), 'suspicion_low', d.jail.suspicion_low),
          suspicionMid: cost(interactCfg('jail'), 'suspicion_mid', d.jail.suspicion_mid),
          suspicionHigh: cost(interactCfg('jail'), 'suspicion_high', d.jail.suspicion_high),
          reformNeed: j.reformNeed,
          jailMin: j.jailMin, highThreshold: j.highThreshold,
          daoxinCost: j.daoxinCost, xueshaCost: j.xueshaCost
        };
      })(),
      expel: {
        daoxinCost: cost(cfg.expel || {}, 'daoxin_cost', d.expel.daoxin_cost),
        revengeChance: cost(cfg.expel || {}, 'revenge_chance', d.expel.revenge_chance),
        revengeDelay: cost(cfg.expel || {}, 'revenge_delay_days', d.expel.revenge_delay_days)
      },
      referCooldown: cost(CFG().referral || {}, 'cooldown_days', d.refer_cooldown_days),
      feed: Object.keys(d.feed_progress).reduce((acc, q) => {
        acc[q] = cost(growth.feed_progress || {}, q, d.feed_progress[q]);
        return acc;
      }, {})
    };
  }

  function active() { return (S().disciples || []).filter(d => d.status === 'active'); }
  /* 能被弟子事件找上的人：在册且不在狱。狱中人关在另一间禁闭室里，
     「私自下山」「私习血咒」「疑心已决欲去」都不该落在他身上——
     尤其新加的罪孽事件按 sin_min 取最重者，狱中人几乎恒为首选。 */
  function selectable() { return active().filter(d => !isJailed(d)); }
  function byId(id) { return active().find(d => d.id === id) || null; }
  function traitDef(key) { return (DATA().traits || []).find(t => t.key === key) || null; }
  function skillDef(id) { return (DATA().skills || []).find(sk => sk.id === id) || null; }
  function skillAvailableInPath(id) {
    const def = skillDef(id);
    return !!def && (!def.path || def.path === S().path);
  }

  function effectiveRealmIndex() {
    const s = S();
    if (s.path === 'xie' && g.LS.path && g.LS.path.moIndex) return g.LS.path.moIndex();
    return Math.max(0, Number(s.realm && s.realm.index) || 0);
  }

  function effectiveRealm() {
    const list = S().path === 'xie' ? (BAL().mo_realms || []) : (BAL().realms || []);
    return list[effectiveRealmIndex()] || null;
  }

  function roleDefs() {
    const path = S().path === 'xie' ? 'xie' : 'zheng';
    return (CFG().roles || []).filter(def => !def.path || def.path === path);
  }

  function roleDef(id) {
    return (CFG().roles || []).find(def => def.id === id) || null;
  }

  function roleEffect(key) {
    let value = 0;
    const path = S().path === 'xie' ? 'xie' : 'zheng';
    const seen = new Set();
    for (const disciple of active()) {
      const def = roleDef(disciple.role);
      if (!def || seen.has(def.id) || (def.path && def.path !== path)) continue;
      seen.add(def.id);
      value += Number((def.effects || {})[key] || 0);
    }
    return value;
  }

  function roleMultiplier(key) { return 1 + roleEffect(key); }

  function roleReadyLeft(disciple) {
    if (!disciple) return 0;
    return Math.max(0, Math.ceil((disciple.role_ready_day || 0) - (S().game_days || 0)));
  }

  function assignRole(id, roleId) {
    const disciple = byId(id);
    if (!disciple) return { ok: false, msg: '弟子不在门中。' };
    if (roleId && isJailed(disciple)) return { ok: false, msg: '禁闭中的弟子不可任职。' };
    if (roleId) {
      const def = roleDef(roleId);
      if (!def || (def.path && def.path !== (S().path === 'xie' ? 'xie' : 'zheng'))) return { ok: false, msg: '此岗位不属于当前道路。' };
      if ((def.requires_stage || 1) > (disciple.stage || 0)) return { ok: false, msg: '亲传弟子方可任职。' };
      const holder = active().find(item => item.id !== disciple.id && item.role === roleId);
      if (holder) return { ok: false, msg: holder.name + '已在此岗位。' };
    }
    disciple.role = roleId || null;
    disciple.role_ready_day = 0;
    if (disciple.role) disciple.battle_selected = false;
    syncLegacy();
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { ok: true, msg: roleId ? disciple.name + '已任' + roleDef(roleId).name + '。' : disciple.name + '已卸下岗位。' };
  }

  function runRole(id) {
    const disciple = byId(id), def = roleDef(disciple && disciple.role);
    if (!disciple || !def) return { ok: false, msg: '尚未安排岗位。' };
    const left = roleReadyLeft(disciple);
    if (left > 0) return { ok: false, msg: '岗位尚需休整 ' + left + ' 日。' };
    const s = S(), eco = g.LS.economy;
    const lines = [];
    if (def.duty === 'growth') {
      const amount = Number(def.duty_amount || 0);
      disciple.progress = Math.min(100, (disciple.progress || 0) + amount);
      const revealed = revealOneTrait(disciple, false);
      lines.push('修行进度 +' + amount + '%' + (revealed ? '，照见一处性情' : ''));
    } else if (def.duty === 'pill' && eco && eco.grantPill) {
      const count = eco.grantPill('lingli', '灵', Number(def.duty_amount || 1));
      lines.push(count ? '得灵品灵力丹 ' + count + ' 颗' : '丹房库存已满');
    } else if (def.duty === 'patrol') {
      const seconds = Number(def.duty_amount || 180);
      const qi = Math.max(10, eco && eco.computePerSecond ? eco.computePerSecond('lingqi') * seconds : 10);
      const xp = Math.max(1, eco && eco.computePerSecond ? eco.computePerSecond('xiufu') * seconds : 1);
      s.resources.lingqi = (s.resources.lingqi || 0) + qi;
      s.resources.xiufu = (s.resources.xiufu || 0) + xp;
      if (s.path === 'xie' && g.LS.path && g.LS.path.addXuesha) g.LS.path.addXuesha(Math.max(5, g.LS.path.xueshaRate() * seconds * 0.5));
      lines.push('灵气 +' + g.LS.util.fmt(qi) + '，修为 +' + g.LS.util.fmt(xp));
    } else if (def.duty === 'store') {
      const seconds = Number(def.duty_amount || 240);
      const stone = Math.max(20, eco && eco.computePerSecond ? eco.computePerSecond('lingshi') * seconds : 20);
      s.resources.lingshi = (s.resources.lingshi || 0) + stone;
      if (s.path === 'xie' && g.LS.path && g.LS.path.addXuesha) g.LS.path.addXuesha(Math.max(5, g.LS.path.xueshaRate() * seconds * 0.5));
      lines.push((s.path === 'xie' ? '魔晶' : '灵石') + ' +' + g.LS.util.fmt(stone));
    }
    disciple.role_ready_day = (s.game_days || 0) + (Number(def.cooldown_days || 30));
    disciple.events_log.push({ time: Date.now(), text: '岗位值守：' + def.name });
    syncLegacy();
    if (eco && eco.clampAll) eco.clampAll();
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { ok: true, msg: disciple.name + '完成' + def.name + '值守：' + lines.join('，') + '。' };
  }

  function makeSuccessor(source, transfer, generation) {
    if (!source) return null;
    const candidate = makeCandidate({ source: '代际传功', path: 'zheng', root_luck: transfer && transfer.heirloom && transfer.heirloom.root_luck || 0 });
    candidate.name = source.name;
    candidate.root = Object.assign({}, source.root || { key: '真', element: '土' });
    candidate.stage = 0;
    candidate.progress = 0;
    candidate.realm = 0;
    candidate.agent = false;
    candidate.role = null;
    candidate.role_ready_day = 0;
    candidate.battle_selected = true;
    candidate.inherited_from = source.id || null;
    candidate.inherited_generation = Number(generation || 0);
    candidate.source = '代际传功';
    /* 怀疑的继承要分清两种来路：日常 −20 是「上一代的经验」；
       冤狱关押的 +30 是「上一代掌门对不住他」，不该由他来背。
       罪孽与在狱状态本就已经清零（走 makeCandidate），怀疑此前漏了，
       结果是冤狱 → 传位 → 新掌门开局就压在背刺线之上。 */
    candidate.suspicion = isJailed(source)
      ? 0
      : Math.max(0, (source.suspicion || 0) - 20);
    const trait = (source.traits || []).find(item => item.key === (transfer && transfer.trait));
    if (trait) {
      candidate.traits = candidate.traits.filter(item => item.key !== trait.key);
      candidate.traits.unshift({ key: trait.key, revealed: true });
    }
    const skill = (source.skills || []).find(item => item.id === (transfer && transfer.skill) && (!skillDef(item.id) || !skillDef(item.id).path));
    if (skill) {
      candidate.skills = candidate.skills.filter(item => item.id !== skill.id);
      candidate.skills.unshift({ id: skill.id, revealed: true, used_in_battle: false });
    }
    revealToStage(candidate, 0);
    if (trait) {
      const inheritedTrait = candidate.traits.find(item => item.key === trait.key);
      if (inheritedTrait) inheritedTrait.revealed = true;
    }
    if (skill) {
      const inheritedSkill = candidate.skills.find(item => item.id === skill.id);
      if (inheritedSkill) inheritedSkill.revealed = true;
    }
    candidate.battle_skill_id = skill ? skill.id : ((candidate.skills.find(item => item.revealed) || {}).id || null);
    return candidate;
  }


  /* ── 传位：升代理掌门（2026-09-26）──────────────────────────────────────
     「agent = true」全工程只此一处。收在这里是因为「代理掌门」与「禁闭中」
     同时成立会锁死：关押/处死/传功/任职全被 disciple.agent 挡下，而 tick 又
     停着他的修行；玩家只剩逐出一条路，可逐出代理掌门会因 quest.js 的
     hooked 一次性守卫永久断掉本世传位。宁可当场把他放出来，也不能锁。
     两道保险：入口拒绝在狱者；若调用方绕过入口直接置位，这里再兜一次。 */
  function promoteAgent(id) {
    const disciple = byId(id);
    if (!disciple) return { ok: false, msg: '弟子不在门中。' };
    if (disciple.agent) return { ok: false, msg: disciple.name + '已是代理掌门。' };
    if (isJailed(disciple)) return { ok: false, msg: disciple.name + '尚在禁闭之中，不可受传掌门之位。' };
    disciple.agent = true;
    // 兜底：万一调用方绕过上面的入口检查把在狱者提了上来，先开释再算数。
    // 保留「刑满未改 +10」的代价，只是不让他带着未服的刑去当掌门。
    if (isJailed(disciple)) {
      releaseDisciple(disciple, '传位在即');
      disciple.agent = true;
    }
    syncLegacy();
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { ok: true, msg: disciple.name + '已升代理掌门。' };
  }

  function recent(listKey, limit) {
    const s = S();
    if (!Array.isArray(s[listKey])) s[listKey] = [];
    if (s[listKey].length > limit) s[listKey] = s[listKey].slice(-limit);
    return s[listKey];
  }

  function remember(listKey, value, limit) {
    const list = recent(listKey, limit);
    const i = list.indexOf(value);
    if (i !== -1) list.splice(i, 1);
    list.push(value);
    while (list.length > limit) list.shift();
  }

  function weightedTrait(excluded) {
    const pool = (DATA().traits || []).filter(t => excluded.indexOf(t.key) === -1);
    return g.LS.util.weightedPick(pool, t => S().path === 'xie' && t.polarity < 0 ? (CFG().negative_weight_xie || 2) : 1);
  }

  function makeCandidate(profile) {
    profile = typeof profile === 'string' ? { source: profile } : (profile || {});
    const candidatePath = profile.path || S().path;
    const traits = [], count = g.LS.util.randInt(2, 4);
    while (traits.length < count) {
      const excluded = traits.map(t => t.key);
      const recentTraits = recent('disciple_recent_traits', 12);
      const poolAll = (DATA().traits || []).filter(def => excluded.indexOf(def.key) === -1);
      // 第一条性格作为主要性格，短期内避免重复；其他词条仍保持完全随机。
      const freshPool = poolAll.filter(def => recentTraits.indexOf(def.key) === -1);
      const pool = traits.length === 0 && freshPool.length ? freshPool : poolAll;
      const preferred = profile.traits || [];
      const def = g.LS.util.weightedPick(pool, item => {
        const base = preferred.indexOf(item.key) !== -1 ? 2.2 : 1;
        return candidatePath === 'xie' && item.polarity < 0 ? base * (CFG().negative_weight_xie || 2) : base;
      });
      if (!def) break;
      traits.push({ key: def.key, revealed: false });
      if (traits.length === 1) remember('disciple_recent_traits', def.key, 12);
    }
    const skillPool = (DATA().skills || []).filter(sk => candidatePath === 'xie' ? sk.path === 'xie' : !sk.path);
    const skills = [], skillMin = Math.max(1, profile.skill_min || 1);
    const skillCount = g.LS.util.randInt(skillMin, Math.min(3, skillPool.length));
    while (skills.length < skillCount) {
      const def = g.LS.util.weightedPick(skillPool.filter(item => !skills.some(skill => skill.id === item.id)), item => {
        const matched = (item.affinity || []).some(key => traits.some(trait => trait.key === key));
        const preferred = (profile.skills || []).indexOf(item.id) !== -1;
        return (matched ? 4 : 1) * (preferred ? 1.5 : 1);
      });
      if (def && !skills.some(sk => sk.id === def.id)) skills.push({ id: def.id, revealed: false, used_in_battle: false });
    }
    const rootRank = { '伪': 0, '真': 1, '异': 2, '天': 3 };
    let root = g.LS.state.rollSpiritRoot(profile.root_luck);
    for (let i = 1; i < (profile.root_rolls || 1); i++) {
      const rolled = g.LS.state.rollSpiritRoot(profile.root_luck);
      if ((rootRank[rolled.key] || 0) > (rootRank[root.key] || 0)) root = rolled;
    }
    if (profile.reveal_trait && traits[0]) traits[0].revealed = true;
    const revealSkills = Math.min(skills.length, profile.reveal_skills || 0);
    for (let i = 0; i < revealSkills; i++) skills[i].revealed = true;
    const hintTrait = traitDef(traits[0] && traits[0].key);
    const names = DATA().names || [];
    const recentNames = recent('disciple_recent_names', 8);
    const availableNames = names.filter(name => recentNames.indexOf(name) === -1);
    const namePool = availableNames.length ? availableNames : names;
    const name = namePool.length ? namePool[g.LS.util.randInt(0, namePool.length - 1)] : '无名弟子';
    if (namePool.length) remember('disciple_recent_names', name, 8);
    return {
      id: g.LS.util.uid(),
      name,
      root, stage: 0, progress: profile.progress || 0, traits, skills,
      suspicion: 0, mood: 'normal', events_log: [], betray_warned: false, sin: 0,
      jailed_until_day: 0, jail_count: 0, reform: 0, reformed: false,
      status: 'active', fed: 0, agent: false, realm: 0,
      role: null, role_ready_day: 0, inherited_from: null, inherited_generation: 0,
       battle_selected: false, battle_skill_id: null, source: profile.source || '山门来投',
       demonic_initiated: false, dao_initiated: false, transmit_path: null, transmit_skill_id: null,
       executed_at: null, execution_path: null, execution_gain: 0, disposition: null, transmit_legacy_inferred: false,
       hidden_hint: hintTrait ? hintTrait.hidden_hint : '沉默地候在山门外。'
    };
  }

  function recruit(candidates) {
    const s = S(), max = CFG().max_slots || 5;
    s.disciples = s.disciples || [];
    const room = Math.max(0, max - active().length);
    const picked = (candidates || []).slice(0, room);
    for (const candidate of picked) {
      delete candidate.hidden_hint;
      if (typeof candidate.battle_selected !== 'boolean') candidate.battle_selected = false;
      if (candidate.battle_skill_id === undefined) candidate.battle_skill_id = null;
      s.disciples.push(candidate);
      revealToStage(candidate, candidate.stage || 0);
    }
    syncLegacy();
    s.disciple_recruit_at = Date.now() + (((CFG().recruit || {}).interval_s || 900) * 1000);
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return picked.length;
  }

  function syncLegacy() {
    const first = active()[0];
    S().disciple = first ? {
      recruited: true, name: first.name, root: first.root,
      progress: first.progress || 0, realm: first.realm || 0,
      agent: !!first.agent, fed: first.fed || 0, role: first.role || null,
      inherited_from: first.inherited_from || null, id: first.id
    } : null;
  }

  function normalizeBattleParty() {
    const list = active().filter(disciple => !disciple.role && !isJailed(disciple));
    const max = ((CFG().battle_slots || {}).max || 3);
    if (list.length && !list.some(d => typeof d.battle_selected === 'boolean')) {
      list.forEach((d, index) => { d.battle_selected = index < max; });
    }
    let used = 0;
    for (const disciple of list) {
      if (disciple.battle_selected && used++ >= max) disciple.battle_selected = false;
       const allowedSkillIds = ((disciple.skills || []).filter(skill => {
        if (!skill.revealed) return false;
        const def = skillDef(skill.id);
        return !def || !def.path || def.path === S().path;
      })).map(skill => skill.id);
      if (allowedSkillIds.indexOf(disciple.battle_skill_id) === -1) disciple.battle_skill_id = allowedSkillIds.length ? allowedSkillIds[0] : null;
    }
    return list.filter(d => d.battle_selected).slice(0, max);
  }

  function battleParty() { return normalizeBattleParty(); }

  function configureBattle(id, selected, skillId) {
    const disciple = byId(id);
    if (!disciple) return { ok: false, msg: '弟子不在门中。' };
    if (disciple.role && selected !== false) return { ok: false, msg: '任职弟子暂不能出战。' };
    if (selected && isJailed(disciple)) return { ok: false, msg: '禁闭中的弟子不可出战。' };
    if (skillId != null) {
       const skill = (disciple.skills || []).find(item => item.id === skillId && item.revealed);
       if (!skill) return { ok: false, msg: '这门术法尚未领悟。' };
       const def = skillDef(skill.id);
       if (def && def.path && def.path !== S().path) return { ok: false, msg: '魔道术法不可在正道施展。' };
      disciple.battle_skill_id = skillId;
    }
    if (selected != null) {
      const others = active().filter(d => d.id !== id && !d.role && d.battle_selected).length;
      if (selected && others >= (((CFG().battle_slots || {}).max) || 3)) return { ok: false, msg: '出战弟子最多三人。' };
      disciple.battle_selected = !!selected;
    }
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { ok: true, msg: disciple.battle_selected ? disciple.name + '已列入出战阵容。' : disciple.name + '已退出出战阵容。' };
  }

  function profileForSource(source, exams) {
    if (source === 'village') return { source: '村镇寻访', traits: ['zhonghou', 'shanliang', 'qinmian'], reveal_trait: true };
    if (source === 'market') return { source: '坊市访贤', traits: ['conghui', 'tanlan'], skill_min: 2, reveal_trait: true };
    if (source === 'secret') return { source: '秘境相逢', traits: ['yinren', 'aoman'], root_rolls: 3, skill_min: 2, reveal_skills: 1 };
    if (source === 'event_orphan') return { source: '奇遇收徒', traits: ['shanliang', 'zhonghou'], reveal_trait: true };
    if (source === 'event_rogue') return { source: '点化散修', traits: ['conghui', 'yinren'], root_rolls: 2, skill_min: 2, reveal_skills: 1 };
    if (source === 'event_dark') return { source: '收服邪修', traits: ['shisha', 'yinhen'], skill_min: 2, reveal_trait: true, reveal_skills: 1 };
    const picked = exams || [];
    const profile = { source: '宗门试炼', traits: [], reveal_trait: false, root_rolls: 1, skill_min: 1, progress: 0 };
    if (picked.indexOf('heart') !== -1) { profile.traits.push('zhonghou', 'shanliang'); profile.reveal_trait = true; }
    if (picked.indexOf('root') !== -1) profile.root_rolls = 4;
    if (picked.indexOf('battle') !== -1) { profile.skill_min = 3; profile.reveal_skills = 1; }
    if (picked.indexOf('endure') !== -1) { profile.traits.push('qinmian', 'yinren'); profile.progress = 12; }
    return profile;
  }

  function seekCandidates(location) {
    const s = S(), max = CFG().max_slots || 20;
    if (active().length >= max) return { ok: false, msg: '门下已满二十人。' };
    s.disciple_seek_ready_day = s.disciple_seek_ready_day || {};
    const ready = s.disciple_seek_ready_day[location] || 0;
    if ((s.game_days || 0) < ready) return { ok: false, msg: '此地人缘未复，还需 ' + Math.ceil(ready - (s.game_days || 0)) + ' 日。' };
    s.game_days = (s.game_days || 0) + 30;
    s.disciple_seek_ready_day[location] = s.game_days + 90;
    const candidates = [];
    for (let i = 0; i < 3; i++) candidates.push(makeCandidate(profileForSource(location)));
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { ok: true, candidates, days: 30 };
  }

  function referralCandidate(id) {
    const disciple = byId(id), day = S().game_days || 0;
    if (!disciple || disciple.stage < 2) return { ok: false, msg: '亲传弟子方可举荐同道。' };
    // 守卫必须在推 referral_ready_day 之前：刑期不可举荐，否则这一次白烧 180 天冷却
    if (isJailed(disciple)) return { ok: false, msg: disciple.name + '禁闭中，不可举荐同道。' };
    if (day < (disciple.referral_ready_day || 0)) return { ok: false, msg: '还需 ' + Math.ceil(disciple.referral_ready_day - day) + ' 日才有新的举荐。' };
    disciple.referral_ready_day = day + cost(CFG().referral || {}, 'cooldown_days', COST_DEFAULT.refer_cooldown_days);
    const traits = (disciple.traits || []).filter(t => t.revealed).map(t => t.key);
    const inheritedSkills = (disciple.skills || []).filter(skill => skill.revealed).map(skill => skill.id);
    const candidate = makeCandidate({ source: disciple.name + '举荐', traits, skills: inheritedSkills, skill_min: 2, reveal_trait: true });
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { ok: true, candidates: [candidate], referrer: disciple.name };
  }

  function trialCandidates(exams) {
    const picked = Array.from(new Set(exams || []));
    if (picked.length !== 2) return { ok: false, msg: '须选定两项考核。' };
    if (active().length >= (CFG().max_slots || 20)) return { ok: false, msg: '门下已满二十人。' };
    const cost_ = trialCost();
    if ((S().resources.lingshi || 0) < cost_) return { ok: false, msg: '举办试炼需' + interactionResourceName() + ' ' + cost_ + '。' };
    S().resources.lingshi -= cost_;
    const profile = profileForSource('trial', picked), candidates = [];
    for (let i = 0; i < 5; i++) candidates.push(makeCandidate(profile));
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { ok: true, candidates, cost: cost_ };
  }

  function recruitFromEvent(source) {
    if (active().length >= (CFG().max_slots || 20)) return { ok: false, msg: '门下已满二十人。' };
    const candidate = makeCandidate(profileForSource(source));
    recruit([candidate]);
    return { ok: true, disciple: candidate, msg: candidate.name + '已拜入山门。' };
  }

  function scheduleRecruit(now) {
    const s = S(), rec = CFG().recruit || {};
    if (active().length >= (CFG().max_slots || 5)) return false;
    if (!s.disciple_recruit_at) {
      s.disciple_recruit_at = now + (rec.first_delay_s || 600) * 1000;
      return false;
    }
    if (now < s.disciple_recruit_at) return false;
    const candidates = [];
    for (let i = 0; i < (rec.candidates || 3); i++) candidates.push(makeCandidate());
    s.disciple_recruit_at = now + (rec.interval_s || 900) * 1000;
    if (g.LS.ui && g.LS.ui.showDiscipleRecruit) g.LS.ui.showDiscipleRecruit(candidates);
    return true;
  }

  function revealOneTrait(disciple, allowDelay) {
    const hidden = (disciple.traits || []).filter(t => !t.revealed && !(t.reveal_after_stage > disciple.stage));
    if (!hidden.length) return null;
    const positive = hidden.filter(t => (traitDef(t.key) || {}).polarity > 0);
    const pick = positive.length ? positive[g.LS.util.randInt(0, positive.length - 1)] : hidden[0];
    const def = traitDef(pick.key);
    if (allowDelay && def && def.polarity < 0 && disciple.stage < 3 && Math.random() < (((CFG().growth || {}).negative_reveal_delay_chance) || 0.30)) {
      pick.reveal_after_stage = disciple.stage + 1;
      return null;
    }
    pick.revealed = true;
    disciple.events_log.push({ time: Date.now(), text: '显露性情：' + (def ? def.name : pick.key) });
    if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('【' + disciple.name + '】性情显露：' + (def ? def.name : pick.key));
    return pick;
  }

  function revealOneSkill(disciple) {
    const skill = (disciple.skills || []).find(sk => !sk.revealed && skillAvailableInPath(sk.id));
    if (!skill) return null;
    skill.revealed = true;
    const def = skillDef(skill.id);
    disciple.events_log.push({ time: Date.now(), text: '悟得术法：' + (def ? def.name : skill.id) });
    if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('【' + disciple.name + '】悟得术法：' + (def ? def.name : skill.id));
    return skill;
  }

  function revealToStage(disciple, stage) {
    const stageCfg = (CFG().stages || [])[stage];
    if (!stageCfg) return;
    const beforeTraits = (disciple.traits || []).filter(t => t.revealed).length;
     const beforeSkills = (disciple.skills || []).filter(sk => sk.revealed && skillAvailableInPath(sk.id)).length;
    for (let i = beforeTraits; i < stageCfg.reveal_traits; i++) revealOneTrait(disciple, true);
    for (let i = beforeSkills; i < stageCfg.reveal_skills; i++) revealOneSkill(disciple);
  }

  /* 罪孽的日久发酵 + 性情日积（2026-09-26）。
     换算必须走 game_time.day_per_second，不能拿「一天=86400 秒」去套：
     本作用的是现实一秒山上一天（day_per_second=1），按 86400 换算会把
     任何日速率放大八万四千倍，罪孽一分钟就能顶到深重线。
     性情侧只按 sin_rate 累加，显露与否都算——与 betrayScore 同一套口径：
     未显露的词条同样在暗中推高罪孽，面板据此给「未显露 N 条」提示，
     玩家照提示去问心，而不是看着一个看不见的数字在涨。 */
  function tickSin(disciple, dt) {
    const s = sinSpec();
    const days = Math.max(0, (dt || 0) * (((BAL().game_time || {}).day_per_second) || 1));
    if (!days) return;
    let amount = s.perDay * days;
    for (const t of disciple.traits || []) {
      amount += ((traitDef(t.key) || {}).sin_rate || 0) * days;
    }
    if (!amount) return;
    const before = sinOf(disciple);
    /* 罪孽是整数语义（+4/+6/+8/+20 全是整数），所以这里必须取整写入。
       写浮点会一路漏到玩家眼前：卡片标题栏会显示「罪孽 0.0022500000000000003」，
       而同一张卡的罪孽条取整成「罪孽 0」；更糟的是 59.6 时条里写「罪孽 60」
       配「在可关押的一档」，脚注却写「罪孽 59.6，尚浅，阈值 60」——
       显示取整、判定不取整，两边各自为政。 */
    const after = Math.max(0, Math.min(s.max, before + amount));
    const rounded = Math.round(after);
    if (rounded === before) return;
    disciple.sin = rounded;
    // 只在跨过 10 的整数关时记一笔，日志不会被挂机刷屏
    if (Math.floor(rounded / 10) > Math.floor(before / 10)) {
      disciple.events_log.push({ time: Date.now(), text: '罪孽渐深 +' + Math.round(rounded - before) + '，今 ' + rounded });
    }
  }

  /* 刑期结算：只处理「在服刑且刑期已尽」的人，幂等。
     刻意与 tick(dt) 分开，且由 tick.js 在 game_days 自增之后统一调（在线离线
     都调），因为：
       · 挂在 online 的 tick 里 → game_days 离线照涨而刑期不落账，离线归来会留下
         一段「刑期走完了、人还标着禁闭」的窗口：那一帧面板没有禁闭徽标、
         blockReason('jail') 返回空（能被再押一次，把待执行的罪孽回升赖掉）。
       · 挂在 game_days 自增之前 → 读的是上一帧的日期，所有刑期统一晚一帧。
     罪孽发酵仍留在 tick 里、只在线累积（离线不加罪，是有意的仁慈）。 */
  function settleSentences() {
    const s = S();
    const today = s.game_days || 0;
    let released = 0;
    for (const disciple of active()) {
      const until = disciple.jailed_until_day || 0;
      if (until > 0 && until <= today) { releaseDisciple(disciple, '刑满'); released += 1; }
    }
    for (const d of s.disciples || []) {
      if (d.status === 'active') continue;
      if (d.jailed_until_day) { d.jailed_until_day = 0; d.reform = 0; }
    }
    if (released) {
      syncLegacy();
      if (g.LS.save && g.LS.save.save) g.LS.save.save();
    }
    return released;
  }

  function tick(dt) {
    const s = S(), growth = CFG().growth || {}, realmIndex = effectiveRealmIndex();
    const roleGrowth = roleEffect('growth_mult');
    for (const disciple of active()) {
      tickSin(disciple, dt);
      /* 禁闭中停修：出狱时进度还是入狱时的，不会白吃挂机红利。
         罪孽发酵不在此冻结——关押冻的是修行，不是因果。 */
      if (isJailed(disciple)) continue;
      const rate = (growth.base_rate || 0.02) * (realmIndex + 1) * (disciple.agent ? (growth.agent_mult || 2) : 1) * (1 + roleGrowth);
      disciple.progress = Math.min(100, (disciple.progress || 0) + rate * dt);
      disciple.realm = Math.min(realmIndex, Math.floor(disciple.progress / 10));
      let target = Math.min(3, Math.floor(disciple.progress / 25));
      while (target > disciple.stage) {
        const next = disciple.stage + 1;
        const stageCfg = (CFG().stages || [])[next];
        if (stageCfg && realmIndex < stageCfg.realm_min) break;
        disciple.stage = next;
        revealToStage(disciple, next);
      }
    }
    syncLegacy();
    scheduleRecruit(Date.now());
  }

  function askHeart(id) {
    const disciple = byId(id), cfg = CFG().ask_heart || {}, d = COST_DEFAULT.ask_heart;
    if (!disciple) return { ok: false, msg: '弟子不在门中。' };
    const cost_ = cost(cfg, 'lingshi_cost', d.lingshi_cost), progressCost = cost(cfg, 'progress_cost', d.progress_cost);
    if ((S().resources.lingshi || 0) < cost_) return { ok: false, msg: interactionResourceName() + '不足。' };
    if ((disciple.progress || 0) < progressCost) return { ok: false, msg: '弟子修行进度不足。' };
    const hidden = (disciple.traits || []).find(t => !t.revealed);
    if (!hidden) return { ok: false, msg: '其性情已尽数明了。' };
    S().resources.lingshi -= cost_;
    disciple.progress -= progressCost;
    hidden.revealed = true;
    const def = traitDef(hidden.key);
    // 问心照见本性，兼带消解罪孽：给「问心」除揭示词条外第二个用处，
    // 否则罪孽深重的人除了处死没有别的化解手段
    const calm = sinSpec().calmByHeart;
    if (calm > 0) addSin(disciple.id, -calm, '问心');
    const tail = calm > 0 ? '，罪孽 −' + calm : '';
    // 刑期内问心算一次改造：看清他也是改造的一环，自新不是只能靠安抚
    const jailed = isJailed(disciple);
    if (jailed) disciple.reform = (disciple.reform || 0) + 1;
    disciple.events_log.push({
      time: Date.now(),
      text: '问心照见：' + (def ? def.name : hidden.key) + tail + (jailed ? '（改造 ' + disciple.reform + '）' : '')
    });
    return { ok: true, msg: '问心照见「' + (def ? def.name : hidden.key) + '」' + tail + (jailed ? '，改造 +1。' : '') + '。' };
  }

  function interactionResourceName() { return S().path === 'xie' ? '魔晶' : '灵石'; }
  function addSuspicionToOthers(exceptId, amount, cause) {
    active().filter(disciple => disciple.id !== exceptId).forEach(disciple => addSuspicion(disciple.id, amount, cause));
  }
  function examDisciple(id) {
    const disciple = byId(id), cfg = interactCfg('exam'), d = COST_DEFAULT.exam;
    if (!disciple) return { ok: false, msg: '弟子不在门中。' };
    if (isJailed(disciple)) return { ok: false, msg: disciple.name + '禁闭中停修，不可试艺。' };
    if ((disciple.stage || 0) < 1) return { ok: false, msg: '弟子尚未受箓，无法试艺。' };
    const fee = cost(cfg, 'lingshi_cost', d.lingshi_cost), progressCost = cost(cfg, 'progress_cost', d.progress_cost);
    if ((S().resources.lingshi || 0) < fee) return { ok: false, msg: interactionResourceName() + '不足。' };
    if ((disciple.progress || 0) < progressCost) return { ok: false, msg: '弟子修行进度不足。' };
    const hidden = (disciple.skills || []).find(skill => !skill.revealed && skillAvailableInPath(skill.id));
    if (!hidden && (disciple.progress || 0) >= 100) return { ok: false, msg: '弟子已无可揭示的术法。' };
    S().resources.lingshi -= fee;
    disciple.progress -= progressCost;
    const skill = hidden ? revealOneSkill(disciple) : null;
    if (!skill) disciple.progress = Math.min(100, (disciple.progress || 0) + cost(cfg, 'progress_reward', d.progress_reward));
    syncLegacy();
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { ok: true, msg: skill ? '试艺完成，弟子悟得「' + ((skillDef(skill.id) || {}).name || skill.id) + '」。' : '试艺完成，弟子修行进度提升。' };
  }
  function appeaseDisciple(id) {
    const disciple = byId(id), cfg = interactCfg('appease'), d = COST_DEFAULT.appease;
    if (!disciple) return { ok: false, msg: '弟子不在门中。' };
    const fee = cost(cfg, 'lingshi_cost', d.lingshi_cost);
    /* 刑中探视不因「心绪已定」被挡：重囚档押完怀疑为 0，加上性情若已尽数
       明示，安抚与问心会双双被各自的门槛挡死，reform 恒为 0，改造就成了
       永远走不到的死路。刑中探视本身有意义，单独放行。 */
    if (!isJailed(disciple) && (disciple.suspicion || 0) <= 0 && disciple.mood === 'normal') return { ok: false, msg: '弟子心绪已定，无需安抚。' };
    if ((S().resources.lingshi || 0) < fee) return { ok: false, msg: interactionResourceName() + '不足。' };
    S().resources.lingshi -= fee;
    addSuspicion(disciple.id, -cost(cfg, 'suspicion', d.suspicion), '掌门安抚');
    // 刑期内安抚算一次改造（自新的主要途径之一）
    const jailed = isJailed(disciple);
    if (jailed) disciple.reform = (disciple.reform || 0) + 1;
    syncLegacy();
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { ok: true, msg: disciple.name + '的情绪渐渐平复。' + (jailed ? '改造 +1。' : '') };
  }
  function interrogateDisciple(id) {
    const disciple = byId(id), cfg = interactCfg('interrogate'), d = COST_DEFAULT.interrogate;
    if (!disciple) return { ok: false, msg: '弟子不在门中。' };
    const fee = cost(cfg, 'lingshi_cost', d.lingshi_cost);
    if ((S().resources.lingshi || 0) < fee) return { ok: false, msg: interactionResourceName() + '不足。' };
    const hidden = (disciple.traits || []).find(trait => !trait.revealed);
    if (!hidden) return { ok: false, msg: '其性情已尽数明了。' };
    S().resources.lingshi -= fee;
    const revealed = revealOneTrait(disciple, false);
    addSuspicion(disciple.id, cost(cfg, 'suspicion', d.suspicion), '掌门质问');
    syncLegacy();
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { ok: true, msg: revealed ? '质问照见「' + ((traitDef(revealed.key) || {}).name || revealed.key) + '」，弟子心疑更深。' : '质问未能照见新的性情。' };
  }
  function executeDisciple(id) {
    const disciple = byId(id);
    if (!disciple) return { ok: false, msg: '弟子不在门中。' };
    if (disciple.agent) return { ok: false, msg: '代理掌门不可处死。' };
    if (g.LS.battle && g.LS.battle.active) return { ok: false, msg: '斗法进行中，不可处死弟子。' };
    // 收益/代价按 {正,魔} × {有罪,无罪} 四格走，全部读 executeSpec（含罪孽档位）
    const spec = executeSpec(disciple);
    const gain = spec.gain;
    if (gain > 0) S().resources.xiufu += gain;
    if (spec.daoxinCost !== 0) g.LS.state.changeDaoHeart(-spec.daoxinCost);
    if (spec.xuesha > 0 && g.LS.path && typeof g.LS.path.addXuesha === 'function') g.LS.path.addXuesha(spec.xuesha);
    disciple.status = 'executed';
    disciple.role = null;
    disciple.role_ready_day = 0;
    disciple.battle_selected = false;
    disciple.battle_skill_id = null;
    disciple.executed_at = Date.now();
    disciple.execution_path = spec.path;
    disciple.execution_gain = gain;
    disciple.execution_sin = spec.sin;
    disciple.execution_guilty = spec.guilty;
    disciple.disposition = { kind: 'execute', time: disciple.executed_at, path: spec.path, gain: gain, sin: spec.sin, guilty: spec.guilty, cause: '掌门处置' };
    const deed = spec.guilty
      ? (spec.path === 'xie' ? '罪孽深重，被掌门食其修为' : '罪孽深重，被掌门斩立决')
      : (spec.path === 'xie' ? '无罪之身，仍被掌门夺去修为' : '无罪之身，仍被掌门处死');
    disciple.events_log.push({ time: disciple.executed_at, text: deed + (gain ? '，夺得修为 ' + gain : '') + (spec.xuesha ? '，血煞 +' + spec.xuesha : '') });
    S().disciple_revenge = (S().disciple_revenge || []).filter(item => item.id !== disciple.id);
    // 同门反应也跟着翻面：有罪则同门称快（怀疑下降），无罪则同门寒心（怀疑加重）
    addSuspicionToOthers(disciple.id, spec.suspicionOther, spec.guilty ? '同门伏法称快' : '同门被处死');
    S().stats = S().stats || {};
    S().stats.disciples_executed = (S().stats.disciples_executed || 0) + 1;
    if (g.LS.events && g.LS.events.chronicle) g.LS.events.chronicle('disciple_execute', { name: disciple.name, gain: gain, path: spec.path, guilty: spec.guilty });
    syncLegacy();
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return {
      ok: true, path: spec.path, gain: gain, xuesha: spec.xuesha,
      daoxinCost: spec.daoxinCost, suspicionOther: spec.suspicionOther,
      guilty: spec.guilty, sin: spec.sin,
      msg: disciple.name + '已被处死。' + (gain ? '修为 +' + gain + '。' : '') +
        (spec.xuesha ? '血煞 +' + spec.xuesha + '。' : '') +
        (spec.daoxinCost < 0 ? '道心 +' + (-spec.daoxinCost) + '。' : spec.daoxinCost > 0 ? '道心 −' + spec.daoxinCost + '。' : '')
    };
  }

  function revealAfterBattle(id) {
    const disciple = byId(id);
    if (!disciple) return null;
    const hidden = (disciple.traits || []).find(t => !t.revealed);
    if (!hidden) return null;
    hidden.revealed = true;
    return hidden;
  }

  /* ── 关押（2026-09-26）──────────────────────────────────────────────────
     罪孽 30~60 那一段此前两头不靠：处死要亏，放着不管只会更高。关押补的就是
     这一格——押后罪孽消解，刑期内改造够了便是自新出狱，没改造够则罪孽回升，
     还得再押。刻意做成「有去有回」而不是一劳永逸：否则罪孽上行（A 事件 /
     B 性情 / C 掌门行为 / D 日久）会被这一招架空，罪孽系统等于白做。
     冤狱（罪孽低于冤狱线）也照样能押，但本人怀疑暴涨——量是刻意挑的：
     能把一个怀疑 30 的普通弟子直接顶过背刺线 55，冤狱因此可能反噬。 */
  function isJailed(disciple) {
    if (!disciple || !disciple.jailed_until_day) return false;
    return (disciple.jailed_until_day || 0) > (S().game_days || 0);
  }
  function jailDaysLeft(disciple) {
    if (!isJailed(disciple)) return 0;
    return Math.max(0, Math.ceil(disciple.jailed_until_day - (S().game_days || 0)));
  }
  /* 关押中的弟子不得出战/任职。战斗冷却、逐出、处死都仍可用，保留中途改判的余地。 */
  function detachFromDuty(disciple) {
    disciple.battle_selected = false;
    disciple.battle_skill_id = disciple.battle_skill_id || null;
    if (disciple.role) { disciple.role = null; disciple.role_ready_day = 0; }
  }
  function jailDisciple(id) {
    const disciple = byId(id);
    if (!disciple) return { ok: false, msg: '弟子不在门中。' };
    if (disciple.agent) return { ok: false, msg: '代理掌门不可关押。' };
    if (g.LS.battle && g.LS.battle.active) return { ok: false, msg: '斗法进行中，不可关押弟子。' };
    if (isJailed(disciple)) return { ok: false, msg: disciple.name + '尚在禁闭之中。' };
    const spec = jailSpec(disciple);
    if ((S().resources.lingshi || 0) < spec.cost) return { ok: false, msg: interactionResourceName() + '不足。' };
    S().resources.lingshi -= spec.cost;
    if (spec.daoxinCost) g.LS.state.changeDaoHeart(-spec.daoxinCost);
    if (spec.xueshaCost && g.LS.path && typeof g.LS.path.addXuesha === 'function') g.LS.path.addXuesha(-spec.xueshaCost);
    detachFromDuty(disciple);
    disciple.jailed_until_day = (S().game_days || 0) + spec.days;
    disciple.jail_count = (disciple.jail_count || 0) + 1;
    disciple.reform = 0;
    if (spec.calmSin > 0) addSin(disciple.id, -spec.calmSin, '关押');
    if (spec.suspicion) addSuspicion(disciple.id, spec.suspicion, spec.band === 'low' ? '无罪而囚' : '囚于后山');
    const bandText = spec.band === 'low' ? '罪孽未及冤狱线而囚，人心尽寒'
      : (spec.band === 'heavy' ? '罪证确凿，无话可说' : '有失体面，尚肯心服');
    disciple.events_log.push({
      time: Date.now(),
      text: '掌门关押：刑期 ' + spec.days + ' 日' + (spec.calmSin ? '，罪孽 −' + spec.calmSin : '')
        + (spec.suspicion ? '，怀疑 +' + spec.suspicion : '') + '（' + bandText + '）'
    });
    if (g.LS.events && g.LS.events.chronicle) g.LS.events.chronicle('disciple_jail', { name: disciple.name, term: spec.days });
    syncLegacy();
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return {
      ok: true, band: spec.band, sin: spec.sin, days: spec.days,
      suspicion: spec.suspicion, daoxinCost: spec.daoxinCost, xueshaCost: spec.xueshaCost,
      msg: disciple.name + '已被关押 ' + spec.days + ' 日' + (spec.calmSin ? '，罪孽 −' + spec.calmSin : '') + '。'
        + (spec.suspicion ? '怀疑 +' + spec.suspicion + '。' : '')
        + (spec.daoxinCost ? '道心 −' + spec.daoxinCost + '。' : '')
        + (spec.xueshaCost ? '血煞 −' + spec.xueshaCost + '。' : '')
    };
  }

  /* 刑满释放。改造够了便是自新（罪孽清零），否则罪孽回升、还得再押。
     改造只认「刑期内真的探视过」——此前还有一条「刑满时怀疑已低也算一次
     改造」的兜底，据实档（+8）与重囚档（+0）押完怀疑必然过线，兜底恒中，
     reform_need 被架空成 1，文案写「改造 2 次」而实际 1 次安抚就够。
     兜底已删，改造次数就是玩家真的花了多少次探视。 */
  function releaseDisciple(disciple, cause) {
    // 守卫同样不能写 isJailed()：到期当天它已经是 false，这里 return null
    // 就成了「到期但永不放人」。判据是「确实在服刑且刑期已尽」。
    if (!disciple || !(disciple.jailed_until_day > 0) || (disciple.jailed_until_day || 0) > (S().game_days || 0)) return null;
    const spec = jailSpec(disciple);
    disciple.jailed_until_day = 0;
    const reform = disciple.reform || 0;
    const reformed = reform >= spec.reformNeed;
    let text;
    if (reformed) {
      addSin(disciple.id, -sinSpec().max, '刑满自新');
      disciple.reformed = true;
      text = '刑满自新，罪孽尽消';
      if (g.LS.events && g.LS.events.chronicle) g.LS.events.chronicle('disciple_reform', { name: disciple.name });
    } else {
      if (spec.regainSin > 0) addSin(disciple.id, spec.regainSin, '刑满未改');
      text = '刑满开释，罪孽 +' + spec.regainSin + '（改造 ' + reform + '/' + spec.reformNeed + '，仍须再押）';
    }
    disciple.reform = 0;
    disciple.events_log.push({ time: Date.now(), text: (cause || '刑满') + '开释：' + text });
    if (g.LS.ui && g.LS.ui.toast) {
      g.LS.ui.toast(reformed
        ? '【自新】' + disciple.name + '刑满自新，罪孽尽消。'
        : disciple.name + '刑满开释，罪孽 +' + spec.regainSin + '。', reformed ? 4600 : 4000);
    }
    return { reformed: reformed, reform: reform, need: spec.reformNeed, sin: sinOf(disciple), msg: text };
  }

  /* 「首次只迟疑」的复位规则（5c）：心结解开——怀疑回落到生疑线以下——
     就当从未警告过，下次背刺仍有一次迟疑的机会。这让安抚（怀疑 -20）
     重新有意义，而不必把标记变成终身跟随弟子的死亡标记。 */
  function syncBetrayWarn(disciple) {
    if (!disciple) return;
    if (!betraySpec().warnOnlyFirst) return;
    if ((disciple.suspicion || 0) < betraySpec().moodDoubting) disciple.betray_warned = false;
  }

  function addSuspicion(id, amount, cause) {
    const disciple = id ? byId(id) : active()[0];
    if (!disciple) return 0;
    const b = betraySpec();
    disciple.suspicion = g.LS.util.clamp((disciple.suspicion || 0) + amount, 0, b.suspicionMax);
    if (disciple.suspicion >= b.moodResentful) disciple.mood = 'resentful';
    else if (disciple.suspicion >= b.moodDoubting) disciple.mood = 'doubting';
    else disciple.mood = 'normal';
    syncBetrayWarn(disciple);
    if (cause) disciple.events_log.push({ time: Date.now(), text: cause + '：怀疑 ' + (amount >= 0 ? '+' : '') + amount });
    return disciple.suspicion;
  }

  function driftTrait(disciple, fromKey, toKey, cause) {
    if (typeof disciple === 'string') disciple = byId(disciple);
    if (!disciple) return false;
    const trait = (disciple.traits || []).find(t => t.key === fromKey);
    if (!trait || (disciple.traits || []).some(t => t.key === toKey)) return false;
    trait.key = toKey;
    trait.revealed = true;
    disciple.events_log.push({ time: Date.now(), text: (cause || '因果漂移') + '：' + ((traitDef(fromKey) || {}).name || fromKey) + '→' + ((traitDef(toKey) || {}).name || toKey) });
    return true;
  }

  /* 追回欲走的弟子：清怀疑 + 清背叛标记。代价两路分——正道折心（道心），
     魔道强押（血煞）。资源不足时返回 false，让调用方照原样放他走，
     绝不「付不起也追回」。 */
  function retainSire(disciple, cause) {
    if (!disciple || disciple.status !== 'active') return false;
    const cfg = CFG().leave || {}, d = COST_DEFAULT.leave, isXie = routeOf() === 'xie';
    if (isXie) {
      const amount = cost(cfg, 'retain_xuesha', d.retain_xuesha);
      if (!g.LS.path || typeof g.LS.path.addXuesha !== 'function') return false;
      g.LS.path.addXuesha(amount);
      if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('血煞 +' + amount + '，把' + disciple.name + '押了回来。', 4200);
      disciple.events_log.push({ time: Date.now(), text: (cause || '疑心已决') + '：强押带回，血煞 +' + amount });
    } else {
      const amount = cost(cfg, 'retain_daoxin', d.retain_daoxin);
      g.LS.state.changeDaoHeart(-amount);
      if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('折心追回' + disciple.name + '，道心 −' + amount + '。', 4200);
      disciple.events_log.push({ time: Date.now(), text: (cause || '疑心已决') + '：折心追回，道心 −' + amount });
    }
    disciple.suspicion = 0;
    disciple.mood = 'normal';
    disciple.betray_warned = false;
    return true;
  }

  /* 只消疑心、不追回：弟子留下，但疑心未必全消。 */
  function calmSire(disciple, amount, cause) {
    if (!disciple || disciple.status !== 'active') return false;
    addSuspicion(disciple.id, -Math.abs(amount), cause);
    if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast(disciple.name + '的疑心消了几分。', 3600);
    return true;
  }

  /* 弟子要走时给玩家一次抉择，而不是当场消失：把 ds_li_men 入队，
     玩家可选「折心去追 / 只消疑心 / 由他离去」。
     事件系统不可用时兜底直接放他走——绝不能把弟子卡在过线状态，
     那样他会一直悬在离门线上、每场残血战斗都重试一次。 */
  function deferLeave(id, cause) {
    const disciple = byId(id);
    if (!disciple || disciple.status !== 'active') return false;
    // 狱中人不会「欲离门」——他人在禁闭里，离门线是出狱之后的事。
    if (isJailed(disciple)) return false;
    const evs = g.LS.events;
    const ev = evs && evs.eventById ? evs.eventById('ds_li_men') : null;
    if (ev) {
      /* 把「是谁要走」绑死，抉择不会落到同门头上。
         eventById 内部已经跑过 bindDiscipleTarget，按 requires 写了
         target_disciple_id（= 同门里最可疑的那个）。两个字段都带着时，
         chooseOption 曾优先取后者，于是背刺者没走、无辜者被赶走。
         现在 leave_target_id 优先（events.js:940），这里再把矛盾的
         target_disciple_id 清掉，让入队的事件只带一个落点。 */
      ev.leave_target_id = disciple.id;
      ev.target_disciple_id = disciple.id;
    }
    if (ev && evs && evs.enqueueCritical && evs.enqueueCritical(ev, true)) {
      disciple.events_log.push({ time: Date.now(), text: (cause || '疑心已决') + '：' + disciple.name + '欲离门，尚可抉择' });
      if (g.LS.save && g.LS.save.save) g.LS.save.save();
      return true;
    }
    return leaveSire(disciple, eventCause('ds_li_men'));
  }

  /* 弟子事件的落点：按 requires 的门控筛在册弟子，多个候选时取嫌疑最重的。
     抽取引擎（events.bindDiscipleTarget）与结算（applyEvent）共用这一份，
     避免「弹窗说是甲、结果作用在乙」这种前后不一致。
     罪孽门槛（requires.sin_min/sin_max）是 A 方案罪孽事件的选人口径：
     给了罪孽门槛就按罪孽取最重的，否则同门里最可疑的那个先沾因果。 */
  function pickEventTarget(requires) {
    const candidates = selectable().filter(item => {
      if (requires && requires.trait && !(item.traits || []).some(t => t.key === requires.trait)) return false;
      if (requires && requires.suspicion_min != null && (item.suspicion || 0) < requires.suspicion_min) return false;
      if (requires && requires.suspicion_range && ((item.suspicion || 0) < requires.suspicion_range[0] || (item.suspicion || 0) > requires.suspicion_range[1])) return false;
      if (requires && requires.sin_min != null && sinOf(item) < requires.sin_min) return false;
      if (requires && requires.sin_max != null && sinOf(item) > requires.sin_max) return false;
      return true;
    });
    const bySin = !!(requires && (requires.sin_min != null || requires.sin_max != null));
    const worst = candidates.reduce((top, item) => {
      if (!top) return item;
      const a = bySin ? sinOf(item) : (item.suspicion || 0);
      const b = bySin ? sinOf(top) : (top.suspicion || 0);
      return a > b ? item : top;
    }, null);
    return worst ? worst.id : null;
  }

  /* 弟子自行离门。刻意不扣道心、不写 disciple_revenge——那是掌门逐出的代价，
     弟子自己走不该受罚。这是「由他离去」那条路的落点。 */
  function leaveSire(disciple, cause) {
    if (!disciple || disciple.status !== 'active') return false;
    // 狱中人也可能被玩家判「由他离去」：先结清刑期（走 releaseDisciple，保留
    // 刑满该有的罪孽回升与自新判定），再执行离门。否则会留下一条
    // status='expelled' 却带着 jailed_until_day 的孤儿记录——tick 只遍历
    // active()，那笔刑期永远不会被清算。
    if (isJailed(disciple)) releaseDisciple(disciple, '离门在即');
    const isXie = S().path === 'xie';
    disciple.status = 'expelled';
    disciple.role = null;
    disciple.role_ready_day = 0;
    disciple.battle_selected = false;
    disciple.battle_skill_id = null;
    disciple.jailed_until_day = 0;
    disciple.reform = 0;
    disciple.disposition = { kind: 'leave', time: Date.now(), path: isXie ? 'xie' : 'zheng', gain: 0, cause: cause || '疑心已绝' };
    disciple.events_log.push({ time: Date.now(), text: (cause || '疑心已绝') + '：' + disciple.name + (isXie ? '叛出血池，自此不见' : '离山而去，不再回头') });
    if (g.LS.events && g.LS.events.chronicle) g.LS.events.chronicle('disciple_leave', { name: disciple.name });
    syncLegacy();
    if (g.LS.ui && g.LS.ui.toast) {
      g.LS.ui.toast((isXie ? '【叛出】' : '【离门】') + disciple.name + (isXie ? ' 疑心已绝，叛出血池。' : ' 疑心已绝，离山而去。'), 4600);
    }
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return true;
  }

  /* 事件作用到某名弟子身上。targetId 给了就只作用在它身上（战斗背刺后的离门走这条，
     免得「被背刺的是 A、走的却是数组里另一个 ≥阈值的 B」）。
     隐式契约：筛选落空即整条不生效——绝不退回 active()[0] 去打无关的人。 */
  function applyEvent(eventId, effect, optionKey, requires, targetId) {
    if (!effect) return false;
    if (effect.recruit && (!effect.recruit_on || effect.recruit_on.indexOf(optionKey) !== -1)) {
      const joined = recruitFromEvent(effect.recruit);
      if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast(joined.msg);
      // 掌门行为驱动罪孽（C）：山门收了个邪修，看着的同门心里也起了念头。
      // 放在 return 之前——招募分支提前返回，漏了这一笔就等于没做。
      if (effect.recruit_sin && joined.ok && joined.disciple) {
        addSinToOthers(joined.disciple.id, Number(effect.recruit_sin) || sinSpec().darkRecruitAdd, '目击掌门收下邪修');
      }
      return joined.ok;
    }
    let disciple;
    if (targetId) {
      // targetId 是权威的：绑定的弟子若在事件挂起期间离门/被处死，就整条不生效。
      // 这里刻意不回落——requires 为空时回落等于退回 active()[0]，
      // 正是「被怀疑的是甲、被赶走的是乙」那个 bug。
      disciple = byId(targetId);
      if (!disciple) return false;
    } else {
      const picked = pickEventTarget(requires);
      disciple = picked ? byId(picked) : null;
      if (!disciple) return false;
    }
    // 显式绑定的落点也可能是狱中人（弹窗挂起期间才被关押的）：
    // 山上的因果不该穿过禁闭室，落空即整条不生效。
    if (isJailed(disciple)) return false;
    if (effect.drift) driftTrait(disciple, effect.drift[0], effect.drift[1], eventCause(eventId));
    if (effect.suspicion) addSuspicion(disciple.id, effect.suspicion, eventCause(eventId));
    if (effect.sin) addSin(disciple.id, effect.sin, eventCause(eventId));
    if (effect.reveal_trait) revealOneTrait(disciple, false);
    if (effect.lose_pills) {
      const keys = Object.keys(S().pill_stock || {});
      let left = effect.lose_pills;
      for (const key of keys) { const take = Math.min(left, S().pill_stock[key]); S().pill_stock[key] -= take; left -= take; if (S().pill_stock[key] <= 0) delete S().pill_stock[key]; if (!left) break; }
    }
    if (effect.leave) leaveSire(disciple, eventCause(eventId));
    if (effect.retain) retainSire(disciple, eventCause(eventId));
    if (effect.calm) calmSire(disciple, Number(effect.calm) || cost(CFG().leave || {}, 'calm_suspicion', COST_DEFAULT.leave.calm_suspicion), eventCause(eventId));
    if (effect.calm_if_given && optionKey === 'A') addSuspicion(disciple.id, -Math.abs(effect.calm_if_given), eventCause(eventId));
    syncLegacy();
    return true;
  }

  function expel(id) {
    const disciple = byId(id), cfg = CFG().expel || {}, d = COST_DEFAULT.expel;
    if (!disciple) return { ok: false, msg: '弟子不在门中。' };
    /* 代理掌门不可逐出：promoteElder 一世只跑一次（quest.js 的 hooked 一次性守卫），
       逐出他就再也补不回来，等于永久断掉本世的传位功能。这是不可逆的脚枪，
       宁可让玩家卡在「养着一个不犯罪的代理掌门」，也不能让他误触。 */
    if (disciple.agent) return { ok: false, msg: '代理掌门不可逐出——逐出他会断掉本世传位，且不可挽回。' };
    const daoxin = cost(cfg, 'daoxin_cost', d.daoxin_cost);
    disciple.status = 'expelled';
    g.LS.state.changeDaoHeart(-daoxin);
    S().disciple_revenge = S().disciple_revenge || [];
    S().disciple_revenge.push({
      id: disciple.id, name: disciple.name,
      due_day: (S().game_days || 0) + cost(cfg, 'revenge_delay_days', d.revenge_delay_days),
      chance: cost(cfg, 'revenge_chance', d.revenge_chance)
    });
    if (g.LS.events && g.LS.events.chronicle) g.LS.events.chronicle('disciple_expel', { name: disciple.name });
    // 目击同门被逐出，同门心里也留下罪孽：逐出现在多了一笔看不见的代价。
    // 处死刻意不加——被处死的是罪人，看客不该跟着背孽，否则「斩立决正人心」
    // 每次处死都把同门的罪孽顶上去，收益与代价互相抵消，正道那一档就不成立了。
    addSinToOthers(disciple.id, sinSpec().witnessAdd, '目击同门被逐出');
    syncLegacy();
    return { ok: true, msg: disciple.name + '已被逐出师门，道心 -' + daoxin + '。' };
  }

  function transmitPath(id, path) {
    const disciple = byId(id);
    if (!disciple) return { ok: false, msg: '弟子不在门中。' };
    const cfg = (CFG().transmit || {});
    const route = path === 'xie' ? 'xie' : 'zheng';
    if (S().path !== route) return { ok: false, msg: route === 'xie' ? '只有魔道弟子能受传魔功。' : '只有正道弟子能受传道。' };
    if (disciple.agent) return { ok: false, msg: '代理掌门不可受传功。' };
    // 刑期停修：狱中授功法等于「宣称停战」的同时在狱里发新武器，
    // 魔道传功还会顺手 battle_skill_id = 新术法，出狱即带着 drain 开始产罪孽
    if (isJailed(disciple)) return { ok: false, msg: disciple.name + '禁闭中，不可受传功。' };
    if ((disciple.stage || 0) < cost(cfg, 'min_stage', COST_DEFAULT.transmit.min_stage)) return { ok: false, msg: '弟子尚未受箓，不能承受传功。' };
    const initiatedKey = route === 'xie' ? 'demonic_initiated' : 'dao_initiated';
    if (disciple[initiatedKey]) return { ok: false, msg: disciple.name + '已经受过一次传功。' };
    const pool = (DATA().skills || []).filter(def => route === 'xie' ? def.path === 'xie' : !def.path);
    const owned = new Set((disciple.skills || []).map(sk => sk.id));
    const candidates = pool.filter(def => !owned.has(def.id));
    if (!candidates.length) return { ok: false, msg: disciple.name + '已掌握本路可用功法。' };
    const revealedTraits = new Set((disciple.traits || []).filter(t => t.revealed).map(t => t.key));
    const negativeCount = (disciple.traits || []).filter(t => t.revealed && (traitDef(t.key) || {}).polarity < 0).length;
    const skill = g.LS.util.weightedPick(candidates, def => {
      let weight = Number(def.transmit_weight) || 1;
      if ((def.affinity || []).some(key => revealedTraits.has(key))) weight *= 4;
      if (route === 'xie' && negativeCount) weight *= 1 + Math.min(0.75, negativeCount * 0.25);
      return weight;
    });
    if (!skill) return { ok: false, msg: '未能择出可用功法。' };
    disciple.skills = disciple.skills || [];
    disciple.skills.push({ id: skill.id, revealed: true, used_in_battle: false, granted_by: 'transmit' });
    disciple[initiatedKey] = true;
    disciple.transmit_path = route;
    disciple.transmit_skill_id = skill.id;
    if (!(disciple.skills || []).some(sk => sk.revealed && sk.id === disciple.battle_skill_id)) disciple.battle_skill_id = skill.id;
    const routeCfg = transmitCfg(route);
    addSuspicion(disciple.id, cost(routeCfg, 'suspicion', 0), route === 'xie' ? '传魔功' : '传道');
    if (route === 'xie' && g.LS.path) g.LS.path.addXuesha(cost(routeCfg, 'xuesha', 0) || ((BAL().xuesha || {}).sources || {}).disciple_devour || COST_DEFAULT.transmit.xie.xuesha);
    if (route === 'xie') {
      S().xie_stats = S().xie_stats || {};
      S().xie_stats.demonic_disciple = (S().xie_stats.demonic_disciple || 0) + 1;
      // 掌门行为驱动罪孽（C）：邪功诱人，看着的同门也动心。正道传道不同路，
      // 不给这条——否则每次传道都要额外处置一批同门，白添一笔无端代价。
      addSinToOthers(disciple.id, sinSpec().transmitXieAdd, '目击掌门传下魔功');
    }
    disciple.events_log.push({ time: Date.now(), text: (route === 'xie' ? '传魔功：' : '传道：') + skill.name });
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return { ok: true, skill: skill.id, skillName: skill.name, path: route, msg: disciple.name + '获得「' + skill.name + '」。' };
  }

  function transmitMagic(id) { return transmitPath(id, 'xie'); }
  function transmitDao(id) { return transmitPath(id, 'zheng'); }

  function feed(id, quality) {
    const disciple = byId(id);
    const blocked = blockReason(id, 'feed');
    if (blocked) return { ok: false, msg: blocked };
    const add = cost((CFG().growth || {}).feed_progress || {}, quality, COST_DEFAULT.feed_progress[quality] || 1);
    const before = disciple.progress || 0;
    const gain = Math.min(100 - before, add);
    if (!(gain > 0)) return { ok: false, msg: '这颗丹无法增进修行。' };
    disciple.fed = (disciple.fed || 0) + 1;
    disciple.progress = before + gain;
    const shown = gain < 0.01 ? '增加不足 0.01%' : '+' + Number(gain.toFixed(2)) + '%';
    return { ok: true, gain, msg: '修行进度 ' + shown };
  }

  /* 面板禁用原因：与各互动函数的门槛逐条对齐，返回空串表示当前可执行。
     判定只写这一份，ui.js 直接展示，引擎与界面永远不会各说各话。 */
  function blockReason(id, action) {
    const disciple = byId(id);
    if (!disciple) return '弟子不在门中。';
    const spec = costSpec(), res = spec.res;
    const have = S().resources.lingshi || 0, progress = disciple.progress || 0;
    const lack = (fee) => have < fee ? res + '不足 ' + (fee - have) : '';
    const lackProgress = (need) => progress < need ? '修行进度不足 ' + (need - progress) + '%' : '';
    const hiddenTrait = (disciple.traits || []).some(t => !t.revealed);
    switch (action) {
      case 'exam': {
        if (isJailed(disciple)) return '禁闭中停修，不可试艺。';
        if ((disciple.stage || 0) < 1) return '尚未受箓，无法试艺。';
        const hidden = (disciple.skills || []).some(skill => !skill.revealed && skillAvailableInPath(skill.id));
        if (!hidden && progress >= 100) return '已无可揭示的术法。';
        return lack(spec.exam.cost) || lackProgress(spec.exam.progress);
      }
      case 'heart':
        if (!hiddenTrait) return '性情已尽数明了。';
        return lack(spec.heart.cost) || lackProgress(spec.heart.progress);
      case 'appease':
        if (isJailed(disciple)) return lack(spec.appease.cost);
        if ((disciple.suspicion || 0) <= 0 && disciple.mood === 'normal') return '心绪已定，无需安抚。';
        return lack(spec.appease.cost);
      case 'interrogate':
        if (!hiddenTrait) return '性情已尽数明了。';
        return lack(spec.interrogate.cost);
      /* 举荐/传功/投喂都碰修行或养成，刑期一概停：这三处此前没有在狱守卫，
         于是「停修」只在 tick 里生效，互动侧却能绕过去——试艺甚至净赚进度。 */
      case 'refer':
        if (isJailed(disciple)) return '禁闭中的弟子不可举荐。';
        if ((disciple.stage || 0) < 2) return '亲传弟子方可举荐。';
        return Math.ceil((disciple.referral_ready_day || 0) - (S().game_days || 0)) > 0
          ? '还需 ' + Math.ceil((disciple.referral_ready_day || 0) - (S().game_days || 0)) + ' 日才有新的举荐。' : '';
      case 'transmit':
        if (isJailed(disciple)) return '禁闭中的弟子不可受传功。';
        if (disciple.agent) return '代理掌门不可受传功。';
        if ((disciple.stage || 0) < spec.transmit.minStage) return '尚未受箓，不能承受传功。';
        return (S().path === 'xie' ? disciple.demonic_initiated : disciple.dao_initiated) ? '已经受过一次传功。' : '';
      case 'feed':
        if (isJailed(disciple)) return '禁闭中停修，不可投喂。';
        if (progress >= 100) return '修行进度已满，无需投喂。';
        return '';
      case 'execute':
        if (disciple.agent) return '代理掌门不可处死。';
        if (g.LS.battle && g.LS.battle.active) return '斗法进行中，不可处死。';
        return '';
      /* 关押没有罪孽门槛——任何罪孽都押得，代价按三档结算（见 jailSpec）。
         真正拦住他的只有身份、战况、已在狱中与盘缠。 */
      case 'jail':
        if (disciple.agent) return '代理掌门不可关押。';
        if (g.LS.battle && g.LS.battle.active) return '斗法进行中，不可关押。';
        if (isJailed(disciple)) return '已在禁闭之中，尚余 ' + jailDaysLeft(disciple) + ' 日。';
        return lack(spec.jail.cost);
      default:
        return '';
    }
  }

  function betrayScore(disciple) {
    let score = disciple.suspicion || 0;
    for (const trait of disciple.traits || []) score += (traitDef(trait.key) || {}).betray_add || 0;
    return g.LS.util.clamp(score, 0, betraySpec().suspicionMax);
  }

  g.LS.disciples = {
    active, selectable, byId, traitDef, skillDef, skillAvailableInPath, effectiveRealmIndex, effectiveRealm,
    roleDefs, roleDef, roleEffect, roleMultiplier, roleReadyLeft, assignRole, runRole, makeSuccessor,
    makeCandidate, recruit, scheduleRecruit, tick, syncLegacy,
    revealOneTrait, revealOneSkill, revealAfterBattle, askHeart, examDisciple, appeaseDisciple, interrogateDisciple, executeDisciple, addSuspicion, driftTrait, applyEvent,
    expel, transmitMagic, transmitDao, transmitPath, feed, betrayScore, battleParty, configureBattle, seekCandidates, promoteAgent,
    referralCandidate, trialCandidates, recruitFromEvent,
    costSpec, costDefault: COST_DEFAULT, blockReason, trialCost, executeGain, interactionResourceName,
    skillPowerSpec, skillPowerDefault: SKILL_POWER_DEFAULT, cultivationMult, traitMult,
    sinSpec, sinOf, sinIsHeavy, addSin, addSinToOthers, executeSpec,
    jailSpec, isJailed, jailDaysLeft, jailDisciple, releaseDisciple, tickSin, settleSentences,
    betraySpec, betrayChance, leaveSire, deferLeave, retainSire, calmSire, syncBetrayWarn, eventCause, pickEventTarget
  };
})(typeof window !== 'undefined' ? window : globalThis);
