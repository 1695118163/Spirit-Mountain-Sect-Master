/**
 * quest.js v2 —— 主线「掌门之路」欠账补领制：
 *  - 每个任务独立判定（checkTask 全为 ≥ 型）+ 独立已领记录（claimed_set["章_序"]）；
 *  - 达标即可领，跳级/超级永不丢失；已领永久标记，杜绝重复领取；
 *  - 旧档迁移：线性版（ch/idx/claimed）进度折算成 claimed_set——已推进的任务全部标已领，不重发；
 *  - 章完成钩子：第一章全领→收亲传弟子；第四章全领→传位太上长老。
 */
(function (g) { 'use strict';
  g.LS = g.LS || {};

  const STORY = () => g.LS.BAL.story || {};
  const S = () => g.LS.S;
  const U = () => g.LS.util;

  /** 状态入口（含旧档一次性迁移：线性进度 → claimed_set，已领不重置） */
  function state() {
    const s = S();
    if (!s.mainquest) s.mainquest = { ch: 0, idx: 0, claimed: 0, done: false };
    const st = s.mainquest;
    if (!st.claimed_set) {
      st.claimed_set = {};
      const chapters = STORY().chapters || [];
      for (let c = 0; c < st.ch && c < chapters.length; c++)
        for (let i = 0; i < chapters[c].tasks.length; i++) st.claimed_set[c + '_' + i] = 1;
      if (st.ch < chapters.length)
        for (let i = 0; i < st.idx && i < chapters[st.ch].tasks.length; i++) st.claimed_set[st.ch + '_' + i] = 1;
      if (st.claimed > 0) st.claimed_set[st.ch + '_' + st.idx] = 1;
      st.idx = 0; st.claimed = 0; // 线性字段退役
    }
    return st;
  }

  function isClaimed(ch, idx) { return !!state().claimed_set[ch + '_' + idx]; }

  // 只记本世真正从有毒到无毒的一次。之后再次中毒也保留补领资格。
  function recordToxicClear(before) {
    if (before > 0 && S().pill_toxic === 0) state().toxic_cleared = true;
  }

  function discipleAtRealm(required) {
    const s = S();
    const ready = d => (d.realm || 0) >= required && !g.LS.disciples?.isJailed?.(d);
    // 新档的 disciple 只镜像首徒，不带关押期限。仅无名册的旧档才查它。
    if (s.disciples && s.disciples.length) return s.disciples.some(d => d.status === 'active' && ready(d));
    return !!(s.disciple && s.disciple.recruited && ready(s.disciple));
  }

  function checkTask(task) {
    const s = S();
    const c = task.check || [];
    try {
      switch (c[0]) {
        case 'b': return (s.buildings[c[1]] || 0) >= c[2];
        case 'res': return (s.resources[c[1]] || 0) >= c[2];
        case 'stat':
          if (c[1] === 'steles') return Math.max((s.steles || []).length, s.stats.steles || 0) >= c[2];
          return (s.stats[c[1]] || (c[1] === 'honor' ? s.honor : 0)) >= c[2];
        case 'prestige_or_honor':
          return Math.max(s.stats.prestige_count || 0, s.prestige?.count || 0) >= c[1] || (s.honor || 0) >= c[2];
        case 'realm': return s.realm.index >= c[1];
        case 'gear': return ((s.weapons_owned || []).length + (s.techniques_owned || []).length) >= c[1];
        case 'gear_grade': {
          const cul = g.LS.BAL.cultivation || {};
          const owned = (s.weapons_owned || []).concat(s.techniques_owned || []);
          return owned.some(id => {
            const it = (cul.weapons || []).find(x => x.id === id) || (cul.techniques || []).find(x => x.id === id);
            return it && it.grade === c[1];
          });
        }
        case 'disciple': return (s.disciples || []).some(d => d.status === 'active') || !!(s.disciple && s.disciple.recruited);
        case 'disciple_realm': return discipleAtRealm(c[1]);
        case 'senior_win': return (s.record?.senior_zheng || 0) >= (c[1] || 1);
        case 'trial': {
          const t = s.trial && s.trial.cleared || {};
          const p = s.path === 'xie' ? 'x' : '';   // 魔道血煞魔塔进度带 x 前缀，与正道分存
          for (let i = 1; i <= 5; i++) if (!t[p + c[1] + '_' + i]) return false;
          return true;
        }
        case 'trial_total': {
          const t = s.trial && s.trial.cleared || {};
          const xie = s.path === 'xie';
          return Object.keys(t).filter(k => {
            if (k.indexOf('_') === -1 || k.indexOf('imperial') !== -1) return false;
            return xie ? k.charAt(0) === 'x' : k.charAt(0) !== 'x';   // 只算本路线的塔进度
          }).length >= c[1];
        }
        case 'imperial': return !!(s.trial && s.trial.cleared && s.trial.cleared['imperial_' + c[1]]);
        case 'diwen': return (s.diwen || 0) >= c[1];
        case 'relic': {
          const r = s.relics || {};
          return (r.mingdao && !r.mingdao_broken) || (r.huanhunjia && !r.huanhunjia_used);
        }
        case 'toxic_zero': return !!(s.mainquest && s.mainquest.toxic_cleared);
        default: return false;
      }
    } catch (e) { return false; }
  }

  /** 单任务状态：'claimed' 已领 | 'claimable' 达标可领 | 'progress' 进行中 */
  function taskState(chIdx, idx) {
    const ch = (STORY().chapters || [])[chIdx];
    if (!ch || !ch.tasks[idx]) return 'claimed';
    if (isClaimed(chIdx, idx)) return 'claimed';
    return checkTask(ch.tasks[idx]) ? 'claimable' : 'progress';
  }

  /** 是否存在可领（红点） */
  function hasClaimable() {
    if (S().path === 'xie') {
      const xie = STORY().xie_chapters || [];
      for (let c = 0; c < xie.length; c++) for (let i = 0; i < xie[c].tasks.length; i++) if (xieTaskState(c, i) === 'claimable') return true;
      return false;
    }
    const chapters = STORY().chapters || [];
    for (let c = 0; c < chapters.length; c++)
      for (let i = 0; i < chapters[c].tasks.length; i++)
        if (taskState(c, i) === 'claimable') return true;
    return false;
  }

  function poll() { return hasClaimable(); }

  function checkXieTask(task) {
    const s = S(), c = task.check || [];
    switch (c[0]) {
      case 'path': return s.path === c[1];
      case 'xie_act': return ((s.xie_stats || {})[c[1]] || 0) >= c[2];
      case 'revenge_kill': return ((s.xie_stats || {}).revenge_kill || 0) >= c[1];
      case 'demonic_disciple': return ((s.xie_stats || {}).demonic_disciple || 0) >= c[1];
      case 'mo_realm': return (g.LS.path && g.LS.path.moIndex ? g.LS.path.moIndex() : Number((s.mo_realm || {}).index) || 0) >= c[1];
      // 正魔联动同构：魔道建筑 / 血煞 / 魔道统计三原语，与正道 checkTask 对应分支镜像
      case 'b': return ((s.mo_buildings_level || {})[c[1]] || 0) >= c[2];
      case 'res': return ((s.resources || {})[c[1]] || 0) >= c[2];
      case 'stat': {
        const v = ((s.xie_stats || {})[c[1]] !== undefined ? (s.xie_stats[c[1]] || 0)
          : (c[1] === 'honor' ? (s.honor || 0) : (s.stats[c[1]] || 0)));
        return v >= c[2];
      }
      // 正魔共用进度：装备 / 试炼塔 / 战绩 / 亲传（魔徒同修行体系共享落点）
      case 'gear': return ((s.weapons_owned || []).length + (s.techniques_owned || []).length) >= c[1];
      case 'gear_grade': {
        const cul = g.LS.BAL.cultivation || {};
        const owned = (s.weapons_owned || []).concat(s.techniques_owned || []);
        return owned.some(id => {
          const it = (cul.weapons || []).find(x => x.id === id) || (cul.techniques || []).find(x => x.id === id);
          return it && it.grade === c[1];
        });
      }
      case 'senior': return (s.record?.senior_xie || 0) >= (c[1] || 1);
      case 'trial': {
        const t = s.trial && s.trial.cleared || {};
        for (let i = 1; i <= 5; i++) if (!t['x' + c[1] + '_' + i]) return false;   // 血煞魔塔进度（x 前缀）
        return true;
      }
      case 'trial_total': {
        const t = s.trial && s.trial.cleared || {};
        return Object.keys(t).filter(k => k.indexOf('_') !== -1 && k.indexOf('imperial') === -1 && k.charAt(0) === 'x').length >= c[1];
      }
      case 'disciple_realm': return discipleAtRealm(c[1]);
      default: return false;
    }
  }

  function xieTaskState(chIdx, idx) {
    const ch = (STORY().xie_chapters || [])[chIdx];
    if (!ch || !ch.tasks[idx]) return 'claimed';
    if (S().xie_claimed && S().xie_claimed[chIdx + '_' + idx]) return 'claimed';
    return checkXieTask(ch.tasks[idx]) ? 'claimable' : 'progress';
  }

  /** 仅返回尚未领取的章节与任务，并保留原始下标供补领使用。 */
  function visibleChapterTasks(chapters, stateFn) {
    return (chapters || []).map((chapter, chapterIndex) => {
      const tasks = (chapter.tasks || []).map((task, taskIndex) => ({
        task, taskIndex, state: stateFn(chapterIndex, taskIndex)
      })).filter(item => item.state !== 'claimed');
      return {
        chapter,
        chapterIndex,
        tasks,
        claimableCount: tasks.filter(item => item.state === 'claimable').length
      };
    }).filter(item => item.tasks.length > 0);
  }

  function xieClaim(chIdx, idx) {
    const ch = (STORY().xie_chapters || [])[chIdx];
    if (!ch || !ch.tasks[idx] || xieTaskState(chIdx, idx) !== 'claimable') return null;
    const s = S(), task = ch.tasks[idx], reward = task.reward || {};
    s.xie_claimed = s.xie_claimed || {};
    s.xie_claimed[chIdx + '_' + idx] = 1;
    const xueGain = reward.xuesha || 0;
    const lingshiGain = reward.lingshi != null ? reward.lingshi : xueGain * 10;
    if (xueGain && g.LS.path) g.LS.path.addXuesha(xueGain);
    if (lingshiGain) s.resources.lingshi = (s.resources.lingshi || 0) + lingshiGain;
    const complete = ch.tasks.every((item, i) => s.xie_claimed[chIdx + '_' + i]);
    if (complete) s.xie_chapter = Math.max(s.xie_chapter || 1, chIdx + 2);
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    const gains = [];
    const fmt = (v) => g.LS.util && g.LS.util.fmt ? g.LS.util.fmt(v) : String(v);
    if (xueGain) gains.push('血煞 +' + fmt(xueGain));
    if (lingshiGain) gains.push('魔晶 +' + fmt(lingshiGain));
    return { task, chapter: ch, complete, gainText: gains.join('，') };
  }

  /** 章进度 {claimed, total, allClaimed} */
  function chapterProgress(chIdx) {
    const ch = (STORY().chapters || [])[chIdx];
    if (!ch) return { claimed: 0, total: 0, allClaimed: true };
    let n = 0;
    for (let i = 0; i < ch.tasks.length; i++) if (isClaimed(chIdx, i)) n += 1;
    return { claimed: n, total: ch.tasks.length, allClaimed: n >= ch.tasks.length };
  }

  /** 章完成一次性钩子 */
  function chapterHooks(chIdx) {
    const s = S();
    if (chIdx === 1 && !(s.disciples || []).some(d => d.status === 'active')) recruitDisciple();
    if (chIdx === 4 && (s.disciples || []).some(d => d.status === 'active' && !d.agent)) promoteElder();
  }

  /** 领奖：达标+未领 → 发奖+标记；章全领触发钩子一次（hooked 记录防重） */
  function claim(chIdx, idx) {
    const st = state();
    const ch = (STORY().chapters || [])[chIdx];
    if (!ch || !ch.tasks[idx]) return null;
    if (isClaimed(chIdx, idx)) return null; // 杜绝重复领取
    const task = ch.tasks[idx];
    if (!checkTask(task)) return null;
    st.claimed_set[chIdx + '_' + idx] = 1;
    let gainText = '';
    const r = task.reward || {};
    if (r.lingshi) { S().resources.lingshi += r.lingshi; gainText = '灵石 +' + U().fmt(r.lingshi); }
    // 章钩子：全章领完触发；特例——第一章收徒任务要求「已收徒」，改由其余任务全领时即收徒（防鸡生蛋死锁）
    const prog = chapterProgress(chIdx);
    const othersDone = ch.tasks.every((t, i) => (t.check && t.check[0] === 'disciple') || i === idx || isClaimed(chIdx, i)); // 收徒任务自身除外（防鸡生蛋死锁）
    let hooked = false;
    const tryHook = (cond) => {
      st.hooked = st.hooked || {};
      if (cond && !st.hooked[chIdx]) {
        st.hooked[chIdx] = 1;
        chapterHooks(chIdx);
        hooked = true;
      }
    };
    if (chIdx === 1) tryHook(othersDone);
    else tryHook(prog.allClaimed);
    g.LS.save.save();
    return { gainText, chapter: ch, task, hooked };
  }

  /* ── 传承钩子 ── */
  function recruitDisciple() {
    const s = S();
    if (g.LS.disciples && !(s.disciples || []).some(d => d.status === 'active')) {
      g.LS.disciples.recruit([g.LS.disciples.makeCandidate()]);
    }
    if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('【亲传弟子】首位亲传入门——传承面板可查看与投喂。', 5200);
  }
  function promoteElder() {
    const s = S();
    // 候选必须「不在狱中」：代理掌门 + 禁闭中同时成立会把这个人锁死
    // （关押/处死/传功/任职全被 agent 挡，逐出又会断掉本世传位）。
    // 真实赋值走 disciples.promoteAgent()，那里是 agent = true 的唯一入口。
    const D = g.LS.disciples;
    const pool = (s.disciples || []).filter(d => d.status === 'active' && !d.agent && !(D && D.isJailed && D.isJailed(d)));
    const disciple = pool.find(d => !d.role && (d.stage || 0) >= 2) || pool[0];
    if (!disciple) return false;
    const done = D && D.promoteAgent ? D.promoteAgent(disciple.id) : null;
    if (done && done.ok === false) return false;
    // 无引擎兜底时的最后退路（promoteAgent 不可用）：仍要守住「不晋升狱中人」，
    // 宁可这一世传不了位，也不能造出 agent + jailed 的锁死组合。
    if (!done) {
      if (D && D.isJailed && D.isJailed(disciple)) return false;
      disciple.agent = true;
    }
    if (g.LS.disciples) g.LS.disciples.syncLegacy();
    if (g.LS.ui && g.LS.ui.toast) g.LS.ui.toast('【传位大典】你升任太上长老，亲传弟子升代理掌门——弟子成长加倍。', 5200);
    return true;
  }

  /** 弟子成长（tick 每秒） */
  function tickDisciple() {
    const s = S();
    // 存量档兜底：第一章其余任务已领但收徒未触发（老版本死锁遗留）→ 补收徒
    if ((!s.disciple || !s.disciple.recruited) && !(s.mainquest && s.mainquest.hooked && s.mainquest.hooked[1])) {
      const ch1 = (STORY().chapters || [])[1];
      if (ch1 && ch1.tasks.every((t, i) => (t.check && t.check[0] === 'disciple') || isClaimed(1, i))) {
        s.mainquest.hooked = s.mainquest.hooked || {};
        s.mainquest.hooked[1] = 1;
        recruitDisciple();
      }
    }
    if (g.LS.disciples) g.LS.disciples.syncLegacy();
  }

  /** 投喂 */
  function feedDisciple(pillId, quality, discipleId) {
    const s = S();
    const disciple = g.LS.disciples && (discipleId ? g.LS.disciples.byId(discipleId) : g.LS.disciples.active()[0]);
    if (!disciple) return { ok: false, msg: '尚无亲传弟子' };
    const eco = g.LS.economy;
    const key = eco.pillStockKey ? eco.pillStockKey(pillId, quality) : pillId + '_' + quality;
    if (!((s.pill_stock || {})[key] >= 1)) return { ok: false, msg: '没有这颗丹' };
    const result = g.LS.disciples.feed(disciple.id, quality);
    if (!result.ok) return result;
    s.pill_stock[key] -= 1;
    if (s.pill_stock[key] <= 0) delete s.pill_stock[key];
    disciple.realm = Math.min(g.LS.disciples.effectiveRealmIndex ? g.LS.disciples.effectiveRealmIndex() : s.realm.index, Math.floor((disciple.progress || 0) / 10));
    g.LS.disciples.syncLegacy();
    g.LS.save.save();
    return { ok: true, gain: result.gain, msg: disciple.name + '服下丹药，修为精进（' + result.msg + '）' };
  }

  g.LS.quest = {
    state, taskState, hasClaimable, poll, chapterProgress, claim,
    checkTask, recordToxicClear, recruitDisciple, promoteElder, tickDisciple, feedDisciple, isClaimed,
    checkXieTask, xieTaskState, xieClaim, visibleChapterTasks
  };
})(typeof window !== 'undefined' ? window : globalThis);
