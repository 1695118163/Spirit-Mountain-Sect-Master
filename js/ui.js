/**
 * ui.js —— DOM 引用缓存与定向脏更新、数字动画、弹窗/浮层、设置面板、水墨 Canvas 背景、WebAudio 音效。
 * 渲染策略：缓存引用 + 脏比对，绝不做每秒整树 innerHTML。
 */
(function (g) { 'use strict';
  g.LS = g.LS || {};

  const refs = {};
  const uiState = { holdingBreath: false }; // 按住吐纳状态（进度条流转加速用）
  // Buff 详情表（悬停 title 用）：id → 名称与说明
  const BUFF_DETAIL = {
    pill: { name: '丹力', txt: '全身灵机鼓荡，全局产量倍增', badge: '丹力' },
    pill_prod: { name: '灵力丹', txt: '灵力丹药力，全局产量倍增', badge: '丹力' },
    pill_click: { name: '凝神', txt: '凝神丹药力，点击产量大增', badge: '凝神' },
    pill_toxic_debuff: { name: '丹毒攻心', txt: '丹毒攻心：全局产量大减，等它散去或服清心丹', badge: '毒' },
    qihuo_debuff: { name: '走火入魔', txt: '真气逆行：全局产量减半', badge: '劫' },
    xinmo_debuff: { name: '心魔侵扰', txt: '心魔作祟：全局产量下降', badge: '魔' },
    chidun_debuff: { name: '修炼迟滞', txt: '修炼迟滞：全局产量下降，可用修为温养冲刷', badge: '滞' },
    zhuoyuan_debuff: { name: '浊元余毒', txt: '浊元丹余毒：全局产量下降', badge: '浊' },
    insight_click: { name: '顿悟', txt: '灵台清明：点击产量大增', badge: '悟' },
    event_buff: { name: '灵机', txt: '奇遇带来的临时增益', badge: '灵' },
    pill_shield: { name: '避尘', txt: '避尘丹清光护体：邪祟不侵', badge: '护' }
  };
  const lastStr = {};
  let breathAutoTimer = null;
  let syncBreath = null;
  let pendingBreakthrough = false;
  let breathGuardAt = 0;
  let evTimer = null;
  const deviceKey = key => g.LS.save?.deviceKey?.(key) || key;
  const UPDATE_READ_KEY = deviceKey('lingshan_update_read_v1');
  const DECK_PROMPT_DAY_KEY = deviceKey('lingshan_deck_prompt_day');
  let pendingUpdateNotes = null;
  let updateNotesTimer = null;
  let pendingDeckPrompt = false;
  let deckPromptTimer = null;
  const newBuildingUntil = {};
  let buildingSig = '';
  let audioCtx = null;
  const sfxSources = new Set();
  const queuedDiscipleRecruit = [];
  let refreshMiniMap = null;

  function trackSfxSource(source) {
    sfxSources.add(source);
    source.addEventListener('ended', () => sfxSources.delete(source), { once: true });
    return source;
  }
  function stopSfxSources() {
    for (const source of sfxSources) { try { source.stop(); } catch (e) {} }
    sfxSources.clear();
  }
  function syncAudioState() {
    const settings = g.LS.S && g.LS.S.settings;
    if (!settings) return;
    if (!settings.sound) stopSfxSources();
    if (!settings.custom_music) stopCustomBgm();
    if (!settings.sound && !settings.music && !settings.custom_music) {
      clearInterval(bgmTimer); bgmTimer = null;
      stopBgmSources(); stopSfxSources();
      if (audioCtx) { const closing = audioCtx; audioCtx = null; try { closing.close(); } catch (e) {} }
    } else if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
  }

  function toggleDeckCard(deck, card, pool, limits) {
    const next = Array.isArray(deck) ? deck.slice() : [];
    const existing = next.indexOf(card.id);
    if (existing !== -1) {
      next.splice(existing, 1);
      return { ok: true, deck: next, removed: true };
    }
    const cap = (limits || {})[card.kind] || 1;
    const used = next.reduce((count, id) => {
      const entry = pool.find(item => item.id === id);
      return count + (entry && entry.kind === card.kind ? 1 : 0);
    }, 0);
    if (used >= cap) return { ok: false, deck: next, full: true };
    next.push(card.id);
    return { ok: true, deck: next, removed: false };
  }

  function removeDeckCardAt(deck, index) {
    const source = Array.isArray(deck) ? deck : [];
    if (!Number.isInteger(index) || index < 0 || index >= source.length) return source.slice();
    return source.slice(0, index).concat(source.slice(index + 1));
  }

  function $id(id) { return document.getElementById(id); }
  // 心魔阶段标签（滋生/缠身/入魔）：阈值与名称取 balance.xinmo.thresholds，与 #dao-heart 小字同源
  function xinmoStage(v) {
    const ths = (g.LS.BAL && g.LS.BAL.xinmo && g.LS.BAL.xinmo.thresholds) || [];
    let hit = null;
    for (const t of ths) if (v >= t.min) hit = t;
    return hit ? String(hit.name).replace('心魔', '') : '';
  }

  // 手机端底部三面板 Tab（方案一）：只切 body[data-mobtab]，桌面端该属性无任何 CSS 依赖
  function syncMobTabs() {
    if (!refs.mobTabs) return;
    const cur = document.body.dataset.mobtab || 'center';
    refs.mobTabs.querySelectorAll('button[data-tab]').forEach(b => {
      b.classList.toggle('on', b.dataset.tab === cur);
      b.setAttribute('aria-pressed', String(b.dataset.tab === cur));
    });
  }
  function fmtSafe(v) { return (g.LS.util && g.LS.util.fmt) ? g.LS.util.fmt(v) : String(Math.floor(v || 0)); }
  function effectiveRealmIndexForUi() {
    const s = g.LS.S;
    if (s.path === 'xie' && g.LS.path && g.LS.path.moIndex) return g.LS.path.moIndex();
    return Math.max(0, Number(s.realm && s.realm.index) || 0);
  }
  function realmLabel(index, path) {
    const list = (path || g.LS.S.path) === 'xie' ? (g.LS.BAL.mo_realms || []) : (g.LS.BAL.realms || []);
    return (list[index] || {}).name || '?';
  }
  function realmCpMult(index, path) {
    if ((path || g.LS.S.path) !== 'xie') return 1;
    return ((g.LS.BAL.mo_realms || [])[index] || {}).cp_mult || 1;
  }
  function fmtResource(v) {
    if (v === null || v === undefined || !isFinite(v)) return '--';
    const units = [[1e32, '沟'], [1e28, '穰'], [1e24, '秭'], [1e20, '垓'], [1e16, '京'], [1e12, '兆'], [1e8, '亿'], [1e4, '万']];
    const n = Math.abs(v), sign = v < 0 ? '-' : '';
    for (const [base, unit] of units) if (n >= base) return sign + (n / base).toFixed(2) + unit;
    return sign + n.toFixed(2);
  }
  function fmtResourceById(res, v) {
    return (res === 'danyao' || res === 'xinmo' || res === 'toxic' || res === 'daoxin') ? String(Math.floor(v || 0)) : fmtResource(v);
  }
  // 丹毒提示：与 economy 的产量折损同口径（每 10 点 -3%，上限 -30%）
  function toxicHint(v) {
    const pct = Math.min(30, Math.floor((v || 0) / 10) * 3);
    return pct > 0 ? '-' + pct + '% 产量' : '';
  }

  /* ── WebAudio 合成音效（零素材） ── */
  function sfx(type) {
    if (document.hidden || !g.LS.S || !g.LS.S.settings || !g.LS.S.settings.sound) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = audioCtx || new AC();
      const t = audioCtx.currentTime;
      const o = trackSfxSource(audioCtx.createOscillator());
      const gn = audioCtx.createGain();
      o.connect(gn); gn.connect(audioCtx.destination);
      if (type === 'click') {
        o.frequency.setValueAtTime(880, t);
        gn.gain.setValueAtTime(.06, t);
        gn.gain.exponentialRampToValueAtTime(.001, t + .06);
        o.start(t); o.stop(t + .07);
      } else if (type === 'bell') {
        o.frequency.setValueAtTime(660, t);
        o.frequency.exponentialRampToValueAtTime(220, t + .9);
        gn.gain.setValueAtTime(.18, t);
        gn.gain.exponentialRampToValueAtTime(.001, t + 1);
        o.start(t); o.stop(t + 1.1);
      } else if (type === 'drum') {
        // A5 鼓点：低频下扫，垫在钟鸣里
        o.frequency.setValueAtTime(120, t);
        o.frequency.exponentialRampToValueAtTime(45, t + .35);
        gn.gain.setValueAtTime(.3, t);
        gn.gain.exponentialRampToValueAtTime(.001, t + .4);
        o.start(t); o.stop(t + .45);
      } else if (type === 'thunder') {
        // 天劫雷声：噪声爆裂 + 低频轰鸣（原用未定义的 ctx，整段被 try 吞掉 → 一直没声；改 audioCtx）
        const nctx = audioCtx;
        const nb = trackSfxSource(nctx.createBufferSource());
        const buf = nctx.createBuffer(1, Math.floor(nctx.sampleRate * .5), nctx.sampleRate);
        const dd = buf.getChannelData(0);
        for (let i = 0; i < dd.length; i++) dd[i] = (Math.random() * 2 - 1) * Math.exp(-i / (dd.length / 4));
        nb.buffer = buf;
        const nf = nctx.createBiquadFilter(); nf.type = 'lowpass'; nf.frequency.value = 900;
        const ng = nctx.createGain(); ng.gain.setValueAtTime(.4, t); ng.gain.exponentialRampToValueAtTime(.001, t + .5);
        nb.connect(nf); nf.connect(ng); ng.connect(nctx.destination);
        nb.start(t);
        const o2 = trackSfxSource(nctx.createOscillator()); o2.type = 'sine';
        o2.frequency.setValueAtTime(90, t); o2.frequency.exponentialRampToValueAtTime(38, t + .5);
        const g2 = nctx.createGain(); g2.gain.setValueAtTime(.28, t); g2.gain.exponentialRampToValueAtTime(.001, t + .55);
        o2.connect(g2); g2.connect(nctx.destination);
        o2.start(t); o2.stop(t + .6);
      } else if (type === 'breakfail') {
        // 冲关失败：一声闷锣——低沉下坠，尾音散在风里（与成功的清钟+鼓点区分开）
        o.type = 'triangle';
        o.frequency.setValueAtTime(200, t);
        o.frequency.exponentialRampToValueAtTime(74, t + 1.1);
        gn.gain.setValueAtTime(.24, t);
        gn.gain.exponentialRampToValueAtTime(.001, t + 1.25);
        o.start(t); o.stop(t + 1.3);
      } else if (type === 'shihuo') {
        // 走火入魔：闷锣之上再叠一层气逆的沙哑嘶声，比普通失败更凶
        o.type = 'triangle';
        o.frequency.setValueAtTime(150, t);
        o.frequency.exponentialRampToValueAtTime(52, t + 1.3);
        gn.gain.setValueAtTime(.26, t);
        gn.gain.exponentialRampToValueAtTime(.001, t + 1.45);
        o.start(t); o.stop(t + 1.5);
        const sctx = audioCtx;
        const sb = trackSfxSource(sctx.createBufferSource());
        const sbuf = sctx.createBuffer(1, Math.floor(sctx.sampleRate * .7), sctx.sampleRate);
        const sd = sbuf.getChannelData(0);
        for (let i = 0; i < sd.length; i++) sd[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sd.length / 5)) * .6;
        sb.buffer = sbuf;
        const sf = sctx.createBiquadFilter(); sf.type = 'bandpass'; sf.frequency.value = 420; sf.Q.value = .8;
        const sg = sctx.createGain(); sg.gain.setValueAtTime(.16, t); sg.gain.exponentialRampToValueAtTime(.001, t + .7);
        sb.connect(sf); sf.connect(sg); sg.connect(sctx.destination);
        sb.start(t);
      } else if (type === 'guqin') {
        o.frequency.setValueAtTime(440, t);
        o.frequency.linearRampToValueAtTime(660, t + .25);
        gn.gain.setValueAtTime(.1, t);
        gn.gain.exponentialRampToValueAtTime(.001, t + .5);
        o.start(t); o.stop(t + .55);
      }
    } catch (e) { /* 音效失败不影响游戏 */ }
  }

  /* ── 引用缓存与事件绑定 ── */
  function initRefs() {
    // 重新初始化（转生/存档导入等路径）前先清理旧的自动吐纳计时器，避免叠加成疯狂连点。
    if (breathAutoTimer) { clearInterval(breathAutoTimer); breathAutoTimer = null; }
    refs.resRows = {};
    document.querySelectorAll('.res-row').forEach(row => {
      refs.resRows[row.dataset.res] = { val: row.querySelector('.res-val'), rate: row.querySelector('.res-rate') };
    });
    refs.equipWeapon = $id('equip-weapon');
    refs.equipWeaponRow = $id('equip-weapon-row');
    refs.equipTechnique = $id('equip-technique');
    refs.equipTechniqueRow = $id('equip-technique-row');
    refs.buildingList = $id('building-list');
    refs.buildingPanelTitle = $id('building-panel-title');
    refs.btnBuyAll = $id('btn-buyall');
    refs.btnBuyAllSet = $id('btn-buyall-set');
    refs.buyallMenu = $id('buyall-menu');
    refs.realmName = $id('realm-name');
    refs.daoHeart = $id('dao-heart');
    refs.gameDate = $id('game-date');
    refs.realTime = $id('real-time');
    refs.xpFill = $id('xp-fill');
    refs.xpText = $id('xp-text');
    refs.xpBar = $id('xp-bar');
    refs.taichiMonk = $id('taichi-monk');
    refs.btnBreath = $id('btn-breath');
    refs.btnBreak = $id('btn-break');
    refs.btnPill = $id('btn-pill');
    refs.btnSettings = $id('btn-settings');
    refs.btnCodex = $id('btn-codex');
    refs.btnHelp = $id('btn-help');
    refs.btnPillHouse = $id('btn-pillhouse');
    refs.btnRebirth = $id('btn-rebirth');
    // 手机端底部三面板 Tab（方案一）：窄屏一次只显示一个面板，桌面端不受影响
    refs.mobTabs = $id('mob-tabs');
    if (refs.mobTabs) {
      document.body.dataset.mobtab = document.body.dataset.mobtab || 'center';
      refs.mobTabs.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-tab]');
        if (!btn) return;
        document.body.dataset.mobtab = btn.dataset.tab;
        syncMobTabs();
        window.scrollTo(0, 0);           // 换面板即回顶，避免停在上一面板的滚动位置
        document.documentElement.scrollTop = 0;
        document.body.scrollTop = 0;
      });
      syncMobTabs();
    }
    // 洞天福地「一键升级」：反复升「等级最低且买得起」的，直到无可升
    if (refs.btnBuyAll) {
      refs.btnBuyAll.addEventListener('click', () => {
        const r = buyAllAffordable();
        const isXie = g.LS.S.path === 'xie';
        if (r.n > 0) { sfx('click'); toast((isXie ? '一键铸成 · ' : '一键升级 · ') + buyallSummary(r.by), 2600); }
        else if (r.hold) toast(r.hold, 3800);
        else toast(isXie ? '血狱根基暂无可铸' : '洞天暂无可升级');
        renderBuildings(); renderResources();
      });
    }
    // 齿轮：展开/收起一键升级的设置面板
    if (refs.btnBuyAllSet) {
      refs.btnBuyAllSet.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleBuyallMenu();
      });
    }
    if (refs.buyallMenu) {
      refs.btnBuyAllSet?.setAttribute('aria-haspopup', 'dialog');
      refs.buyallMenu.addEventListener('cancel', e => { e.preventDefault(); toggleBuyallMenu(false); });
      refs.buyallMenu.addEventListener('click', e => {
        const menu = refs.buyallMenu, rect = menu.getBoundingClientRect();
        const outside = e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
        if (e.target.id === 'bm-done' || (e.target === menu && outside)) toggleBuyallMenu(false);
      });
      refs.buyallMenu.addEventListener('change', (e) => {
        const t = e.target;
        if (!t) return;
        if (t.name === 'bm-mode') setBuyallCfg({ mode: t.value });
        else if (t.id === 'bm-stone') setBuyallCfg({ useStone: t.checked });
        else if (t.id === 'bm-danyao') setBuyallCfg({ useDanyao: t.checked });
      });
    }
    // 移动端长按菜单拦截：吐纳圆钮与面板按钮长按不再弹出系统菜单
    document.addEventListener('contextmenu', (e) => {
      if (e.target.closest('#btn-breath, #breath-wrap, button, .panel')) e.preventDefault();
    });
    // 面板按钮统一事件委托（document 级）：元素被任何方式重建/替换都不会丢绑定
    document.addEventListener('click', (e) => {
      const t = e.target.closest('#btn-market, #btn-friends, #btn-deck, #btn-help, #btn-codex, #btn-pillhouse, #btn-settings, #btn-updates, #btn-codexpage, #btn-trial, #btn-xinmo, #btn-map, #btn-quest, #btn-disciple, .map-spot');
      if (!t) return;
      if (t.id === 'btn-market') showMarket();
      else if (t.id === 'btn-map') g.LS.page.go('map');
      else if (t.id === 'btn-quest') showQuest();
      else if (t.id === 'btn-disciple') showDisciple();
      else if (t.id === 'btn-friends') showFriends();
      else if (t.id === 'btn-deck') showDeckEditor();
      else if (t.id === 'btn-help') showHelpPanel();
      else if (t.id === 'btn-codex') showCodex();
      else if (t.id === 'btn-pillhouse') showPillHouse();
      else if (t.id === 'btn-settings') showSettings();
      else if (t.id === 'btn-updates') showUpdateNotes(g.LS.CHANGELOG, { page: 'server' });
      else if (t.id === 'btn-codexpage') showCodexPage();
      else if (t.id === 'btn-trial') showTrial();
      else if (t.id === 'btn-xinmo') { if (g.LS.S.path === 'xie') showMoPanel(); else showXinmo(); }
      else if (t.dataset && t.dataset.spot && t.closest('.map-spot')) {
        const spot = t.dataset.spot;
        if (spot === 'seek') { showDiscipleSeek(); return; }
        if (['dannfang', 'market', 'arena'].indexOf(spot) !== -1) g.LS.page.go(spot);
      }
    });
    refs.logList = $id('log-list');
    refs.permList = $id('perm-list');
    refs.buffBar = $id('buff-bar');
    refs.llmDot = $id('llm-dot');
    refs.forewarn = $id('forewarn');
    refs.modalRoot = $id('modal-root');
    registerPages();
    refs.toastRoot = $id('toast-root');
    const warning = $id('save-warning');
    if (warning) warning.addEventListener('click', () => { if (!isModalOpen()) showSettings('save'); });
    refs.topbar = $id('topbar');
    refs.tintSeason = $id('tint-season');
    refs.tintDay = $id('tint-day');
    refs.bg = $id('bg');

    // 吐纳：点击 + 按住连点（每 150ms）
    let holdTimer = null;
    // 连发表现层节流：长按/自动时数值照加不差，但飘字/音效/涟漪 450ms 合并一条（消除每秒 27 次 DOM/音频风暴的卡顿）
    const burst = { on: () => uiState.holdingBreath || !!g.LS.S.auto_breath, qi: 0, xp: 0, timer: null };
    const burstFlush = () => {
      burst.timer = null;
      if (burst.qi <= 0 && burst.xp <= 0) return;
      const q = burst.qi, x = burst.xp;
      burst.qi = 0; burst.xp = 0;
      // 排队的飘字可能晚于玩家切页。结算已经完成，不给后台页面补播动画。
      if (document.hidden || g.LS.ferry?.isOpen()) return;
      sfx('click');
      if (!uiState.holdingBreath && !burst.on()) spawnRipple();
      spawnFloatText('+' + fmtSafe(q) + (g.LS.S.path === 'xie' ? ' 煞气' : ' 灵气') + (x > 0 ? ' · +' + fmtSafe(x) + ' 修为' : ''), x > 0 ? 'gold' : 'cyan');
    };
    const doBreath = (manual = false) => {
      // 多次初始化或移动端重复派发 pointer 事件时，仍保证吐纳不会超过约 8 次/秒。
      const now = Date.now();
      if (now >= breathGuardAt && now - breathGuardAt < 120) return;
      breathGuardAt = now;
      const r = g.LS.economy.breath();
      if (document.hidden || g.LS.ferry?.isOpen()) return;
      // 指针首次按下和键盘激活即刻更新入账值。自动、长按续发沿用主循环和原有表现节流。
      if (manual) {
        const s = g.LS.S;
        paintResourceValue('lingqi', s.resources.lingqi);
        if (r.xp > 0) {
          paintResourceValue('xiufu', s.resources.xiufu);
          renderTrainingProgress(s);
        }
      }
      if (burst.on()) {
        burst.qi += r.qi; burst.xp += r.xp;
        if (!burst.timer) burst.timer = setTimeout(burstFlush, 450);
        return;
      }
      sfx('click');
      spawnRipple();
      spawnFloatText('+' + fmtSafe(r.qi) + (g.LS.S.path === 'xie' ? ' 煞气' : ' 灵气'), 'cyan');
      if (r.xp > 0) spawnFloatText('+' + fmtSafe(r.xp) + ' 修为', 'gold');
    };
    let holdingPointer = null;
    const stopHold = () => {
      holdingPointer = null;
      clearInterval(holdTimer);
      uiState.holdingBreath = false;
    };
    refs.btnBreath.addEventListener('pointerdown', e => {
      if (!e.isPrimary || e.button !== 0 || holdingPointer !== null) return;
      e.preventDefault();
      holdingPointer = e.pointerId;
      uiState.holdingBreath = true;
      doBreath(true);
      holdTimer = setInterval(() => {
        if (document.hidden || isModalOpen()) { stopHold(); return; }
        doBreath();
      }, 150);
    });
    // 鼠标和触屏已经在按下时处理。键盘与辅助技术发出的 click 没有点击次数。
    refs.btnBreath.addEventListener('click', e => { if (e.detail === 0 && !isModalOpen()) doBreath(true); });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel', 'lostpointercapture']) {
      refs.btnBreath.addEventListener(ev, e => { if (e.pointerId === holdingPointer) stopHold(); });
    }
    window.addEventListener('blur', stopHold);
    window.addEventListener('pagehide', stopHold);
    document.addEventListener('visibilitychange', () => { if (document.hidden) stopHold(); });
    // 自动吐纳拨钮：拨开=每 150ms 一次（与手动长按同节奏），关=立即停；手动长按仍可用（两者并存）
    const autoT = document.getElementById('auto-breath');
    if (autoT) {
      // 转生会换掉整份状态。注销旧世的长按、自动计时与尚未冒出的飘字。
      let owner = null;
      syncBreath = () => {
        const active = !!g.LS.S.auto_breath;
        if (owner === g.LS.S && !!breathAutoTimer === active && autoT.checked === active) return;
        if (owner !== g.LS.S) {
          stopHold();
          clearTimeout(burst.timer);
          burst.qi = burst.xp = 0;
          burst.timer = null;
          breathGuardAt = 0;
          owner = g.LS.S;
        }
        autoT.checked = active;
        clearInterval(breathAutoTimer);
        breathAutoTimer = null;
        if (active) breathAutoTimer = setInterval(() => {
          if (owner !== g.LS.S || !owner.auto_breath) { syncBreath(); return; }
          doBreath();
        }, 150);
        refs.btnBreath.classList.toggle('auto-on', active);
      };
      syncBreath();
      autoT.addEventListener('change', () => {
        g.LS.S.auto_breath = autoT.checked;
        g.LS.save.save();
        syncBreath();
        const xie = g.LS.S.path === 'xie';
        toast(autoT.checked
          ? (xie ? '自动炼血开启——血煞自行流转。' : '自动吐纳开启——气息自行流转。')
          : (xie ? '自动炼血关闭——回归手动。' : '自动吐纳关闭——回归手动。'));
      });
    }

    refs.btnBreak.addEventListener('click', () => {
      if (isModalOpen()) return;
      if (g.LS.S.path === 'xie') {
        const moIndex = g.LS.path && g.LS.path.moIndex ? g.LS.path.moIndex() : 0;
        const need = g.LS.path && g.LS.path.moNeed ? g.LS.path.moNeed(moIndex + 1) : null;
        if (!need) { toast('魔道已至尽头。'); return; }
        if ((g.LS.S.resources.xiufu || 0) < need.xiufu || (g.LS.S.xuesha || 0) < need.xuesha) {
          toast('炼煞突破还需修为 ' + Math.max(0, Math.ceil(need.xiufu - (g.LS.S.resources.xiufu || 0))) + '、血煞 ' + Math.max(0, Math.ceil(need.xuesha - (g.LS.S.xuesha || 0))) + '。');
          return;
        }
        if (g.LS.S.bt && g.LS.S.bt.fail_cooldown_until > Date.now()) {
          toast('血气未平，稍候再试（' + Math.ceil((g.LS.S.bt.fail_cooldown_until - Date.now()) / 1000) + ' 秒）');
          return;
        }
        const result = g.LS.path.moBreakthrough();
        if (result.ok) g.LS.save.save();
        if (result.success) {
          showBreakthroughOverlay(
            '血煞贯通周身魔脉，旧壳尽裂。你踏着未散的血雾，进境「' + result.realmName + '」。',
            '血祭功成 · 血煞已炼入魔躯', result.targetIndex,
            { char: '魔', seal: '魔山' }
          );
        } else if (result.ok) {
          showFailOverlay('血祭崩散', '魔脉未能承住煞潮，修为折半，血煞也折损。退回去重聚血煞，再来叩关。', false, {
            xpLeft: Math.floor(g.LS.S.resources.xiufu || 0),
            extra: '血煞损失 ' + Math.floor(result.lostXuesha || 0)
          });
        } else {
          sfx('click'); toast(result.msg);
        }
        return;
      }
      const next = g.LS.BAL.realms[g.LS.S.realm.index + 1];
      if (!next || !next.need_xp || g.LS.S.resources.xiufu < next.need_xp) return;
      if (g.LS.S.bt && g.LS.S.bt.fail_cooldown_until > Date.now()) {
        toast('调息之中，稍候再试（' + Math.ceil((g.LS.S.bt.fail_cooldown_until - Date.now()) / 1000) + ' 秒）');
        return;
      }
      // 故人上门：出关前有未了因果的故人拦在山门外（每 karma 每世一次）
      if (!g.LS.realm.canBreakthrough()) return;
      const visitor = next.index < 10 && g.LS.events.maybeVisitor('breakthrough');
      if (visitor) {
        g.LS.S.event_state.open = visitor;
        g.LS.S.stats.events_total += 1;
        if (g.LS.save && g.LS.save.save) g.LS.save.save(); // 立即落盘：刷新后由 resumeAfterReload 恢复
        showEventModal(visitor);
        return; // 处理完上门再点突破
      }
      showBreakthroughPanel(next);
    });
    refs.btnPill.addEventListener('click', () => {
      // 用户反馈：吃丹要能自己挑——顶栏「服丹」改为进丹房页按品质选
      g.LS.page.go('dannfang');
    });
    // 面板按钮已统一走 document 事件委托（见上方），此处不再单绑以免双触发
    refs.btnRebirth.addEventListener('click', () => {
      if (!g.LS.realm.canRebirth()) { toast(g.LS.S.path === 'xie' ? '修至天魔，方见轮回之门。' : '修至化神，方见轮回之门。'); return; }
      showRebirthPanel();
    });
  }

  function spawnRipple() {
    const wrap = refs.btnBreath.parentElement;
    const el = document.createElement('span');
    el.className = 'ripple';
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 720);
  }

  /** A4 飘字：圈正上方生成、随机水平散开、上浮缓慢淡出（灵气青 / 修为金） */
  function spawnFloatText(text, kind) {
    if (!refs.btnBreath) return;
    if (g.LS.ambient && g.LS.ambient.isReduced && g.LS.ambient.isReduced()) return;
    const el = document.createElement('span');
    el.className = 'float-num' + (kind === 'gold' ? ' gold' : '');
    el.textContent = text;
    // 随机水平散开 ±70px，多个并发不叠字
    el.style.marginLeft = (Math.random() * 140 - 70) + 'px';
    refs.btnBreath.parentElement.appendChild(el);
    setTimeout(() => el.remove(), 1150);
  }

  /** A4：资源值跨整千/整万时弹跳一次 */
  function popIfMilestone(el, v) {
    const step = v >= 1e4 ? 1e4 : 1e3;
    const k = Math.floor(Math.abs(v) / step);
    const key = el.className + k;
    if (lastStr['pop_' + key] === undefined) { lastStr['pop_' + key] = true; return; }
    if (lastStr['popMilestone_' + (el.id || el.className)] !== String(k)) {
      lastStr['popMilestone_' + (el.id || el.className)] = String(k);
      el.classList.remove('num-pop');
      void el.offsetWidth; // 重启动画
      el.classList.add('num-pop');
      setTimeout(() => el.classList.remove('num-pop'), 220);
    }
  }

  /* ── 资源栏（脏比对） ── */
  function renderEquipmentSummary() {
    if (!refs.equipWeapon || !refs.equipTechnique) return;
    const s = g.LS.S;
    const cul = (g.LS.BAL && g.LS.BAL.cultivation) || {};
    const weapon = (cul.weapons || []).find(x => x.id === (s.equip && s.equip.weapon));
    const technique = (cul.techniques || []).find(x => x.id === (s.equip && s.equip.technique));
    const renderOne = (kind, item, valueEl, rowEl) => {
      const value = item ? item.name + (item.element ? ' · ' + item.element : '') : '未装备';
      if (lastStr['equip_' + kind] !== value) {
        valueEl.textContent = value;
        valueEl.title = value;
        lastStr['equip_' + kind] = value;
      }
      if (rowEl) {
        const tip = item
          ? (kind === 'weapon' ? '当前法宝：' : '当前功法：') + (item.grade ? item.grade + '品 · ' : '') + value + (item.desc ? '\n' + item.desc : '')
          : (kind === 'weapon' ? '当前尚未装备法宝' : '当前尚未主修功法');
        if (rowEl.dataset.tip !== tip) rowEl.dataset.tip = tip;
      }
    };
    renderOne('weapon', weapon, refs.equipWeapon, refs.equipWeaponRow);
    renderOne('technique', technique, refs.equipTechnique, refs.equipTechniqueRow);
  }

  // 与定时绘制共用数值格式、颜色及缓存，避免下一拍为同一值重复触发动画。
  function paintResourceValue(res, v) {
    const r = refs.resRows[res];
    if (!r) return;
    const str = fmtResourceById(res, v);
    if (lastStr['v_' + res] !== str) {
      if (lastStr['v_' + res] !== undefined) {
        r.val.classList.add('tick-flash');
        setTimeout(((el) => () => el.classList.remove('tick-flash'))(r.val), 180);
        popIfMilestone(r.val, v); // 跨整千/整万弹跳
      }
      r.val.textContent = str;
      if (res === 'toxic') r.val.style.color = v >= 30 ? 'var(--cinnabar)' : '';   // 与丹房同口径：30 起标红
      lastStr['v_' + res] = str;
    }
  }

  function renderResources() {
    const s = g.LS.S;
    const eco = g.LS.economy;
    const isXie = s.path === 'xie';
    for (const res in refs.resRows) {
      const r = refs.resRows[res];
      // 丹药行显示细分库存总数（各品类丹药之和）；心魔行显示心境计量（0~100，非资源产量）
      const v = res === 'xinmo' ? (s.xinmo || 0)
        : res === 'daoxin' ? Math.trunc(s.dao_heart || 0)
        : res === 'toxic' ? Math.floor(s.pill_toxic || 0)
: res === 'xuesha' ? Math.floor(s.xuesha || 0)
        : res === 'lingshi' ? Math.floor(s.resources.lingshi || 0)
        : (res === 'danyao' && eco.pillTotal ? eco.pillTotal() : (s.resources[res] || 0));
      paintResourceValue(res, v);
      const rate = (res === 'xinmo' || res === 'toxic' || res === 'daoxin' || res === 'xuesha') ? (res === 'xuesha' && isXie && g.LS.path ? g.LS.path.xueshaRate() : 0) : eco.computePerSecond(res);
      const rStr = res === 'xinmo' ? xinmoStage(s.xinmo || 0)
        : res === 'daoxin' ? ''
        : res === 'toxic' ? toxicHint(s.pill_toxic || 0)
        : res === 'xuesha' ? (rate > 0 ? fmtResource(rate) + '/秒' : '')
        : (rate > 0 ? fmtResource(rate) + '/秒' : '');
      if (lastStr['r_' + res] !== rStr) { r.rate.textContent = rStr; lastStr['r_' + res] = rStr; }
    }
    document.querySelectorAll('[data-live-resource]').forEach(el => {
      const res = el.dataset.liveResource;
      let value;
      if (res === 'danyao') value = eco.pillTotal ? eco.pillTotal() : (s.resources.danyao || 0);
      else if (res === 'toxic') value = s.pill_toxic || 0;
      else if (res === 'xinmo') value = s.xinmo || 0;
      else value = s.resources[res] || 0;
      const text = fmtResourceById(res, value);
      if (el.textContent !== text) el.textContent = text;
    });
    document.querySelectorAll('[data-market-cost]').forEach(btn => {
      const scarce = (s.resources.lingshi || 0) < Number(btn.dataset.marketCost || 0);
      if (btn.disabled !== scarce) btn.disabled = scarce;
    });
    renderEquipmentSummary();
    checkHints(); // 概念即遇即讲
    updateBuffBar();
  }

  function updateBuffBar() {
    if (!refs.buffBar) return;
    const now = Date.now();
    const buffs = (g.LS.S.buffs || []).filter(b => b.ts_end > now);
    const sig = buffs.map(b => (b.id || 'b') + ':' + Math.ceil((b.ts_end - now) / 1000)).join('|');
    if (lastStr.buffBar === sig) return;
    lastStr.buffBar = sig;
    refs.buffBar.innerHTML = '';
    for (const b of buffs) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'buff-chip';
      chip.style.cursor = 'pointer';
      const left = Math.ceil((b.ts_end - now) / 1000);
      // 悬停详情：来源与具体效果（用户反馈：状态看不懂）
      const detail = BUFF_DETAIL[b.id] || { name: b.name || '状态', txt: '' };
      chip.title = detail.name + '：' + detail.txt + '（剩 ' + left + ' 秒）';
      const multTxt = (b.mult && b.mult > 1 ? '×' + b.mult.toFixed(1) + ' ' : '') + (b.click_mult ? '点击×' + b.click_mult.toFixed(0) + ' ' : '');
      chip.textContent = (detail.badge || b.name || '状态') + ' ' + multTxt + left + 's';
      chip.addEventListener('click', () => toast(detail.name + '：' + detail.txt + '（剩 ' + left + ' 秒）', 2800));
      refs.buffBar.appendChild(chip);
    }
  }

  /* ── 建筑面板（结构只在解锁/购买时重建） ── */

  /* 魔道 12 座建筑与正道 12 座一一镜像，复用正道 symbol 作图标（index.html 只定义了正道那套） */
  const MO_ICON = {
    xuechi: 'ic-tunafa', xuetian: 'ic-lingtian', xuequan: 'ic-lingquan',
    xueshafang: 'ic-fangshi', lianxuedanlu: 'ic-liandanlu', xuezhuang: 'ic-jianzhong',
    xueyaoyuan: 'ic-yaoyuan', hunhfan: 'ic-cangjingge', wanmofen: 'ic-hushanzhen',
    lianhungu: 'ic-lingshoulan', xuefu: 'ic-dongfu', wanxuejianzhen: 'ic-zhuxianjianzhen',
    xuedian: 'ic-zhuxianjianzhen', moguzhan: 'ic-dongfu', jiemota: 'ic-hushanzhen'
  };

  function buildingUnlockSig() {
    const isXie = g.LS.S.path === 'xie';
    const defs = isXie ? (g.LS.BAL.mo_buildings || []) : (g.LS.BAL.buildings || []);
    const levels = isXie ? (g.LS.S.mo_buildings_level || {}) : g.LS.S.buildings;
    return defs.map(b => b.id + ':' + (levels[b.id] || 0) + ':' + (buildingUnlocked(b, isXie) ? 1 : 0)).join(',');
  }

  function buildingUnlocked(def, isXie) {
    return isXie && g.LS.path ? g.LS.path.buildingUnlocked(def) : (def.unlock_realm || 0) <= g.LS.S.realm.index;
  }

  function buildingLockText(def, isXie) {
    const bal = g.LS.BAL, s = g.LS.S;
    if (isXie) {
      const moIndex = g.LS.path && g.LS.path.moIndex ? g.LS.path.moIndex() : ((s.mo_realm && s.mo_realm.index) || s.mo_realm_index || 0);
      if (def.unlock_mo_realm != null && moIndex < def.unlock_mo_realm) {
        const realm = (bal.mo_realms || [])[def.unlock_mo_realm];
        return '魔道境界「' + (realm ? realm.name : def.unlock_mo_realm) + '」解锁';
      }
      return '尚未解锁';
    }
    if ((def.unlock_realm || 0) > s.realm.index) {
      const realm = (bal.realms || [])[def.unlock_realm];
      return '「' + (realm ? realm.name : '') + '」境解锁';
    }
    return '尚未解锁';
  }

  /**
   * 一键升级（2026-09-19）：反复挑「当前等级最低且买得起」的洞天升上去，
   * 直到没有任何可升级的为止。
   * 依据：成本 = 首级成本 × 增长系数^等级（指数上涨），所以等级最低的那栋
   * 下一级的「单位成本收益」最高；实测该顺序与逐次算性价比的最优解
   * 元婴前完全一致、化神后差 1.3%，且优于作者 sim 的顺序表。
   */
  /** 一键升级设置: { mode:'all'|'one'|'pill', useStone, useDanyao } —— 默认一次花光 */
  function buyallCfg() {
    const st = (g.LS.S && g.LS.S.settings && g.LS.S.settings.buyall) || {};
    return { mode: st.mode || 'all', useStone: st.useStone !== false, useDanyao: st.useDanyao !== false };
  }
  function setBuyallCfg(patch) {
    const s = g.LS.S;
    if (!s) return;
    if (!s.settings) s.settings = {};
    s.settings.buyall = Object.assign(buyallCfg(), patch);
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    syncBuyallMenu();
    renderBuildings();
  }
  function syncBuyallMenu() {
    if (!refs.buyallMenu) return;
    const cfg = buyallCfg();
    const m = refs.buyallMenu.querySelectorAll('input[name=bm-mode]');
    for (const r of m) r.checked = (r.value === cfg.mode);
    const st = refs.buyallMenu.querySelector('#bm-stone'); if (st) st.checked = cfg.useStone;
    const stoneLabel = refs.buyallMenu.querySelector('#bm-stone + span');
    if (stoneLabel) stoneLabel.textContent = g.LS.S.path === 'xie' ? '魔晶' : '灵石';
    const dn = refs.buyallMenu.querySelector('#bm-danyao'); if (dn) dn.checked = cfg.useDanyao;
    if (dn && dn.closest('.bm-opt')) dn.closest('.bm-opt').hidden = g.LS.S.path === 'xie';
    const modeAll = refs.buyallMenu.querySelector('input[value="all"] + span');
    const modeOne = refs.buyallMenu.querySelector('input[value="one"] + span');
    if (modeAll) modeAll.textContent = g.LS.S.path === 'xie' ? '能铸的都铸成' : '能买的都买了';
    if (modeOne) modeOne.textContent = g.LS.S.path === 'xie' ? '一次只淬炼一级' : '一次只升一级';
    const hint = refs.buyallMenu.querySelector('.bm-hint');
    const xie = g.LS.S.path === 'xie';
    const heading = refs.buyallMenu.querySelector('#bm-heading');
    if (heading) heading.textContent = xie ? '一键铸成设置' : '一键升级设置';
    const pill = refs.buyallMenu.querySelector('input[value="pill"] + span');
    if (pill) pill.textContent = xie ? '留一颗丹的血煞' : '留一颗丹的灵气';
    if (hint) {
      const qi = g.LS.BAL.pill?.cost_lingqi_per_pill || 50;
      hint.textContent = xie
        ? '魔晶优先铸血泉。留丹时保留' + g.LS.economy.moDanluXueshaCost() + '血煞与' + qi + '煞气。'
        : '灵石优先建坊市。留丹时保留' + qi + '灵气。';
    }
  }
  function toggleBuyallMenu(force) {
    if (!refs.buyallMenu) return;
    const open = (force === undefined) ? !refs.buyallMenu.open : !!force;
    if (open) {
      if (isModalOpen()) return;
      syncBuyallMenu();
      refs.buyallMenu.showModal();
      refs.buyallMenu.querySelector('input:checked')?.focus({preventScroll:true});
    } else if (refs.buyallMenu.open) {
      refs.buyallMenu.close();
      // 退出设置后恢复被挡下的事件、公告和招式提示。
      if (!isModalOpen()) removeModals();
    }
    if (refs.btnBuyAllSet) refs.btnBuyAllSet.classList.toggle('on', open);
  }

  // 逐栋和一键共看实际成本。null 表示原价买不起，空串表示一键可购，其他为设置所保留的资源。
  function buyallEligibility(cost, cfg, isXie) {
    const s = g.LS.S, eco = g.LS.economy;
    if (!cost) return null;
    const enough = isXie
      ? Object.keys(cost).every(key => (key === 'xuesha' ? (s.xuesha || 0) : (s.resources[key] || 0)) >= cost[key])
      : eco.canAfford(cost);
    if (!enough) return null;
    if (!cfg.useStone && cost.lingshi) return isXie ? '魔晶' : '灵石';
    if (!cfg.useDanyao && cost.danyao) return '丹药';
    if (cfg.mode === 'pill') {
      // 不放宽原来的灵气保护。魔丹实际耗血煞，还要保留一颗丹的血煞。
      if (isXie && (s.xuesha || 0) - (cost.xuesha || 0) < eco.moDanluXueshaCost()) return '炼丹的血煞';
      if ((s.resources.lingqi || 0) - (cost.lingqi || 0) < (g.LS.BAL.pill?.cost_lingqi_per_pill || 50)) {
        return isXie ? '留丹所需的煞气' : '炼丹的灵气';
      }
    }
    return '';
  }
  function buyallHoldMessage(held) {
    return '一键设置已保留' + Array.from(held).join('、') + '。点齿轮可调整。';
  }
  function buyAllAffordable() {
    const eco = g.LS.economy, bal = g.LS.BAL, s = g.LS.S;
    if (!eco || !eco.canAfford || !bal || !s) return { n: 0, by: {} };
    const cfg = buyallCfg();
    const held = new Set();
    let n = 0;
    const by = {};                                 // 建筑 id → 升了几级
    const isXie = s.path === 'xie';
    const defs = isXie ? (bal.mo_buildings || []) : (bal.buildings || []);
    const levels = () => isXie ? (s.mo_buildings_level || {}) : s.buildings;
    const income = isXie ? 'xuequan' : 'fangshi';
    while (cfg.mode !== 'one' || n < 1) {
      let pick = null;
      for (const b of defs) {
        if (!buildingUnlocked(b, isXie)) continue;
        const cost = isXie && g.LS.path ? g.LS.path.buildingCost(b.id) : eco.buildingCost(b.id);
        const reason = buyallEligibility(cost, cfg, isXie);
        if (reason !== '') {
          if (!n && reason) held.add(reason);
          continue;
        }
        const lv = levels();
        // 收入建筑与其它建筑争同一笔钱时，先确保首级产出。仍遵守币种、留丹和单次设置。
        if (!pick || (lv[b.id] || 0) < (lv[pick.id] || 0) ||
            (b.id === income && !lv[b.id] && pick.base_cost?.lingshi)) pick = b;
      }
      if (!pick) break;
      const before = levels()[pick.id] || 0;
      const bought = isXie && g.LS.path ? g.LS.path.buyBuilding(pick.id) : eco.buyBuilding(pick.id);
      const succeeded = bought === true || !!(bought && bought.ok);
      if (!succeeded || (levels()[pick.id] || 0) <= before) break;
      by[pick.id] = (by[pick.id] || 0) + 1;
      n++;
    }
    return !n && held.size ? { n, by, hold: buyallHoldMessage(held) } : { n, by };
  }

  /** 把升级明细拼成「灵田 +3、灵泉 +2」；种类超过 5 个只列前 5 并加「等」 */
  function buyallSummary(by) {
    const bal = g.LS.BAL;
    const defs = g.LS.S.path === 'xie' ? (bal.mo_buildings || []) : (bal.buildings || []);
    const rows = Object.keys(by || {}).map((id) => {
      const b = defs.find((x) => x.id === id);
      return { name: b ? b.name : id, n: by[id] };
    }).sort((a, b) => b.n - a.n);
    const shown = rows.slice(0, 5).map((r) => r.name + ' +' + r.n);
    return shown.join('、') + (rows.length > shown.length ? ' 等' : '');
  }

  function renderBuildings() {
    const bal = g.LS.BAL, s = g.LS.S, eco = g.LS.economy;
    const isXie = s.path === 'xie';
    const defs = isXie ? (bal.mo_buildings || []) : (bal.buildings || []);
    const levels = isXie ? (s.mo_buildings_level || {}) : s.buildings;
    const sig = buildingUnlockSig();
    const structureChanged = sig !== buildingSig;
    if (structureChanged) {
      buildingSig = sig;
      refs.buildingList.innerHTML = '';
      lastStr.bbtn = {};
      // 技能按钮跟卡片一起被清空重造：ab_ 缓存必须一并作废，否则脏比对会跳过写入，按钮就一直空着
      for (const k in lastStr) { if (k.indexOf('ab_') === 0) delete lastStr[k]; }
      for (const b of defs) {
        const unlocked = buildingUnlocked(b, isXie);
        const card = document.createElement('div');
        card.className = 'b-card' + (unlocked ? '' : ' locked');
        card.dataset.id = b.id;
        if (unlocked) {
          const rateTxt = b.effects.rate ? Object.keys(b.effects.rate).map(res => {
            const rn = bal.resources.find(x => x.id === res);
            const name = isXie ? ({ xuesha: '血煞', lingqi: '煞气', xiufu: '修为', lingshi: '魔晶' }[res] || res) : (rn ? rn.name : res);
            return '+' + b.effects.rate[res] + ' ' + name + '/秒/级';
          }).join('，') : (b.effects.pill_per_level ? '每级每 60 秒产 1 颗丹（耗 50 灵气/颗）' : specialEffectText(b));
          const ab = bal.active_abilities && bal.active_abilities[b.id];
          // B3 首购建议：首次买得起后追加进 tooltip
          const sug = (bal.help && bal.help.building_suggest) || {};
          const currentLevel = levels[b.id] || 0;
          const desc = b.desc || (isXie ? '魔道根基，随血煞与魔道境界逐步显化。' : '宗门产业。');
          const sugTip = (!isXie && s.first_afford_seen && s.first_afford_seen[b.id] && currentLevel === 0 && sug[b.id]) ? '\n建议：' + sug[b.id] : '';
          card.innerHTML =
            '<div class="b-head"><svg class="b-icon" viewBox="0 0 48 48"><use href="#ic-' + (MO_ICON[b.id] || b.id) + '"/></svg><span class="b-name">' + b.name + '</span><span class="b-lv">Lv.' + (levels[b.id] || 0) + '</span></div>' +
            '<div class="b-desc" data-tip="' + desc + '\n当前：' + rateTxt + sugTip + '">' + desc + '</div>' +
            '<div class="b-rate">' + rateTxt + '</div>' +
            '<button class="b-buy"></button>' +
            (ab && currentLevel > 0 ? '<button class="b-ability" data-ab="' + b.id + '"></button>' : '');
          if (newBuildingUntil[b.id] > Date.now()) {
            const badge = document.createElement('span');
            badge.className = 'new-badge';
            badge.textContent = '新';
            card.appendChild(badge);
          }
          const btn = card.querySelector('.b-buy');
          btn.addEventListener('click', () => {
            const result = isXie && g.LS.path ? g.LS.path.buyBuilding(b.id) : g.LS.economy.buyBuilding(b.id);
            if (result && result.ok !== false) sfx('click');
            renderBuildings(); renderResources();
          });
          const abBtn = card.querySelector('.b-ability');
          if (abBtn) abBtn.addEventListener('click', () => {
            const r = g.LS.economy.useAbility(b.id);
            if (r.ok) { sfx('guqin'); toast(r.msg); }
            else toast(r.reason || '暂不可用');
            renderBuildings();
          });
        } else {
          card.innerHTML = '<div class="b-head"><span class="b-name">' + b.name + '</span></div><div class="b-desc">' + buildingLockText(b, isXie) + '</div>';
        }
        refs.buildingList.appendChild(card);
      }
    }
    // 每 tick 只刷新数字与可购态
    const now = Date.now();
    let anyAffordable = false;
    const cfg = buyallCfg(), held = new Set();
    for (const card of refs.buildingList.children) {
      const b = defs.find(x => x.id === card.dataset.id);
      if (!b) continue;
      const unlocked = buildingUnlocked(b, isXie);
      if (!unlocked) continue;
      const lv = levels[b.id] || 0;
      const lvEl = card.querySelector('.b-lv');
      if (lvEl && lastStr['lv_' + b.id] !== String(lv)) { lvEl.textContent = 'Lv.' + lv; lastStr['lv_' + b.id] = String(lv); }
      const btn = card.querySelector('.b-buy');
      if (!btn) continue;
      const cost = isXie && g.LS.path ? g.LS.path.buildingCost(b.id) : eco.buildingCost(b.id);
      const reason = buyallEligibility(cost, cfg, isXie);
      const ok = reason !== null;
      if (btn.disabled !== !ok) btn.disabled = !ok;
      if (reason === '') anyAffordable = true;
      else if (reason) held.add(reason);
      const costText = isXie ? Object.keys(cost || {}).map(k => (k === 'xuesha' ? '血煞' : k === 'lingshi' ? '魔晶' : k) + ' ' + g.LS.util.fmt(cost[k])).join(' · ') : eco.costText(cost);
      const txt = (isXie ? (lv === 0 ? '铸造' : '淬炼') : (lv === 0 ? '建造' : '升级')) + ' · ' + costText;
      if (lastStr.bbtn[b.id] !== txt) { btn.textContent = txt; lastStr.bbtn[b.id] = txt; }
      // 首次买得起：只登记 first_afford_seen（tooltip 从此刻起会追加「建议」一行，玩家自己查）
      // 2026-09-19 去掉这里的 toast —— 破境解锁已有交互向导，不再用消息条把同一件事讲一遍
      if (ok && !(s.first_afford_seen || {})[b.id]) {
        if (!s.first_afford_seen) s.first_afford_seen = {};
        s.first_afford_seen[b.id] = true;
      }
      // 建筑主动技能：冷却倒计时与可用态
      const abBtn = card.querySelector('.b-ability');
      if (abBtn) {
        const def = eco.abilityDef(b.id);
        const left = eco.abilityCooldownLeft(b.id);
        const abTxt = def.name + (left > 0 ? '（' + Math.ceil(left / 1000) + 's）' : '！');
        if (lastStr['ab_' + b.id] !== abTxt) { abBtn.textContent = abTxt; lastStr['ab_' + b.id] = abTxt; }
        if (abBtn.disabled !== (left > 0)) abBtn.disabled = left > 0;
      }
      // "新"角标 30 秒到期清理
      if (newBuildingUntil[b.id] && newBuildingUntil[b.id] < now) {
        delete newBuildingUntil[b.id];
        const badge = card.querySelector('.new-badge');
        if (badge) badge.remove();
      }
    }
    if (refs.btnBuyAll) {
      const hint = !anyAffordable && held.size ? buyallHoldMessage(held) : '';
      if (refs.btnBuyAll.title !== hint) refs.btnBuyAll.title = hint;
      refs.btnBuyAll.classList.toggle('on', anyAffordable);
    }
  }

  function specialEffectText(b) {
    const e = b.effects || {};
    const parts = [];
    if (e.click_qi_per_level) parts.push('点击 +' + e.click_qi_per_level + ' 灵气/次，修为 +' + e.click_xp_per_level + '/次');
    if (e.xp_mult_per_level) parts.push('修为获取 +' + Math.round(e.xp_mult_per_level * 100) + '%/级');
    if (e.all_mult_per_level) parts.push('全局产量 +' + Math.round(e.all_mult_per_level * 100) + '%/级');
    if (e.offline_eff_per_level) parts.push('离线效率 +' + Math.round(e.offline_eff_per_level * 100) + '%/级');
    if (e.pill_speed_per_level) parts.push('炼丹效率 +' + Math.round(e.pill_speed_per_level * 100) + '%/级');
    if (e.click_mult_per_level) parts.push('+' + e.click_mult_per_level * 100 + ' 灵气/秒，点击 +' + Math.round(e.click_mult_per_level * 100) + '%/级');
    if (e.xinmo_per_min) parts.push('心魔每分钟 +' + e.xinmo_per_min + '/级');
    if (e.note && !parts.length) parts.push(e.note);
    return parts.join('，') || b.desc || '效果随建筑等级提升';
  }

  function markNewBuildings(ids) {
    (ids || []).forEach(id => { newBuildingUntil[id] = Date.now() + 30000; });
    buildingSig = ''; // 强制重建
  }

  /* ── 中央修炼区 ── */
  function renderCenter() {
    const bal = g.LS.BAL, s = g.LS.S;
    const isXie = s.path === 'xie';
    // 游戏历法（山中无甲子）+ 现实时钟 · 本世修行
    if (refs.gameDate) {
      const gd = g.LS.util.fmtGameDate(s.game_days || 0);
      if (lastStr.gameDate !== gd) { refs.gameDate.textContent = gd; lastStr.gameDate = gd; }
      const d = new Date();
      const dps = (bal.game_time && bal.game_time.day_per_second) || 1;
      const lifeDays = Math.max(0, (Date.now() - (s.rebirth_at || s.created_at)) / 1000 * dps);
      const rt = '现实 ' + d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' +
        String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') +
        ' · 本世修行 ' + g.LS.util.fmtGameDur(lifeDays);
      if (lastStr.realTime !== rt) { refs.realTime.textContent = rt; lastStr.realTime = rt; }
      // A3 天气：ambient 层按现实时间 2~5 分钟翻新（雨/雪/雾），笔记由 ambient 记录
      if (g.LS.ambient) {
        g.LS.ambient.rollWeather(s.game_days);
        // A2 墨鹤：每分钟碰一次运气
        if (!renderCenter._craneT || Date.now() - renderCenter._craneT > 60000) {
          renderCenter._craneT = Date.now();
          g.LS.ambient.maybeCrane();
        }
      }
      // 山色四时：每季从 2~3 种天时变体随机锁定一种，换季换月时换天色；现实时钟定昼夜（整页夜色主题）
      if (refs.tintSeason) {
        const monthsPerYear = (bal.game_time && bal.game_time.months_per_year) || 12;
        const dayPerMonth = (bal.game_time && bal.game_time.days_per_month) || 30;
        const monthIdx = Math.floor((s.game_days || 0) / dayPerMonth) % monthsPerYear;
        const seasonIdx = Math.min(3, Math.floor(monthIdx * 4 / monthsPerYear));
        const seasonCfg = (bal.seasons || [])[seasonIdx];
        const monthKey = monthIdx + ':' + seasonIdx;
        if (lastStr.monthIdx !== monthKey) {
          lastStr.monthIdx = monthKey;
          document.documentElement.dataset.season = ['spring', 'summer', 'autumn', 'winter'][seasonIdx];
          if (seasonCfg && seasonCfg.tints.length) {
            const pick = seasonCfg.tints[Math.floor(Math.random() * seasonCfg.tints.length)];
            refs.tintSeason.style.background = pick;
          }
        }
        // 昼夜：入夜（20 点~次日 5 点）整页切换夜色主题，黄昏一层朱砂残照
        const hh = d.getHours();
        const isNight = hh >= 20 || hh < 5;
        if (document.documentElement.classList.contains('night') !== isNight) {
          document.documentElement.classList.toggle('night', isNight);
        }
        const duskTint = (hh >= 17 && hh < 20) ? 'rgba(168,50,50,.14)' : 'rgba(0,0,0,0)';
        const dayKey = 'n' + isNight + duskTint + (hh < 8 ? ':am' : '');
        if (lastStr.day !== dayKey) {
          document.documentElement.dataset.sky = isNight ? 'night' : hh >= 17 ? 'dusk' : hh < 8 ? 'dawn' : 'day';
          refs.tintDay.style.background = duskTint;
          refs.tintDay.classList.toggle('moon', isNight);
          lastStr.day = dayKey;
        }
      }
    }
    const moIndex = isXie && g.LS.path && g.LS.path.moIndex ? g.LS.path.moIndex() : 0;
    const realm = isXie ? ((bal.mo_realms || [])[moIndex] || bal.realms[s.realm.index]) : bal.realms[s.realm.index];
    const nameStr = realm.name;
    if (lastStr.realm !== nameStr) { refs.realmName.textContent = nameStr; lastStr.realm = nameStr; }
    // 太极小人：境界排面（data-realm 0~9，特效随境界华丽）+ 中咒邪相（debuff 染黑邪雾）
    if (refs.taichiMonk) {
      const index = isXie ? moIndex : s.realm.index;
      if (refs.taichiMonk.dataset.realm !== String(index)) {
        refs.taichiMonk.dataset.realm = String(index);
      }
      const cursed = (s.buffs || []).some(b =>
        b.id === 'qihuo_debuff' || b.id === 'xinmo_debuff' ||
        b.id === 'pill_toxic_debuff' || b.id === 'chidun_debuff' || b.id === 'zhuoyuan_debuff');
      refs.taichiMonk.classList.toggle('cursed', cursed);
    }
    // 境界小层（初期/中期/后期/大圆满）+ 灵根 + 道心：三行小字
    if (refs.daoHeart) {
      const tiers = bal.daoxin.tiers || [];
      const tier = tiers.find(t => s.dao_heart >= t.min);
      const nextNeed = isXie && g.LS.path && g.LS.path.moNeed
        ? (g.LS.path.moNeed(moIndex + 1) || {}).xiufu
        : ((bal.realms[s.realm.index + 1] || {}).need_xp || 1);
      const frac0 = Math.min(0.999, (s.resources.xiufu || 0) / Math.max(1, nextNeed));
      const stageNames = ['初期', '中期', '后期', '大圆满'];
      const stage = stageNames[Math.floor(frac0 * 4)];
      const rootTxt = s.spirit_root ? '　灵根·' + escapeHtml(String(s.spirit_root.key || '') + (s.spirit_root.element || '')) : '';
      const xm = typeof s.xinmo === 'number' && s.xinmo > 0 ? '　<span style="color:var(--cinnabar)">心魔 ' + Math.floor(s.xinmo) + (s.xinmo >= 85 ? '·入魔' : s.xinmo >= 60 ? '·缠身' : s.xinmo >= 30 ? '·滋生' : '') + '</span>' : '';
      const dao = Math.trunc(s.dao_heart * 10) / 10;
      const dStr = stage + rootTxt + '　道心 ' + (dao > 0 ? '+' : '') + dao + (tier ? ' · ' + tier.name : '') + xm;
      if (lastStr.dao !== dStr) { refs.daoHeart.innerHTML = dStr; lastStr.dao = dStr; }
    }
    renderTrainingProgress(s, moIndex);
  }

  // 只更新修为条、小人和破境资格。无需重算建筑、生产速率、导航和季节背景。
  function renderTrainingProgress(s, moIndex) {
    const bal = g.LS.BAL;
    const isXie = s.path === 'xie';
    if (moIndex === undefined) moIndex = isXie && g.LS.path?.moIndex ? g.LS.path.moIndex() : 0;
    const next = isXie ? (g.LS.path && g.LS.path.moNeed ? g.LS.path.moNeed(moIndex + 1) : null) : bal.realms[s.realm.index + 1];
    const nextRealm = isXie ? ((bal.mo_realms || [])[moIndex + 1]) : next;
    const nextNeedXp = isXie && next ? next.xiufu : (next && next.need_xp);
    if (next && nextNeedXp) {
      const pct = Math.min(100, (s.resources.xiufu / nextNeedXp) * 100);
      const fillStr = pct.toFixed(1);
      if (lastStr.xpFill !== fillStr) { refs.xpFill.style.width = fillStr + '%'; lastStr.xpFill = fillStr; }
      const curRealm = isXie ? ((bal.mo_realms || [])[moIndex] || {}) : (bal.realms[s.realm.index] || {});
      const bar = curRealm.bar || ['#6b9bd1', '#3a6ba1'];
      const bgStr = 'linear-gradient(90deg, ' + bar[0] + ', ' + bar[1] + ')';
      if (lastStr.barBg !== bgStr) { refs.xpFill.style.background = bgStr; lastStr.barBg = bgStr; }
      if (refs.xpFill) refs.xpFill.classList.toggle('fast', !!uiState.holdingBreath);
      if (refs.taichiMonk) refs.taichiMonk.style.left = `calc(${fillStr}% )`;
      const full = s.resources.xiufu >= nextNeedXp;
      if (refs.xpBar) refs.xpBar.classList.toggle('full', full);
      const txt = (isXie ? '魔功修为 ' : '修为 ') + fmtSafe(s.resources.xiufu) + ' / ' + fmtSafe(nextNeedXp);
      if (lastStr.xpText !== txt) { refs.xpText.textContent = txt; lastStr.xpText = txt; }
      const cooldown = Math.max(0, Math.ceil(((s.bt?.fail_cooldown_until || 0) - Date.now()) / 1000));
      const can = !cooldown && full && (!isXie || !!(nextRealm && s.xuesha >= next.xuesha));
      refs.btnBreak.classList.toggle('hidden', isXie ? !nextRealm : !can);
      refs.btnBreak.classList.toggle('is-locked', isXie && !can);
      if (isXie) {
        const xpGap = Math.max(0, Math.ceil(nextNeedXp - (s.resources.xiufu || 0)));
        const bloodGap = Math.max(0, Math.ceil(next.xuesha - (s.xuesha || 0)));
        const tip = can ? '血祭突破至' + nextRealm.name : cooldown ? '调息中，还需 ' + cooldown + ' 秒' : '尚需修为 ' + xpGap + '、血煞 ' + bloodGap;
        if (refs.btnBreak.title !== tip) refs.btnBreak.title = tip;
      } else refs.btnBreak.removeAttribute('title');
    } else {
      const realm = isXie ? ((bal.mo_realms || [])[moIndex] || bal.realms[s.realm.index]) : bal.realms[s.realm.index];
      const fullLabel = '已至' + (realm.name || (isXie ? '天魔' : '飞升')) + '之境';
      if (lastStr.xpFill !== '100.0') { refs.xpFill.style.width = '100%'; lastStr.xpFill = '100.0'; }
      if (lastStr.xpText !== fullLabel) { refs.xpText.textContent = fullLabel; lastStr.xpText = fullLabel; }
      refs.btnBreak.classList.add('hidden');
      refs.btnBreak.classList.remove('is-locked');
      refs.btnBreak.removeAttribute('title');
      if (refs.taichiMonk) refs.taichiMonk.style.left = '100%'; // 满境小人也走到最前端
      if (refs.xpBar) refs.xpBar.classList.add('full');
    }
  }

  /* ── 见闻栏 ── */
  function pushLog(entry) {
    const el = document.createElement('div');
    el.className = 'log-item';
    el.innerHTML = '<span class="log-title">【' + escapeHtml(entry.title || '') + '】</span> ' +
      (entry.choice ? '<span class="log-choice">' + escapeHtml(entry.choice) + '</span> ' : '') +
      (entry.gainText ? '<span class="log-gain">' + escapeHtml(entry.gainText) + '</span>' : '');
    refs.logList.insertBefore(el, refs.logList.firstChild);
    while (refs.logList.children.length > 50) refs.logList.removeChild(refs.logList.lastChild);
  }

  function renderChronicle() {
    refs.logList.innerHTML = '';
    const log = (g.LS.S.event_state.log || []).slice(0, 5);
    for (let i = log.length - 1; i >= 0; i--) {
      pushLog({ title: log[i].title, choice: log[i].choice });
    }
  }

  function fmtEl(el) {
    if (!el) return '无相';
    if (el === 'root') return '随灵根';
    return Array.isArray(el) ? el.join('·') : String(el);
  }

  function battleCardEffectText(card, options) {
    const opts = options || {};
    const compact = !!opts.compact;
    const read = (snake, camel) => card[snake] != null ? card[snake] : card[camel];
    const parts = [];
    const dmg = read('dmg', 'dmg');
    const heal = read('heal', 'heal');
    const shield = read('shield', 'shield');
    const lifesteal = read('lifesteal_pct', 'lifestealPct') || 0;
    const blockHeal = read('block_heal_pct', 'blockHealPct') || 0;
    const blockHealFlat = read('block_heal', 'blockHeal') || 0;
    const thorns = read('thorns_pct', 'thornsPct') || 0;
    const apDrain = read('ap_drain', 'apDrain') || 0;
    const apNext = read('ap_next', 'apNext') || 0;
    const offeringGain = read('blood_offering_gain', 'bloodOfferingGain') || 0;
    const hpCost = read('hp_cost_pct', 'hpCostPct') || 0;
    const offeringLayers = read('blood_offering', 'bloodOffering') || 0;
    if (dmg) parts.push('杀 ' + dmg);
    if (heal) parts.push('回 ' + heal);
    if (shield) parts.push('护 ' + shield);
    if (lifesteal) {
      const effectiveSteal = opts.runtime ? lifesteal * (1 + 0.5 * offeringLayers) : lifesteal;
      parts.push((compact ? '吸血 ' : '回伤害 ') + effectiveSteal + '%');
    }
    if (blockHeal) parts.push((compact ? '护伤回血 ' : '挡伤回 ') + blockHeal + '%');
    if (blockHealFlat) parts.push((compact ? '盾未破回 ' : '盾未破回气 ') + blockHealFlat);
    if (thorns) parts.push((compact ? '反伤 ' : '罡气反伤 ') + thorns + '%');
    if (apDrain) parts.push((compact ? '夺点 -' : '下次调息 -') + apDrain + (compact ? '' : ' 行动点'));
    if (apNext) parts.push((compact ? '蓄点 +' : '下次调息 +') + apNext + (compact ? '' : ' 行动点'));
    if (offeringGain) parts.push('血祭 +' + offeringGain + (compact ? '' : '层'));
    if (read('pierce', 'pierce')) parts.push('破罡');
    if (hpCost) parts.push((compact ? '耗血 ' : '当前血 -') + hpCost + '%');
    if (opts.includeCooldown && card.cd) parts.push('冷却 ' + card.cd + ' 回合');
    return parts.join(compact ? '，' : ' · ') || '调整气息';
  }
  function escapeHtml(t) {
    return String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* ── 福泽栏 ── */
  function renderPermList() {
    const s = g.LS.S;
    const totalPct = Math.round((s.perm_bonus.all || 0) * 100);
    const counts = {};
    (s.prestige.bought || []).forEach(id => { counts[id] = (counts[id] || 0) + 1; });
    const names = Object.keys(counts).map(id => {
      const u = g.LS.BAL.prestige.upgrades.find(x => x.id === id);
      if (!u) return id;
      const maxLv = u.max_lv || 1;
      return u.name + (maxLv > 1 ? ' ' + counts[id] + '/' + maxLv + '重' : '');
    });
    const legacy = s.heirloom;
    const legacyText = legacy ? ({
      keep: '初始灵气 ×1.2，传承点 ×1.1', elder: '修为速度 ×1.08，灵根机缘 +15%', wander: '仙品权重 +2，奇遇间隔 ×0.9，传承点 ×1.15', seclude: '点击产量 ×1.15，突破成功率 +3%'
    }[Object.keys(legacy)[0]] || '代际遗泽') : '';
    const html = '<div class="perm-total">永久加成：+' + totalPct + '%</div>' +
      (legacyText ? '<div class="perm-item">本世遗泽：' + escapeHtml(legacyText) + '</div>' : '') +
      names.map(n => '<div class="perm-item">· ' + escapeHtml(n) + '</div>').join('');
    if (lastStr.perm !== html) { refs.permList.innerHTML = html; lastStr.perm = html; }
  }

  /* ── LLM 状态灯 ── */
  const LLM_TIPS = {
    ok: '仙缘已至：方舟 {model} 连接正常，奇遇由活水生成。',
    degraded: '仙缘在途：方舟暂时不应（超时或限流），本次奇遇由内置池出题，稍后自动恢复。',
    off: '云深不知处：未配置密钥或本地代理未启动，奇遇由内置池出题，玩法不受影响。'
  };
  function setLLMStatus(st, modelName) {
    if (!refs.llmDot) return;
    refs.llmDot.className = 'dot ' + st;
    refs.llmDot.dataset.tip = g.LS.offlineOnly ? '离线版使用内置奇遇，不访问网络。'
      : !g.LS.S.settings.llm_enabled ? '内置奇遇已启用。可在设置中选用 AI 动态奇遇。'
      : (LLM_TIPS[st] || LLM_TIPS.off).replace('{model}', modelName || 'GLM 模型');
  }

  function setForewarn(v) { refs.forewarn.classList.toggle('hidden', !v); }

  /* ── 弹窗基建 ── */
  function isModalOpen() {
    return pendingBreakthrough || !!refs.buyallMenu?.open || !!$id('breakthrough-overlay') || !!refs.modalRoot?.children.length;
  }
  function makeModal(onMaskClose) {
    const mask = document.createElement('div');
    mask.className = 'modal-mask';
    const card = document.createElement('div');
    card.className = 'modal-card';
    mask.appendChild(card);
    // 点遮罩空白关闭（事件弹窗传入「离去」回调）
    mask.addEventListener('click', (e) => {
      if (e.target === mask && mask.dataset.lockBackdrop !== '1' && onMaskClose) onMaskClose();
    });
    refs.modalRoot.appendChild(mask);
    return { mask, card };
  }
  function removeModals(skipQueued) {
    refs.modalRoot.innerHTML = '';
    if (!skipQueued && queuedDiscipleRecruit.length) {
      const next = queuedDiscipleRecruit.shift();
      setTimeout(() => showDiscipleRecruit(next.candidates, next.options), 80);
      return;
    }
    // 启动弹窗不轮询；当前弹窗释放后，按「招式录 → 更新公告」尝试一次。
    if (pendingDeckPrompt) setTimeout(tryShowScheduledDeckPrompt, 60);
    else if (pendingUpdateNotes) setTimeout(tryShowScheduledUpdate, 60);
    // 模态释放后把事件队列交给 pumpQueue 接管：战斗/面板关闭后，排队事件自然接着弹
    const st = g.LS.S && g.LS.S.event_state;
    if (st && !st.open && Array.isArray(st.queue) && st.queue.length && !isModalOpen()) {
      setTimeout(() => { if (g.LS.events && g.LS.events.pumpQueue) g.LS.events.pumpQueue(0); }, 120);
    }
  }

  // 已经进入 open 的事项如果被另一个面板打断，仍应等原玩家亲自处理。
  function resumeIfInterrupted(mask, entry) {
    if (!entry || typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => {
      if (mask.isConnected) return;
      observer.disconnect();
      if (g.LS.S.event_state.open === entry) g.LS.events.deferOpen(entry);
    });
    observer.observe(refs.modalRoot, { childList: true });
  }

  /* 兼容早期存档中的离线候选。 */
  function showEventPicker(list, onPick, opts) {
    sfx('guqin');
    removeModals();
    const o = opts || {};
    const { mask, card } = makeModal(null);
    const pick = g.LS.S.event_state.open;
    resumeIfInterrupted(mask, pick);
    card.classList.add('ev-pick');
    card.innerHTML =
      '<div class="modal-title">' + '<span class="rarity-tag tag-offline">离线归来</span>' + escapeHtml(o.title || '山 门 来 报') + '</div>' +
      '<div class="modal-desc">' + escapeHtml(o.desc || '今日山中同时起了这么几桩事——你想先看哪一件？') + '</div>' +
      list.map(it =>
        '<button class="ev-option tactic-row ev-pick-row" data-pick-key="' + escapeHtml(it.key) + '">' +
          (it.pool ? eventKindHtml({ pool: it.pool }) : '') +
          '<b>' + escapeHtml(it.title) + '</b>' +
          (it.desc ? '　<span class="ev-pick-desc">' + escapeHtml(it.desc) + '</span>' : '') +
        '</button>').join('');
    card.querySelectorAll('[data-pick-key]').forEach(b => b.addEventListener('click', () => {
      if (!mask.isConnected || g.LS.S.event_state.open !== pick) return;
      const key = b.dataset.pickKey;
      removeModals();
      onPick(key);
    }));
  }

  /* ── 奇遇弹窗（不暂停产量） ── */
  /* 离门抉择的每个按钮都必须写清代价，否则「追」与「不追」仍是盲选。
     代价数字全部读 disciples.costSpec()，此处不写死。
     2026-09-26 改为返回纯文本：代价与「心魔不足」合并进同一条 .ev-note，
     否则两个块级 <small> 会各占一行、把弹窗顶出一屏（见 ev-option 的行高预算）。 */
  function leaveChoiceText(fx) {
    if (!fx || !g.LS.disciples.costSpec) return '';
    const s = g.LS.S || {};
    const isXie = s.path === 'xie';
    if (fx.retain) {
      const L = g.LS.disciples.costSpec().leave;
      if (isXie) return '血煞 +' + L.retainXuesha + '，强押带回，疑心尽消';
      const floor = (g.LS.BAL.dao_heart && g.LS.BAL.dao_heart.min) != null ? g.LS.BAL.dao_heart.min : -100;
      const atFloor = (s.dao_heart || 0) - L.retainDaoxin <= floor;
      return (atFloor ? '道心已尽，追回不另折道心' : '道心 −' + L.retainDaoxin) + '，疑心尽消';
    }
    if (fx.leave) return '任其离去，疑心不可复转';
    if (fx.calm) return '疑心 −' + fx.calm + '，人留下但未必全消';
    return '';
  }

  /* ── 事件身份：类别 / 来路 / 涉事弟子（2026-09-26）────────────────────
     第一版打的是 balance.json 里的池名（山门琐事/丹剑之道/虚空见闻/魔心暗涌…），
     玩家反馈太绕：「我还是不知道这是什么事」。改为四级直白判定——

        弟子因果   pool=DISCIPLE            这条因果落在某个弟子身上
        离线归来   pool=OFFLINE / source=offline  你不在山上的这段日子
        魔道事件   pool=DARK / path=xie      魔道这条路上的事
        普通事件   其余全部

     稀有度（凡灵珍仙）保留：那是"这事多大"，与"这是什么事"是两个维度。
     道路标签被"魔道事件/普通事件"涵盖，不再单列。
     判定只认 pool/path/source 三处现成字段，不新增状态、不猜文案。 */
  const EVENT_KIND = {
    disciple: { label: '弟子因果', cls: 'tag-disciple' },
    offline: { label: '离线归来', cls: 'tag-offline' },
    xie: { label: '魔道事件', cls: 'tag-xie' },
    plain: { label: '普通事件', cls: 'tag-plain' }
  };
  const SOURCE_TAG = {
    offline: '离山', visitor: '登门', dream: '托梦', chain: '续',
    builtin: null, llm: 'AI 执笔'
  };

  /* 事件类别判定。主弹窗、离线选单、离线结算单三处共用同一个函数，
     免得同一个事件在不同界面上顶着两套类别。 */
  function eventKindKey(ev) {
    if (!ev) return 'plain';
    if (ev.pool === 'DISCIPLE') return 'disciple';
    if (ev.pool === 'OFFLINE' || ev.source === 'offline') return 'offline';
    if (ev.pool === 'DARK' || ev.path === 'xie') return 'xie';
    return 'plain';
  }
  function eventKindHtml(ev) {
    const k = EVENT_KIND[eventKindKey(ev)] || EVENT_KIND.plain;
    return '<span class="rarity-tag ' + k.cls + '">' + k.label + '</span>';
  }

  /* 事件头行的标签组：稀有度 + 类别 + 来路 + 隔世。
     过去这些全塞在标题里，而倒计时是 position:absolute 压在右上，
     标签一多就把标题挤换行、还会撞上倒计时。 */
  function renderEventTags(ev) {
    let html = '<span class="rarity-tag">' + escapeHtml(ev.rarity || '凡') + '</span>';
    html += eventKindHtml(ev);
    const src = SOURCE_TAG[ev.source];
    if (src) html += '<span class="rarity-tag tag-src">' + escapeHtml(src) + '</span>';
    if (ev.builtinTags && ev.builtinTags.some(t => g.LS.events.isPastLife(t.key))) {
      html += '<span class="rarity-tag ev-badge-chain">隔世</span>';
    }
    return html;
  }

  /* 弟子因果写明落在谁身上，省得玩家猜这条事件跟他有没有关系 */
  function discipleTargetLine(id) {
    const d = g.LS.disciples && g.LS.disciples.byId ? g.LS.disciples.byId(id) : null;
    const name = d ? d.name : null;
    if (!name) return '';
    return '<div class="ev-target-line">涉 ' + escapeHtml(name) + '　—　这条因果落在TA身上</div>';
  }

  /* 每个选项的奖励预览。opt.slot 在弹窗之前就已经由 rollSlots 预掷定了，
     describeGain(slot) 不带 applied 也能读出数值，所以这里是纯展示：
     不结算、不重掷，玩家看到的就是点下去会拿到的东西。
     措辞按槽型分：负槽是「代价」，E 槽（因果）是叙事后果、不加「得」字。
     2026-09-26 改为 <span>：与选项文字同一行右侧，避免每个选项多占一行。 */
  const SLOT_PREFIX = { A: '得 ', B: '代价 ', C: '得 ', D: '得 ', E: '', F: '代价 ' };
  function slotPreview(slot) {
    if (!slot || !g.LS.events || !g.LS.events.describeGain) return '';
    const text = g.LS.events.describeGain(slot);
    if (!text) return '';
    const prefix = Object.prototype.hasOwnProperty.call(SLOT_PREFIX, slot.type) ? SLOT_PREFIX[slot.type] : '得 ';
    const bad = g.LS.events.isNegativeSlot ? g.LS.events.isNegativeSlot(slot) : false;
    return '<span class="ev-gain' + (bad ? ' is-cost' : '') + '">' + escapeHtml(prefix + text) + '</span>';
  }

  function showEventModal(ev) {
    // 事件出现与玩家打开其他面板撞车时，不抢占当前界面；放回队列，等面板关闭后再展示。
    const existing = refs.modalRoot && refs.modalRoot.querySelector('.modal-card');
    if (existing && !existing.classList.contains('event-card')) {
      g.LS.events.deferOpen(ev);
      return;
    }
    sfx('guqin');
    removeModals();
    const { mask, card } = makeModal(null); // 事件必须明确点选；点击遮罩不再误触「离去」
    card.classList.add('event-card');
    // A6 卷轴初展：横卷展开仪式（500ms 锁死；仙品先一道朱线扫过）
    mask.classList.add('scroll-open');
    if ((ev.rarity || '') === '仙') {
      const sweep = document.createElement('div');
      sweep.className = 'cinnabar-sweep';
      card.appendChild(sweep);
    }
    card.classList.add('rarity-' + (ev.rarity || '凡'));
    const fullTag = renderEventTags(ev);
    // 三世缘：本幕涉及前几世结缘的故人 → 隔世标 + 前缀一行
    const pastLife = ev.builtinTags && ev.builtinTags.some(t => g.LS.events.isPastLife(t.key));
    // 标签与倒计时同处头行：标签不再挤在标题里，标题恢复整宽恒定单行。
    // 此前 3~4 个标签 + padding-right:52px 会把标题顶成两行并撞上倒计时。
    card.innerHTML =
      '<div class="ev-head"><div class="ev-head-tags">' + fullTag + '</div>' +
      '<div class="ev-countdown" id="ev-cd"></div></div>' +
      '<div class="modal-title">' + escapeHtml(ev.title) + '</div>' +
      (pastLife ? '<div class="past-life-line">（前尘旧影，依稀是故人来。）</div>' : '') +
      '<div class="modal-desc">' + escapeHtml(ev.desc) + '</div>' +
      (ev.target_disciple_id ? discipleTargetLine(ev.target_disciple_id) : '');
    for (const opt of ev.options) {
      if (ev.no_choice && opt.key !== 'A') continue;   // 离线事件不给选择，只留一个「知道了」
      const btn = document.createElement('button');
      btn.className = 'ev-option' + (opt.key === 'C' ? ' ev-leave' : '');
      // 选项不再挂效果方向标签（势/仁/益/耗/恒/缘/异/贪 一律去掉，2026-09-21 玩家口径）
      const tail = (opt.key === 'C' || ev.no_choice || ev.five_choice) ? '' : '（' + (opt.key === 'A' ? '其一' : '其二') + '）';
      const missingXinmo = opt.requires_xinmo ? Math.max(0, Math.ceil(opt.requires_xinmo - (g.LS.S.xinmo || 0))) : 0;
      if (missingXinmo) btn.classList.add('is-locked-choice');
      // 奖励与选项文字同行；「心魔不足」与离门代价合并成同一条注脚，
      // 两块各占一行会把弹窗顶出屏幕（见 tools/test-event-modal-tags.js 的高度预算）。
      const notes = [];
      if (missingXinmo) notes.push('心魔不足，还差 ' + missingXinmo + ' 点');
      const leaveText = leaveChoiceText(opt.disciple_effect || ev.disciple_effect);
      if (leaveText) notes.push(leaveText);
      btn.innerHTML =
        '<span class="ev-opt-row"><span class="ev-opt-text">' + escapeHtml(opt.text) + tail + '</span>' +
        slotPreview(opt.slot) + '</span>' +
        (notes.length ? '<small class="ev-note">' + escapeHtml(notes.join('　·　')) + '</small>' : '');
      btn.addEventListener('click', () => {
        if (card.isConnected !== false) g.LS.events.chooseOption(opt.key, ev);
      });
      card.appendChild(btn);
    }
    // 隐藏页面时暂停。涉及去留、路线等抉择时，不能让计时代替玩家选择。
    const manual = ev.critical || ev.leave_target_id || ev.id === 'ds_li_men' || ev.baseId === 'ds_li_men' ||
      ev.options.some(o => o.action);
    let left = g.LS.BAL.events.modal_timeout_s || 30;
    const cdEl = card.querySelector('#ev-cd');
    if (cdEl) cdEl.textContent = manual ? '待抉择' : left + ' 息';
    clearInterval(evTimer);
    resumeIfInterrupted(mask, ev);
    if (manual) return;
    evTimer = setInterval(() => {
      if (card.isConnected === false || g.LS.S.event_state.open !== ev) {
        clearInterval(evTimer);
        evTimer = null;
        return;
      }
      if (document.hidden) return;
      left -= 1;
      if (cdEl) cdEl.textContent = Math.max(0, left) + ' 息';
      if (left <= 0) {
        clearInterval(evTimer);
        evTimer = null;
        g.LS.events.chooseOption('C', ev);
      }
    }, 1000);
  }

  function closeEventModal() {
    clearInterval(evTimer);
    evTimer = null;
    removeModals();
  }

  /* ── 离线结算卷轴 ── */
  function showOfflinePopup(result) {
    if (!result) return;
    sfx('bell');
    const bal = g.LS.BAL;
    const t = bal.texts;
    removeModals();
    const { mask, card } = makeModal();
    card.classList.add('offline-scroll');
    const owner = g.LS.S, receipt = owner.event_state.open;
    const isCurrent = () => g.LS.S === owner && owner.event_state.open === receipt &&
      receipt && receipt.kind === 'settle' && receipt.payload === result;
    resumeIfInterrupted(mask, receipt);
    const resName = (id) => {
      if (id === 'xuesha') return '血煞';
      if (id === 'lingqi' && g.LS.S.path === 'xie') return '煞气';
      if (id === 'lingshi' && g.LS.S.path === 'xie') return '魔晶';
      const r = bal.resources.find(x => x.id === id);
      return r ? r.name : id;
    };
    let rows = '';
    const order = ['lingqi', 'xiufu', 'lingshi', 'xuesha', 'danyao'];
    for (const k of order) {
      const v = result.gains[k] || 0;
      if (Math.abs(v) < 1e-9) continue;
      rows += '<div class="offline-gain-row"><span>' + resName(k) + '</span><b class="og-' + k + '">+' + fmtSafe(v) + '</b></div>';
    }
    const durTxt = g.LS.util.fmtGameDur(result.gap * ((bal.game_time && bal.game_time.day_per_second) || 1)); // 离山游戏时长：山中无甲子
    const cappedTxt = result.capped ? '<div class="offline-capped">' + t.offline_capped_hint + '</div>' : '';
    card.innerHTML =
      '<div class="modal-title">' + '<span class="rarity-tag tag-offline">离线归来</span>' + t.offline_title + '</div>' +
      '<div class="modal-desc">你离山 ' + durTxt + '，弟子们不敢懈怠：</div>' +
      rows + cappedTxt +
      '<div class="modal-desc" style="font-size:12px;color:var(--ink-soft)">按 ' + Math.round(result.eff * 100) + '% 效率结算 ' + g.LS.util.fmtDur(result.secs) + '</div>';
    const btn = document.createElement('button');
    btn.className = 'btn-primary';
    btn.textContent = '收取';
    btn.addEventListener('click', () => {
      if (btn.disabled || !mask.isConnected || !isCurrent()) return;
      btn.disabled = true;
      // 收益在结算时已经入账。先记下已阅，刷新时不会再次弹出。
      owner.event_state.open = null;
      if (g.LS.save) g.LS.save.save();
      for (const k of order) {
        const el = card.querySelector('.og-' + k);
        if (el) tweenNumber(el, 0, result.gains[k] || 0);
      }
      setTimeout(() => {
        // 只移除离线卷轴自己的弹窗（保留玩家可能打开的其他面板，如斗法/设置）
        mask.remove();
        if (g.LS.S === owner) g.LS.events.pumpQueue(0);
      }, 520);
    });
    card.appendChild(btn);
  }

  /* ── 突破过场 ── */
  function showBreakthroughOverlay(text, gainText, realmIdx, options) {
    const opts = options || {};
    sfx('bell');
    if (g.LS.ui.sfx) sfx('drum'); // A5 鼓点：钟鸣里垫一声低沉下扫
    // 突破爆发（v0.21.2）：屏息压暗 0.48s → 一次炸亮（CSS 见 ms-upgrade.css「突破爆发特效」，单次不连闪）
    try {
      const B = document.body;
      B.classList.remove('is-holding', 'is-breaking'); // 防连触叠加残留
      B.classList.add('is-holding');
      setTimeout(() => {
        B.classList.remove('is-holding');
        B.classList.add('is-breaking');
        setTimeout(() => B.classList.remove('is-breaking'), 1400);
      }, 480);
      const owner = g.LS.S;
      pendingBreakthrough = true;
      setTimeout(() => {
        pendingBreakthrough = false;
        if (owner === g.LS.S) B.appendChild(ov);
      }, 500); // 过场画面在炸亮瞬间出现，压暗拍期间保持原画面
    } catch (e) {}
    const ov = document.createElement('div');
    ov.id = 'breakthrough-overlay';
    for (let i = 0; i < 5; i++) {
      const sp = document.createElement('span');
      sp.className = 'ink-splash';
      const size = 120 + Math.random() * 260;
      sp.style.width = size + 'px';
      sp.style.height = size + 'px';
      sp.style.left = (10 + Math.random() * 80) + '%';
      sp.style.top = (10 + Math.random() * 70) + '%';
      sp.style.animationDelay = (i * 0.12) + 's';
      ov.appendChild(sp);
    }
    // 突破雷光：金丹起每次破境天有异象——两道横向雷光扫过（渡劫以上更烈）
    if (realmIdx >= 2) {
      for (let i = 0; i < (realmIdx >= 8 ? 3 : 2); i++) {
        const lt = document.createElement('div');
        lt.className = 'bt-lightning';
        lt.style.top = (12 + i * 22 + Math.random() * 8) + '%';
        lt.style.animationDelay = (i * 0.18) + 's';
        if (realmIdx >= 8) lt.style.height = '3px';
        ov.appendChild(lt);
      }
    }
    // A5 一笔通玄：凌空大字横笔写出（clip-path 揭示模拟笔势），末了朱印落款
    const charRow = document.createElement('div');
    charRow.style.marginBottom = '14px';
    const ch = document.createElement('span');
    ch.className = 'br-write' + (realmIdx >= 7 ? ' cinnabar' : '');
    ch.textContent = opts.char || breakthroughChar(realmIdx);
    const seal = document.createElement('span');
    seal.className = 'br-seal';
    seal.textContent = opts.seal || '灵山';
    charRow.appendChild(ch);
    charRow.appendChild(seal);
    ov.appendChild(charRow);
    const div = document.createElement('div');
    div.className = 'bt-text';
    div.textContent = text || '';
    ov.appendChild(div);
    if (gainText) {
      const gt = document.createElement('div');
      gt.className = 'bt-text';
      gt.style.color = 'var(--cinnabar)';
      gt.style.fontSize = '17px';
      gt.textContent = gainText;
      ov.appendChild(gt);
    }
    const hint = document.createElement('div');
    hint.className = 'bt-hint';
    hint.textContent = '点击任意处继续';
    ov.appendChild(hint);
    // 已安排 500ms 后挂载时，不要同时立刻挂一次。否则早按关闭会被延迟回调重新挂回。
    if (!pendingBreakthrough && !ov.parentNode) document.body.appendChild(ov);
    const close = () => {
      ov.remove();
      renderAll();
      drainBtToastQueue();   // 过场看完，把排队等着的提示依次放出来
    };
    ov.addEventListener('click', close); // 用户要求：过场画面点一下才关，不自动消失（动画照常播完，看完再点）
  }

  /** 概念即遇即讲：每个关键节点首次出现时解释一句（seen_hints 去重） */
  function hintOnce(key, fallbackText) {
    const s = g.LS.S;
    if (!s.seen_hints) s.seen_hints = {};
    if (s.seen_hints[key]) return;
    s.seen_hints[key] = true;
    const hints = (g.LS.BAL.texts && g.LS.BAL.texts.hints) || {};
    toast(hints[key] || fallbackText || '', 4200);
  }
  const HINT_CHECKS = {
    first_max_xp: s => {
      if (s.path === 'xie') {
        const nx = g.LS.path.moNeed(g.LS.path.moIndex() + 1);
        return !!nx && s.resources.xiufu >= nx.xiufu && s.xuesha >= nx.xuesha;
      }
      const nx = g.LS.BAL.realms[s.realm.index + 1];
      return !!nx?.need_xp && s.resources.xiufu >= nx.need_xp;
    },
    first_pill_stock: (s) => Object.keys(s.pill_stock || {}).some(k => s.pill_stock[k] > 0),
    first_toxic: (s) => (s.pill_toxic || 0) >= 10,
    first_visitor: (s) => !!s.visitor_seen && Object.keys(s.visitor_seen).length > 0,
    first_buff: (s) => s.buffs.length > 0,
    first_rebirth_ready: (s) => s.path === 'xie'
      ? ((s.mo_realm || {}).index || 0) >= ((g.LS.BAL.mo_realms || []).length - 1)
      : s.realm.index >= (g.LS.BAL.prestige.unlock_realm_index || 4),
    first_fail: (s) => (s.bt && s.bt.fail_streak > 0) || s.first_fail_flag === true,
    first_insight: (s) => (s.chronicle_lines || []).some(l => l.indexOf('悟') !== -1),
    first_xinmo: (s) => (s.chronicle_lines || []).some(l => l.indexOf('心魔') !== -1)
  };
  function checkHints() {
    const s = g.LS.S;
    if (!s.seen_hints) return;
    for (const key in HINT_CHECKS) {
      if (!s.seen_hints[key] && HINT_CHECKS[key](s)) {
        hintOnce(key);
        break; // 一次 tick 只讲一条，不刷屏
      }
    }
  }

  /* ── A5 一笔通玄：突破大字（数据来自 help.json breakthrough_chars） ── */
  function breakthroughChar(idx) {
    const chars = (g.LS.BAL.help && g.LS.BAL.help.breakthrough_chars) || {};
    return chars[String(idx)] || chars.default || '破';
  }

  /* ── 渡劫天劫：闪电劈小人 → 成功金光升级 / 失败跪地吐血后爬起 ── */
  function playTribulation(success, done) {
    if (!refs.taichiMonk) { done(); return; }
    if (g.LS.ambient && g.LS.ambient.isReduced && g.LS.ambient.isReduced()) { done(); return; } // 降级直接出结果
    const rect = refs.taichiMonk.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const layer = document.createElement('div');
    layer.className = 'tribulation';
    // 锯齿闪电：从天顶劈到小人位置
    const segs = 6;
    let d = 'M' + (cx + 30) + ' 0';
    let y = 0, x = cx + 30;
    for (let i = 1; i <= segs; i++) {
      y = (rect.top + rect.height / 2) * (i / segs);
      x = cx + (Math.random() * 60 - 30) * (1 - i / segs);
      d += ' L' + Math.round(x) + ' ' + Math.round(y);
    }
    d += ' L' + Math.round(cx) + ' ' + Math.round(rect.top + rect.height / 2);
    layer.innerHTML =
      '<svg class="bolt" style="left:0;top:0" width="' + window.innerWidth + '" height="' + window.innerHeight + '">' +
      '<path d="' + d + '" fill="none" stroke="rgba(160,200,255,.5)" stroke-width="7" stroke-linejoin="round"/>' +
      '<path d="' + d + '" fill="none" stroke="#eef4ff" stroke-width="2.4" stroke-linejoin="round"/></svg>';
    document.body.appendChild(layer);
    sfx('thunder');
    // 两记白闪 + 闪电明灭
    const flash = (times, cb) => {
      if (times <= 0) { layer.classList.remove('flash'); cb(); return; }
      layer.classList.add('flash');
      setTimeout(() => { layer.classList.remove('flash'); setTimeout(() => flash(times - 1, cb), 110); }, 90);
    };
    flash(2, () => {
      if (success) {
        // 成功：小人金光爆盛，接飞升升级过场
        refs.taichiMonk.classList.add('cursed');
        setTimeout(() => {
          layer.remove();
          refs.taichiMonk.classList.remove('cursed');
          done();
        }, 500);
      } else {
        // 失败：小人跪地吐血，血墨溅地，片刻后站起继续
        refs.taichiMonk.classList.add('kneel');
        const useEl = refs.taichiMonk.querySelector('.monk-svg use');
        if (useEl) useEl.setAttribute('href', '#taichi-monk-kneel');
        const wrap = refs.taichiMonk.parentElement;
        for (let i = 0; i < 3; i++) {
          const bd = document.createElement('span');
          bd.className = 'blood-drop';
          bd.style.left = (rect.left + rect.width / 2 + (i - 1) * 10 + Math.random() * 8) + 'px';
          bd.style.top = (rect.top + 8) + 'px';
          wrap.appendChild(bd);
          setTimeout(((el) => () => el.remove())(bd), 850);
        }
        setTimeout(() => {
          if (useEl) useEl.setAttribute('href', '#taichi-monk');
          refs.taichiMonk.classList.remove('kneel');
          layer.remove();
          done();
        }, 1400);
      }
    });
  }

  /* ── 突破失败 / 走火入魔过场（暗色水墨，数值代价显式呈现） ── */
  function showFailOverlay(title, text, isQihuo, details) {
    sfx(isQihuo ? 'shihuo' : 'breakfail');   // 失败另有一声闷锣/气逆声：与成功的清钟分得开（2026-09-21）
    const ov = document.createElement('div');
    ov.id = 'breakthrough-overlay';
    ov.style.background = isQihuo ? '#2b2222' : '#3a3330';
    for (let i = 0; i < 5; i++) {
      const sp = document.createElement('span');
      sp.className = 'ink-splash';
      const size = 120 + Math.random() * 260;
      sp.style.width = size + 'px';
      sp.style.height = size + 'px';
      sp.style.left = (10 + Math.random() * 80) + '%';
      sp.style.top = (10 + Math.random() * 70) + '%';
      sp.style.animationDelay = (i * 0.12) + 's';
      sp.style.background = 'radial-gradient(circle, rgba(168,50,50,.35), transparent 70%)';
      ov.appendChild(sp);
    }
    const t = document.createElement('div');
    t.className = 'bt-text';
    t.style.color = '#f5f0e6';
    t.style.fontSize = '30px';
    t.textContent = '【' + title + '】';
    ov.appendChild(t);
    const div = document.createElement('div');
    div.className = 'bt-text';
    div.style.color = 'rgba(245,240,230,.85)';
    div.textContent = text || '';
    ov.appendChild(div);
    // 数值代价明细：让玩家知道到底失去了什么
    if (details) {
      const dtl = document.createElement('div');
      dtl.className = 'bt-text';
      dtl.style.color = 'rgba(245,240,230,.65)';
      dtl.style.fontSize = '14px';
      dtl.style.marginTop = '10px';
      const parts = ['修为剩余 ' + fmtSafe(details.xpLeft)];
      if (isQihuo) parts.push('走火入魔：全局产量减半');
      if (details.extra) parts.push(details.extra);
      if (details.cooldown) parts.push('调息 ' + details.cooldown + ' 秒后可再冲');
      dtl.textContent = parts.join(' · ');
      ov.appendChild(dtl);
    }
    const hint = document.createElement('div');
    hint.className = 'bt-hint';
    hint.style.color = 'rgba(245,240,230,.5)';
    hint.textContent = '点击任意处继续';
    ov.appendChild(hint);
    document.body.appendChild(ov);
    const close = () => { ov.remove(); renderAll(); };
    ov.addEventListener('click', close); // 用户要求：过场画面点一下才关，不自动消失（动画照常播完，看完再点）
  }

  /* ── 突破策略面板：稳扎稳打 / 常规 / 兵行险着 + 服丹护法 ── */
  function showBreakthroughPanel(next) {
    removeModals();
    const { card } = makeModal();
    const bal = g.LS.BAL;
    const bt = bal.breakthrough || {};
    const render = (selTactic, usePill) => {
      const tactics = bt.tactics || {};
      const pill = bt.pill_guard || {};
      // 面板不显示任何概率、不给新手推荐（2026-09-21 玩家口径），只留连败保底提示
      const emperor = next.index >= 10;
      const odds = emperor && g.LS.realm.emperorOdds ? g.LS.realm.emperorOdds(usePill && pill.rate_add ? pill.rate_add : 0) : null;
      let rows = '';
      ['steady', 'normal', 'bold'].forEach(k => {
        const t = tactics[k];
        if (!t) return;
        const sel = selTactic === k;
        const badge = (emperor && t.reward_mult !== 1)
          ? '<span class="ev-badge ' + (t.reward_mult > 1 ? 'ev-badge-good' : 'ev-badge-bad') + '">突破灵石 ×' + t.reward_mult + '</span> '
          : '';
        rows += '<button class="ev-option tactic-row' + (sel ? ' tactic-sel' : '') + '" data-t="' + k + '">' +
          badge +
          '<b>' + escapeHtml(t.name) + '</b>　' + (emperor ? '帝劫只调整突破奖励' : escapeHtml(t.desc)) +
          (emperor ? '' : (t.reward_mult !== 1 ? '　<span class="log-gain">灵石 ×' + t.reward_mult + '</span>' : '')) + '</button>';
      });
      const canPill = g.LS.economy.pillCount ? g.LS.economy.pillCount('pozhang') > 0 : false;
      const head = emperor && odds
        ? '<div class="modal-title">冲关 · ' + escapeHtml(next.name) + '</div>' +
          '<div class="modal-desc">帝劫 · 九重雷劫：连受 <b>' + odds.strikes + '</b> 道天雷，每道单独判定；' +
          '落空不超过 <b>' + odds.layers + '</b> 道即可破境称帝' +
          (odds.hasMingdao ? '（名刀在身，多容一道）' : '') + '。</div>'
        : '<div class="modal-title">冲关 · ' + escapeHtml(next.name) + '</div>' +
          '<div class="modal-desc">气机已满，只待叩门。' +
          (g.LS.S.dao_heart > (bt.dao_heart_bonus || {}).high ? '（道心加持）' : (g.LS.S.dao_heart < (bt.dao_heart_bonus || {}).low ? '（道心拖累）' : '')) +
          '　连续失败 ' + ((bt.pity_success || 3) - 1) + ' 次后下次冲关保底。</div>';
      const tail = emperor
        ? '<div class="modal-desc">落空达到 ' + (odds.layers + 1) + ' 道即渡劫失败，最多结算 3 重劫伤。每重损失当时修为的 ' +
          Math.round(odds.perStrikeLoss * 100) + '%。无名刀或还魂甲护身会身死转生。</div>'
        : '<div class="modal-desc">冲关失败后修为折半，走火会短暂减产。高境界还可能身死转生，出关前留意护身法宝。</div>';
      card.innerHTML =
        head +
        (g.LS.S.bt?.guaranteed && emperor ? '<div class="modal-desc">渡厄保底仅用于普通冲关，帝劫不消耗。</div>' :
          g.LS.S.bt?.guaranteed ? '<div class="modal-desc">渡厄丹已护住此次冲关。</div>' :
          g.LS.S.bt?.breakthrough_bonus ? '<div class="modal-desc">已有破境加成，将在出关时结算。</div>' : '') +
        rows +
        '<div class="set-row"><label>破障丹护法（1 颗，' + (emperor ? '护住每一道天雷' : '护住这一关的气机') + '）— 丹房现有 ' + (g.LS.economy.pillCount ? g.LS.economy.pillCount('pozhang') : 0) + '</label>' +
        '<input type="checkbox" id="bt-use-pill" ' + (usePill ? 'checked' : '') + (canPill ? '' : ' disabled') + '></div>' +
        tail +
        '<div style="text-align:center;margin-top:10px"><button class="btn-primary" id="bt-go" style="padding:10px 34px;font-size:16px">出 关</button> ' +
        '<button class="icon-btn" id="bt-cancel">再想想</button></div>';
      card.querySelectorAll('[data-t]').forEach(b => {
        b.addEventListener('click', () => render(b.dataset.t, card.querySelector('#bt-use-pill').checked));
      });
      card.querySelector('#bt-use-pill').addEventListener('change', (e) => render(selTactic, e.target.checked));
      card.querySelector('#bt-cancel').addEventListener('click', removeModals);
      card.querySelector('#bt-go').addEventListener('click', () => {
        removeModals();
        g.LS.realm.doBreakthrough({ tactic: selTactic || 'normal', usePill: !!card.querySelector('#bt-use-pill') && card.querySelector('#bt-use-pill').checked });
      });
    };
    render('normal', false);
  }

  /* ── 难度选择：新档首入弹窗 + 设置页随时可换 ── */
  function showDifficultyPick(onDone) {
    removeModals();
    const { card, mask } = makeModal(onDone === 'settings' ? removeModals : null);
    const bal = g.LS.BAL;
    const desc = (k) => (bal.difficulty && bal.difficulty[k] && bal.difficulty[k].desc) || '';
    const label = (k) => (bal.difficulty && bal.difficulty[k] && bal.difficulty[k].label) || k;
    card.innerHTML =
      '<div class="modal-title">选 择 道 途</div>' +
      '<div class="modal-desc">三种修行难度，随时可在「设置」里更改——只影响节奏，不影响任何内容。</div>' +
      ['easy', 'normal', 'hard'].map(k =>
        '<button class="ev-option tactic-row" data-diff="' + k + '"><b>' + escapeHtml(label(k)) + '</b>　' + escapeHtml(desc(k)) + '</button>'
      ).join('');
    card.querySelectorAll('[data-diff]').forEach(btn => {
      btn.addEventListener('click', () => {
        g.LS.S.settings.difficulty = btn.dataset.diff;
        g.LS.save.save();
        removeModals();
        toast('道途已定：' + label(btn.dataset.diff) + (onDone === 'settings' ? '' : '。点「吐纳」开始修行'), 3600);
        if (typeof onDone === 'function') onDone();
      });
    });
  }

  /* ── 斗法 UI：对阵牌 / 回合制选牌战斗视图（杀戮尖塔式，引擎在 battle.js v3） ── */
  function showBattleArena(info, onStart) {
    removeModals();
    const { card, mask } = makeModal(null);
    mask.dataset.lockBackdrop = '1';
    card.innerHTML =
      '<div class="modal-title">斗 法 · 论 道</div>' +
      (info.senior ? '<div class="modal-desc" style="text-align:center;color:var(--cinnabar)">大师兄·' + escapeHtml(info.tierLabel || '凌云子') + '前来指教——看意图、排牌序，先手夺势。<br><span style="font-size:11px;color:var(--ink-soft)">' + escapeHtml(info.tierDesc || '') + '</span></div>' : '') +
      '<div class="battle-card-row"><div class="bc-side">' +
        '<div class="bc-dao"><b>' + escapeHtml(info.my.dao) + '</b></div>' +
        '<div class="bc-line">' + escapeHtml(info.my.realm) + '境 · ' + escapeHtml(info.my.weapon) + '</div>' +
        '<div class="bc-line">' + escapeHtml(info.my.tech) + '</div>' +
        '<div class="bc-line">灵根 ' + escapeHtml(info.my.el) + ' · 道基 ' + info.my.hp + ' · 招式 ' + info.my.cards + ' 式</div>' +
      '</div><div class="bc-vs">对</div><div class="bc-side">' +
        '<div class="bc-dao"><b>' + escapeHtml(info.op.dao) + '</b></div>' +
        '<div class="bc-line">' + escapeHtml(info.op.realm) + '境 · ' + escapeHtml(info.op.weapon || '未知') + '</div>' +
        '<div class="bc-line">' + escapeHtml(info.op.tech || '未知') + '</div>' +
        '<div class="bc-line">灵根 ' + escapeHtml(info.op.el) + ' · 道基 ' + info.op.hp + '</div>' +
      '</div></div>' +
      (info.elRel ? '<div class="modal-desc" style="text-align:center;color:var(--cinnabar)">' + escapeHtml(info.elRel) + '</div>' : '') +
      '<div class="modal-desc" style="text-align:center">' + escapeHtml(info.weather) + '</div>' +
      '<div class="modal-desc" style="font-size:11px;color:var(--ink-soft)">行动点=自身境界+1：出招按招式所需点数扣减，用光了点「调息 · 让招」回满（代价是白让一手）；手牌即你<b>招式录</b>里配好的那套卡组（付不起的置灰），一回合只出一招；罡气护罩只保当回合。</div>' +
      '<div style="text-align:center;margin-top:10px"><button class="btn-primary" id="battle-start" style="padding:10px 34px;font-size:16px">开 战</button> ' +
      '<button class="icon-btn" id="battle-cancel">' + (info.mode === 'ambush' ? '返回应对' : '改日再战') + '</button></div>';
    card.querySelector('#battle-start').addEventListener('click', () => { onStart(); });
    card.querySelector('#battle-cancel').addEventListener('click', () => { g.LS.battle.abort(); removeModals(); });
  }

  function showBattleScreen(my, op) {
    let mask = document.querySelector('.modal-mask');
    let card = mask && mask.querySelector('.modal-card');
    if (!mask || !card) {
      // 兜底：刷新恢复（modal-root 为空）或战斗卡片被意外移除时自建弹窗，
      // 否则静默 return 会让战斗界面卡没、active 泄漏、试炼塔等入口被 if(active) 拦截成死锁。
      const made = makeModal(null);
      mask = made.mask;
      card = made.card;
    }
    // 正式开战后禁止点击卡片外侧关闭，否则会触发准备页遗留的 abort 回调，整场战斗直接消失。
    mask.dataset.lockBackdrop = '1';
    card.innerHTML =
      '<div class="battle-hp-row"><div class="bh-side"><b>' + escapeHtml(my.dao) + '</b>' +
        '<div class="bh-hp"><div class="bh-fill" id="bh-my" style="width:100%"></div></div>' +
        '<div class="bc-line">气血 <span id="bh-my-num">' + Math.ceil(my.hp) + '</span> / ' + my.hpMax +
          ' <span class="bh-shield" id="bh-my-shield" style="display:none"></span></div></div>' +
      '<div class="bh-vs">战</div>' +
      '<div class="bh-side" style="text-align:right"><b>' + escapeHtml(op.dao) + '</b>' +
        '<div class="bh-hp"><div class="bh-fill op" id="bh-op" style="width:100%"></div></div>' +
        '<div class="bc-line">气血 <span id="bh-op-num">' + Math.ceil(op.hp) + '</span> / ' + op.hpMax +
          ' <span class="bh-shield" id="bh-op-shield" style="display:none"></span></div></div></div>' +
      '<div id="battle-intent" class="battle-intent is-empty"></div>' +
      '<div id="battle-stage" class="battle-stage"></div>' +
      '<div class="battle-qi"><span id="battle-round">第 1 回合</span> · 行动点 <span id="battle-qi-stars"></span><span id="battle-blood-offering" class="battle-blood-offering" hidden></span><span class="battle-qi-note">出招消耗 · 调息回满</span></div>' +
      '<div class="battle-note">手牌 · 点一张打出（每回合限一张）</div>' +
      '<div id="battle-hands" class="battle-hands"></div>' +
      '<div class="battle-note">弟子术 · 本回合可施放（每人每战一次）</div>' +
      '<div id="battle-disciple-skills" class="battle-hands battle-disciple-skills"></div>' +
      '<div class="battle-rest-wrap"><button class="btn-primary" id="battle-end" title="不出招，行动点回满——对方趁机出手">调 息 · 让 招</button>' +
        '<button class="icon-btn battle-flee" id="battle-flee" title="退出斗法并损失当前资源的 10%">逃 跑</button>' +
        '<div class="battle-note">不出招 · 行动点回满，本回合让给对方</div></div>';
    card.querySelector('#battle-end').addEventListener('click', () => { g.LS.battle.endTurn(); });
    card.querySelector('#battle-flee').addEventListener('click', () => {
      const result = g.LS.battle.flee();
      if (!result || !result.ok) return;
      removeModals();
      const losses = [(g.LS.S.path === 'xie' ? '魔晶 ' : '灵石 ') + result.lingshi];
      if (result.xuesha) losses.push('血煞 ' + result.xuesha);
      toast('临阵退走，损失' + losses.join('、') + '。', 3600);
      renderResources();
    });
    // 舞台：两位小人上场（演出层 battle_fx.js）
    const stage = document.getElementById('battle-stage');
    if (stage && g.LS.battleFx) {
      g.LS.battleFx.mount(stage, { my: { dao: my.dao, el: my.element }, op: { dao: op.dao, el: op.element } });
      setTimeout(() => { if (g.LS.battleFx) g.LS.battleFx.kick(); }, 80);
    }
  }

  /* 首次进斗法的一次性说明：点「知道了」回调开打（此后不再弹，标记在 seen_hints.battle_guide） */
  function showBattleGuide(onOk) {
    const card = document.querySelector('.modal-card');
    if (!card) { onOk(); return; }
    const gd = document.createElement('div');
    gd.className = 'battle-guide';
    gd.innerHTML =
      '<div class="bg-title">斗 法 须 知</div>' +
      '<ul class="bg-list">' +
        '<li>出战的牌就是你<b>招式录</b>里配好的卡组（8 槽：攻式 3 · 五行 2 · 守式 2 · 回式 1）：每回合这套牌全在手，只按<b>行动点</b>决定你能使哪几张，一回合只出 <b>一张</b>。</li>' +
        '<li>每局由<b>你先出手</b>——先手在你；日后或另立定先手之规，眼下不必挂心。</li>' +
        '<li>出招消耗 <b>行动点</b>（= 自身境界 + 1）；用光了点「调息 · 让招」回满，代价是白让一手。</li>' +
        '<li>对手吃同一套行动条：他的点数也会耗光，耗光那一手只能调息（意图里会写出来）——那是你的机会。</li>' +
        '<li>对方头顶的<b>意图</b>就是他这一手要出的招——据此决定攻还是守。</li>' +
        '<li>罡气护罩只保当回合；胜负只看气血归零。第 13 回合起双方进入<b>气机枯竭</b>，每回合承受递增自伤。</li>' +
      '</ul>' +
      '<div class="bg-sub">界 面 怎 么 看</div>' +
      '<ul class="bg-list bg-list-2">' +
        '<li>顶上两条血条：左是你、右是对方；名字旁那个「罡气 N」是只保当回合的护罩。</li>' +
        '<li>血条下方那行横条：<b>对方意图</b>——他这一手要出什么招，据此决定攻守。</li>' +
        '<li>中间方框：<b>对战舞台</b>，招式、护罩、伤害数字都在这里演。</li>' +
        '<li>「行动点」一行：亮着的点就是你还剩的行动点，出招按费用扣。</li>' +
        '<li>「<b>手牌</b>」一栏：你这一手能用的招都在这里，点其中一张打出去（每回合限一张）。</li>' +
        '<li>最下「<b>调息 · 让招</b>」：不出招，把行动点回满，本回合让给对方。</li>' +
      '</ul>' +
      '<div class="bg-actions"><button class="btn-primary" id="bg-ok" style="padding:9px 34px">知 道 了</button></div>';
    card.appendChild(gd);
    gd.querySelector('#bg-ok').addEventListener('click', function () {
      if (gd.parentNode) gd.parentNode.removeChild(gd);
      onOk();
    });
  }

  /* 舞台化（2026-09-13）：原来的逐行文字战报换成小人对战+飘字，
     这里只留内存缓冲（调试与兜底），不再往界面写文字行。 */
  const battleBuf = [];
  function battleLog(text) {
    battleBuf.push(text);
    if (battleBuf.length > 300) battleBuf.shift();
  }
  function battleAppend(lines) {
    for (let i = lines.length - 1; i >= 0; i--) battleLog(lines[i]);
  }
  function updateBattleHP(myHp, myMax, opHp, opMax) {
    const m = document.getElementById('bh-my');
    const o = document.getElementById('bh-op');
    const mn = document.getElementById('bh-my-num');
    const on = document.getElementById('bh-op-num');
    if (m) m.style.width = Math.max(0, Math.min(100, myHp / myMax * 100)) + '%';
    if (o) o.style.width = Math.max(0, Math.min(100, opHp / opMax * 100)) + '%';
    if (mn) mn.textContent = Math.ceil(myHp);
    if (on) on.textContent = Math.ceil(opHp);
  }
  function updateBattleShields(myS, opS) {
    const m = document.getElementById('bh-my-shield');
    const o = document.getElementById('bh-op-shield');
    if (m) { m.style.display = myS > 0 ? '' : 'none'; m.textContent = '罡气' + myS; }
    if (o) { o.style.display = opS > 0 ? '' : 'none'; o.textContent = '罡气' + opS; }
  }
  function updateBattleQi(qi, max, bloodOffering, bloodOfferingMax) {
    const box = document.getElementById('battle-qi-stars');
    if (!box) return;
    let html = '';
    for (let i = 0; i < max; i++) html += '<span class="qi-dot' + (i < qi ? ' on' : '') + '">●</span>';
    box.innerHTML = html;
    const blood = document.getElementById('battle-blood-offering');
    if (blood) {
      blood.hidden = bloodOffering == null;
      blood.textContent = bloodOffering == null ? '' : ' · 血祭 ' + bloodOffering + '/' + bloodOfferingMax + '层';
    }
  }
  function updateBattleRound(round, exhausted) {
    const box = document.getElementById('battle-round');
    if (!box) return;
    box.innerHTML = '第 ' + round + ' 回合' + (exhausted ? ' <span class="ev-badge" style="color:var(--cinnabar)">气机枯竭</span>' : '');
  }
  function renderBattleHands(cards) {
    const box = document.getElementById('battle-hands');
    if (!box) return;
    const skillCards = cards.map(c => {
      return (
      '<button class="hand-card' + (c.disabled ? ' hand-card-off' : '') + '" data-idx="' + c.idx + '" ' + (c.disabled ? 'disabled' : '') + '>' +
        '<span class="hc-cost">' + c.cost + '</span><b>' + escapeHtml(c.name) + '</b>' +
        '<span class="hc-el">' + fmtEl(c.el) + '</span>' +
        '<span class="hc-eff">' +
          (c.cdLeft > 0 ? '冷却 ' + c.cdLeft + ' 回合' : battleCardEffectText(c, { runtime: true, compact: true })) + '</span>' +
      '</button>'
      );
    }).join('');
    box.innerHTML = skillCards;
    box.querySelectorAll('.hand-card[data-idx]').forEach(btn => {
      btn.addEventListener('click', () => { g.LS.battle.playCard(Number(btn.dataset.idx)); });
    });
  }
  /* 意图横幅始终占着那一行（空时 visibility:hidden 而非 display:none）：
     否则回合切换时横幅整行消失，弹窗是 flex 居中的，卡片高度一变整块内容就上下弹一次。*/
  function showBattleIntent(text) {
    const box = document.getElementById('battle-intent');
    if (!box) return;
    if (!text) { box.classList.add('is-empty'); box.textContent = ''; return; }
    box.classList.remove('is-empty');
    box.textContent = text;
  }
  function lockBattleControls() {
    document.querySelectorAll('#battle-flee, #battle-end, #battle-hands [data-idx], #battle-disciple-skills [data-disciple-skill]')
      .forEach(button => { button.disabled = true; });
  }

  function showBattleResult(win, info) {
    removeModals();
    const { card, mask } = makeModal(removeModals);
    card.innerHTML =
      '<div class="modal-title">' + (win ? '斗 法 得 胜' : '斗 法 惜 败') + '</div>' +
      '<div class="modal-desc">' + (win
        ? '招式连绵，灵机压过一头——' + (info.diff >= 2 ? '以下克上，一战成名！' : (info.senior ? '大师兄颔首：拳怕少壮，后生可畏。' : (info.trial ? '野修授首。' : '旗鼓相当，技高一筹。'))) +
          (info.trial ? '<br>' + info.trial : ('<br>论道积分 +' + info.honor))
        : '招式被看穿，' + (info.senior ? '大师兄收剑：回去把功法练熟再来。' : '胜败乃修士常事，道心不坠即可。')) + '</div>' +
      '<div style="text-align:center;margin-top:10px"><button class="btn-primary" id="br-close">归 位</button></div>';
    card.querySelector('#br-close').addEventListener('click', removeModals);
  }

  /** 大帝九重雷劫演出：逐雷滚动结果 + 劫伤层数展示（引擎已先算好 results/survived） */
  function playEmperorTribulation(p, results, survived, onDone, layers) {
    removeModals();
    const { card, mask } = makeModal(null);
    const failLayers = results.filter(x => !x).length;
    card.innerHTML =
      '<div class="modal-title" style="color:var(--cinnabar)">帝 劫 · 九 重 雷 罚</div>' +
      '<div class="modal-desc" style="text-align:center">每重天雷通过率约 <b>' + Math.round(p * 100) +
        '%</b>。本次可承受 ' + (layers ?? g.LS.realm.emperorOdds().layers) + ' 重劫伤。</div>' +
      '<div id="emp-strip" style="min-height:150px;font-size:14px;line-height:2.1"></div>' +
      '<div style="text-align:center;margin-top:8px"><button class="btn-primary" id="emp-ok" style="display:none;padding:8px 30px">接受天命</button></div>';
    const strip = card.querySelector('#emp-strip');
    let i = 0;
    const names = ['第一重', '第二重', '第三重', '第四重', '第五重', '第六重', '第七重', '第八重', '第九重'];
    const step = () => {
      if (i >= results.length) {
        const div = document.createElement('div');
        div.style.cssText = 'text-align:center;margin-top:10px;font-size:16px;color:' + (survived ? 'var(--gold,#e8c34a)' : 'var(--cinnabar)');
        div.textContent = survived ? '—— 九雷纳体，万道臣服，大 帝 成 就 ——' : ('—— 劫伤 ' + failLayers + ' 重，道基崩碎 ——');
        strip.appendChild(div);
        card.querySelector('#emp-ok').style.display = '';
        card.querySelector('#emp-ok').addEventListener('click', () => { removeModals(); onDone(); });
        return;
      }
      const ok = results[i];
      const div = document.createElement('div');
      div.className = 'battle-line';
      div.style.color = ok ? 'var(--ink,#e8dcc8)' : 'var(--cinnabar)';
      div.textContent = names[i] + '雷' + (ok ? ' —— 顶住了，道基嗡鸣不破。' : ' —— 没顶住！气血翻涌，劫伤加身（-30% 修为）。');
      strip.appendChild(div);
      strip.scrollTop = strip.scrollHeight;
      i += 1;
      setTimeout(step, 650);
    };
    setTimeout(step, 500);
  }

  /* ── 奇遇强敌弹窗：战力预判明示，死是「你非要打」的死 ── */
  function showAmbushModal(info) {
    if (info && info.forced && document.querySelector('.modal-card.forced-revenge')) return;
    if (info && !info.forced && document.querySelector('.modal-card.ambush-pending')) return;
    removeModals();
    const { card } = makeModal(null);
    if (info && info.forced) card.classList.add('forced-revenge');
    else card.classList.add('ambush-pending');
    const myCP = g.LS.battle.combatPower();
    const ratio = myCP / Math.max(1, info.enemyCP);
    const coin = g.LS.S.path === 'xie' ? '魔晶' : '灵石';
    const F = g.LS.util.fmt;
    const judge = ratio >= 1.2 ? { txt: '此獠色厉内荏——战力占优（我 ' + F(myCP) + ' / 敌 ' + F(info.enemyCP) + '）', color: 'var(--gold,#e8c34a)', canFleeFree: true }
      : ratio >= 0.6 ? { txt: '五五之数，胜负难料（我 ' + F(myCP) + ' / 敌 ' + F(info.enemyCP) + '）', color: 'var(--ink,#e8dcc8)' }
      : { txt: '对手实力悬殊（我 ' + F(myCP) + ' / 敌 ' + F(info.enemyCP) + '）', color: 'var(--cinnabar,#c0392b)' };
    card.innerHTML =
      '<div class="modal-title" style="color:var(--cinnabar)">杀 机 骤 至</div>' +
      '<div class="modal-desc">' + escapeHtml(info.name) + '拦住去路——招式：' + escapeHtml(info.moves) +
        '<br><b style="color:' + judge.color + '">' + escapeHtml(judge.txt) + '</b>' +
        '<br>迎战获胜可夺取' + coin + '，心魔 +5。战败损失 20% ' + coin + '。' +
        (info.xinmo >= 30 ? '<br><span style="font-size:11px;color:var(--cinnabar)">你业力缠身，仇家寻上门来。</span>' : '') + '</div>' +
      '<div style="display:flex;gap:8px;justify-content:center;margin-top:10px;flex-wrap:wrap">' +
        '<button class="btn-primary" id="am-fight" style="padding:8px 22px">正 面 一 战</button>' +
        (info.revenge ? '' : '<button class="icon-btn" id="am-pay">破财免灾（失 15% ' + coin + '）</button><button class="icon-btn" id="am-flee">转身逃遁（失 20% ' + coin + '）</button>') + '</div>';
const s = g.LS.S;
    const pay = card.querySelector('#am-pay');
    if (pay) pay.addEventListener('click', () => {
      s.resources.lingshi = Math.floor(s.resources.lingshi * 0.85);
      if (s.ambush) s.ambush.pending = null;
      g.LS.save.save();
      toast('留下买路财，对方掂量一番放行了。');
      removeModals();
    });
    const flee = card.querySelector('#am-flee');
    if (flee) flee.addEventListener('click', () => {
      s.resources.lingshi = Math.floor(s.resources.lingshi * 0.8);
      if (s.ambush) s.ambush.pending = null;
      g.LS.save.save();
      toast('你遁光一展，狼狈走脱——背后传来嗤笑。');
      removeModals();
    });
    card.querySelector('#am-fight').addEventListener('click', () => {
      removeModals();
      g.LS.battle.startAmbushFight(info.spec, {
        cpScale: info.cpScale, name: info.name, forced: !!(info.forced || info.revenge)
      });
    });
  }

  /* ── 页面注册：地图 / 丹房 / 市场（page.js 路由） ── */
  function registerPages() {
    if (!g.LS.page || g.LS.page._registered) return;
    g.LS.page._registered = true;

    // 见闻区下方的舆图微缩：**与地图页同一份画**（竖屏 scene / 宽屏 wide），
    // 不再另画一张 —— 这样两边看上去就是同一幅，标记百分比也天然一致
    /* 舆图地点坐标 —— 唯一定义处，地图页与见闻区微缩共用同一份。
       语义 = 标记正中所在的百分比位置（.map-spot 与微缩标记都是中心对齐），
       所以同一串数字在两边落在同一处地物上，不会再各写各的。 */
    function mapSpots(W) {
      const xie = g.LS.S.path === 'xie';
      const labels = xie ? { dannfang: ['魔丹窟', '炼制魔丹'], market: ['黑 市', '魔晶交易'], arena: ['血斗台', '以战炼煞'], seek: ['觅 徒', '寻访门徒'] } : { dannfang: ['丹 房', '炼丹服丹'], market: ['市 场', '灵石买卖'], arena: ['擂 台', '论道切磋'], seek: ['寻 徒', '下山访贤'] };
      return W ? [
        { id: 'dannfang', name: labels.dannfang[0], x: 11.6, y: 84.4, desc: labels.dannfang[1] },
        { id: 'market', name: labels.market[0], x: 49.6, y: 83.2, desc: labels.market[1], miniLabelBelow: true },
        { id: 'arena', name: labels.arena[0], x: 45.3, y: 56.6, desc: labels.arena[1] },
        { id: 'locked1', name: '？', x: 85.7, y: 24.8, locked: true },
        { id: 'locked2', name: '？', x: 7.4, y: 69.8, locked: true },
        { id: 'seek', name: labels.seek[0], x: 88.2, y: 89.8, desc: labels.seek[1] },
        { id: 'locked4', name: '？', x: 18.2, y: 83.1, locked: true }
      ] : [
        { id: 'dannfang', name: labels.dannfang[0], x: 17.3, y: 81.4, desc: labels.dannfang[1] },
        { id: 'market', name: labels.market[0], x: 41.8, y: 85.9, desc: labels.market[1] },
        { id: 'arena', name: labels.arena[0], x: 49.2, y: 52.7, desc: labels.arena[1] },
        { id: 'locked1', name: '？', x: 68.9, y: 18.0, locked: true },
        { id: 'locked2', name: '？', x: 5.9, y: 58.0, locked: true },
        { id: 'seek', name: labels.seek[0], x: 70.4, y: 88.3, desc: labels.seek[1] },
        { id: 'locked4', name: '？', x: 58.9, y: 73.7, locked: true }
      ];
    }

    function paintMini(st) {
      const W = mapIsWide();
      st.dataset.mode = W ? 'wide' : 'tall';
      const oldSvg = st.querySelector('.map-svg');
      if (oldSvg) oldSvg.remove();
      st.insertAdjacentHTML('afterbegin', W
        ? (g.MAPART.wide ? g.MAPART.wide() : '')
        : (g.MAPART.scene ? g.MAPART.scene() : ''));
      // 每次按路线重建标签；底部点位的文字向上展开，避免被微缩图裁掉。
      st.querySelectorAll('span').forEach(d => d.remove());
      mapSpots(W).forEach(sp => {
        const d = document.createElement('span');
        d.className = 'mm-dot' + (sp.locked ? ' locked' : '') + (sp.y > 72 && !sp.miniLabelBelow ? ' label-above' : '');
        d.style.left = sp.x + '%';
        d.style.top = sp.y + '%';
        if (!sp.locked) d.innerHTML = '<b>' + escapeHtml(sp.name) + '</b>';
        st.appendChild(d);
      });
    }

    function buildMini() {
      const mm = document.getElementById('map-mini');
      if (!mm || !g.MAPART) return;
      let st = mm.querySelector('.map-stage');
      if (!st) {
        st = document.createElement('div');
        st.className = 'map-stage';
        while (mm.firstChild) st.appendChild(mm.firstChild);
        mm.appendChild(st);
      }
      paintMini(st);
    }
    refreshMiniMap = () => {
      const st = document.querySelector('#map-mini .map-stage');
      if (st) paintMini(st);
    };
    if (!window.__miniBound) {
      window.__miniBound = true;
      window.addEventListener('resize', () => {
        try {
          const st = document.querySelector('#map-mini .map-stage');
          if (!st) return;
          if ((st.dataset.mode === 'wide') !== mapIsWide()) paintMini(st);
        } catch (e) {}
      });
    }
    try { buildMini(); } catch (e) {}

    /* 舆图画卷自适应：画面按 390:720（手机竖幅）或 1200:600（宽屏横卷）等比，
       宽屏时不再出现"竖画塞进横屏"的压扁/留白 */
    function fitMapStage() {
      const c = document.querySelector('.map-canvas');
      if (!c) return;
      const st = c.querySelector('.map-stage');
      if (!st) return;
      const r = c.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const K = (st.dataset.mode === 'wide') ? (1200 / 600) : (390 / 720);
      let w = r.width, h = w / K;
      if (h > r.height) { h = r.height; w = h * K; }
      st.style.width = Math.max(1, Math.floor(w)) + 'px';
      st.style.height = Math.max(1, Math.floor(h)) + 'px';
      st.style.setProperty('--pin-w', Math.max(44, Math.min(72, Math.floor(w * .22))) + 'px');
    }
    function mapIsWide() { return window.innerWidth >= window.innerHeight; }
    if (!window.__mapStageBound) {
      window.__mapStageBound = true;
      window.addEventListener('resize', () => {
        try {
          if (g.LS.page.pageId() !== 'map') return;
          const st = document.querySelector('.map-canvas .map-stage');
          if (!st) return;
          // 跨过宽窄阈值就整页重画（换构图也换点位），否则只重量尺寸
          if ((st.dataset.mode === 'wide') !== mapIsWide()) g.LS.page.refresh();
          else fitMapStage();
        } catch (e) {}
      });
    }

    g.LS.page.register('map', { title: () => g.LS.S.path === 'xie' ? '魔 山 舆 图' : '灵 山 舆 图', render: () => {
      // 两套构图两套坐标，各自对得上自己画布里的地物；不变的是落点 ——
      // 擂台在山巅平台、丹房在西侧山腰瀑溪旁、市场在山脚溪口与灵田之间，
      // 四个待开化点分别落在云中、左岸/西麓、泽心礁洲、近景坡地。
      const W = mapIsWide();
      const spots = mapSpots(W);   // 与见闻区微缩同一份坐标
      // 山水与地点剪影都来自 js/mapart.js；未加载时退化成空背景，地点仍可点
      const drawScene = (W && g.MAPART && g.MAPART.wide) ? g.MAPART.wide
                     : ((g.MAPART && g.MAPART.scene) ? g.MAPART.scene : null);
      const art = drawScene ? drawScene() : '';
      const glyph = (id) => ((g.MAPART && g.MAPART.glyph) ? g.MAPART.glyph(id) : '');
      const spotHtml = spots.map(s => s.locked
        ? '<div class="map-spot locked" style="left:' + s.x + '%;top:' + s.y + '%"><div class="ms-icon">' + glyph('locked') + '</div><span>待开化</span></div>'
        : '<button class="map-spot" data-spot="' + s.id + '" title="' + escapeHtml(s.desc) + '" style="left:' + s.x + '%;top:' + s.y + '%"><div class="ms-icon">' + glyph(s.id) + '</div><span>' + escapeHtml(s.name) + '</span></button>'
      ).join('');
      return '<div class="map-canvas"><div class="map-stage" data-mode="' + (W ? 'wide' : 'tall') + '">' +
        art + spotHtml + '<div class="map-note">─── 山径所至，皆是机缘 ───</div></div></div>';
    },
    mount: fitMapStage });

    g.LS.page.register('dannfang', { title: () => g.LS.S.path === 'xie' ? '魔 丹 窟' : '丹 房', render: () => {
      // 与丹房弹窗同一套内容（服丹/丹毒条）
      const eco = g.LS.economy;
      const s = g.LS.S;
      const q = eco.pillQualityCfg() || { toxic_penalty: {} };
      const toxic = s.pill_toxic || 0;
      const penalty = Math.min(q.toxic_penalty.cap || 0.30, Math.floor(toxic / 10) * (q.toxic_penalty.per_10_points || 0.05));
      let rows = '';
      const isXie = s.path === 'xie';
      for (const p of ((g.LS.BAL.pills && g.LS.BAL.pills.pills) || []).filter(p => !isXie || p.path === 'xie' || !p.path)) {
        const qBtns = ['劣', '凡', '灵', '珍', '仙'].map(q2 => {
          const n = (s.pill_stock || {})[eco.pillStockKey ? eco.pillStockKey(p.id, q2) : p.id + '_' + q2] || 0;
          if (!n) return '';
          return '<button class="icon-btn" data-pill="' + p.id + '" data-q="' + q2 + '" style="padding:2px 8px;font-size:11px;min-height:0">' + q2 + '×' + n + '</button>';
        }).filter(Boolean).join(' ');
        rows += '<div class="rebirth-item"><div><b>' + escapeHtml(p.name) + '</b>' +
          '<div style="font-size:11px;color:var(--ink-soft)">' + escapeHtml(p.desc) + '</div></div>' +
          '<div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end">' + (qBtns || '<span style="font-size:11px;color:var(--ink-soft)">无库存</span>') + '</div></div>';
      }
      return '<div class="modal-desc">' + (isXie ? '煞毒' : '丹毒') + ' <b style="color:' + (toxic >= 30 ? 'var(--cinnabar)' : 'inherit') + '">' + Math.floor(toxic) + '</b>' +
        '（当前产量 ' + (penalty > 0 ? '-' + Math.round(penalty * 100) + '%' : '无碍') + '）' +
        '<br><span style="font-size:11px;color:var(--ink-soft)">丹毒随时间缓缓消散；清心丹可大幅化解；兵解转世丹毒尽去。点品质按钮即服。</span></div>' + rows;
    },
    mount: (root) => {
      root.querySelectorAll('[data-pill]').forEach(btn => btn.addEventListener('click', () => {
        const r = g.LS.economy.consumePill(btn.dataset.pill, btn.dataset.q || '灵');
        if (!r.ok) { toast(r.reason || '目前无法服用此丹。'); return; }
        sfx('click'); toast(r.msg);
        g.LS.page.refresh();
        renderResources();
      }));
    }});

    g.LS.page.register('arena', { title: () => g.LS.S.path === 'xie' ? '血 斗 台' : '擂 台', render: () => {
      const s = g.LS.S;
      const ranks = (g.LS.BAL.battle || {}).ranks || [];
      let rank = ranks[0] || { name: '凡品' };
      for (const r of ranks) if ((s.honor || 0) >= r.min) rank = r;
      const rec = s.record || { win: 0, lose: 0 };
      let html = '<div class="modal-desc" style="text-align:center">论道积分 <b>' + (s.honor || 0) + '</b> · 段位 <b style="color:var(--cinnabar)">' + escapeHtml(rank.name) + '</b> · 战绩 ' + rec.win + ' 胜 ' + rec.lose + ' 负</div>';
      const tiers = g.LS.battle.SENIOR_TIERS;
      html += '<h3 class="panel-title" style="font-size:14px">挑战大师兄（人机陪练）</h3>';
      html += '<div class="senior-row">' + Object.values(tiers).map(t => {
         const oppIdx = Math.max(0, Math.min(9, effectiveRealmIndexForUi() + t.offset));
         const rel = t.offset === 0 ? '与你同境' : (t.offset < 0 ? '低你一境' : '高你一境');
         return '<button class="senior-tier" data-tier="' + t.key + '"><b>' + escapeHtml(t.label) + '</b>' +
           '<span class="st-rel">凌云子 · ' + escapeHtml(realmLabel(oppIdx)) + '境（' + rel + '）</span>' +
          '<span class="st-desc">' + escapeHtml(t.desc) + '</span></button>';
      }).join('') + '</div>';
      const fr = s.friends || [];
      html += '<h3 class="panel-title" style="font-size:14px;margin-top:14px">道友切磋（化神起）</h3>';
      html += fr.length ? fr.map((f, i) =>
        '<div class="rebirth-item"><div><b>' + escapeHtml(f.dao || '无名道友') + '</b>' +
        '<div style="font-size:11px;color:var(--ink-soft)">境界 ' + escapeHtml(f.realmName || '?') + ' · 战绩 ' + (f.myWin || 0) + ' 胜 ' + (f.myLose || 0) + ' 负</div></div>' +
        '<button class="btn-primary" data-arena-fight="' + i + '" style="padding:4px 12px">斗 法</button></div>').join('')
        : '<div class="modal-desc" style="font-size:11px;color:var(--ink-soft)">还没有道友——去道友录交换名片。</div>';
      return html;
    },
    mount: (root) => {
      root.querySelectorAll('[data-tier]').forEach(btn => btn.addEventListener('click', () => {
        removeModals();
        g.LS.battle.challengeSenior(btn.dataset.tier);
      }));
      root.querySelectorAll('[data-arena-fight]').forEach(btn => btn.addEventListener('click', () => {
        const f = (g.LS.S.friends || [])[Number(btn.dataset.arenaFight)];
        if (f) { removeModals(); g.LS.battle.prepareBattle(f); }
      }));
    }});
    g.LS.page.register('market', { title: () => g.LS.S.path === 'xie' ? '黑 市' : '市 场', render: () => {
      if (g.LS.S.path === 'xie') {
        return '<div class="modal-desc">黑市收魔晶与血煞。堕魔后只出售魔兵、魔典及血祭秘术。</div>' +
          '<button type="button" class="btn-primary" id="market-xie-enter">逛黑市</button>';
      }
      const d = g.LS.market.renderData();
      const isXie = g.LS.S.path === 'xie';
      let html = '<div class="modal-desc">' + (isXie ? '魔门黑市——血货、魔器与煞材在此流通。魔晶 ' : '散修集市——价格随你的产业水涨船高，不会白送也不会天价。灵石 ') + '<b data-live-resource="lingshi">' + fmtResourceById('lingshi', g.LS.S.resources.lingshi) + '</b></div>';
      html += '<h3 class="panel-title" style="font-size:14px">购 买</h3>';
      html += d.items.map(it =>
        '<div class="rebirth-item"><div><b>' + escapeHtml(it.name) + '</b>' +
        (it.note ? '<span class="ev-badge ev-badge-buff">' + escapeHtml(it.note) + '</span>' : '') +
        '<div style="font-size:11px;color:var(--ink-soft)">' + escapeHtml(it.desc) + '</div></div>' +
        '<button class="icon-btn" data-mbuy="' + it.id + '" data-market-cost="' + it.price + '" ' + (g.LS.S.resources.lingshi >= it.price ? '' : 'disabled') + '>' + g.LS.util.fmt(it.price) + ' 灵石</button></div>').join('');
      html += '<h3 class="panel-title" style="font-size:14px;margin-top:12px">卖 出</h3>';
      html += d.sellable.length ? d.sellable.map(p =>
        '<div class="rebirth-item"><div style="font-size:12.5px">' + escapeHtml(p.name) + '</div>' +
        '<button class="icon-btn" data-msellpill="' + p.key + '">得 ' + g.LS.util.fmt(p.gain) + ' 灵石</button></div>').join('')
        : '<div class="modal-desc" style="font-size:11px;color:var(--ink-soft)">没有可卖的丹药。</div>';
      html += d.gearSell.length ? d.gearSell.map(gp =>
        '<div class="rebirth-item"><div style="font-size:12.5px">' + escapeHtml(gp.name) + '<span style="font-size:10px;color:var(--ink-soft)">（非佩戴）</span></div>' +
        '<button class="icon-btn" data-msellgear="' + gp.kind + ':' + gp.id + '">回售 ' + g.LS.util.fmt(gp.gain) + '</button></div>').join('')
        : '<div class="modal-desc" style="font-size:11px;color:var(--ink-soft)">没有多余的装备。</div>';
      return html;
    },
    mount: (root) => {
      root.querySelector('#market-xie-enter')?.addEventListener('click', showMarket);
      root.querySelectorAll('[data-mbuy]').forEach(btn => btn.addEventListener('click', () => {
        const r = g.LS.market.buy(btn.dataset.mbuy);
        toast(r.msg, r.ok ? 3600 : 2200);
        if (r.ok) { sfx('guqin'); g.LS.page.refresh(); renderResources(); }
      }));
      root.querySelectorAll('[data-msellpill]').forEach(btn => btn.addEventListener('click', () => {
        const parts = btn.dataset.msellpill.split('_');
        const q = parts[parts.length - 1];
        const id = parts.slice(0, -1).join('_');
        const r = g.LS.market.sellPill(id, q);
        toast(r.msg);
        if (r.ok) { sfx('click'); g.LS.page.refresh(); renderResources(); }
      }));
      root.querySelectorAll('[data-msellgear]').forEach(btn => btn.addEventListener('click', () => {
        const [kind, id] = btn.dataset.msellgear.split(':');
        const r = g.LS.market.sellGear(kind, id);
        toast(r.msg);
        if (r.ok) { sfx('click'); g.LS.page.refresh(); renderResources(); }
      }));
    }});
  }

  /* ── 快速切磋（道友录「斗法」）：一键论道——CP+道心判定，10 分钟冷却，防连点刷收益 ── */
  function quickDuel(f, btn) {
    const s = g.LS.S;
    const now = Date.now();
    s.quick_duel_cd = s.quick_duel_cd || 0;
    if (now < s.quick_duel_cd) {
      return { ok: false, msg: '论道气机未复（还需 ' + Math.ceil((s.quick_duel_cd - now) / 60000) + ' 分钟）' };
    }
    if (effectiveRealmIndexForUi() < 4) return { ok: false, msg: '化神/化魔之境，方可与道友切磋' };
    // 战力判定（乙§2.3 公式，双方同构）：名片 realm+装备锋锐 → CP
    const cul = g.LS.BAL.cultivation || {};
    const mySharp = ((cul.weapons || []).find(x => x.id === s.equip.weapon) || {}).sharp || 5;
    const frSharp = ((cul.weapons || []).find(x => x.id === (f.card && f.card.weapon)) || {}).sharp || 5;
    const myIndex = effectiveRealmIndexForUi();
    const myCP = 100 * Math.pow(2.05, myIndex) * realmCpMult(myIndex, s.path) * (1 + Math.min(0.6, mySharp / 400)) * Math.max(0.8, 1 - (s.pill_toxic || 0) * 0.002);
    const frRealm = (f.card && f.card.realm) || 0;
    const frPath = (f.card && f.card.path) || s.path;
    const frCP = 100 * Math.pow(2.05, frRealm) * realmCpMult(frRealm, frPath) * (1 + Math.min(0.6, frSharp / 400));
    const daoGap = ((s.dao_heart || 0) - ((f.card && f.card.daoxin) || 30)) * 0.002;
    const winRate = Math.max(0.3, Math.min(0.85, 0.5 * Math.pow(myCP / frCP, 0.55) + 0.05 + daoGap));
    const win = Math.random() < winRate;
    s.quick_duel_cd = now + 600000; // 10 分钟冷却
    const lines = [];
    const eco = g.LS.economy;
    let headline, color;
    if (win) {
      const gain = Math.max(50, Math.floor(eco.computePerSecond('lingshi') * 90));
      s.resources.lingshi += gain;
      s.honor = (s.honor || 0) + 6;
      g.LS.state.changeDaoHeart(1);
      headline = '论 道 得 胜';
      color = 'var(--gold,#e8c34a)';
      lines.push('你与' + (f.dao || '道友') + '切磋三回合：');
      lines.push('首回合你以五行术抢占先机；次回合对方罡气护体勉力支撑；末回合你一招' + ((g.LS.BAL.cultivation.battle_cards.my_cards.find(c => c.kind === 'attack') || {}).name || '飞剑') + '破开罡气——');
      lines.push('胜！论道积分 +6，切磋礼金灵石 +' + g.LS.util.fmt(gain) + '。');
    } else {
      const lost = Math.floor((s.resources.xiufu || 0) * 0.04);
      s.resources.xiufu = Math.max(0, (s.resources.xiufu || 0) - lost);
      headline = '论 道 惜 败';
      color = 'var(--cinnabar,#c0392b)';
      lines.push('你与' + (f.dao || '道友') + '切磋三回合：');
      lines.push('对方识破你的起手，中盘反压一头；末回合你收势认负——');
      lines.push('惜败。修为损失 ' + g.LS.util.fmt(lost) + '（4%），得对方一句「承让」。');
    }
    g.LS.save.save();
    // 结果弹窗（简要战报逐行显影）
    removeModals();
    const { card } = makeModal(removeModals);
    card.innerHTML =
      '<div class="modal-title" style="color:' + color + '">' + headline + '</div>' +
      '<div class="modal-desc" style="text-align:left">' + lines.map((l, i) =>
        '<div class="un-line" style="animation:none;opacity:0;text-align:left" data-line="' + i + '">' + escapeHtml(l) + '</div>').join('') +
      '</div>' +
      '<div class="modal-desc" style="font-size:11px;color:var(--ink-soft)">胜率评估 ' + Math.round(winRate * 100) + '%（我 ' + g.LS.util.fmt(Math.round(myCP)) + ' / 敌 ' + g.LS.util.fmt(Math.round(frCP)) + '）· 冷却 10 分钟</div>' +
      '<div style="text-align:center"><button class="btn-primary" id="qd-close" style="padding:6px 22px">归 位</button></div>';
    card.querySelectorAll('.un-line').forEach((l, i) => {
      l.style.transition = 'opacity .3s ease ' + (i * 0.45) + 's';
      requestAnimationFrame(() => { l.style.opacity = '1'; });
    });
    card.querySelector('#qd-close').addEventListener('click', removeModals);
    sfx(win ? 'bell' : 'click');
    return { ok: true, win };
  }

  /* ── 主线面板 v2：欠账补领制——全部章节平铺，达标即可领，独立领奖钮 ── */
  function showQuest() {
    removeModals();
    const { card } = makeModal(removeModals);
    card.classList.add('quest-card');
    const isXie = g.LS.S.path === 'xie';
    const chapters = isXie ? ((g.LS.BAL.story || {}).xie_chapters || []) : ((g.LS.BAL.story || {}).chapters || []);
    const render = () => {
      const T = g.LS.quest;
      const taskState = isXie ? T.xieTaskState : T.taskState;
      const visibleChapters = T.visibleChapterTasks(chapters, taskState);
      const hasClaimableChapter = visibleChapters.some(item => item.claimableCount > 0);
      let html = '<div class="modal-title">主 线 · ' + (isXie ? '魔 门 血 途' : '掌 门 之 路') + '<button class="icon-btn" id="q-close" style="float:right;font-size:12px;padding:3px 12px">合 上</button></div>';
      html += '<div class="modal-desc" style="font-size:11px;color:var(--ink-soft)">未领取的任务会一直保留，领取后即从本世主线中消失。</div>';
      if (!visibleChapters.length) {
        html += '<div class="modal-desc" style="margin-top:12px;text-align:center">' + (isXie ? '本世魔门血途已全部走完，转生后将重新开启。' : '本世主线已全部完成，转生后将重新开启。') + '</div>';
      }
      visibleChapters.forEach((entry, visibleIndex) => {
        const c = entry.chapterIndex;
        const ch = entry.chapter;
        const claimables = entry.claimableCount;
        const isOpen = claimables > 0 || (!hasClaimableChapter && visibleIndex === 0);
        html += '<div class="quest-ch" data-ch="' + c + '" style="margin:8px 0"><div class="quest-ch-hd" data-toggle="' + c + '" style="display:flex;align-items:center;gap:8px;cursor:pointer;padding:6px 2px">' +
          '<b style="font-size:13.5px;color:var(--ink,#3a3226)">' + escapeHtml(ch.name) + '</b>' +
          '<span style="font-size:11px;color:var(--ms-ink-4,#a6987f)">待完成 ' + entry.tasks.length + '</span>' +
          (claimables ? '<span class="ev-badge" style="color:var(--cinnabar);border-color:var(--cinnabar)">可领 ×' + claimables + '</span>' : '') +
          '<span style="margin-left:auto;font-size:10px;color:var(--ms-ink-5,#a6987f)">' + (isOpen ? '收起 ▴' : '展开 ▾') + '</span></div>';
        html += '<div class="quest-ch-bd" style="display:' + (isOpen ? '' : 'none') + '">';
        html += '<div class="modal-desc" style="font-size:11.5px;color:var(--ink-soft)">' + escapeHtml(ch.intro) + '</div>';
        entry.tasks.forEach(item => {
          const i = item.taskIndex;
          const t = item.task;
          const stt = item.state;
          const ok = stt === 'claimable';
          html += '<div class="rebirth-item" style="' + (ok ? 'border-color:var(--gold);box-shadow:0 0 10px rgba(232,195,74,.25)' : '') + '"><div>' +
            '<b>' + (ok ? '◆ ' : '▸ ') + escapeHtml(t.desc) + '</b>' +
            (t.reward && (isXie ? t.reward.xuesha : t.reward.lingshi) ? '<span style="font-size:11px;color:#e8c34a">　' + (isXie ? '血煞 +' + g.LS.util.fmt(t.reward.xuesha) : '灵石 +' + g.LS.util.fmt(t.reward.lingshi)) + '</span>' : '') +
            (stt !== 'progress' ? '<div style="font-size:11px;color:var(--ink-soft)">' + escapeHtml(t.story || '') + '</div>' : '') + '</div>' +
            (ok ? '<button class="btn-primary" data-claim="' + c + '_' + i + '" style="padding:5px 16px;animation:ms-breath 2.3s var(--ms-ease-soft) infinite">领 奖</button>' : '') +
            '</div>';
        });
        html += '</div></div>';
      });
      card.innerHTML = html;
      card.querySelectorAll('#q-close').forEach(btn => btn.addEventListener('click', removeModals));
      card.querySelectorAll('[data-toggle]').forEach(hd => hd.addEventListener('click', () => {
        const bd = hd.parentElement.querySelector('.quest-ch-bd');
        bd.style.display = bd.style.display === 'none' ? '' : 'none';
        hd.querySelector('span:last-child').textContent = bd.style.display === 'none' ? '展开 ▾' : '收起 ▴';
      }));
      card.querySelectorAll('[data-claim]').forEach(btn => btn.addEventListener('click', () => {
        const [c, i] = btn.dataset.claim.split('_').map(Number);
        const r = isXie ? g.LS.quest.xieClaim(c, i) : g.LS.quest.claim(c, i);
        if (r) queueQuestClaimToast(r);   // 合并成一条，防连点刷屏
        render();
        renderAll();
      }));
    };
    render();
  }

  /* ── 传承面板：亲传弟子 / 投喂 / 代际 ── */
  /* ── 主线领奖提示合并（2026-09-19）────────────────────────────────────────
     主线 10 章 31 个任务，补领制下可以积压一堆可领；连点领奖原本每个任务弹一条
     「灵石 +XXX」、每章再弹一条章末长文案，一次领完能刷出 40 条、糊满手机屏。
     这里把短时间内的多次领奖汇总成一条，500ms 静默后一起弹。
     章末剧情文案不再弹 toast —— 同一句本来就在主线面板的章末块里渲染（showQuest），
     弹到屏幕上属于同句重复。 */
  let questClaimBuf = null;
  function queueQuestClaimToast(r) {
    const buf = questClaimBuf || (questClaimBuf = { n: 0, lingshi: 0, xuesha: 0, timer: null });
    buf.n += 1;
    const gain = (r.task && r.task.reward && r.task.reward.lingshi) || 0;
    buf.lingshi += gain;
    buf.xuesha += (r.task && r.task.reward && r.task.reward.xuesha) || 0;
    if (buf.timer) clearTimeout(buf.timer);
    buf.timer = setTimeout(flushQuestClaimToast, 500);
  }
  function flushQuestClaimToast() {
    const buf = questClaimBuf;
    questClaimBuf = null;
    if (!buf) return;
    const head = buf.n > 1 ? '主线领奖 ×' + buf.n : '主线领奖';
    toast(head + (buf.lingshi > 0 ? ' · 灵石 +' + fmtSafe(buf.lingshi) : '') + (buf.xuesha > 0 ? ' · 血煞 +' + fmtSafe(buf.xuesha) : ''), 3000);
  }

  function showDiscipleSeek() {
    removeModals();
    const { card } = makeModal(removeModals);
    const routes = [
      { id: 'village', name: '村镇访孤', desc: '偏向忠厚、善良与勤勉之人。' },
      { id: 'market', name: '坊市访贤', desc: '偏向聪慧之人，也可能遇到逐利之徒。' },
      { id: 'secret', name: '秘境寻缘', desc: '灵根与术法更佳，心性却更难预料。' }
    ];
    card.innerHTML = '<div class="modal-title">下 山 寻 徒</div><div class="modal-desc">每次寻访耗时三十日，同一地点九十日后才会再有新人。三名候选中只能带回一人。</div>' +
      '<div class="disciple-route-grid">' + routes.map(route => '<button class="disciple-route" data-seek="' + route.id + '"><b>' + route.name + '</b><span>' + route.desc + '</span></button>').join('') + '</div>' +
      '<div class="disciple-modal-actions"><button class="dsp-act" id="seek-close">暂不下山</button></div>';
    card.querySelector('#seek-close').addEventListener('click', removeModals);
    card.querySelectorAll('[data-seek]').forEach(btn => btn.addEventListener('click', () => {
      const result = g.LS.disciples.seekCandidates(btn.dataset.seek);
      if (!result.ok) { toast(result.msg); return; }
      removeModals(true);
      showDiscipleRecruit(result.candidates, {
        title: '寻 徒 归 山',
        desc: '此行耗时三十日。择一人收入门下，亦可空手而归。',
        maxSelect: 1,
        acceptText: '收为弟子',
        rejectText: '空手归山', replace: true
      });
      renderAll();
    }));
  }

  function showDiscipleTrial() {
    removeModals();
    const { card } = makeModal(removeModals);
    const res = g.LS.disciples.interactionResourceName();
    const cost = g.LS.disciples.trialCost();
    const exams = [
      { id: 'heart', name: '问心', desc: '更易选出忠厚善良之人' },
      { id: 'root', name: '测灵根', desc: '从多次测定中保留更佳灵根' },
      { id: 'battle', name: '斗法', desc: '候选人掌握更多术法' },
      { id: 'endure', name: '耐性', desc: '偏向勤勉隐忍，成熟度更高' }
    ];
    const affordable = (g.LS.S.resources.lingshi || 0) >= cost;
    card.innerHTML = '<div class="modal-title">宗 门 试 炼</div><div class="modal-desc">选择两项考核，遴选五名候选，最终可录取一至三人。举办本次试炼需' + res + ' ' + fmtSafe(cost) + '。</div>' +
      (affordable ? '' : '<div class="disciple-block-reason" style="margin:6px 0">开试：' + res + '不足 ' + fmtSafe(cost - (g.LS.S.resources.lingshi || 0)) + '</div>') +
      '<div class="disciple-exam-grid">' + exams.map(exam => '<label class="disciple-exam"><input type="checkbox" value="' + exam.id + '"><b>' + exam.name + '</b><span>' + exam.desc + '</span></label>').join('') + '</div>' +
      '<div class="disciple-modal-actions"><button class="dsp-act dsp-act--primary" id="trial-start"' + (affordable ? '' : ' disabled') + '>开 试</button><button class="dsp-act" id="trial-close">取 消</button></div>';
    card.querySelectorAll('.disciple-exam input').forEach(input => input.addEventListener('change', () => {
      const checked = card.querySelectorAll('.disciple-exam input:checked');
      if (checked.length > 2) { input.checked = false; toast('只能选择两项考核。'); }
    }));
    card.querySelector('#trial-close').addEventListener('click', showDisciple);
    card.querySelector('#trial-start').addEventListener('click', () => {
      const picked = Array.from(card.querySelectorAll('.disciple-exam input:checked')).map(input => input.value);
      const result = g.LS.disciples.trialCandidates(picked);
      if (!result.ok) { toast(result.msg); return; }
      removeModals(true);
      showDiscipleRecruit(result.candidates, {
        title: '试 炼 放 榜',
        desc: '试炼已毕，可录取一至三人。未选中者自行下山。',
        maxSelect: 3,
        acceptText: '收入门下',
        rejectText: '本届不录', replace: true
      });
      renderAll();
    });
  }

  /* ── 传承面板：经历展开状态（模块局部，不入存档；关掉面板再回来保持视角） ── */
  const discipleLogOpen = {};
  const DISCIPLE_LOG_PAGE = 20;

  /* 代价脚注：短面写数字，title 写全口径。数字全部来自 disciples.costSpec()，此处不写死任何数值。 */
  function costChip(label, short, tip) {
    return '<span class="dc-item" title="' + escapeHtml(tip) + '">' + escapeHtml(label) + ' ' + escapeHtml(short) + '</span>';
  }

  /* ── 传承面板互动按钮统一（2026-09-26）────────────────────────────────
     过去一张卡里散着三行按钮、四个不兼容的 class、三种高度（28/30/30px），
     危险按钮还有 .danger-btn（限定在 .disciple-interaction-actions 内）与
     .btn-danger（另一套近似样式）两份。正道路径下更是完全没有 :disabled 样式——
     禁用的试艺/问心/安抚/质问/处死看起来和能点的完全一样。
     现在所有互动按钮都由这一个函数生成，class 只有三种变体，
     高度、圆角、字号、内边距、禁用态一律走 css 的 .dsp-act 体系。 */
  function dspBtn(action, label, tip, opts) {
    const o = opts || {};
    const cls = 'dsp-act' + (o.variant ? ' dsp-act--' + o.variant : '');
    return '<button class="' + cls + '" data-d-' + action + '="' + escapeHtml(o.id || '') + '"' +
      (tip ? ' title="' + escapeHtml(tip) + '"' : '') +
      (o.disabled ? ' disabled' : '') +
      (o.reason ? ' data-dsp-reason="' + escapeHtml(o.reason) + '"' : '') +
      '>' + escapeHtml(label) + '</button>';
  }

  /* 处死的四格文案。数字全部来自 executeSpec()，ui.js 不写死。
     有罪/无罪是这轮设计的核心——所以两档的措辞必须一眼可分，
     不能都写成「道心 −15」让人以为处死永远是亏的。 */
  function executeShort(ex, gain) {
    void gain;
    if (ex.path === 'xie') return ex.guilty ? '修为+' + ex.gain + ' 血煞+' + ex.xuesha : '修为+' + ex.gain;
    return ex.guilty ? '道心+' + (-ex.daoxinCost) + ' 同门归心' : '道心−' + ex.daoxinCost;
  }
  function executeTip(ex, gain, spec) {
    void gain; void spec;
    const S1 = g.LS.disciples.sinSpec();
    const head = '罪孽 ' + ex.sin + '/' + S1.max + '（' + (ex.guilty ? '深重' : '尚浅') + '，阈值 ' + S1.highThreshold + '）。';
    if (ex.path === 'xie') {
      return head + (ex.guilty
        ? '魔道食其罪孽：夺得修为 ' + ex.gain + '（×' + ex.gainMult + '），血煞 +' + ex.xuesha + '；同门怀疑 +' + ex.suspicionOther + '。'
        : '此人无罪可食：夺得修为仅 ' + ex.gain + '（×' + ex.gainMult + '）；同门怀疑 +' + ex.suspicionOther + '。');
    }
    return head + (ex.guilty
      ? '正道斩立决可正人心：道心 +' + (-ex.daoxinCost) + '，同门怀疑 ' + ex.suspicionOther + '（伏法称快，怀疑反降）。'
      : '此人罪孽尚浅，斩之无名：道心 −' + ex.daoxinCost + '，同门寒心，怀疑 +' + ex.suspicionOther + '。');
  }
  /* 投喂说明：品级 → 进度收益，逐档列出（读 costSpec().feed，不写死） */
  function feedGradeText(spec) {
    const grades = Object.keys(spec.feed);
    return '按品级加修行进度（' + grades.map(q => q + ' +' + spec.feed[q] + '%').join('、') + '）。选择丹药和品级后才会消耗一颗';
  }

  /* ── 关押文案（2026-09-26）────────────────────────────────────────────
     三档必须一眼可分，因为它们的代价方向相反：冤狱是重罚（怀疑暴涨），
     据实是小罚，重囚无罚。全部读 disciples.jailSpec()，此处不写任何数字。 */
  function jailVerdict(j) {
    if (j.band === 'low') {
      return '罪孽未及冤狱线 ' + j.jailMin + '，这一押是冤狱——<b class="ec-bad">本人怀疑 +' + j.suspicion + '</b>，足以把他顶过背刺线，出狱后很可能背刺或离山。';
    }
    if (j.band === 'heavy') {
      return '罪证确凿（深重线 ' + j.highThreshold + '），他无话可说——<b class="ec-good">本人怀疑 +' + j.suspicion + '</b>。';
    }
    return '罪孽在冤狱线与深重线之间，押得——<b class="ec-good">本人怀疑 +' + j.suspicion + '</b>，尚肯心服。';
  }
  function jailShort(j) {
    return '罪孽−' + j.calmSin + (j.suspicion ? ' 疑+' + j.suspicion : ' 无疑');
  }
  function jailTip(j) {
    const tail = j.path === 'xie'
      ? '魔道养囚要血食：血煞 −' + j.xueshaCost + '。'
      : '正道私刑无名：道心 −' + j.daoxinCost + '。';
    return jailVerdict(j) + ' ' + tail
      + ' 押后罪孽 −' + j.calmSin + '，刑期 ' + j.days + ' 日，期间停战停职停修：不可出战、任职、投喂、试艺、举荐与传功，也不可施展吸血术。'
      + ' 刑期内可做的只有改造——每次安抚或问心算一次，攒满 ' + j.reformNeed + ' 次即刑满自新、罪孽清零；'
      + '攒不够则刑满罪孽 +' + j.regainSin + '，仍须再押。'
      + '关押不影响同门——同门的反应归逐出与处死。';
  }

  /* 罪孽条：与背刺条同款（dr-bar/dr-tick），画两道刻度——冤狱线 30 与深重线 60。
     玩家据此一眼看出这个人处在「押不得」（<30）、「押得」（30~60）、
     「不如斩」（≥60）哪一档。性情未显露的暗涨照背刺条的老办法给合计。 */
  function renderSinBar(d, spec) {
    void spec;
    const S1 = g.LS.disciples.sinSpec();
    const sin = g.LS.disciples.sinOf(d);
    // 罪孽 0 不画条：跟背刺条一样低噪就不加行，免得给二十张卡都添一条零值仪表
    if (sin < 1) return '';
    const j = g.LS.disciples.jailSpec(d);
    const pJail = Math.min(100, (S1.jailMin / S1.max) * 100);
    const pHeavy = Math.min(100, (S1.highThreshold / S1.max) * 100);
    const named = [], hidden = [];
    for (const t of d.traits || []) {
      const rate = (g.LS.disciples.traitDef(t.key) || {}).sin_rate || 0;
      if (!rate) continue;
      (t.revealed ? named : hidden).push(((g.LS.disciples.traitDef(t.key) || {}).name || t.key) + ' +' + rate);
    }
    const traitLine = named.length || hidden.length
      ? '<span class="dr-traits">' + named.map(x => escapeHtml(x)).join(' · ')
        + (hidden.length ? '<i title="未显露的性情同样在暗中累积罪孽，问心可照见">' + escapeHtml('未显露 ' + hidden.length + ' 条') + '</i>' : '')
        + '</span>' : '';
    return '<div class="disciple-sinbar' + (j.band === 'heavy' ? ' is-heavy' : (j.band === 'mid' ? ' is-jail' : '')) + '">' +
      '<div class="dr-head"><b>罪孽 ' + Math.round(sin) + '</b><span>' + escapeHtml(sinBandText(j.band, S1)) + '</span>' +
      '<span class="dr-chance">' + escapeHtml(j.band === 'low' ? '冤狱线以下' : (j.band === 'heavy' ? '深重线以上' : '可关押')) + '</span></div>' +
      '<div class="dr-bar"><div class="dr-fill" style="width:' + Math.round(100 * sin / S1.max) + '%"></div>' +
      '<i class="dr-tick" style="left:' + pJail + '%" title="冤狱线 ' + S1.jailMin + '：罪孽低于此而关押，弟子怀疑暴涨"></i>' +
      '<i class="dr-tick is-leave" style="left:' + pHeavy + '%" title="深重线 ' + S1.highThreshold + '：罪孽深重，处死反而有收益"></i>' +
      '</div>' + traitLine + '</div>';
  }
  function sinBandText(band, S1) {
    if (band === 'heavy') return '深重，可斩立决';
    if (band === 'low') return '罪孽尚浅，押了是冤狱';
    return '在可关押的一档';
  }

  /* 经历条目里的时间是墙上时钟，画成「多久以前」比画绝对日期更合挂机直觉。 */
  function logAgoText(time) {
    const sec = Math.floor((Date.now() - (Number(time) || 0)) / 1000);
    if (sec < 60) return '刚刚';
    if (sec < 3600) return Math.floor(sec / 60) + ' 分钟前';
    if (sec < 86400) return Math.floor(sec / 3600) + ' 个时辰前';
    return Math.floor(sec / 86400) + ' 日前';
  }

  /* ── 怀疑 → 可行动仪表（P4）──────────────────────────────────────────────
     背刺与离门是两条独立机制：背刺看背刺分（怀疑 + 性情加权），
     离门只看怀疑本身。所以刻度上打两条线，文字也分开说。 */
  const MOOD_TEXT = { normal: '心安', doubting: '生疑', resentful: '怨愤' };
  /* 术法强度三段（修炼/性情/封顶）。2026-09-26 起术法强度不再只是术法 base 与
     词条的乘积——修炼进度也参与，且性情极性按路翻转。玩家若看不到这两段数字，
     就不知道该投喂丹药还是该去刷性情，所以摆在卡片上。
     系数全部读 disciples.skillPowerSpec()/cultivationMult()/traitMult()，此处不写死。 */
  function renderDisciplePower(d) {
    const D = g.LS.disciples;
    if (!D.cultivationMult || !D.traitMult) return '';
    const sp = D.skillPowerSpec();
    const cult = D.cultivationMult(d), trait = D.traitMult(d);
    const total = Math.min(sp.cap, cult * trait);
    const fmt = v => '×' + (Math.round(v * 100) / 100).toFixed(2).replace(/0$/, '');
    const cls = v => Math.abs(v - 1) < 0.01 ? ' is-flat' : (v > 1 ? ' is-up' : ' is-down');
    return '<div class="disciple-power" title="' + escapeHtml(
      '术法强度 = 修炼 × 性情 × 相性（未计相性）。' +
      '修炼由修行进度 ' + Math.floor(d.progress || 0) + '% 决定，' + fmt(sp.cultivationBase) + ' → ' + fmt(sp.cultivationMax) + '。' +
      '性情按路翻转极性：' + (g.LS.S.path === 'xie' ? '魔道以负面词条为增益、正面词条为减益' : '正道以正面词条为增益、负面词条为减益') +
      '，未显露的词条不计入。总系数上限 ' + fmt(sp.cap) + '。'
    ) + '">' +
      '<span class="dp-seg' + cls(cult) + '">修炼 ' + fmt(cult) + '</span>' +
      '<span class="dp-seg' + cls(trait) + '">性情 ' + fmt(trait) + '</span>' +
      '<span class="dp-seg' + cls(total) + '">合计 ' + fmt(total) + (cult * trait >= sp.cap ? ' 封顶' : '') + '</span>' +
      '</div>';
  }

  function renderDiscipleRisk(d, spec) {
    const B = spec.betray, score = g.LS.disciples.betrayScore(d);
    const isXie = spec.path === 'xie';
    const pct = Math.max(0, Math.min(100, score));
    /* 两条刻度线恒画：它们是「还有多远」的参照物，越线之后才画等于没有预警作用 */
    const pWarn = (B.warn / B.suspicionMax) * 100;
    const pLeave = (B.leave / B.suspicionMax) * 100;
    const leaving = (d.suspicion || 0) >= B.leave;
    /* 分档：低风险直接不画，省得给 20 张卡都添一行零风险噪音 */
    if (score < B.warn && !leaving) return '';
    const zheng = g.LS.disciples.betrayChance(score, false);
    const xie = g.LS.disciples.betrayChance(score, true);
    const mine = isXie ? xie : zheng;
    const shown = isXie ? '魔道 ' + (mine * 100).toFixed(1) + '%' : '正道 ' + (mine * 100).toFixed(1) + '%';
    /* 性情贡献：已显露的逐条点名，未显露的只给合计——背刺分本就计入未显露词条
       （betrayScore 不看 revealed），给合计能让风险条可信，又不剧透是哪一条。 */
    const named = [], hidden = [];
    for (const t of d.traits || []) {
      const add = (g.LS.disciples.traitDef(t.key) || {}).betray_add || 0;
      if (!add) continue;
      const label = (g.LS.disciples.traitDef(t.key) || {}).name || t.key;
      (t.revealed ? named : hidden).push(label + (add > 0 ? ' +' : ' ') + add);
    }
    const traitLine = named.length || hidden.length
      ? '<span class="dr-traits">' + named.map(x => escapeHtml(x)).join(' · ')
        + (hidden.length ? '<i title="未显露的性情也在暗中推高背刺分，问心可照见">' + escapeHtml('未显露 ' + hidden.reduce((a, b) => a + (parseInt(b.split(' ').pop(), 10) || 0), 0)) + '</i>' : '')
        + '</span>' : '';
    const warnLine = !B.warnOnlyFirst
      ? '<span class="dr-warned" title="配置为不作警告：怀疑过线后每场残血战斗都可真背刺">一旦背刺即为真背刺（掌门气血 −' + (B.realDmgPct * 100).toFixed(0) + '%），没有迟疑</span>'
      : d.betray_warned
        ? '<span class="dr-warned" title="已警告过：下次残血即真背刺。把怀疑降到 ' + B.moodDoubting + ' 以下（安抚一次 −' + spec.appease.suspicion + '）即可解开心结，下次仍有一次迟疑">已警告过 · 下次残血即真背刺（掌门气血 −' + (B.realDmgPct * 100).toFixed(0) + '%）；安抚至怀疑 ' + B.moodDoubting + ' 以下可解开心结</span>'
        : '<span class="dr-warned is-fresh">尚未被怀疑至背刺 · 首次只会迟疑不出手</span>';
    return '<div class="disciple-risk' + (leaving ? ' is-leaving' : '') + '">' +
      '<div class="dr-head"><b>背刺分 ' + score + '</b><span>' + escapeHtml(MOOD_TEXT[d.mood] || '心安') + '</span>' +
      '<span class="dr-chance">背刺 ' + escapeHtml(shown) + '</span></div>' +
      '<div class="dr-bar"><div class="dr-fill" style="width:' + pct + '%"></div>' +
      '<i class="dr-tick" style="left:' + pWarn + '%" title="背刺线：背刺分达 ' + B.warn + ' 起，每次残血战斗都可能背刺"></i>' +
      '<i class="dr-tick is-leave" style="left:' + pLeave + '%" title="离门线：怀疑达 ' + B.leave + ' 即可能自行离门"></i>' +
      '</div>' +
      (leaving ? '<div class="dr-alert">' + escapeHtml((d.name || '该弟子') + ' 怀疑已 ' + Math.floor(d.suspicion || 0) + '，' + (isXie ? '随时可能叛出血池' : '随时可能离山而去')) + '</div>' : '') +
      traitLine + warnLine + '</div>';
  }

  /* 一名弟子的经历卷轴：默认收起，只给条数；展开先给 20 条，可再翻全部。 */
  function renderDiscipleLog(d) {
    const all = (d.events_log || []).slice().reverse();
    if (!all.length) return '<div class="disciple-log-empty">尚无经历可查。</div>';
    const open = !!discipleLogOpen[d.id];
    const full = !!discipleLogOpen[d.id + ':all'];
    const shown = full ? all : all.slice(0, DISCIPLE_LOG_PAGE);
    const head = '<button class="dsp-act dsp-act--ghost disciple-log-toggle" data-d-log="' + escapeHtml(d.id) + '" aria-expanded="' + (open ? '1' : '0') + '">' +
      '<span>' + (open ? '收起经历' : '经历') + ' ' + all.length + ' 条</span><i>' + (open ? '▴' : '▾') + '</i></button>';
    if (!open) return '<div class="disciple-log">' + head + '</div>';
    return '<div class="disciple-log is-open">' + head + '<ol class="disciple-log-list">' +
      shown.map(item => '<li><span class="dl-when">' + escapeHtml(logAgoText(item.time)) + '</span><span class="dl-what">' + escapeHtml(item.text || '') + '</span></li>').join('') +
      '</ol>' + (!full && all.length > DISCIPLE_LOG_PAGE
        ? '<button class="dsp-act dsp-act--ghost disciple-log-more" data-d-log-all="' + escapeHtml(d.id) + '">展开全部 ' + all.length + ' 条</button>' : '') + '</div>';
  }

  function showDisciple() {
    removeModals();
    const { card } = makeModal(removeModals);
    card.classList.add('disciple-manager-card');
    /* render() 整块重建 innerHTML 会把弟子列表的滚动位置归零：凡是「原地」操作
       （展开经历、投喂）都走这里，重建后把 scrollTop 还回去。 */
    const renderKeepScroll = () => {
      const list = card.querySelector('.disciple-list');
      const top = list ? list.scrollTop : 0;
      render();
      const next = card.querySelector('.disciple-list');
      if (next) next.scrollTop = top;
    };
    const render = () => {
      const s = g.LS.S;
      const disciples = g.LS.disciples ? g.LS.disciples.active() : [];
      const party = g.LS.disciples && g.LS.disciples.battleParty ? g.LS.disciples.battleParty() : [];
      const realmIndex = g.LS.disciples && g.LS.disciples.effectiveRealmIndex ? g.LS.disciples.effectiveRealmIndex() : s.realm.index;
       const roleList = g.LS.disciples && g.LS.disciples.roleDefs ? g.LS.disciples.roleDefs() : [];
       const spec = g.LS.disciples.costSpec();
       const legacyName = s.heirloom ? ({
        keep: '继续当掌门', elder: '太上长老', wander: '云游四海', seclude: '闭关不出'
      }[Object.keys(s.heirloom)[0]] || '代际遗泽') : '尚无';
       let html = '<div class="modal-title">传 承 · 掌 门 亲 传<button class="dsp-act dsp-act--icon disciple-guide-btn" id="d-guide" title="传承说明" aria-label="传承说明">?</button><button class="dsp-act dsp-act--ghost" id="d-close" style="float:right">合 上</button></div>';
      html += '<div class="disciple-manager-head"><div><b>门下 ' + disciples.length + ' / 20</b><span>出战 ' + party.length + ' / 3 · 每人携带一项术法</span></div>' + (function () {
        // 满员时按钮禁用，但此前只有 title 写原因、手机上根本看不到。改成常驻文案 + 悬停浮层。
        const full = disciples.length >= 20;
        return '<button class="dsp-act dsp-act--primary" id="d-trial"' +
          (full
            ? ' disabled data-dsp-reason="门下已满 20 人，暂不能再开宗门试炼。"'
            : ' title="' + escapeHtml('宗门试炼：耗 ' + spec.res + ' ' + g.LS.disciples.trialCost() + '，五人候选择一至三人') + '"') +
          '>宗门试炼</button>';
      })() + '</div>';
      html += '<div class="modal-desc disciple-generation">第 ' + ((s.generation || 0) + 1) + ' 代掌门 · 当前遗泽：' + escapeHtml(legacyName) + (s.inheritance && s.inheritance.heir_name ? ' · 继承自 ' + escapeHtml(s.inheritance.heir_name) : '') + '</div>';
      if ((s.lineage || []).length) {
        html += '<div class="disciple-lineage-mini">' + s.lineage.slice(-3).reverse().map(item => '第' + item.generation + '代 · ' + escapeHtml(item.path === 'xie' ? '魔' : '正') + '道 · ' + escapeHtml(item.heir || '无名')).join('<br>') + '</div>';
      }
      if (!disciples.length) {
        html += '<div class="modal-desc">尚未收徒——推进主线「第一章·开山立派」，首位亲传弟子将叩山门。</div>';
      } else {
        const stages = (g.LS.BAL.disciple || {}).stages || [];
        const realmList = s.path === 'xie' ? (g.LS.BAL.mo_realms || []) : (g.LS.BAL.realms || []);
        const traitText = d => (d.traits || []).map(t => {
          const def = g.LS.disciples.traitDef(t.key);
          return t.revealed ? escapeHtml(def ? def.name : t.key) : '?';
        }).join(' · ');
        const skillText = d => (d.skills || []).map(sk => {
          const def = g.LS.disciples.skillDef(sk.id);
          return sk.revealed ? escapeHtml(def ? def.name : sk.id) : '?';
        }).join(' · ');
        html += '<div class="disciple-list">' + disciples.map(d => {
           const pct = Math.floor(d.progress || 0);
          const mayTransmit = !d.agent && (d.stage || 0) >= spec.transmit.minStage && !(s.path === 'xie' ? d.demonic_initiated : d.dao_initiated);
           const txLabel = spec.transmit.label;
           const revealedSkills = (d.skills || []).filter(skill => {
             if (!skill.revealed) return false;
             const def = g.LS.disciples.skillDef(skill.id);
             return !def || !def.path || def.path === s.path;
           });
          const skillOptions = revealedSkills.map(skill => {
            const def = g.LS.disciples.skillDef(skill.id);
            return '<option value="' + escapeHtml(skill.id) + '" ' + (skill.id === d.battle_skill_id ? 'selected' : '') + '>' + escapeHtml(def ? def.name : skill.id) + '</option>';
          }).join('');
          const role = d.role ? g.LS.disciples.roleDef(d.role) : null;
          const roleReady = g.LS.disciples.roleReadyLeft ? g.LS.disciples.roleReadyLeft(d) : 0;
          /* 刑期状态要先算出来：岗位下拉、出战勾选、术法下拉、举荐/传功/投喂
             三个按钮的禁用都要用它。此前这些入口只看 stage，于是狱中人仍能
             被派岗、被投喂、被传功——「停战停职停修」只兑现了停战。 */
          const jailed = g.LS.disciples.isJailed(d);
          const jailLeft = g.LS.disciples.jailDaysLeft(d);
          const roleSelect = '<select data-d-role="' + escapeHtml(d.id) + '" aria-label="安排岗位"' + (((d.stage || 0) < 1 || jailed) ? ' disabled' : '') + '><option value="">未任职</option>' + roleList.map(def => '<option value="' + escapeHtml(def.id) + '" ' + (d.role === def.id ? 'selected' : '') + '>' + escapeHtml(def.name) + '</option>').join('') + '</select>';
          const roleButton = dspBtn('role-run', roleReady > 0 ? roleReady + '日' : '值守',
            role ? escapeHtml(role.name + '：' + role.desc) : '亲传受箓后可安排岗位值守',
            { disabled: !role || roleReady > 0 });
          const roleNote = role ? escapeHtml(role.name + '：' + role.desc) : '亲传可安排岗位，任职后暂不出战';
          const referBlock = g.LS.disciples.blockReason(d.id, 'refer');
          const referReady = !referBlock;
          const feedBlock = g.LS.disciples.blockReason(d.id, 'feed');
          const txBlock = g.LS.disciples.blockReason(d.id, 'transmit');
          const autoRate = 0.02 * (realmIndex + 1) * (d.agent ? 2 : 1) * (1 + (g.LS.disciples.roleEffect ? g.LS.disciples.roleEffect('growth_mult') : 0)) * 60;
          /* ── 代价脚注 + 禁用原因：全部读 costSpec()/blockReason()，ui.js 不写死数值 ── */
          /* 处死收益按 {正,魔} × {有罪,无罪} 四格，数字全部来自 executeSpec() */
          const ex = g.LS.disciples.executeSpec(d);
          const exSin = g.LS.disciples.sinOf(d);
          const exHeavy = g.LS.disciples.sinIsHeavy(d);
          const jail = g.LS.disciples.jailSpec(d);
          const gain = ex.gain;
          const chips = [
            costChip('试艺', spec.exam.cost + ' / ' + spec.exam.progress + '%', '试艺：耗' + spec.res + ' ' + spec.exam.cost + '、修行进度 ' + spec.exam.progress + '%；若已无可揭示的术法，改为修行进度 +' + spec.exam.reward + '%'),
            costChip('问心', spec.heart.cost + ' / ' + spec.heart.progress + '%', '问心：耗' + spec.res + ' ' + spec.heart.cost + '、修行进度 ' + spec.heart.progress + '%，照见一处未显露的性情'),
            costChip('安抚', spec.appease.cost + ' / 疑−' + spec.appease.suspicion, '安抚：耗' + spec.res + ' ' + spec.appease.cost + '，怀疑 −' + spec.appease.suspicion),
            costChip('质问', spec.interrogate.cost + ' / 疑+' + spec.interrogate.suspicion, '质问：耗' + spec.res + ' ' + spec.interrogate.cost + '，照见性情，怀疑 +' + spec.interrogate.suspicion),
            costChip(txLabel, '疑+' + spec.transmit.suspicion + (spec.transmit.xuesha ? ' / 血煞+' + spec.transmit.xuesha : ''),
              txLabel + '：' + spec.res + '不变，怀疑 +' + spec.transmit.suspicion + (spec.transmit.xuesha ? '，血煞 +' + spec.transmit.xuesha : '') + '；随机择一门本路功法，授予后不可重复'
              + (spec.path === 'xie' ? '。魔功诱人，其余同门罪孽 +' + g.LS.disciples.sinSpec().transmitXieAdd : '')),
            costChip('关押', jailShort(jail), jailTip(jail)),
            costChip('处死', executeShort(ex, gain), executeTip(ex, gain, spec)),
            costChip('逐出', '道心−' + spec.expel.daoxinCost,
              '逐出：道心 −' + spec.expel.daoxinCost + '；日后有 ' + Math.round(spec.expel.revengeChance * 100) + '% 概率于 ' + spec.expel.revengeDelay + ' 日后回来寻仇；同门目击，罪孽 +' + g.LS.disciples.sinSpec().witnessAdd)
          ];
          /* 一次算出九个互动的禁用原因：既决定按钮 disabled，也汇总成下方那行说明。
             投喂/举荐/传功此前不在表内，于是它们在狱中照样可点，移动端又没有
             hover 浮层可读——玩家根本无从得知「这个人正在禁闭」。 */
          const BLOCKED = [['投喂', 'feed'], ['试艺', 'exam'], ['问心', 'heart'], ['安抚', 'appease'], ['质问', 'interrogate'], ['关押', 'jail'], ['处死', 'execute'], ['举荐', 'refer'], [txLabel, 'transmit']];
          const reasons = BLOCKED.map(pair => [pair[0], g.LS.disciples.blockReason(d.id, pair[1])]);
          const blockNote = reasons.some(pair => pair[1])
            ? '<div class="disciple-block-reason">' + reasons.filter(pair => pair[1]).map(pair => escapeHtml(pair[0]) + '：' + escapeHtml(pair[1])).join('　') + '</div>' : '';
          const reasonOf = label => (reasons.find(pair => pair[0] === label) || [])[1] || '';
          const costNote = '<div class="disciple-cost-note"><span class="dc-head">' + escapeHtml(spec.res) + '开销</span>' + chips.join('') + '</div>';
          return '<article class="disciple-card' + (d.battle_selected ? ' is-battle' : '') + (jailed ? ' is-jailed' : '') + '"><div class="disciple-card-main"><div class="disciple-name"><b>' + escapeHtml(d.name) + '</b>' + (d.agent ? '<span class="ev-badge ev-badge-buff">代理掌门</span>' : '') + (d.role ? '<span class="ev-badge">任职</span>' : '') + (d.transmit_skill_id && !d.transmit_legacy_inferred ? '<span class="ev-badge">' + (d.transmit_path === 'xie' ? '受魔功' : '受传道') + '</span>' : '') + (jailed ? '<span class="ev-badge ev-badge-jail" title="刑期内停战停职停修，改造 ' + (d.reform || 0) + '/' + jail.reformNeed + '">禁闭 ' + jailLeft + ' 日</span>' : '') + (d.reformed && !jailed ? '<span class="ev-badge ev-badge-buff" title="曾刑满自新，罪孽尽消">已自新</span>' : '') + (d.battle_selected ? '<span class="ev-badge">出战</span>' : '') + '</div>' +
            '<div style="font-size:11px;color:var(--ink-soft)">' + escapeHtml((stages[d.stage] || {}).name || '入门') + ' · 境界 ' + escapeHtml((realmList[d.realm] || {}).name || '练气') + ' · 怀疑 ' + Math.floor(d.suspicion || 0) +
              ' · <span class="' + (exHeavy ? 'dsp-sin is-heavy' : 'dsp-sin') + '">罪孽 ' + exSin + '</span></div>' +
            renderDisciplePower(d) +
            renderSinBar(d, spec) +
            renderDiscipleRisk(d, spec) +
            '<div style="font-size:10.5px;color:var(--ink-soft)">来处：' + escapeHtml(d.source || '山门来投') + (d.inherited_from ? ' · 代际传入' : '') + '</div>' +
            '<div style="font-size:11px;margin-top:4px">性情：' + traitText(d) + '</div><div style="font-size:11px">术法：' + skillText(d) + '</div>' +
            '<div class="bh-hp" style="margin-top:6px"><div class="bh-fill" style="width:' + pct + '%"></div></div>' +
            '<div style="font-size:10.5px;color:var(--ink-soft)">成熟度 ' + pct + '% · 投喂 ' + (d.fed || 0) + ' 颗 · 自动 ' + autoRate.toFixed(1) + '%/分钟</div>' +
            '<div class="disciple-role-row">' + roleSelect + roleButton + '</div><div class="disciple-role-note">' + roleNote + '</div>' +
            '<div class="disciple-battle-config"><label><input type="checkbox" data-d-battle="' + escapeHtml(d.id) + '" ' + (d.battle_selected && !d.role && !jailed ? 'checked' : '') + (revealedSkills.length && !d.role && !jailed ? '' : ' disabled') + '>出战</label><select data-d-skill="' + escapeHtml(d.id) + '" ' + (revealedSkills.length && !d.role && !jailed ? '' : 'disabled') + '>' + (skillOptions || '<option>尚无术法</option>') + '</select></div>' +
            '<div class="disciple-card-actions">' +
            dspBtn('feed', '投喂', '投喂丹房存丹：' + feedGradeText(spec), { id: d.id, disabled: !!feedBlock, reason: feedBlock }) +
            dspBtn('heart', '问心', '问心：耗 ' + spec.res + ' ' + spec.heart.cost + '、修行进度 ' + spec.heart.progress + '%，照见一处未显露的性情，并消解罪孽 ' + g.LS.disciples.sinSpec().calmByHeart + (jailed ? '；禁闭中问心算一次改造' : ''), { id: d.id, disabled: !!reasonOf('问心'), reason: reasonOf('问心') }) +
            (d.stage >= 2 ? dspBtn('refer', '举荐', referReady ? '请这名亲传弟子举荐一名新人（举荐冷却 ' + spec.referCooldown + ' 日）' : referBlock, { id: d.id, disabled: !referReady, reason: referBlock }) : '') +
             (mayTransmit ? dspBtn('transmit', txLabel, txLabel + '：怀疑 +' + spec.transmit.suspicion + (spec.transmit.xuesha ? '、血煞 +' + spec.transmit.xuesha : '') + '，随机择一门本路功法，不可重复' + (spec.path === 'xie' ? '；魔功诱人，其余同门罪孽 +' + g.LS.disciples.sinSpec().transmitXieAdd : ''), { id: d.id, disabled: !!txBlock, reason: txBlock }) : '') +
             dspBtn('expel', '逐出', '逐出师门：道心 −' + spec.expel.daoxinCost + '，日后有 ' + Math.round(spec.expel.revengeChance * 100) + '% 概率回来寻仇；同门目击，同门罪孽 +' + g.LS.disciples.sinSpec().witnessAdd, { id: d.id, variant: 'warn' }) + '</div>' +
             '<div class="disciple-interaction-actions">' +
             dspBtn('exam', '试艺', '试艺：耗 ' + spec.res + ' ' + spec.exam.cost + '、修行进度 ' + spec.exam.progress + '%', { id: d.id, disabled: !!reasonOf('试艺'), reason: reasonOf('试艺') }) +
             dspBtn('appease', '安抚', '安抚：耗 ' + spec.res + ' ' + spec.appease.cost + '，怀疑 −' + spec.appease.suspicion + (jailed ? '；禁闭中安抚算一次改造' : ''), { id: d.id, disabled: !!reasonOf('安抚'), reason: reasonOf('安抚') }) +
             dspBtn('interrogate', '质问', '质问：耗 ' + spec.res + ' ' + spec.interrogate.cost + '，怀疑 +' + spec.interrogate.suspicion, { id: d.id, disabled: !!reasonOf('质问'), reason: reasonOf('质问') }) +
             dspBtn('jail', '关押', jailTip(jail), { id: d.id, disabled: !!reasonOf('关押'), reason: reasonOf('关押') }) +
             dspBtn('execute', '处死', executeTip(ex, gain, spec), { id: d.id, variant: ex.guilty ? 'gain' : 'risk', disabled: !!reasonOf('处死'), reason: reasonOf('处死') }) + '</div>' +
             costNote + blockNote + renderDiscipleLog(d) + '</div></article>';
        }).join('') + '</div>';
      }
      if (disciples.some(d => d.agent)) html += '<div class="modal-desc" style="margin-top:8px"><b>太上长老纪要</b><br>你已传位垂帘。代理掌门达到' + (s.path === 'xie' ? '化魔' : '化神') + '之境时，将开启继承人选择。</div>';
      card.innerHTML = html;
       const dc = card.querySelector('#d-close');
       if (dc) dc.addEventListener('click', removeModals);
       const guide = card.querySelector('#d-guide');
       if (guide) guide.addEventListener('click', showDiscipleGuide);
       const trial = card.querySelector('#d-trial');
      if (trial) trial.addEventListener('click', showDiscipleTrial);
      card.querySelectorAll('[data-d-battle]').forEach(input => input.addEventListener('change', () => {
        const done = g.LS.disciples.configureBattle(input.dataset.dBattle, input.checked, null);
        if (!done.ok) { input.checked = !input.checked; toast(done.msg); return; }
        render();
      }));
      card.querySelectorAll('[data-d-skill]').forEach(select => select.addEventListener('change', () => {
        const done = g.LS.disciples.configureBattle(select.dataset.dSkill, null, select.value);
        toast(done.ok ? '出战术法已更换。' : done.msg);
      }));
      card.querySelectorAll('[data-d-role]').forEach(select => select.addEventListener('change', () => {
        const done = g.LS.disciples.assignRole(select.dataset.dRole, select.value || null);
        toast(done.msg);
        if (done.ok) { render(); return; }
        // 失败必须回滚下拉框，否则它会停在一个他并没有的岗位上（出战勾选框
        // 早就这么处理了，这条漏着：禁闭/他人占位时静默显示一个假岗位）
        const real = g.LS.disciples.byId(select.dataset.dRole);
        select.value = (real && real.role) || '';
      }));
      card.querySelectorAll('[data-d-role-run]').forEach(btn => btn.addEventListener('click', () => {
        const done = g.LS.disciples.runRole(btn.dataset.dRoleRun);
        toast(done.msg);
        if (done.ok) render();
      }));
      card.querySelectorAll('[data-d-refer]').forEach(btn => btn.addEventListener('click', () => {
        const done = g.LS.disciples.referralCandidate(btn.dataset.dRefer);
        if (!done.ok) { toast(done.msg); return; }
        removeModals(true);
        showDiscipleRecruit(done.candidates, {
          title: '弟 子 举 荐',
          desc: done.referrer + '带来一位相识之人。可收入门下，也可婉拒。',
          maxSelect: 1,
          acceptText: '收为弟子',
          rejectText: '婉拒举荐', replace: true
        });
      }));
      card.querySelectorAll('[data-d-feed]').forEach(df => df.addEventListener('click', () => {
        const id = df.dataset.dFeed;
        const disciple = g.LS.disciples.byId(id);
        const open = card.querySelector('.feed-choices');
        if (open) {
          open.remove();
          card.querySelector('[data-d-feed][aria-expanded="true"]')?.setAttribute('aria-expanded', 'false');
          if (open.dataset.for === id) return;
        }
        if (!disciple || !df.isConnected) return;
        const choices = document.createElement('div');
        choices.className = 'feed-choices';
        choices.dataset.for = id;
        const heading = document.createElement('strong');
        heading.textContent = '选一颗丹药给' + disciple.name + ' · 当前进度 ' + Number((disciple.progress || 0).toFixed(2)) + '%';
        choices.appendChild(heading);
        const kinds = g.LS.BAL.pills?.pills || [];
        const stock = s.pill_stock || {};
        for (const quality of ['劣', '凡', '灵', '珍', '仙']) {
          for (const p of kinds) {
            const key = p.id + '_' + quality;
            if (!(stock[key] > 0)) continue;
            const add = Math.min(100 - (disciple.progress || 0), spec.feed[quality] || 1);
            const target = document.createElement('button');
            target.className = 'icon-btn';
            target.dataset.feedPill = key;
            target.textContent = quality + '品' + p.name + ' ×' + stock[key] + '　' +
              (add < .01 ? '增加不足 0.01%' : '+' + Number(add.toFixed(2)) + '%');
            target.addEventListener('click', () => {
              if (!target.isConnected || target.disabled || g.LS.S !== s) return;
              target.disabled = true;
              const result = g.LS.quest.feedDisciple(p.id, quality, id);
              toast(result.msg);
              if (result.ok) sfx('guqin');
              renderKeepScroll();
              renderResources();
            });
            choices.appendChild(target);
          }
        }
        if (!choices.querySelector('button')) { toast('丹房暂无可投喂的丹药。'); return; }
        const cancel = document.createElement('button');
        cancel.className = 'icon-btn feed-cancel';
        cancel.textContent = '收起';
        cancel.addEventListener('click', () => { choices.remove(); df.setAttribute('aria-expanded', 'false'); df.focus(); });
        choices.appendChild(cancel);
        df.setAttribute('aria-expanded', 'true');
        df.closest('.disciple-card-actions').after(choices);
        choices.scrollIntoView({ block: 'nearest' });
        choices.querySelector('button').focus({ preventScroll: true });
      }));
       card.querySelectorAll('[data-d-heart]').forEach(btn => btn.addEventListener('click', () => {
         const done = g.LS.disciples.askHeart(btn.dataset.dHeart); toast(done.msg); if (done.ok) { g.LS.save.save(); renderKeepScroll(); }
       }));
       card.querySelectorAll('[data-d-transmit]').forEach(btn => btn.addEventListener('click', () => showTransmitConfirm(btn.dataset.dTransmit)));
       card.querySelectorAll('[data-d-log]').forEach(btn => btn.addEventListener('click', () => {
        const id = btn.dataset.dLog;
        discipleLogOpen[id] = !discipleLogOpen[id];
        renderKeepScroll();
      }));
      card.querySelectorAll('[data-d-log-all]').forEach(btn => btn.addEventListener('click', () => {
        discipleLogOpen[btn.dataset.dLogAll + ':all'] = true;
        renderKeepScroll();
      }));
       card.querySelectorAll('[data-d-exam]').forEach(btn => btn.addEventListener('click', () => {
         const done = g.LS.disciples.examDisciple(btn.dataset.dExam); toast(done.msg); if (done.ok) renderKeepScroll();
       }));
       card.querySelectorAll('[data-d-appease]').forEach(btn => btn.addEventListener('click', () => {
         const done = g.LS.disciples.appeaseDisciple(btn.dataset.dAppease); toast(done.msg); if (done.ok) renderKeepScroll();
       }));
       card.querySelectorAll('[data-d-interrogate]').forEach(btn => btn.addEventListener('click', () => {
         const done = g.LS.disciples.interrogateDisciple(btn.dataset.dInterrogate); toast(done.msg); if (done.ok) renderKeepScroll();
       }));
       card.querySelectorAll('[data-d-execute]').forEach(btn => btn.addEventListener('click', () => showExecuteConfirm(btn.dataset.dExecute)));
       card.querySelectorAll('[data-d-expel]').forEach(btn => btn.addEventListener('click', () => showExpelConfirm(btn.dataset.dExpel)));
       card.querySelectorAll('[data-d-jail]').forEach(btn => btn.addEventListener('click', () => showJailConfirm(btn.dataset.dJail)));
    };
    render();
  }

  function showDiscipleGuide() {
    removeModals();
    const { card } = makeModal(() => { removeModals(); showDisciple(); });
    card.classList.add('disciple-guide-card');
    const data = (g.LS.BAL.help || {}).disciple_guide || {};
    const traits = data.traits || {};
    const item = entry => '<div class="disciple-guide-item"><b>' + escapeHtml(entry.name) + '</b><span>' + escapeHtml(entry.desc) + '</span></div>';
    const traitSection = (title, entries, tone) => '<section class="disciple-guide-section"><h3>' + title + '</h3><div class="disciple-guide-grid ' + tone + '">' + ((entries || []).map(item).join('') || '<div class="disciple-guide-empty">暂无说明</div>') + '</div></section>';
    const interactions = (data.interactions || []).map(entry => '<div class="disciple-guide-action"><b>' + escapeHtml(entry.name) + '</b><span>' + escapeHtml(entry.desc) + '</span></div>').join('');
    card.innerHTML = '<div class="modal-title">传 承 · 说 明<button class="dsp-act dsp-act--ghost" id="dg-close" style="float:right">合 上</button></div><div class="modal-desc">性情决定术法倾向与离心风险，互动则决定你如何了解、培养和处置门下弟子。</div>' +
      traitSection('正面性情', traits.positive, 'positive') + traitSection('负面性情', traits.negative, 'negative') +
      '<section class="disciple-guide-section"><h3>互动操作</h3><div class="disciple-guide-actions">' + (interactions || '<div class="disciple-guide-empty">暂无说明</div>') + '</div></section>';
    card.querySelector('#dg-close').addEventListener('click', () => { removeModals(); showDisciple(); });
  }

  function showTransmitConfirm(id) {
    const disciple = g.LS.disciples && g.LS.disciples.byId(id);
    if (!disciple) return;
    const spec = g.LS.disciples.costSpec();
    const label = spec.transmit.label;
    const owned = new Set((disciple.skills || []).map(sk => sk.id));
    const route = spec.path;
    const pool = ((g.LS.BAL.disciples || {}).skills || []).filter(def => route === 'xie' ? def.path === 'xie' : !def.path);
    const left = pool.filter(def => !owned.has(def.id)).length;
    removeModals();
    const { card } = makeModal(null);
    card.classList.add('execution-confirm-card');
    card.innerHTML = '<div class="modal-title">' + escapeHtml(label) + '</div><div class="modal-desc">将为「' + escapeHtml(disciple.name) + '」随机择一门本路功法。授予后不可重复传授，是否继续？</div>' +
      '<div class="execution-confirm-effect">' + (route === 'xie'
        ? '魔道传功会增加怀疑并引来血煞。'
        : '正道传道会增加弟子疑虑，但不会引入魔道功法。') + '<br>代价：怀疑 +' + spec.transmit.suspicion + (spec.transmit.xuesha ? '、血煞 +' + spec.transmit.xuesha : '') + '；候选池 ' + left + ' 门' + (left === 0 ? '（已空）' : '') + '。</div>' +
      '<div class="generation-actions"><button class="dsp-act" id="transmit-cancel">取消</button><button class="dsp-act dsp-act--primary" id="transmit-confirm"' + (left ? '' : ' disabled') + '>确认</button></div>';
    card.querySelector('#transmit-cancel').addEventListener('click', () => { removeModals(); showDisciple(); });
    card.querySelector('#transmit-confirm').addEventListener('click', () => {
      const done = g.LS.disciples.transmitPath(id, g.LS.S.path);
      if (!done.ok) { toast(done.msg); return; }
      toast(done.msg);
      removeModals();
      showDisciple();
    });
  }

  function showExecuteConfirm(id) {
    const disciple = g.LS.disciples && g.LS.disciples.byId(id);
    if (!disciple) return;
    removeModals();
    const { card } = makeModal(null);
    card.classList.add('execution-confirm-card');
    const spec = g.LS.disciples.costSpec();
    // 四格口径全部读 executeSpec()，确认卡与面板脚注、引擎结算同源
    const ex = g.LS.disciples.executeSpec(disciple);
    const SS = g.LS.disciples.sinSpec();
    const verdict = ex.guilty
      ? (ex.path === 'xie'
        ? '<b class="ec-good">此人罪孽深重——食其罪孽，夺得修为 ' + fmtSafe(ex.gain) + '，血煞 +' + ex.xuesha + '。</b>'
        : '<b class="ec-good">此人罪孽深重——斩立决可正人心，道心 +' + (-ex.daoxinCost) + '，同门伏法称快。</b>')
      : (ex.path === 'xie'
        ? '<b class="ec-bad">此人罪孽尚浅——无罪可食，夺得修为仅 ' + fmtSafe(ex.gain) + '。</b>'
        : '<b class="ec-bad">此人罪孽尚浅——斩之无名，道心 −' + ex.daoxinCost + '，同门寒心。</b>');
    const effect =
      '<div class="ec-sin">罪孽 ' + ex.sin + ' / ' + SS.max + '　<span class="' + (ex.guilty ? 'ec-sin-bar is-heavy' : 'ec-sin-bar') + '">' +
      '<i style="width:' + Math.round(100 * ex.sin / SS.max) + '%"></i></span>　' +
      '深重线 ' + SS.highThreshold + '</div>' +
      verdict +
      '<div class="ec-line">同门怀疑 ' + (ex.suspicionOther >= 0 ? '+' : '') + ex.suspicionOther + '</div>';
    card.innerHTML = '<div class="modal-title">处 死 弟 子</div>' +
      '<div class="modal-desc">确定处死「' + escapeHtml(disciple.name) + '」？此举不可撤销，任职与出战状态都会一并清除。</div>' +
      '<div class="execution-confirm-effect' + (ex.guilty ? ' is-gain' : '') + '">' + effect + '</div>' +
      '<div class="generation-actions"><button class="dsp-act" id="execute-cancel">取消</button>' +
      '<button class="dsp-act ' + (ex.guilty ? 'dsp-act--gain' : 'dsp-act--risk') + '" id="execute-confirm">处死</button></div>';
    card.querySelector('#execute-cancel').addEventListener('click', () => { removeModals(); showDisciple(); });
    card.querySelector('#execute-confirm').addEventListener('click', () => {
      const done = g.LS.disciples.executeDisciple(id);
      if (!done.ok) { toast(done.msg); return; }
      toast(done.msg);
      removeModals();
      showDisciple();
    });
  }

  /* 关押确认卡：与处死/逐出/传道同用 execution-confirm-card + dsp-act。
     三档判定（冤狱/据实/重囚）在这里第一次被完整摊开——冤狱那一档必须
     让玩家看见「怀疑 +30」和背刺线的关系，否则点了才发现被反噬就太迟了。 */
  function showJailConfirm(id) {
    const disciple = g.LS.disciples && g.LS.disciples.byId(id);
    if (!disciple) return;
    removeModals();
    const { card } = makeModal(null);
    card.classList.add('execution-confirm-card');
    const j = g.LS.disciples.jailSpec(disciple);
    const spec = g.LS.disciples.costSpec();
    const SIN = g.LS.disciples.sinSpec();
    const B = spec.betray;
    const effect =
      '<div class="ec-sin">罪孽 ' + Math.round(j.sin) + ' / ' + SIN.max +
      '　<span class="' + (j.band === 'heavy' ? 'ec-sin-bar is-heavy' : 'ec-sin-bar') + '"><i style="width:' +
      Math.round(100 * j.sin / SIN.max) + '%"></i></span>　' +
      '冤狱线 ' + j.jailMin + ' · 深重线 ' + j.highThreshold + '</div>' +
      jailVerdict(j) +
      '<div class="ec-line">押后罪孽 −' + j.calmSin + '，刑期 ' + j.days + ' 日。</div>' +
      '<div class="ec-line">刑期内停战、停职、停修：不可出战、任职、投喂、试艺、举荐与传功，也不可施展吸血术。</div>' +
      '<div class="ec-line">刑期内可做的只有改造——每次安抚或问心算一次，攒满 ' + j.reformNeed + ' 次即<b class="ec-good">刑满自新、罪孽清零</b>；攒不够则罪孽 +' + j.regainSin + '，仍须再押。</div>' +
      '<div class="ec-line">开销：' + spec.res + ' ' + j.cost + (j.daoxinCost ? '，道心 −' + j.daoxinCost : '') + (j.xueshaCost ? '，血煞 −' + j.xueshaCost : '') + '。同门不受影响。</div>' +
      (j.band === 'low' ? '<div class="ec-line">此刻怀疑 ' + Math.floor(disciple.suspicion || 0) + '，押后约 ' + Math.min(B.suspicionMax, Math.floor(disciple.suspicion || 0) + j.suspicion) + '；背刺线 ' + B.warn + '，离门线 ' + B.leave + '。</div>' : '');
    card.innerHTML = '<div class="modal-title">关 押 弟 子</div>' +
      '<div class="modal-desc">将「' + escapeHtml(disciple.name) + '」押入后山禁闭 ' + j.days + ' 日。此人罪孽 ' + Math.round(j.sin) + '，' +
      escapeHtml(sinBandText(j.band, SIN)) + '。</div>' +
      '<div class="execution-confirm-effect' + (j.band === 'heavy' ? ' is-gain' : '') + '">' + effect + '</div>' +
      '<div class="generation-actions"><button class="dsp-act" id="jail-cancel">取消</button>' +
      '<button class="dsp-act ' + (j.band === 'low' ? 'dsp-act--warn' : 'dsp-act--primary') + '" id="jail-confirm">关押</button></div>';
    card.querySelector('#jail-cancel').addEventListener('click', () => { removeModals(); showDisciple(); });
    card.querySelector('#jail-confirm').addEventListener('click', () => {
      const done = g.LS.disciples.jailDisciple(id);
      if (!done.ok) { toast(done.msg); return; }
      toast(done.msg);
      removeModals();
      showDisciple();
    });
  }

  /* 逐出此前走 window.confirm，与处死/传道的自定义确认卡不是一套外观。
     现在三者统一到 execution-confirm-card + dsp-act 按钮。 */
  function showExpelConfirm(id) {
    const disciple = g.LS.disciples && g.LS.disciples.byId(id);
    if (!disciple) return;
    removeModals();
    const { card } = makeModal(null);
    card.classList.add('execution-confirm-card');
    const spec = g.LS.disciples.costSpec();
    const SS = g.LS.disciples.sinSpec();
    const effect =
      '<div class="ec-line">逐出后道心 −' + spec.expel.daoxinCost + '。</div>' +
      '<div class="ec-line">' + Math.round(spec.expel.revengeChance * 100) + '% 概率于 ' + spec.expel.revengeDelay + ' 日后回来寻仇。</div>' +
      '<div class="ec-line">同门目击，同门罪孽 +' + SS.witnessAdd + '（逐出与处死不同，这条代价是逐出独有的）。</div>';
    card.innerHTML = '<div class="modal-title">逐 出 师 门</div>' +
      '<div class="modal-desc">确定逐出「' + escapeHtml(disciple.name) + '」？此人日后可能寻仇，同门也会因此背上罪孽。</div>' +
      '<div class="execution-confirm-effect">' + effect + '</div>' +
      '<div class="generation-actions"><button class="dsp-act" id="expel-cancel">取消</button>' +
      '<button class="dsp-act dsp-act--warn" id="expel-confirm">逐出</button></div>';
    card.querySelector('#expel-cancel').addEventListener('click', () => { removeModals(); showDisciple(); });
    card.querySelector('#expel-confirm').addEventListener('click', () => {
      const done = g.LS.disciples.expel(id);
      if (!done.ok) { toast(done.msg); return; }
      toast(done.msg);
      g.LS.save.save();
      removeModals();
      showDisciple();
    });
  }

  function renderDiscipleSkills(disciples) {
    const box = document.getElementById('battle-disciple-skills');
    if (!box) return;
    box.innerHTML = (disciples || []).map(d => {
      const skills = (d.skills || []).map(skill => {
        const disabled = skill.used || d.betrayed || d.blocked;
        const status = skill.used ? '本战已用' : (d.betrayed ? '背刺离阵' : (d.blocked ? '迟疑不出' : '所属：' + d.name));
         return '<button class="hand-card disciple-skill-card' + (disabled ? ' hand-card-off' : '') + '" data-disciple-slot="' + d.slotIdx + '" data-disciple-skill="' + skill.id + '" title="' + escapeHtml(skill.desc || '暂无效果说明') + '" ' + (disabled ? 'disabled' : '') + '><b>' + escapeHtml(skill.name) + '</b><span class="disciple-skill-desc">' + escapeHtml(skill.desc || '暂无效果说明') + '</span><span class="hc-eff">' + escapeHtml(status) + '</span></button>';
      }).join('');
      return skills || '<span class="battle-note">' + escapeHtml(d.name) + '尚无已揭示术法</span>';
    }).join('') || '<span class="battle-note">此战未带弟子</span>';
    box.querySelectorAll('[data-disciple-skill]').forEach(btn => btn.addEventListener('click', () => {
      const result = g.LS.battle.useDiscipleSkill(Number(btn.dataset.discipleSlot), btn.dataset.discipleSkill);
      if (!result.ok) toast(result.msg);
    }));
  }

  function showDiscipleRecruit(candidates, options) {
    options = options || {};
    const existing = refs.modalRoot && refs.modalRoot.querySelector('.modal-card');
    if (existing && !options.replace) {
      if (queuedDiscipleRecruit.length >= 3) queuedDiscipleRecruit.shift();
      queuedDiscipleRecruit.push({ candidates: candidates || [], options: options });
      toast('山门来投已记下，当前弹窗结束后再呈上。');
      return;
    }
    removeModals(!!options.replace);
    const { card } = makeModal(null);
    card.classList.add('disciple-recruit-card');
    const room = Math.max(0, ((g.LS.BAL.disciple || {}).max_slots || 20) - g.LS.disciples.active().length);
    const maxSelect = Math.min(room, options.maxSelect || 3);
    card.innerHTML = '<div class="modal-title">' + escapeHtml(options.title || '山 门 来 投') + '</div><div class="modal-desc">' + escapeHtml(options.desc || '三名来客候在山门。外相可察，心性与所学仍藏在雾中。可收一至三人，也可尽数遣返。') + '</div>' +
      '<div class="senior-row">' + candidates.map((d, i) => '<label class="senior-tier disciple-recruit-option"><input type="checkbox" data-recruit="' + i + '">' +
        '<b>' + escapeHtml(d.name) + '</b><span class="st-desc">灵根：' + escapeHtml((d.root && d.root.key) || '未知') + ' · 性情 ? · 术法 ' + ((d.skills || []).length || '?') + ' 门</span><span class="st-rel">' + escapeHtml(d.hidden_hint || d.source || '') + '</span></label>').join('') + '</div>' +
      '<div class="disciple-modal-actions"><button class="dsp-act dsp-act--primary" id="dr-accept">' + escapeHtml(options.acceptText || '收入门下') + '</button><button class="dsp-act" id="dr-reject">' + escapeHtml(options.rejectText || '尽数遣返') + '</button></div>';
    const finish = selected => { g.LS.disciples.recruit(selected); removeModals(); renderAll(); };
    card.querySelectorAll('[data-recruit]').forEach(input => input.addEventListener('change', () => {
      const checked = card.querySelectorAll('[data-recruit]:checked');
      if (checked.length > maxSelect) { input.checked = false; toast('本次最多录取 ' + maxSelect + ' 人。'); }
    }));
    card.querySelector('#dr-accept').addEventListener('click', () => {
      const selected = Array.from(card.querySelectorAll('[data-recruit]:checked')).map(x => candidates[Number(x.dataset.recruit)]).slice(0, maxSelect);
      if (!selected.length) { toast('至少选择一名弟子，或选择尽数遣返。'); return; }
      finish(selected);
      toast('山门新收弟子 ' + selected.length + ' 人。');
    });
    card.querySelector('#dr-reject').addEventListener('click', () => { finish([]); toast('山门重归寂静。'); });
  }

  function showGenerationChoice() {
    removeModals();
    const s = g.LS.S;
    const all = g.LS.disciples ? g.LS.disciples.active() : [];
    /* 继承人不选狱中弟子：代际传承会把他的怀疑继承给下一代（罪孽与在狱状态
       本就清零），冤狱的 +30 不该由继任者来背。真的只剩狱中候选时宁可提示
       先开释，也不要传出一位开局就压在背刺线上的掌门。 */
    const free = g.LS.disciples && g.LS.disciples.isJailed ? all.filter(d => !g.LS.disciples.isJailed(d)) : all;
    const heirs = free.filter(d => (d.stage || 0) >= 2);
    const candidates = heirs.length ? heirs : free;
    if (!candidates.length) {
      s.generation_chosen = false;
      s.generation_pending = false;
      if (g.LS.save && g.LS.save.save) g.LS.save.save();
      toast(all.length ? '门下亲传俱在禁闭之中，先开释再传位。' : '门下尚无可托付的亲传，先收徒或继续培养弟子。');
      return;
    }
    const { card } = makeModal(null);
    card.classList.add('generation-card');
    const isXie = s.path === 'xie';
    let step = 0;
    let selectedId = candidates[0].id;
    let traitKey = '';
    let skillId = '';
    const endings = [
      { k: 'keep', n: isXie ? '继续执掌魔山' : '继续当掌门', d: isXie ? '血旗未倒，门下仍需主心骨。' : '灵山不可一日无主。', b: '下一代初始灵气 +20%，传承点 +10%' },
      { k: 'elder', n: isXie ? '退居血祖' : '成为太上长老', d: isXie ? '退到魔山深处，继续遥控血阵。' : '垂帘听政，扶一代又一代。', b: '下一代修为速度 +8%，灵根概率 +15%' },
      { k: 'wander', n: isXie ? '踏血海远行' : '云游四海', d: isXie ? '让血煞之路替你寻找下一位传人。' : '天地为庐，处处是山门。', b: '下一代奇遇仙品 +2、传承点 +15%' },
      { k: 'seclude', n: isXie ? '闭关炼煞' : '闭关不出', d: isXie ? '闭关所出，煞气比山门更凶。' : '一闭关，山外已百年。', b: '下一代点击产量 +15%，突破成功率 +3%' }
    ];
    const heirById = id => candidates.find(d => d.id === id) || candidates[0];
    const firstChoices = () => {
      const heir = heirById(selectedId);
      const trait = (heir.traits || []).find(t => t.revealed);
      const skill = (heir.skills || []).find(sk => {
        const def = g.LS.disciples.skillDef(sk.id);
        return sk.revealed && (!def || !def.path);
      });
      traitKey = trait ? trait.key : '';
      skillId = skill ? skill.id : '';
    };
    firstChoices();
    const commit = ending => {
      const source = heirById(selectedId);
      const heirloom = {
        keep: { qi_mult: 1.2, points_mult: 1.1 },
        elder: { xp_mult: 1.08, root_luck: 0.15 },
        wander: { xian_weight: 2, event_freq: 0.9, points_mult: 1.15 },
        seclude: { click_mult: 1.15, bt_add: 0.03 }
      }[ending];
      const result = g.LS.realm.doRebirth(true, { inheritance: { source, trait: traitKey || null, skill: skillId || null, ending, heirloom } });
      if (result === false) return;
      removeModals();
      toast('【代际传承】' + source.name + '接过山门——新一代掌门已继位。', 5200);
      renderAll();
    };
    const render = () => {
      const heir = heirById(selectedId);
      if (step === 0) {
        card.innerHTML = '<div class="modal-title" style="color:var(--cinnabar)">' + (isXie ? '血 脉 传 承' : '代 际 传 承') + '</div>' +
          '<div class="modal-desc">代理掌门已达到传位之境。先选定继承人，再决定传什么、留下什么。</div>' +
          '<div class="generation-step">第 1 / 3 步 · 选择继承人</div><div class="generation-choice-grid">' +
          candidates.map(d => '<button class="generation-choice' + (d.id === selectedId ? ' selected' : '') + '" data-gen-heir="' + escapeHtml(d.id) + '"><b>' + escapeHtml(d.name) + '</b><span>' + escapeHtml((d.traits || []).filter(t => t.revealed).map(t => { const def = g.LS.disciples.traitDef(t.key); return def ? def.name : t.key; }).join('、') || '性情未显') + '</span><small>' + escapeHtml(d.source || '山门来投') + ' · 亲传阶段 ' + (d.stage || 0) + '</small></button>').join('') +
          '</div><div class="generation-actions"><button class="dsp-act dsp-act--primary" id="gen-next">下一步 · 选择传承</button></div>';
        card.querySelectorAll('[data-gen-heir]').forEach(btn => btn.addEventListener('click', () => {
          selectedId = btn.dataset.genHeir;
          firstChoices();
          render();
        }));
        card.querySelector('#gen-next').addEventListener('click', () => { step = 1; render(); });
        return;
      }
      if (step === 1) {
        const traitChoices = [{ key: '', name: '不传词条' }].concat((heir.traits || []).filter(t => t.revealed).map(t => {
          const def = g.LS.disciples.traitDef(t.key);
          return { key: t.key, name: def ? def.name : t.key };
        }));
        const skillChoices = [{ id: '', name: '不传术法' }].concat((heir.skills || []).filter(sk => {
          const def = g.LS.disciples.skillDef(sk.id);
          return sk.revealed && (!def || !def.path);
        }).map(sk => {
          const def = g.LS.disciples.skillDef(sk.id);
          return { id: sk.id, name: def ? def.name : sk.id };
        }));
        card.innerHTML = '<div class="modal-title" style="color:var(--cinnabar)">' + (isXie ? '血 脉 传 承' : '代 际 传 承') + '</div>' +
          '<div class="modal-desc">继承人是 <b>' + escapeHtml(heir.name) + '</b>。可传一项已显露性情与一项已领悟术法；不传的部分由他自己走完。</div>' +
          '<div class="generation-step">第 2 / 3 步 · 传承内容</div><div class="generation-section-title">性情</div><div class="generation-choice-grid compact">' +
          traitChoices.map(t => '<button class="generation-choice' + (traitKey === t.key ? ' selected' : '') + '" data-gen-trait="' + escapeHtml(t.key) + '"><b>' + escapeHtml(t.name) + '</b></button>').join('') +
          '</div><div class="generation-section-title">术法</div><div class="generation-choice-grid compact">' +
          skillChoices.map(sk => '<button class="generation-choice' + (skillId === sk.id ? ' selected' : '') + '" data-gen-skill="' + escapeHtml(sk.id) + '"><b>' + escapeHtml(sk.name) + '</b></button>').join('') +
          '</div><div class="generation-actions"><button class="dsp-act" id="gen-back">上一步</button><button class="dsp-act dsp-act--primary" id="gen-next">下一步 · 选择遗泽</button></div>';
        card.querySelectorAll('[data-gen-trait]').forEach(btn => btn.addEventListener('click', () => { traitKey = btn.dataset.genTrait; render(); }));
        card.querySelectorAll('[data-gen-skill]').forEach(btn => btn.addEventListener('click', () => { skillId = btn.dataset.genSkill; render(); }));
        card.querySelector('#gen-back').addEventListener('click', () => { step = 0; render(); });
        card.querySelector('#gen-next').addEventListener('click', () => { step = 2; render(); });
        return;
      }
      card.innerHTML = '<div class="modal-title" style="color:var(--cinnabar)">' + (isXie ? '血 脉 传 承' : '代 际 传 承') + '</div>' +
        '<div class="modal-desc">继承人 <b>' + escapeHtml(heir.name) + '</b> 将带着你的选择开启下一世。遗泽只伴随后代一世，转生后自动消散。</div>' +
        '<div class="generation-step">第 3 / 3 步 · 选择掌门遗泽</div><div class="senior-row">' +
        endings.map(o => '<button class="senior-tier" data-gen-ending="' + o.k + '"><b>' + escapeHtml(o.n) + '</b><span class="st-desc">' + escapeHtml(o.d) + '</span><span class="st-rel">' + escapeHtml(o.b) + '</span></button>').join('') +
        '</div><div class="generation-actions"><button class="dsp-act" id="gen-back">上一步</button></div>';
      card.querySelectorAll('[data-gen-ending]').forEach(btn => btn.addEventListener('click', () => commit(btn.dataset.genEnding)));
      card.querySelector('#gen-back').addEventListener('click', () => { step = 1; render(); });
    };
    render();
  }

  /* ── 新手引导（首次 5 步，可跳过可重看） ── */
  function showTutorialSteps() {
    const xie = g.LS.S.path === 'xie';
    const steps = [
      { t: xie ? '炼 血' : '吐 纳', d: xie ? '按住「炼血」积累煞气。铸造血池后，炼血也会增加修为。' : '按住「吐纳」聚灵气。攒够第一笔灵气后建造吐纳法，每次吐纳就能增加修为。' },
      { t: xie ? '魔 窟' : '洞 天', d: xie ? '首次入魔先领主线的魔晶和血煞。血泉能持续产出魔晶，血池和血田不能。魔晶不够时可去闯塔，通关后还能扫荡。' : '灵田会产出灵气。把吐纳法和灵田分别升到三级可领主线灵石。筑基后先建坊市，让灵石持续进账。' },
      { t: '突 破', d: xie ? '魔功修为和血煞都足够时才能血祭突破。点突破可查看要求。' : '攒足修为后点「突破」，多出的修为会留下来。高境界可能遇到雷劫，冲关前请留意风险。' },
      { t: '丹房与地图', d: '从「见闻」打开山门地图，进丹房查看丹药和丹毒，或前往擂台。选中缩略图也能展开地图。' },
      { t: '见 闻', d: '奇遇会改变你的经历和因果。需要查招式、灵根或境界时，可以随时翻阅「体系」。换设备前请先在设置中下载存档。' }
    ];
    removeModals();
    let i = 0;
    const { card } = makeModal(null);
    const render = () => {
      const st = steps[i];
      card.innerHTML =
        '<div class="modal-title">新 手 引 导 ' + (i + 1) + '/' + steps.length + '</div>' +
        '<div class="modal-desc"><b style="font-size:18px;letter-spacing:4px">' + st.t + '</b><br>' + st.d + '</div>' +
        '<div style="text-align:center;margin-top:10px;display:flex;gap:8px;justify-content:center">' +
        '<button class="icon-btn" id="tu-skip">跳 过</button>' +
        '<button class="btn-primary" id="tu-next" style="padding:7px 22px">' + (i < steps.length - 1 ? '下一步' : '开始修行') + '</button></div>';
      card.querySelector('#tu-skip').addEventListener('click', finish);
      card.querySelector('#tu-next').addEventListener('click', () => { i += 1; if (i >= steps.length) finish(); else render(); });
    };
    const finish = () => { try { localStorage.setItem(deviceKey('lingshan_tutorial_done'), '1'); } catch (e) {} removeModals(); };
    render();
  }

  /* ── 破境解锁向导（2026-09-19）─────────────────────────────────────────
     破境之后逐屏交代这一层新开了什么：本层概述 → 每个新解锁的建筑 / 功能一屏，
     底部「知道了」点一下进下一屏，最后一屏「明白了」收尾。
     过场（点击才关）看完之后才弹，避免两张大图叠一起。 */
  function showRealmUnlockGuide(realmIdx, owner = g.LS.S) {
    if (owner !== g.LS.S || owner.path === 'xie' || owner.realm.index !== realmIdx) return;
    const bal = g.LS.BAL;
    const realm = bal.realms[realmIdx];
    if (!realm) return;
    if (isModalOpen()) { setTimeout(() => showRealmUnlockGuide(realmIdx, owner), 1200); return; }
    const steps = [];
    const guides = (bal.texts && bal.texts.guide_by_realm) || [];
    steps.push({ t: '破 境 · ' + realm.name, d: guides[realmIdx] || (realm.name + '境已成，山中气象一新。'), icon: null });
    for (const bid of (realm.unlock_buildings || [])) {
      const b = (bal.buildings || []).find(x => x.id === bid);
      if (!b) continue;
      steps.push({ t: '新解锁 · ' + b.name, d: b.desc, icon: bid, eff: specialEffectText(b) });
    }
    const traits = realm.traits || [];
    if (traits.indexOf('unlock_rebirth') !== -1) {
      steps.push({ t: '新解锁 · 转生', d: '兵解转世：修为换传承点，买永久加成，下一世快得多。右栏「转生」可查看与开转。', icon: null });
    }
    if (traits.indexOf('ascension') !== -1) {
      steps.push({ t: '新解锁 · 碑林', d: '本世山志将刻入碑林，隔世的故人与传承都跟着你走。', icon: null });
    }
    if (steps.length <= 1) return;   // 这一层没开新东西就别打扰
    removeModals();
    let i = 0;
    const { card } = makeModal(null);
    const render = () => {
      const st = steps[i];
      const last = i >= steps.length - 1;
      card.innerHTML =
        '<div class="modal-title">' + escapeHtml(st.t) +
          '<span style="font-size:12px;color:var(--ink-soft);margin-left:8px">' + (i + 1) + ' / ' + steps.length + '</span></div>' +
        '<div class="modal-desc">' +
          (st.icon ? '<svg class="b-icon" style="width:30px;height:30px;vertical-align:-6px;margin-right:8px;opacity:.9"><use href="#ic-' + (MO_ICON[st.icon] || st.icon) + '"/></svg>' : '') +
          escapeHtml(st.d) + '</div>' +
        (st.eff && st.eff !== st.d ? '<div class="modal-desc" style="font-size:12px;color:var(--ink-soft)">效果：' + escapeHtml(st.eff) + '</div>' : '') +
        '<div style="text-align:center;margin-top:10px"><button class="btn-primary" id="ug-ok" style="padding:7px 26px">' +
          (last ? '明 白 了' : '知 道 了') + '</button></div>';
      card.querySelector('#ug-ok').addEventListener('click', () => {
        if (last) { removeModals(); return; }
        i += 1;
        render();
      });
    };
    render();
  }

  function showMoUnlockGuide(moIdx, owner = g.LS.S) {
    if (owner !== g.LS.S || owner.path !== 'xie' || g.LS.path.moIndex() !== moIdx) return;
    const bal = g.LS.BAL;
    const target = (bal.mo_realms || [])[moIdx];
    if (!target) return;
    if (isModalOpen()) { setTimeout(() => showMoUnlockGuide(moIdx, owner), 1200); return; }
    const steps = [{ t: '魔 境 · ' + target.name, d: '魔道突破至「' + target.name + '」。' + (target.min_realm_name || ''), icon: null }];
    for (const def of (bal.mo_buildings || [])) {
      if ((def.unlock_mo_realm || 0) !== moIdx) continue;
      steps.push({ t: '新解锁 · ' + def.name, d: def.desc || '魔道根基又深一层。', icon: def.id, eff: specialEffectText(def) });
    }
    if (steps.length <= 1) return;
    removeModals();
    let i = 0;
    const { card } = makeModal(null);
    const render = () => {
      const st = steps[i], last = i >= steps.length - 1;
      card.innerHTML = '<div class="modal-title">' + escapeHtml(st.t) + '<span style="font-size:12px;color:var(--ink-soft);margin-left:8px">' + (i + 1) + ' / ' + steps.length + '</span></div>' +
        '<div class="modal-desc">' + (st.icon ? '<svg class="b-icon" style="width:30px;height:30px;vertical-align:-6px;margin-right:8px;opacity:.9"><use href="#ic-' + (MO_ICON[st.icon] || st.icon) + '"/></svg>' : '') + escapeHtml(st.d) + '</div>' +
        (st.eff && st.eff !== st.d ? '<div class="modal-desc" style="font-size:12px;color:var(--ink-soft)">效果：' + escapeHtml(st.eff) + '</div>' : '') +
        '<div style="text-align:center;margin-top:10px"><button class="btn-primary" id="moug-ok" style="padding:7px 26px">' + (last ? '明 白 了' : '知 道 了') + '</button></div>';
      card.querySelector('#moug-ok').addEventListener('click', () => {
        if (last) { removeModals(); return; }
        i += 1;
        render();
      });
    };
    render();
  }

  /* ── 邪修面板：劫掠/血祭/黑市（心魔≥30 解锁） ── */
  function showMoPanel() {
    if (!g.LS.path || !g.LS.path.isXie()) { toast('尚未堕魔，魔道之门不显。'); return; }
    removeModals();
    const { card } = makeModal(removeModals);
    const render = () => {
       const s = g.LS.S, path = g.LS.path;
       const moIndex = path.moIndex ? path.moIndex() : 0;
       const realm = path.moRealm() || { name: '炼血' };
       const nextNeed = path.moNeed(moIndex + 1);
       const nextStage = (g.LS.BAL.mo_realms || [])[moIndex + 1];
      const xieChapters = (g.LS.BAL.story || {}).xie_chapters || [];
      const chapterIdx = Math.max(0, Math.min(xieChapters.length - 1, (s.xie_chapter || 1) - 1));
      const chapter = xieChapters[chapterIdx];
      const visibleChapter = chapter ? g.LS.quest.visibleChapterTasks([chapter], (unused, idx) => g.LS.quest.xieTaskState(chapterIdx, idx))[0] : null;
      const chapterTasks = visibleChapter ? visibleChapter.tasks.map(item => {
        const task = item.task, idx = item.taskIndex, state = item.state;
        return '<div class="rebirth-item"><div><b>' + escapeHtml(task.desc) + '</b></div>' +
          '<button class="icon-btn" data-xie-claim="' + idx + '" ' + (state === 'claimable' ? '' : 'disabled') + '>' + (state === 'claimable' ? '领 取' : '进行中') + '</button></div>';
      }).join('') : '<div class="modal-desc">本阶段任务均已领取，继续修行以开启下一段血途。</div>';
       const buildings = (g.LS.BAL.mo_buildings || []).map(def => {
         const level = path.buildingLevel(def.id), cost = path.buildingCost(def.id), unlocked = path.buildingUnlocked(def);
         const costText = cost ? Object.keys(cost).map(key => (key === 'xuesha' ? Math.floor(cost[key]) + ' 血煞' : key === 'lingshi' ? fmtSafe(cost[key]) + ' 魔晶' : fmtSafe(cost[key]) + ' ' + key)).join(' + ') : '';
         const lockText = unlocked ? costText : buildingLockText(def, true);
         return '<div class="rebirth-item"><div><b>' + escapeHtml(def.name) + '</b><span class="ev-badge ev-badge-buff">' + level + ' 级</span>' +
           '<div style="font-size:11px;color:var(--ink-soft)">' + escapeHtml((def.effects && def.effects.note) || '以血煞供养的魔道建筑') + '</div></div>' +
           '<button class="icon-btn" data-mo-build="' + def.id + '" ' + (unlocked ? '' : 'disabled') + '>' + lockText + '</button></div>';
       }).join('');
      const cul = g.LS.BAL.cultivation || {};
const magicCards = (((cul.battle_cards || {}).my_cards) || []).filter(item => item.path === 'xie').map(item => {
         const moIdx = path.moIndex ? path.moIndex() : 0;
        const owned = item.default || (s.mo_cards_owned || []).indexOf(item.id) !== -1
          || (!item.price && (item.unlock_mo_realm != null) && moIdx >= item.unlock_mo_realm);
        const lockedMo = moIdx < (item.unlock_mo_realm || 0);
        const affordable = (s.resources.lingshi || 0) >= (item.price || 0) && (s.xuesha || 0) >= (item.xuesha_cost || 0);
        const stateText = lockedMo ? '魔道第 ' + ((item.unlock_mo_realm || 0) + 1) + ' 阶解锁' : '';
        return '<div class="rebirth-item"><div><b>' + escapeHtml(item.name) + '</b><span class="ev-badge ev-badge-buff">' + escapeHtml((g.LS.battle.XIE_KIND_NAME || {})[item.kind] || item.kind) + '</span>' +
          '<div style="font-size:11px;color:var(--ink-soft)">' + escapeHtml(item.desc || '') + '</div></div><div>' +
          (owned ? '<span class="stamp">已参悟</span>' : (stateText ? '<button class="icon-btn" disabled>' + stateText + '</button>' : (item.price ? '<button class="icon-btn" data-mo-card="' + item.id + '" ' + (affordable ? '' : 'disabled') + '>' + fmtSafe(item.price || 0) + ' 魔晶 + ' + (item.xuesha_cost || 0) + ' 血煞</button>' : '<button class="icon-btn" data-mo-card="' + item.id + '" ' + (affordable ? '' : 'disabled') + '>参 悟</button>'))) + '</div></div>';
      }).join('');
      const magicGear = ['weapons', 'techniques'].map(key => ((cul[key] || []).filter(item => item.path === 'xie').map(item => {
        const kind = key === 'weapons' ? 'weapon' : 'technique';
        const owned = (s[key + '_owned'] || []).indexOf(item.id) !== -1;
        const equipped = s.equip[kind] === item.id;
        const buildingReady = path.buildingLevel(item.sold_at) > 0;
        const affordable = (s.resources.lingshi || 0) >= (item.price || 0) && (s.xuesha || 0) >= (item.xuesha_cost || 0);
        const building = path.buildingDef(item.sold_at);
        let action = '<button class="icon-btn" data-mo-gear="' + item.id + '" data-mo-gear-kind="' + kind + '">装备</button>';
        if (equipped) action = '<span class="stamp">装备中</span>';
        else if (!owned && !buildingReady) action = '<button class="icon-btn" disabled>需建' + escapeHtml((building || {}).name || '魔道建筑') + '</button>';
        else if (!owned) action = '<button class="icon-btn" data-mo-gear="' + item.id + '" data-mo-gear-kind="' + kind + '" ' + (affordable ? '' : 'disabled') + '>' + fmtSafe(item.price || 0) + ' 魔晶 + ' + (item.xuesha_cost || 0) + ' 血煞</button>';
        return '<div class="rebirth-item"><div><b>' + escapeHtml(item.name) + '</b><span class="ev-badge ev-badge-chain">' + escapeHtml(item.grade || '') + ' · ' + (kind === 'weapon' ? '魔兵' : '魔典') + '</span>' +
          '<div style="font-size:11px;color:var(--ink-soft)">' + escapeHtml(item.desc || '') + '</div></div><div>' +
          action + '</div></div>';
      }).join(''))).join('');
      card.innerHTML =
        '<div class="modal-title">魔 道 血 途<button class="icon-btn" id="mo-close" style="float:right;font-size:12px;padding:3px 12px">离 开</button></div>' +
        '<div class="modal-desc"><b style="color:var(--cinnabar)">' + escapeHtml(realm.name) + '</b> · 血煞 <b>' + Math.floor(s.xuesha || 0) + '</b>' +
        ' · 心魔压制 ' + Math.round(path.xinmoSuppress() * 100) + '%<br><span style="font-size:11px;color:var(--ink-soft)">' +
        escapeHtml(chapter ? chapter.name + '：' + chapter.intro : '血路已开，旧道仍在身后。') + '</span></div>' +
        '<h3 class="panel-title" style="font-size:14px">魔道主线</h3>' + chapterTasks +
        '<h3 class="panel-title" style="font-size:14px">魔道建筑</h3>' + buildings +
        '<h3 class="panel-title" style="font-size:14px">魔功</h3>' + magicCards +
        '<h3 class="panel-title" style="font-size:14px">魔兵与魔典</h3>' + magicGear +
        '<div class="rebirth-item"><div><b>还俗</b><div style="font-size:11px;color:var(--ink-soft)">心魔须不高于 29；血煞归零、建筑封存、道心 -5。</div></div>' +
        '<button class="icon-btn" id="mo-exit" ' + ((s.xinmo || 0) > 29 ? 'disabled' : '') + '>还 俗</button></div>';
      card.querySelector('#mo-close').addEventListener('click', removeModals);
      card.querySelectorAll('[data-mo-build]').forEach(btn => btn.addEventListener('click', () => { const r = path.buyBuilding(btn.dataset.moBuild); toast(r.msg); render(); renderAll(); }));
      card.querySelectorAll('[data-mo-card]').forEach(btn => btn.addEventListener('click', () => { const r = path.buyMoCard(btn.dataset.moCard); toast(r.msg); if (r.ok) sfx('guqin'); render(); renderAll(); }));
      card.querySelectorAll('[data-mo-gear]').forEach(btn => btn.addEventListener('click', () => { const r = path.buyMoEquipment(btn.dataset.moGear, btn.dataset.moGearKind); toast(r.msg); if (r.ok) sfx('guqin'); render(); renderAll(); }));
      card.querySelectorAll('[data-xie-claim]').forEach(btn => btn.addEventListener('click', () => { const r = g.LS.quest.xieClaim(chapterIdx, Number(btn.dataset.xieClaim)); if (r) toast(r.gainText || r.task.story, 4200); render(); renderAll(); }));
      card.querySelector('#mo-exit').addEventListener('click', () => { const r = path.exitXie(); toast(r.msg, 4200); if (r.ok) removeModals(); renderAll(); });
    };
    render();
  }

  function showXinmo() {
    removeModals();
    const { card } = makeModal(removeModals);
    const render = () => {
      const s = g.LS.S;
      g.LS.economy.xinmoDecay();
      const xm = Math.floor(s.xinmo || 0);
      const th = ((g.LS.BAL.xinmo || {}).thresholds || []);
      const tier = th.filter(t => xm >= t.min).pop();
      const acts = (g.LS.BAL.xinmo || {}).acts || {};
      const rows = Object.keys(acts).map(k => {
        const a = acts[k];
        const cd = (s.xinmo_cd || {})[k];
        const left = cd && cd > Date.now() ? Math.ceil((cd - Date.now()) / 60000) : 0;
        const minRealm = a.min_realm == null ? 0 : a.min_realm;
        const unlockXinmo = a.unlock_xinmo == null ? ((g.LS.BAL.xinmo || {}).unlock || 30) : a.unlock_xinmo;
        const realmLocked = s.realm.index < minRealm;
        const xinmoLocked = xm < unlockXinmo;
        const lockText = realmLocked ? g.LS.BAL.realms[minRealm].name + '解锁' : (xinmoLocked ? '心魔 ' + unlockXinmo + ' 解锁' : '');
        return '<div class="rebirth-item"><div><b>' + escapeHtml(a.name) + '</b>' +
          '<span class="ev-badge" style="color:var(--cinnabar)">心魔 +' + a.xinmo + '</span>' +
          '<div style="font-size:11px;color:var(--ink-soft)">' + escapeHtml(a.desc) + '</div></div>' +
          '<button class="icon-btn" data-xact="' + k + '" ' + (left || realmLocked || xinmoLocked ? 'disabled' : '') + '>' +
          (left ? left + ' 分' : (lockText || '行 事')) + '</button></div>';
      }).join('');
      card.innerHTML =
        '<div class="modal-title">邪 修 之 道<button class="icon-btn" id="xm-close" style="float:right;font-size:12px;padding:3px 12px">离 开</button></div>' +
        '<div class="modal-desc">心魔 <b style="color:var(--cinnabar)">' + xm + '</b>/100' + (tier ? '（' + escapeHtml(tier.name) + '：' + escapeHtml(tier.desc) + '）' : '（心境清明）') +
        '<br><span style="font-size:11px;color:var(--ink-soft)">心魔每两分钟缓消 0.5 点；缠身后清心丹的净心效果减半。干坏事来钱快——雷劫与突破的账，迟早要还。</span></div>' +
        rows;
      card.querySelector('#xm-close').addEventListener('click', removeModals);
      card.querySelectorAll('[data-xact]').forEach(btn => btn.addEventListener('click', () => {
        const r = g.LS.economy.xinmoAct(btn.dataset.xact);
        toast(r.msg, r.ok ? 4200 : 2600);
        if (r.ok) { sfx('guqin'); render(); renderResources(); renderAll(); }
      }));
    };
    render();
  }

  /* ── 试炼塔面板：10 章×5 关 + 帝路（trial.js 结算）；魔道为血煞魔塔，帝路共用 ── */
  function showTrial() {
    removeModals();
    const { card } = makeModal(removeModals);
    const render = () => {
      const T = g.LS.trial;
      const xie = T.isXie();
      const LVd = (xie && g.LS.BAL.levels && g.LS.BAL.levels.xie && g.LS.BAL.levels.xie.chapters) ? g.LS.BAL.levels.xie : (g.LS.BAL.levels || {});
      const s = g.LS.S;
      const coin = xie ? '魔晶' : '灵石';
      let rows = '';
      for (const ch of (LVd.chapters || [])) {
        const unlocked = T.chapterUnlocked(ch);
        const curRealm = !xie && s.realm.index === ch.realm;
        const total = (ch.levels || []).length;
        const unlockText = xie
          ? '魔道境界「' + escapeHtml((((g.LS.BAL.mo_realms || [])[ch.unlock_mo_realm || 0] || {}).name || '?')) + '」解锁'
          : '境界「' + escapeHtml(ch.name.split('·')[1] || '') + '」解锁';
        rows += '<div class="rebirth-item" style="' + (unlocked ? '' : 'opacity:.45') + '"><div><b>' + escapeHtml(ch.name) + '</b>' +
          (curRealm ? '<span class="ev-badge ev-badge-buff">当前境</span>' : '') +
          '<div style="font-size:11px;color:var(--ink-soft)">' + (unlocked ? '已通 ' + ch.levels.filter((l, i) => T.isCleared(ch.realm, i + 1)).length + '/' + total + ' 关 · 首通掉落装备/丹药' : unlockText) + '</div></div>' +
          '<div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end;max-width:230px">' +
          ch.levels.map((l, i) => {
            const idx = i + 1;
            const open = T.levelUnlocked(ch.realm, idx);
            const cleared = T.isCleared(ch.realm, idx);
            if (!open) return '<button class="icon-btn" disabled style="min-height:0;padding:3px 8px;font-size:11px">🔒' + idx + '</button>';
            return '<button class="icon-btn" data-trial="' + ch.realm + ':' + idx + '" style="min-height:0;padding:3px 8px;font-size:11px;' + (cleared ? '' : 'border-color:var(--cinnabar);color:var(--cinnabar)') + '">' + (cleared ? '✓' : (l.kind === 'boss' ? 'BOSS' : idx)) + '</button>';
          }).join(' ') + '</div></div>';
      }
      // 帝路（正魔共用，进度与守关者同一套）
      const impList = (g.LS.BAL.levels || {}).imperial || [];
      const impOpen = T.imperialUnlocked();
      rows += '<div class="rebirth-item" style="' + (impOpen ? '' : 'opacity:.45') + '"><div><b>帝 路 · ' + impList.length + ' 关</b>' +
        '<div style="font-size:11px;color:var(--ink-soft)">飞升后可闯——各得帝纹×1（大帝雷劫 +2%/枚），禁扫荡</div></div>' +
        '<div style="display:flex;gap:4px">' +
        impList.map((im, n) => {
          const idx = n + 1;
          const open = T.imperialUnlocked(idx);
          const cleared = !!((s.trial || {}).cleared || {})['imperial_' + idx];
          if (!open) return '<button class="icon-btn" disabled style="min-height:0;padding:3px 8px;font-size:11px">🔒</button>';
          return '<button class="icon-btn" data-imperial="' + idx + '" style="min-height:0;padding:3px 8px;font-size:11px;' + (cleared ? '' : 'border-color:var(--cinnabar);color:var(--cinnabar)') + '">' + (cleared ? '✓' : '关' + idx) + '</button>';
        }).join(' ') + '</div></div>';
      card.innerHTML =
        '<div class="modal-title">' + (xie ? '血 煞 魔 塔' : '试 炼 塔') + '<button class="icon-btn" id="tt-close" style="float:right;font-size:12px;padding:3px 12px">离 开</button></div>' +
        '<div class="modal-desc">每关首通有' + coin + '与掉落；已通关可扫荡（90 秒产量/次，每关 5 次/小时）。' +
        (xie ? '魔塔十章尽是血煞邪物，帝路在天魔后开放。' : '1~8 境在此熟悉斗法机制，帝路在飞升后等你。') + '</div>' +
        rows;
      card.querySelector('#tt-close').addEventListener('click', removeModals);
      card.querySelectorAll('[data-trial]').forEach(btn => btn.addEventListener('click', () => {
        const [r, i] = btn.dataset.trial.split(':').map(Number);
        removeModals();
        g.LS.trial.fight(r, i);
      }));
      card.querySelectorAll('[data-imperial]').forEach(btn => btn.addEventListener('click', () => {
        removeModals();
        g.LS.trial.fightImperial(Number(btn.dataset.imperial));
      }));
    };
    render();
  }

  /* ── 体系一览：游戏内弹窗嵌入《修炼体系一览.html》（tools/gen_codex_page.js 生成的静态页） ── */
  function showCodexPage() {
    removeModals();
    const { card, mask } = makeModal(removeModals);
    card.classList.add('codexpage-card');
    card.innerHTML =
      '<div class="modal-title">修 炼 体 系 一 览<button class="icon-btn" id="cp-close" style="float:right;font-size:12px;padding:3px 12px">合 上</button></div>' +
      '<iframe class="codexpage-frame" title="修炼体系一览"></iframe>' +
      '<div style="text-align:center;margin-top:6px"><button class="icon-btn" id="cp-newwin">新窗口全屏阅读</button></div>';
    const frame = card.querySelector('.codexpage-frame');
    const offlineHtml = g.LS.offlineOnly && g.LS.offlineData.codexHtml;
    if (offlineHtml) frame.srcdoc = offlineHtml;
    else frame.src = '修炼体系一览.html?v=' + encodeURIComponent(g.LS.BAL.version || '');
    card.querySelector('#cp-close').addEventListener('click', removeModals);
    card.querySelector('#cp-newwin').addEventListener('click', () => {
      const url = offlineHtml
        ? URL.createObjectURL(new Blob([offlineHtml], { type: 'text/html;charset=utf-8' }))
        : '修炼体系一览.html';
      window.open(url, '_blank', 'noopener');
      if (offlineHtml) setTimeout(() => URL.revokeObjectURL(url), 60000);
    });
  }

  /* ── 更新公告中心：独立于游戏存档的设备级已读状态 + 可回看的历史版本 ── */
  function updateEntries(data) {
    if (data && Array.isArray(data.entries)) return data.entries.filter(x => x && (x.id || x.version));
    if (data && data.version) return [Object.assign({ id: data.version }, data)];
    return [];
  }
  function updateReadIds() {
    try {
      const v = JSON.parse(localStorage.getItem(UPDATE_READ_KEY) || '[]');
      return Array.isArray(v) ? v : [];
    } catch (e) { return []; }
  }
  function storeUpdateRead(ids) {
    try { localStorage.setItem(UPDATE_READ_KEY, JSON.stringify(Array.from(new Set(ids)).slice(-100))); } catch (e) {}
  }
  function markUpdatesRead(ids) {
    const read = updateReadIds();
    (ids || []).forEach(id => { if (id && read.indexOf(id) === -1) read.push(id); });
    storeUpdateRead(read);
    g.LS.guidance?.updateNotice();
  }
  function migrateLegacyUpdateRead(version) {
    if (version) markUpdatesRead([version]);
  }
  function unreadUpdateCount(data) {
    const read = updateReadIds();
    return updateEntries(data).filter(e => read.indexOf(e.id || e.version) === -1).length;
  }
  function updateBody(entry) {
    const sections = Array.isArray(entry.sections) ? entry.sections : [];
    if (sections.length) return sections.map(section =>
      '<section class="update-section"><h3>' + escapeHtml(section.title || '本次更新') + '</h3><ul>' +
      (section.items || []).map(item => '<li>' + escapeHtml(item) + '</li>').join('') + '</ul></section>'
    ).join('');
    return '<div class="update-lines">' + (entry.lines || []).map(line => '<div class="un-line">' + escapeHtml(line) + '</div>').join('') + '</div>';
  }
  function showUpdateNotes(data, options) {
    const entries = updateEntries(data);
    if (!entries.length) return;
    // 全服公告独立维护，不随版本号或更新公告自动变化。
    const serverNotice = (data && data.server_notice) || {
      date: '',
      title: '全服公告',
      lines: ['如果大家对游戏优化有什么建议，请在设置页面底部的留言栏积极留言哦！']
    };
    clearTimeout(updateNotesTimer);
    updateNotesTimer = null;
    pendingUpdateNotes = null;
    removeModals();
    const opts = options || {};
    const read = updateReadIds();
    let activePage = opts.page === 'server' ? 'server' : 'updates';
    let activeId = opts.entryId || (entries.find(e => read.indexOf(e.id || e.version) === -1) || entries[0]).id || entries[0].version;
    const viewed = new Set();
    const { card } = makeModal(null);
    card.classList.add('update-center');
    const render = () => {
      const entry = entries.find(e => (e.id || e.version) === activeId) || entries[0];
      activeId = entry.id || entry.version;
      if (activePage === 'updates') viewed.add(activeId);
      const currentRead = updateReadIds();
      const updateLayout = '<div class="update-layout"><nav class="update-versions" aria-label="历史版本">' + entries.map(e => {
        const id = e.id || e.version;
        const unread = currentRead.indexOf(id) === -1;
        return '<button class="update-version' + (id === activeId ? ' is-active' : '') + '" data-update-id="' + escapeHtml(id) + '">' +
          '<span>' + escapeHtml(e.version || id) + '</span><small>' + escapeHtml(e.date || '') + '</small>' + (unread ? '<i>新</i>' : '') + '</button>';
      }).join('') + '</nav>' +
        '<article class="update-article"><div class="update-article-head"><span class="update-date">' + escapeHtml(entry.date || '') + '</span><h2>' + escapeHtml(entry.title || '版本更新') + '</h2>' +
        (entry.summary ? '<p>' + escapeHtml(entry.summary) + '</p>' : '') + '</div><div class="update-notes">' + updateBody(entry) + '</div></article></div>';
      const serverLayout = '<div class="update-layout update-layout-notice"><article class="update-article"><div class="update-article-head"><span class="update-date">' + escapeHtml(serverNotice.date || '') + '</span><h2>' + escapeHtml(serverNotice.title || '全服公告') + '</h2>' +
        (serverNotice.summary ? '<p>' + escapeHtml(serverNotice.summary) + '</p>' : '') + '</div>' +
        '<div class="update-notes">' + updateBody(serverNotice) + '</div></article></div>';
      card.innerHTML =
        '<div class="update-head"><div><div class="update-tabs" role="tablist"><button class="update-tab' + (activePage === 'server' ? ' is-active' : '') + '" data-update-page="server" role="tab">全服公告</button><button class="update-tab' + (activePage === 'updates' ? ' is-active' : '') + '" data-update-page="updates" role="tab">更新公告</button></div><div class="update-current">当前版本 ' + escapeHtml((data && data.current_version) || entry.version || '') + '</div></div>' +
        '<button class="icon-btn update-close" id="un-close" title="关闭" aria-label="关闭">✕</button></div>' +
        (activePage === 'server' ? serverLayout : updateLayout) +
        '<div class="update-actions">' + (activePage === 'updates' ? '<button class="icon-btn" id="un-read-all">全部标为已读</button>' : '<span></span>') + '<button class="btn-primary" id="un-ok">知 道 了</button></div>';
      const close = () => { markUpdatesRead(Array.from(viewed)); removeModals(); };
      card.querySelector('#un-close').addEventListener('click', close);
      card.querySelector('#un-ok').addEventListener('click', close);
      const readAll = card.querySelector('#un-read-all');
      if (readAll) readAll.addEventListener('click', () => {
        markUpdatesRead(entries.map(e => e.id || e.version));
        render();
      });
      card.querySelectorAll('[data-update-page]').forEach(btn => btn.addEventListener('click', () => { activePage = btn.dataset.updatePage; render(); }));
      card.querySelectorAll('[data-update-id]').forEach(btn => btn.addEventListener('click', () => { activeId = btn.dataset.updateId; render(); }));
    };
    render();
  }
  function tryShowScheduledUpdate() {
    if (!pendingUpdateNotes || isModalOpen() || (g.LS.battle && g.LS.battle.active)) return;
    const pending = pendingUpdateNotes;
    pendingUpdateNotes = null;
    showUpdateNotes(pending.data, { entryId: pending.entryId, startup: true });
  }
  function scheduleUpdateNotes(data, delay) {
    const entries = updateEntries(data), read = updateReadIds();
    const latest = entries.find(e => e.important !== false && read.indexOf(e.id || e.version) === -1);
    if (!latest) return;
    pendingUpdateNotes = { data: data, entryId: latest.id || latest.version };
    clearTimeout(updateNotesTimer);
    updateNotesTimer = setTimeout(tryShowScheduledUpdate, Math.max(0, delay || 0));
  }

  function localDayKey() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function tryShowScheduledDeckPrompt() {
    if (!pendingDeckPrompt || isModalOpen() || (g.LS.battle && g.LS.battle.active)) return;
    pendingDeckPrompt = false;
    showDeckEditor();
  }
  function scheduleDeckPrompt(delay) {
    try {
      if (localStorage.getItem(DECK_PROMPT_DAY_KEY) === localDayKey()) return;
    } catch (e) {}
    pendingDeckPrompt = true;
    clearTimeout(deckPromptTimer);
    deckPromptTimer = setTimeout(tryShowScheduledDeckPrompt, Math.max(0, delay || 0));
  }

  /* ── 大师兄档位选择（师弟/同门/师兄，正常修炼都能赢） ── */
  function showSeniorPick() {
    removeModals();
    const { card } = makeModal(removeModals);
    const tiers = g.LS.battle.SENIOR_TIERS;
    const myIdx = effectiveRealmIndexForUi();
    const rows = Object.values(tiers).map(t => {
      const oppIdx = Math.max(0, Math.min(9, myIdx + t.offset));
      const rel = t.offset === 0 ? '与你同境' : (t.offset < 0 ? '低你一境' : '高你一境');
      return '<button class="senior-tier" data-tier="' + t.key + '"><b>' + escapeHtml(t.label) + '</b>' +
        '<span class="st-rel">大师兄 · ' + realmLabel(oppIdx) + '境（' + rel + '）</span>' +
        '<span class="st-desc">' + escapeHtml(t.desc) + '</span></button>';
    }).join('');
    card.innerHTML =
      '<div class="modal-title">挑 战 大 师 兄<button class="icon-btn" id="sp-close" style="float:right;font-size:12px;padding:3px 12px">合 上</button></div>' +
      '<div class="modal-desc">凌云子随你挑档位过招——三档都留了活路，正常修炼都能赢，看你想稳还是想搏。</div>' +
      '<div class="senior-row">' + rows + '</div>';
    card.querySelector('#sp-close').addEventListener('click', removeModals);
    card.querySelectorAll('[data-tier]').forEach(btn => btn.addEventListener('click', () => {
      removeModals();
      g.LS.battle.challengeSenior(btn.dataset.tier);
    }));
  }

  /* ── 坊市：兵器/功法/秘传牌购买与装备（坊市炼器为主获取） ── */
  function showMarket() {
    removeModals();
    const { card } = makeModal(removeModals);
    const s = g.LS.S;
    const isXie = s.path === 'xie';
    const cul = g.LS.BAL.cultivation || {};
    const wx = cul.wuxing || { names: [] };
    const KIND_NAME = { attack: '攻式', element: '五行', defense: '守式', heal: '回式' };
    const render = (tabName) => {
      let rows = '';
      if (tabName === 'relics') {
        const relics = (g.LS.BAL.relics || []);
        const own = s.relics || {};
        for (const r of relics) {
          const broken = !!own[r.id + '_broken'];
          const used = r.id === 'huanhunjia' && !!own.huanhunjia_used;
          const has = !!own[r.id] && !broken;
          let act;
          if (broken) {
            const fee = r.reforge_price || Math.round(r.price / 2);
            act = '<button class="icon-btn" data-reforge="' + r.id + '" data-market-cost="' + fee + '" ' + (s.resources.lingshi >= fee ? '' : 'disabled') + '>重铸 ' + g.LS.util.fmt(fee) + ' 灵石</button>';
          }
          else if (has) act = '<span class="stamp">随 身</span>' + (used ? '<div style="font-size:10px;color:var(--ink-soft)">本世已触发</div>' : '');
          else act = '<button class="icon-btn" data-buyrelic="' + r.id + '" data-market-cost="' + r.price + '" ' + (s.resources.lingshi >= r.price ? '' : 'disabled') + '>' + g.LS.util.fmt(r.price) + ' 灵石</button>';
          rows += '<div class="rebirth-item"><div><b>' + escapeHtml(r.name) + '</b>' +
            '<span class="ev-badge ev-badge-chain">保命</span>' +
            '<div style="font-size:11px;color:var(--ink-soft)">' + escapeHtml(r.desc) + '</div></div>' +
            '<div>' + act + '</div></div>';
        }
        rows += '<div class="modal-desc" style="font-size:11px;color:var(--ink-soft)">名刀碎裂后半价重铸；还魂甲一世触发一次、转生重置。渡劫有死亡率，命只有一条——或花灵石买后备。</div>';
      } else if (tabName === 'cards') {
        const pool = ((cul.battle_cards || {}).my_cards || []).filter(c => c.price && g.LS.market.itemInPath(c, s.path));
        const owned = isXie ? (s.mo_cards_owned || []) : (s.cards_owned || []);
        for (const c of pool) {
          const has = owned.indexOf(c.id) !== -1;
          const canBuy = !has && s.resources.lingshi >= (c.price || 0) && (!isXie || s.xuesha >= (c.xuesha_cost || 0));
          rows += '<div class="rebirth-item"><div><b>' + escapeHtml(c.name) + '</b>' +
            '<span class="ev-badge ev-badge-buff">' + (KIND_NAME[c.kind] || c.kind) + (c.el && c.el !== 'root' ? '·' + escapeHtml(c.el) : '') + '</span>' +
            '<div style="font-size:11px;color:var(--ink-soft)">' + escapeHtml(c.desc) + '（' + c.cost + ' 行动点 · ' + battleCardEffectText(c, { compact: true }) + '）</div></div>' +
            '<div>' + (has ? '<span class="stamp">已 参 悟</span>'
              : '<button class="icon-btn" data-buycard="' + c.id + '" data-market-cost="' + (c.price || 0) + '" ' + (canBuy ? '' : 'disabled') + '>' + g.LS.util.fmt(c.price) + (isXie ? ' 魔晶 + ' + (c.xuesha_cost || 0) + ' 血煞' : ' 灵石') + '</button>') + '</div></div>';
        }
        rows += '<div class="modal-desc" style="font-size:11px;color:var(--ink-soft)">秘传牌参悟后自动进抽牌池：斗法每回合从「已参悟的招 + 基础牌」里按行动点摸牌，不用手动编入。</div>';
      } else {
        const list = (tabName === 'tech' ? (cul.techniques || []) : (cul.weapons || [])).filter(it => g.LS.market.itemInPath(it, s.path));
        const ownedArr = tabName === 'tech' ? (s.techniques_owned || []) : (s.weapons_owned || []);
        const equipped = tabName === 'tech' ? s.equip.technique : s.equip.weapon;
        for (const it of list) {
          const owned = ownedArr.indexOf(it.id) !== -1;
          const equippedNow = equipped === it.id;
          const canBuy = !owned && s.resources.lingshi >= (it.price || 0) && (!isXie || s.xuesha >= (it.xuesha_cost || 0));
          rows += '<div class="rebirth-item"><div><b>' + escapeHtml(it.name) + '</b>' +
            '<span class="ev-badge ev-badge-buff">' + escapeHtml(it.grade) + '·' + fmtEl(it.element) + (Array.isArray(it.element) ? '（兼修）' : '') + '</span>' +
            (it.rare_only ? '<span class="ev-badge ev-badge-chain">珍稀</span>' : '') +
            '<div style="font-size:11px;color:var(--ink-soft)">' + escapeHtml(it.desc) +
            (it.sharp ? '<br>锋锐 ' + it.sharp : '') + '</div></div>' +
            '<div>' + (owned
              ? (equippedNow ? '<span class="stamp">装 备 中</span>' : '<button class="icon-btn" data-equip="' + it.id + '" data-kind="' + tabName + '">装备</button>')
              : '<button class="icon-btn" data-buy="' + it.id + '" data-kind="' + tabName + '" data-market-cost="' + (it.price || 0) + '" ' + (canBuy ? '' : 'disabled') + '>' + g.LS.util.fmt(it.price) + (isXie ? ' 魔晶 + ' + (it.xuesha_cost || 0) + ' 血煞' : ' 灵石') + '</button>') + '</div></div>';
        }
      }
      card.innerHTML =
        '<div class="modal-title">' + (isXie ? '魔 市' : '坊 市') + '<button class="icon-btn" id="mk-close" style="float:right;font-size:12px;padding:3px 12px">离 开</button></div>' +
        '<div class="modal-desc">' + (isXie ? '魔晶 ' : '灵石 ') + '<b data-live-resource="lingshi">' + fmtResourceById('lingshi', s.resources.lingshi) + '</b>　·　' + (isXie ? '魔兵、魔典与血祭秘术在此置办。' : '斗法用的兵器、功法与秘传牌在此置办——五行相克，未必越贵越好。') + '</div>' +
        '<div class="set-row" style="justify-content:center">' +
        '<button class="icon-btn" data-tab="weapon" style="' + (tabName === 'weapon' ? 'border-color:var(--cinnabar);color:var(--cinnabar)' : '') + '">兵 器</button>' +
        '<button class="icon-btn" data-tab="tech" style="' + (tabName === 'tech' ? 'border-color:var(--cinnabar);color:var(--cinnabar)' : '') + '">功 法</button>' +
        '<button class="icon-btn" data-tab="cards" style="' + (tabName === 'cards' ? 'border-color:var(--cinnabar);color:var(--cinnabar)' : '') + '">秘 传</button>' +
        '<button class="icon-btn" data-tab="relics" style="' + (tabName === 'relics' ? 'border-color:var(--cinnabar);color:var(--cinnabar)' : '') + '">法 宝</button></div>' +
        rows;
      card.querySelector('#mk-close').addEventListener('click', removeModals);
      card.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => render(b.dataset.tab)));
      card.querySelectorAll('[data-buyrelic]').forEach(btn => btn.addEventListener('click', () => {
        const r = (g.LS.BAL.relics || []).find(x => x.id === btn.dataset.buyrelic);
        if (!r) return;
        if (s.resources.lingshi < r.price) { toast('灵石不够'); return; }
        s.resources.lingshi -= r.price;
        s.relics = s.relics || {};
        s.relics[r.id] = true;
        if (r.id === 'huanhunjia') s.relics.huanhunjia_used = false;
        sfx('guqin');
        toast('已请得【' + r.name + '】——命硬一分。');
        render('relics');
        g.LS.save.save();
      }));
      card.querySelectorAll('[data-reforge]').forEach(btn => btn.addEventListener('click', () => {
        const r = (g.LS.BAL.relics || []).find(x => x.id === btn.dataset.reforge);
        if (!r) return;
        const fee = r.reforge_price || Math.round(r.price / 2);
        if (s.resources.lingshi < fee) { toast('灵石不够'); return; }
        s.resources.lingshi -= fee;
        s.relics[r.id + '_broken'] = false;
        sfx('guqin');
        toast('【' + r.name + '】重铸如新。');
        render('relics');
        g.LS.save.save();
      }));
      card.querySelectorAll('[data-buycard]').forEach(btn => btn.addEventListener('click', () => {
        if (isXie) { const r = g.LS.path.buyMoCard(btn.dataset.buycard); toast(r.msg); if (r.ok) { render('cards'); renderResources(); } return; }
        const c = (((cul.battle_cards || {}).my_cards) || []).find(x => x.id === btn.dataset.buycard);
        if (!c) return;
        if (s.resources.lingshi < (c.price || 0)) { toast('灵石不够'); return; }
        s.resources.lingshi -= c.price;
        s.cards_owned = s.cards_owned || [];
        s.cards_owned.push(c.id);
        sfx('guqin');
        toast('已参悟秘传「' + c.name + '」');
        render('cards');
        g.LS.save.save();
      }));
      card.querySelectorAll('[data-buy]').forEach(btn => btn.addEventListener('click', () => {
        const list2 = btn.dataset.kind === 'tech' ? (cul.techniques || []) : (cul.weapons || []);
        const it = list2.find(x => x.id === btn.dataset.buy);
        if (!it) return;
        if (isXie) {
          const r = g.LS.path.buyMoEquipment(it.id, btn.dataset.kind === 'tech' ? 'technique' : 'weapon');
          toast(r.msg);
          if (r.ok) { sfx('guqin'); render(btn.dataset.kind); renderResources(); }
          return;
        }
        if (s.resources.lingshi < (it.price || 0)) { toast('灵石不够'); return; }
        s.resources.lingshi -= it.price;
        if (btn.dataset.kind === 'tech') { s.techniques_owned.push(it.id); s.equip.technique = it.id; }
        else { s.weapons_owned.push(it.id); s.equip.weapon = it.id; }
        sfx('guqin');
        toast('已购入「' + it.name + '」并装备');
        render(btn.dataset.kind);
        renderResources();
        g.LS.save.save();
      }));
      card.querySelectorAll('[data-equip]').forEach(btn => btn.addEventListener('click', () => {
        if (btn.dataset.kind === 'tech') s.equip.technique = btn.dataset.equip;
        else s.equip.weapon = btn.dataset.equip;
        sfx('click');
        toast('已装备');
        render(btn.dataset.kind);
        renderResources();
        g.LS.save.save();
      }));
    };
    render('weapon');
  }

  /* ── 招式录：斗法出战卡组编成（四类各限槽数，共 8 槽）＋ 已参悟招式一览 ── */
function showDeckEditor() {
    let suppressToday = false;
    try { suppressToday = localStorage.getItem(DECK_PROMPT_DAY_KEY) === localDayKey(); } catch (e) {}
    const rememberPromptChoice = () => {
      try {
        if (suppressToday) localStorage.setItem(DECK_PROMPT_DAY_KEY, localDayKey());
        else localStorage.removeItem(DECK_PROMPT_DAY_KEY);
      } catch (e) {}
    };
    const closeEditor = () => { rememberPromptChoice(); removeModals(); };
    removeModals();
    const { card } = makeModal(closeEditor);
    card.classList.add('deck-editor-card');
    const s = g.LS.S;
    const initialDeck = Array.isArray(s.deck) ? s.deck.slice() : [];
    const allCards = ((g.LS.BAL.cultivation || {}).battle_cards || {}).my_cards || [];
    const pool = allCards.filter(c => g.LS.battle.cardInPath(c));
    const KINDS = g.LS.battle.KINDS;
    const KIND_NAME = s.path === 'xie' ? g.LS.battle.XIE_KIND_NAME : g.LS.battle.KIND_NAME;
    const owned = () => s.cards_owned || [];
    const render = () => {
      const oldScrollArea = card.querySelector('.deck-scroll-area');
      const savedScrollTop = oldScrollArea ? oldScrollArea.scrollTop : 0;
      let cols = '';
      for (const kind of KINDS) {
        const inDeckIds = (s.deck || []).filter(id => { const c = pool.find(x => x.id === id); return c && c.kind === kind; });
        const inDeck = inDeckIds[0];
        let items = '';
        for (const c of pool.filter(x => x.kind === kind)) {
          const isXie = c.path === 'xie';
          const moIdx = g.LS.path && g.LS.path.moIndex ? g.LS.path.moIndex() : 0;
          const ownedInList = isXie ? (s.mo_cards_owned || []).indexOf(c.id) !== -1 : (s.cards_owned || []).indexOf(c.id) !== -1;
          const autoOwned = isXie ? !!(c.unlock_mo_realm != null && moIdx >= c.unlock_mo_realm && !c.price)
            : !!(c.unlock_realm && s.realm.index >= c.unlock_realm);
          const ownedNow = ownedInList || autoOwned;
          const moLocked = isXie && moIdx < (c.unlock_mo_realm || 0);
          const zdLocked = !isXie && s.realm.index < (c.unlock_realm || 0);
          const has = g.LS.battle.ownsCard(c);
          const activeNow = inDeckIds.indexOf(c.id) !== -1;
          if (!has || moLocked || zdLocked) {
            let hint;
            if (isXie) hint = ownedInList ? ('已参悟 · 待魔道第 ' + ((c.unlock_mo_realm || 0) + 1) + ' 阶') : (moLocked ? '魔道第 ' + ((c.unlock_mo_realm || 0) + 1) + ' 阶解锁' : (c.price ? '魔道面板可参悟' : '尚未参悟'));
            else hint = zdLocked ? '正道境界「' + ((g.LS.BAL.realms[c.unlock_realm] || {}).name || '?') + '」解锁' : (c.price ? '坊市秘传可参悟' : '尚未参悟');
            items += '<div class="deck-card deck-card-locked"><b>' + escapeHtml(c.name) + '</b><span>' + hint + '</span></div>';
          } else {
            items += '<button class="deck-card' + (activeNow ? ' deck-card-on' : ' deck-card-off') + '" data-pick="' + c.id + '" aria-pressed="' + (activeNow ? 'true' : 'false') + '">' +
              '<b>' + escapeHtml(c.name) + '</b><span class="deck-card-meta">' + c.cost + '行动点 ' +
              battleCardEffectText(c, { includeCooldown: true }) +
              (c.el ? ' · ' + fmtEl(c.el) : (c.weapon ? ' · 随武器' : '')) + '</span></button>';
          }
        }
        cols += '<div class="deck-col"><div class="deck-kind">' + (KIND_NAME[kind] || kind) + '</div>' + items + '</div>';
      }
      const ordered = (s.deck || []).map((id, index) => {
        const c = pool.find(x => x.id === id);
        return c ? '<div class="deck-order-item"><span class="deck-order-index">' + (index + 1) + '</span><b>' + escapeHtml(c.name) + '</b><span class="deck-order-kind">' + escapeHtml(KIND_NAME[c.kind] || c.kind) + '</span><button class="icon-btn deck-move deck-remove" data-deck-remove="' + index + '" title="取消这张招式">×</button><button class="icon-btn deck-move" data-move="up" data-order="' + index + '" title="前移"' + (index === 0 ? ' disabled' : '') + '>↑</button><button class="icon-btn deck-move" data-move="down" data-order="' + index + '" title="后移"' + (index === (s.deck || []).length - 1 ? ' disabled' : '') + '>↓</button></div>' : '';
      }).join('') || '<div class="deck-order-empty">尚未编入招式</div>';
      card.innerHTML =
        '<div class="modal-title">招 式 录<button class="icon-btn" id="dk-close" style="float:right;font-size:12px;padding:3px 12px">合 上</button></div>' +
        '<div class="modal-desc"><b>斗法出战的就是你在这里配的卡组</b>（' + (s.path === 'xie' ? '攻式 3 · 劫掠 2 · 守式 2 · 血祭 1' : '攻式 3 · 五行 2 · 守式 2 · 回式 1') + '，共 8 槽）——每回合整套摊在手上，只按<b>行动点</b>决定你能使哪几张，每回合出一张。行动点不足或在冷却的会置灰；魔道耗血按当前气血结算并保留 1 点气血。没配满的槽会从你已参悟的招里自动补位。</div>' +
        (s.path === 'xie' ? '<div class="deck-path-guide"><span><b>攻</b>耗当前气血打出高伤，血祭每层增伤 12%</span><span><b>劫掠</b>攻击并按实际伤害回血，血祭越深回复越多</span><span><b>守</b>凝聚罡气并按挡伤回血，血祭每层护盾 +10%</span><span><b>血祭</b>耗当前气血叠层，本场最高 5 层，同时强化攻守</span></div>' : '') +
        '<div class="deck-scroll-area"><div class="deck-order"><div class="deck-order-title">战斗招式位置</div><div class="deck-order-grid">' + ordered + '</div></div>' +
        '<div class="deck-row">' + cols + '</div></div>' +
        '<div class="deck-actions"><button class="btn-primary" id="dk-save">保 存 标 记</button>' +
'<button class="icon-btn" id="dk-reset">清 空 标 记</button>' +
        '<label class="deck-today-option"><input type="checkbox" id="dk-today"' + (suppressToday ? ' checked' : '') + '><small>勾选后今日不再弹出</small></label></div>';
      const newScrollArea = card.querySelector('.deck-scroll-area');
      if (newScrollArea && savedScrollTop) {
        const restoreScroll = () => { newScrollArea.scrollTop = savedScrollTop; };
        if (window.requestAnimationFrame) requestAnimationFrame(restoreScroll); else setTimeout(restoreScroll, 0);
      }
      card.querySelector('#dk-close').addEventListener('click', closeEditor);
      card.querySelector('#dk-save').addEventListener('click', () => {
        g.LS.save.save();
        toast('卡组已保存——下一场斗法就按这套出牌。');
        closeEditor();
      });
const todayCheck = card.querySelector('#dk-today');
      if (todayCheck) todayCheck.addEventListener('change', () => { suppressToday = todayCheck.checked; rememberPromptChoice(); });
      card.querySelector('#dk-reset').addEventListener('click', () => { s.deck = []; g.LS.save.save(); toast('已清空卡组（下次进斗法按已参悟的招自动补位）'); render(); });
      card.querySelectorAll('[data-move]').forEach(btn => btn.addEventListener('click', () => {
        const i = Number(btn.dataset.order), j = btn.dataset.move === 'up' ? i - 1 : i + 1;
        if (i < 0 || j < 0 || i >= s.deck.length || j >= s.deck.length) return;
        const next = s.deck.slice(), tmp = next[i]; next[i] = next[j]; next[j] = tmp; s.deck = next;
        sfx('click'); g.LS.save.save(); render();
      }));
      card.querySelectorAll('[data-deck-remove]').forEach(btn => btn.addEventListener('click', () => {
        const index = Number(btn.dataset.deckRemove);
        if (index < 0 || index >= (s.deck || []).length) return;
        s.deck = removeDeckCardAt(s.deck, index);
        sfx('click'); g.LS.save.save(); render();
      }));
      card.querySelectorAll('[data-pick]').forEach(btn => btn.addEventListener('click', () => {
        const id = btn.dataset.pick;
        const c = pool.find(x => x.id === id);
        if (!c) return;
        const result = toggleDeckCard(s.deck, c, pool, g.LS.battle.KIND_LIMITS || {});
        if (!result.ok) { toast((KIND_NAME[c.kind] || c.kind) + '槽位已满，请先从上方招式列表移除一张。'); return; }
        s.deck = result.deck;
        sfx('click');
        render();
      }));
    };
    render();
  }

  /* ── 好友面板：名片 / 添加 / 列表挑战 ── */
  function showFriends() {
    removeModals();
    const { card } = makeModal(removeModals);
    const s = g.LS.S;
    const myCard = g.LS.battle.makeCard();
    const cardStr = btoa(unescape(encodeURIComponent(JSON.stringify(myCard))));
    const render = () => {
      const fr = s.friends || [];
      let rows = fr.length ? fr.map((f, i) =>
        '<div class="rebirth-item"><div><b>' + escapeHtml(f.dao || '无名道友') + '</b>' +
        '<div style="font-size:11px;color:var(--ink-soft)">境界 ' + escapeHtml(f.realmName || '?') + ' · 战绩 ' + (f.myWin || 0) + '胜' + (f.myLose || 0) + '负</div></div>' +
        '<button class="btn-primary" data-fight="' + i + '" style="padding:4px 12px">斗 法</button></div>').join('')
        : '<div class="codex-chain">尚无好友——复制你的名片发给道友，或让他们把名片发你。</div>';
      card.innerHTML =
        '<div class="modal-title">道 友 录<button class="icon-btn" id="fr-close" style="float:right;font-size:12px;padding:3px 12px">合上</button></div>' +
        '<div class="modal-desc">我的名片（复制发给道友，对方粘贴即可被你挑战）：</div>' +
        '<textarea class="set-textarea" id="fr-mycard" readonly>' + escapeHtml(cardStr) + '</textarea>' +
        '<div class="set-row"><button class="icon-btn" id="fr-copy">复制名片</button><button class="icon-btn" id="fr-copy-close">复制并合上</button></div>' +
        '<div class="modal-desc">添加好友（粘贴对方名片）：</div>' +
        '<textarea class="set-textarea" id="fr-paste" placeholder="粘贴对方名片码"></textarea>' +
        '<div class="set-row"><button class="btn-primary" id="fr-add" style="padding:6px 16px">添加好友</button></div>' +
        '<div class="set-row" style="justify-content:center;gap:8px"><button class="btn-primary" id="fr-arena" style="padding:6px 16px">擂 台</button></div>' +
        '<div class="set-row" id="fr-join-row" style="display:none"><input class="set-input" id="fr-room-code" placeholder="输入房间码" style="flex:1"></div>' +
        '<h3 class="panel-title">道友录（' + fr.length + '）</h3><div class="modal-desc">论道积分 ' + (s.honor || 0) + ' · 段位 <b>' + (function(){ const ranks=(g.LS.BAL.battle||{}).ranks||[]; let cur=ranks[0]||{name:'凡品'}; for(const r of ranks){ if((s.honor||0)>=r.min) cur=r; } return cur.name; })() + '</b></div>' + rows +
        '<div style="text-align:center;margin-top:10px"><button class="icon-btn" id="fr-close2">合上</button></div>';
      card.querySelector('#fr-close').addEventListener('click', removeModals);
      card.querySelector('#fr-close2').addEventListener('click', removeModals);
      const copyAll = () => {
        const ta = card.querySelector('#fr-mycard');
        ta.select();
        try { document.execCommand('copy'); } catch (e) {}
        try { navigator.clipboard.writeText(ta.value); } catch (e) {}
        toast('名片已复制，发给道友吧');
      };
      card.querySelector('#fr-copy').addEventListener('click', copyAll);
      card.querySelector('#fr-copy-close').addEventListener('click', () => { copyAll(); removeModals(); });
      card.querySelector('#fr-add').addEventListener('click', () => {
        const raw = (card.querySelector('#fr-paste').value || '').trim();
        if (!raw) { toast('请先粘贴名片'); return; }
        try {
          const obj = JSON.parse(decodeURIComponent(escape(atob(raw))));
          if (!obj || ![1, 3].includes(obj.v) || typeof obj.realm !== 'number') throw new Error('格式不对');
          s.friends = s.friends || [];
          if (s.friends.some(f => f.dao === obj.dao)) { toast('这位道友已在录中'); return; }
          s.friends.push({ dao: obj.dao, card: obj, realmName: realmLabel(obj.realm, obj.path), myWin: 0, myLose: 0 });
          g.LS.save.save();
          toast('道友「' + (obj.dao || '无名') + '」已入录，可随时斗法');
          render();
        } catch (e) { toast('名片无法辨识'); }
      });
      card.querySelectorAll('[data-fight]').forEach(btn => {
        btn.addEventListener('click', () => {
          const f = (s.friends || [])[Number(btn.dataset.fight)];
          if (!f) return;
          const r = quickDuel(f, btn);
          if (r && !r.ok && r.msg) toast(r.msg);
        });
      });
      // 擂台：与地图擂台同达（斗法总入口）
      card.querySelector('#fr-arena').addEventListener('click', () => {
        removeModals();
        g.LS.page.go('arena');
      });
    };
    render();
  }

  /* ── B1 仙途指要：分节帮助面板（文案在 help.json help_topics） ── */
  function showHelpPanel() {
    removeModals();
    const { card } = makeModal(removeModals);
    const topics = (g.LS.BAL.help && g.LS.BAL.help.help_topics) || {};
    let html = '<div class="modal-title">仙 途 指 要<button class="icon-btn" id="hp-close" style="float:right;font-size:12px;padding:3px 12px">合上</button></div>';
    for (const key in topics) {
      const t = topics[key];
      html += '<h3 class="panel-title">' + escapeHtml(t.title) + '</h3>' +
        t.lines.map(l => '<div class="codex-chain">' + escapeHtml(l) + '</div>').join('');
    }
    html += '<div style="text-align:center;margin-top:12px"><button class="icon-btn" id="hp-close2">合上</button></div>';
    card.innerHTML = html;
    card.querySelector('#hp-close').addEventListener('click', removeModals);
    card.querySelector('#hp-close2').addEventListener('click', removeModals);
  }

  /* ── 丹房：丹药库存一览 / 服用 / 丹毒 ── */
  function showPillHouse() { g.LS.page.go('dannfang'); }
  function showPillHouseModal() {
    removeModals();
    const { card } = makeModal(removeModals);
    const eco = g.LS.economy;
    const render = () => {
      const s = g.LS.S;
      const isXie = s.path === 'xie';
      const q = eco.pillQualityCfg() || { toxic_penalty: {} };
      const toxic = s.pill_toxic || 0;
      const penalty = Math.min(q.toxic_penalty.cap || 0.30, Math.floor(toxic / 10) * (q.toxic_penalty.per_10_points || 0.05));
      const poisioningSoon = toxic >= (q.toxic_penalty.poisoning_threshold || 60);
      let rows = '';
      for (const p of ((g.LS.BAL.pills && g.LS.BAL.pills.pills) || []).filter(p => !isXie || p.path === 'xie' || !p.path)) {
        // 按品质分行可选（v0.20：吃哪个品质自己点），无库存品质不显示
        const qBtns = ['劣', '凡', '灵', '珍', '仙'].map(q2 => {
          const n = (s.pill_stock || {})[eco.pillStockKey ? eco.pillStockKey(p.id, q2) : p.id + '_' + q2] || 0;
          if (!n) return '';
          return '<button class="icon-btn" data-pill="' + p.id + '" data-q="' + q2 + '" style="padding:2px 8px;font-size:11px;min-height:0">' + q2 + '×' + n + '</button>';
        }).filter(Boolean).join(' ');
        rows += '<div class="rebirth-item"><div><b>' + escapeHtml(p.name) + '</b>' +
          '<div style="font-size:11px;color:var(--ink-soft)">' + escapeHtml(p.desc) + '</div></div>' +
          '<div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end">' + (qBtns || '<span style="font-size:11px;color:var(--ink-soft)">无库存</span>') + '</div></div>';
      }
      card.innerHTML =
        '<div class="modal-title">' + (isXie ? '魔 丹 窟' : '丹 房') + '<button class="icon-btn" id="ph-close" style="float:right;font-size:12px;padding:3px 12px">合上</button></div>' +
        '<div class="modal-desc">丹毒 <b style="color:' + (toxic >= 30 ? 'var(--cinnabar)' : 'inherit') + '">' + Math.floor(toxic) + '</b>' +
        '（当前产量 ' + (penalty > 0 ? '-' + Math.round(penalty * 100) + '%' : '无碍') + '）' +
        (poisioningSoon ? '<span class="log-gain">　⚠ 再服低品丹将丹毒攻心！</span>' : '') +
        '<br><span style="font-size:11px;color:var(--ink-soft)">丹毒随时间缓缓消散；清心丹可大幅化解；兵解转世丹毒尽去。</span></div>' +
        rows +
        '<div style="text-align:center;margin-top:10px"><button class="icon-btn" id="ph-close2">合上</button></div>';
      card.querySelector('#ph-close').addEventListener('click', removeModals);
      card.querySelector('#ph-close2').addEventListener('click', removeModals);
      card.querySelectorAll('[data-pill]').forEach(btn => {
        btn.addEventListener('click', () => {
          const r = eco.consumePill(btn.dataset.pill, btn.dataset.q || '灵');
          if (!r.ok) { toast(r.reason || '目前无法服用此丹。'); return; }
          sfx('click'); toast(r.msg);
          render();
          renderAll();
        });
      });
    };
    render();
  }

  /* ── 图鉴面板：奇遇收集 / 剧情链 / 因果故人（跨转生保留） ── */
  function showCodex() {
    removeModals();
    const { card } = makeModal();
    const s = g.LS.S;
    const bal = g.LS.BAL;
    let evRows = '';
    let got = 0;
    for (const ev of g.LS.EVT) {
      const n = s.collection[ev.id] || 0;
      if (n) got++;
      evRows += '<div class="codex-cell' + (n ? ' seen rarity-' + ev.rarity : '') + '" data-tip="' + (n ? escapeHtml(ev.title) + '（遇过 ' + n + ' 次）' : '尚未遇见') + '">' +
        (n ? escapeHtml(ev.title) : '？') + '</div>';
    }
    let chainRows = '';
    for (const c of (g.LS.CHAINS || [])) {
      const seenN = s.chain_seen[c.id] || 0;
      chainRows += '<div class="codex-chain">' +
        '<b>' + (seenN ? escapeHtml(c.stages[0].title) : '？？') + '</b>　' +
        '<span class="log-choice">剧情链 ' + seenN + '/' + c.stages.length + ' 幕</span></div>';
    }
    let tagRows = '';
    const tagNames = (bal.codex && bal.codex.tag_names) || {};
    for (const k in s.tags) {
      const t = s.tags[k];
      const leg = (s.karma_legacy || {})[k];
      tagRows += '<div class="codex-chain"><b>' + escapeHtml(tagNames[k] || k) + '</b>　' +
        '<span class="' + (t.recycled ? 'log-choice' : 'log-gain') + '">' +
        (t.stance || '') + '·' + (t.recycled ? '已了结' : '未了') + '（' + (t.weight || 1) + '）</span>' +
        (leg && leg.worlds ? '<span class="ev-badge ev-badge-chain">隔世 ' + leg.worlds + '</span>' : '') + '</div>';
    }
    if (!tagRows) tagRows = '<div class="codex-chain">此世尚无因果纠缠</div>';
    // 碑林：历世碑文（跨转生保留）
    let steleRows = '';
    for (const st of (s.steles || []).slice().reverse()) {
      steleRows += '<div class="stele"><div class="stele-title">' + escapeHtml(st.title) + '</div>' +
        '<pre class="stele-body">' + escapeHtml(st.body.join('\n')) + '\n' + escapeHtml(st.footer || '') + '</pre>' +
        '<button class="icon-btn stele-copy" style="font-size:11px;padding:2px 8px;min-height:0">复制</button></div>';
    }
    if (!steleRows) steleRows = '<div class="codex-chain">碑林尚空——飞升或兵解时，此世山志将刻为碑文。</div>';
    // 图鉴三册：丹药 / 兵器 / 功法（数据源 pills.json 与 cultivation.json）
    const pills = (bal.pills && bal.pills.pills) || [];
    const cul = bal.cultivation || {};
    const weapons = cul.weapons || [];
    const techniques = cul.techniques || [];
    let pillRows = '';
    for (const p of pills) {
      const ownedN = Object.keys(s.pill_stock || {}).filter(k => k.indexOf(p.id + '_') === 0)
        .reduce((a, k) => a + s.pill_stock[k], 0);
      pillRows += '<div class="rebirth-item"><div><b>' + escapeHtml(p.name) + '</b>' +
        '<span class="ev-badge ev-badge-buff">' + escapeHtml(p.rarity_default || '灵') + '</span>' +
        '<div style="font-size:11px;color:var(--ink-soft)">' + escapeHtml(p.desc) +
        (ownedN ? '<br><span class="log-choice">持有 ' + ownedN + ' 颗</span>' : '') + '</div></div></div>';
    }
    let weaponRows = '';
    for (const w of weapons) {
      const owned = (s.weapons_owned || []).indexOf(w.id) !== -1;
      weaponRows += '<div class="rebirth-item"><div><b>' + escapeHtml(w.name) + '</b>' +
        '<span class="ev-badge ev-badge-buff">' + escapeHtml(w.grade) + '·' + escapeHtml(w.element) + '</span>' +
        '<div style="font-size:11px;color:var(--ink-soft)">' + escapeHtml(w.desc) + '　锋锐 ' + w.sharp +
        (owned ? '<br><span class="log-choice">已入手' + (s.equip.weapon === w.id ? '（装备中）' : '') + '</span>' : '<br><span style="opacity:.6">坊市 ' + g.LS.util.fmt(w.price) + ' 灵石</span>') + '</div></div></div>';
    }
    let techRows = '';
    for (const t of techniques) {
      const owned = (s.techniques_owned || []).indexOf(t.id) !== -1;
      techRows += '<div class="rebirth-item"><div><b>' + escapeHtml(t.name) + '</b>' +
        '<span class="ev-badge ev-badge-buff">' + escapeHtml(t.grade) + '·' + escapeHtml(t.element) + '</span>' +
        '<div style="font-size:11px;color:var(--ink-soft)">' + escapeHtml(t.desc) +
        (owned ? '<br><span class="log-choice">已参悟' + (s.equip.technique === t.id ? '（主修中）' : '') + '</span>' : '<br><span style="opacity:.6">坊市 ' + g.LS.util.fmt(t.price) + ' 灵石</span>') + '</div></div></div>';
    }
    // 页签切换（六页：奇遇/丹药/兵器/功法/因果/碑林）
    card.innerHTML =
      '<div class="modal-title">见 闻 录</div>' +
      '<div class="modal-desc">奇遇集齐 ' + got + ' / ' + g.LS.EVT.length + '　·　图鉴、因果与碑林跨转生保留</div>' +
      '<div class="set-row" style="justify-content:center;flex-wrap:wrap;gap:4px">' +
      [['ev', '奇遇'], ['pill', '丹药'], ['weapon', '兵器'], ['tech', '功法'], ['tag', '因果'], ['stele', '碑林']].map(p2 =>
        '<button class="icon-btn codex-tab" data-codex-tab="' + p2[0] + '">' + p2[1] + '</button>').join('') + '</div>' +
      '<div id="codex-body"></div>' +
      '<div style="text-align:center;margin-top:12px"><button class="icon-btn" id="codex-close">合上</button></div>';
    const renderTab = (tab2) => {
      const body = card.querySelector('#codex-body');
      if (tab2 === 'ev') body.innerHTML = '<h3 class="panel-title">奇遇图鉴</h3><div class="codex-grid">' + evRows + '</div>' +
        '<h3 class="panel-title">剧情链</h3>' + chainRows;
      else if (tab2 === 'pill') body.innerHTML = '<h3 class="panel-title">丹药图谱</h3>' + pillRows;
      else if (tab2 === 'weapon') body.innerHTML = '<h3 class="panel-title">兵器谱</h3>' + weaponRows;
      else if (tab2 === 'tech') body.innerHTML = '<h3 class="panel-title">功法谱</h3>' + techRows;
      else if (tab2 === 'tag') body.innerHTML = '<h3 class="panel-title">因果故人</h3>' + tagRows;
      else if (tab2 === 'stele') body.innerHTML = '<h3 class="panel-title">碑林（山志）</h3>' + steleRows;
    };
    card.querySelectorAll('.codex-tab').forEach(b => {
      b.addEventListener('click', () => {
        card.querySelectorAll('.codex-tab').forEach(x => { x.style.borderColor = ''; x.style.color = ''; });
        b.style.borderColor = 'var(--cinnabar)';
        b.style.color = 'var(--cinnabar)';
        renderTab(b.dataset.codexTab);
      });
    });
    // 默认开奇遇页
    const firstTab = card.querySelector('.codex-tab');
    if (firstTab) { firstTab.style.borderColor = 'var(--cinnabar)'; firstTab.style.color = 'var(--cinnabar)'; renderTab('ev'); }
    card.querySelector('#codex-close').addEventListener('click', removeModals);
    card.querySelectorAll('.stele-copy').forEach((btn, idx) => {
      btn.addEventListener('click', () => {
        const st = (s.steles || []).slice().reverse()[idx];
        if (st) {
          const text = st.title + '\n' + st.body.join('\n') + '\n' + (st.footer || '');
          try { navigator.clipboard.writeText(text); toast('碑文已复制，可粘贴分享'); } catch (e) { toast('复制失败，请手动选择文本'); }
        }
      });
    });
  }

  /* ── 弦外之音：WebAudio 合成古琴 BGM（D 宫五声，留白即曲） ── */
  const BGM_SCALE = [220.0, 293.66, 329.63, 369.99, 440.0, 493.88, 587.33];
  let bgmTimer = null, bgmNext = 0, bgmCount = 0;
  const bgmSources = new Set();

  function trackBgmSource(source) {
    bgmSources.add(source);
    source.addEventListener('ended', () => bgmSources.delete(source), { once: true });
    return source;
  }

  function stopBgmSources() {
    for (const source of bgmSources) {
      try { source.stop(); } catch (e) {}
    }
    bgmSources.clear();
    bgmNext = 0;
  }

  function bgmPluck(freq, when, vol) {
    const ctx = audioCtx;
    const t = when || ctx.currentTime;
    const g = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 1200;
    g.connect(lp); lp.connect(ctx.destination);
    const o1 = trackBgmSource(ctx.createOscillator()); o1.type = 'triangle'; o1.frequency.value = freq;
    const o2 = trackBgmSource(ctx.createOscillator()); o2.type = 'sine'; o2.frequency.value = freq * 1.003;
    const og = ctx.createGain(); og.gain.value = 0.5;
    o1.connect(og); o2.connect(og); og.connect(g);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol || 0.045, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.01), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / 120);
    const nb = trackBgmSource(ctx.createBufferSource()); nb.buffer = buf;
    const ng = ctx.createGain(); ng.gain.value = 0.03;
    nb.connect(ng); ng.connect(lp);
    o1.start(t); o2.start(t); nb.start(t);
    o1.stop(t + 1.9); o2.stop(t + 1.9);
  }

  function bgmXiao(when) {
    const ctx = audioCtx;
    const t = when;
    const o = trackBgmSource(ctx.createOscillator()); o.type = 'sine'; o.frequency.value = 293.66;
    const g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.026, t + 0.8);
    g.gain.setValueAtTime(0.026, t + 1.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 3.2);
    o.start(t); o.stop(t + 3.3);
  }

  function bgmStep() {
    if (!g.LS.S || !g.LS.S.settings.music || document.hidden) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const now = audioCtx.currentTime;
      if (bgmNext < now) bgmNext = now + 0.6;
      if (bgmNext < now + 2) {
        const f = BGM_SCALE[Math.floor(Math.random() * BGM_SCALE.length)];
        bgmPluck(f, bgmNext);
        if (Math.random() < 0.18) bgmPluck(BGM_SCALE[(BGM_SCALE.indexOf(f) + 3) % BGM_SCALE.length], bgmNext + 0.14, 0.03);
        bgmCount++;
        if (bgmCount % 14 === 0) bgmXiao(bgmNext + 0.3); // 每十几音进一声箫
        bgmNext += 2 + Math.random() * 7; // 音间留白 2~9 秒
      }
    } catch (e) { /* 音频失败静默 */ }
  }

  function setBgm(on) {
    if (on) {
      if (!bgmTimer) bgmTimer = setInterval(bgmStep, 800);
      bgmStep();
    } else {
      clearInterval(bgmTimer);
      bgmTimer = null;
      stopBgmSources();
    }
  }

  let customAudio = null;
  let customAudioUrl = '';

  function openCustomBgmDb() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise(resolve => {
      const request = indexedDB.open(deviceKey('lingshan_bgm'), 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('f')) request.result.createObjectStore('f');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    });
  }

  async function customBgmStore(action, value) {
    const db = await openCustomBgmDb();
    if (!db) return action === 'get' ? null : false;
    return new Promise(resolve => {
      const tx = db.transaction('f', action === 'get' ? 'readonly' : 'readwrite');
      const store = tx.objectStore('f');
      if (action === 'get') {
        const request = store.get('bgm');
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => resolve(null);
      } else {
        if (action === 'put') store.put(value, 'bgm');
        else store.delete('bgm');
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      }
      tx.oncomplete = tx.oncomplete || (() => db.close());
    }).finally(() => { try { db.close(); } catch (e) {} });
  }

  function stopCustomBgm() {
    if (customAudio) customAudio.pause();
    if (customAudioUrl) URL.revokeObjectURL(customAudioUrl);
    customAudioUrl = '';
    if (customAudio) customAudio.removeAttribute('src');
  }

  async function setCustomBgm(on, silent) {
    const settings = g.LS.S && g.LS.S.settings;
    if (!settings) return false;
    if (!on) {
      settings.custom_music = false;
      stopCustomBgm();
      if (settings.music) setBgm(true);
      if (g.LS.save && g.LS.save.save) g.LS.save.save();
      return true;
    }
    const blob = await customBgmStore('get');
    if (!blob) {
      settings.custom_music = false;
      if (g.LS.save && g.LS.save.save) g.LS.save.save();
      if (!silent) toast('尚未导入音乐文件');
      return false;
    }
    setBgm(false);
    settings.music = false;
    settings.custom_music = true;
    stopCustomBgm();
    customAudio = customAudio || new Audio();
    customAudioUrl = URL.createObjectURL(blob);
    customAudio.src = customAudioUrl;
    customAudio.loop = true;
    customAudio.volume = 0.5;
    try { await customAudio.play(); } catch (e) { /* 等待下一次用户手势或页面恢复 */ }
    if (g.LS.save && g.LS.save.save) g.LS.save.save();
    return true;
  }

  // 手机浏览器与桌面壳退出时必须主动停掉 WebAudio；仅靠定时器自然结束会在后台继续发声。
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearInterval(bgmTimer);
      bgmTimer = null;
      stopBgmSources();
      stopSfxSources();
      if (audioCtx && audioCtx.state === 'running') audioCtx.suspend().catch(() => {});
      if (customAudio) customAudio.pause();
      return;
    }
    if (g.LS.S && g.LS.S.settings && g.LS.S.settings.custom_music) setCustomBgm(true, true);
    if (!audioCtx || !g.LS.S || !g.LS.S.settings) return;
    const restart = () => {
      stopBgmSources();
      bgmNext = audioCtx.currentTime + 0.8;
      if (g.LS.S.settings.music) setBgm(true);
    };
    if (audioCtx.state === 'suspended' && (g.LS.S.settings.sound || g.LS.S.settings.music)) {
      audioCtx.resume().then(restart).catch(() => {});
    } else if (audioCtx.state === 'running') {
      restart();
    }
  });
  window.addEventListener('pagehide', () => {
    clearInterval(bgmTimer);
    bgmTimer = null;
    stopBgmSources();
    stopSfxSources();
    if (customAudio) customAudio.pause();
    const closing = audioCtx;
    audioCtx = null;
    if (closing && closing.state !== 'closed') closing.close().catch(() => {});
  });
  window.addEventListener('pageshow', () => {
    if (g.LS.S && g.LS.S.settings && g.LS.S.settings.music) setBgm(true);
    if (g.LS.S && g.LS.S.settings && g.LS.S.settings.custom_music) setCustomBgm(true, true);
  });

  /* ── 留言板（2026-09-21）：递给本地代理落盘；代理没开就存本机，下次进来自动补交 ── */
  const FB_KEY = deviceKey('lingshan_feedback_pending');
  function fbPending() {
    try {
      const rows = JSON.parse(localStorage.getItem(FB_KEY) || '[]');
      return Array.isArray(rows) && rows.every(row => typeof row?.text === 'string') ? rows : null;
    } catch (e) { return null; }
  }
  function fbStore(q) {
    try {
      if (!q.length) localStorage.removeItem(FB_KEY);
      else localStorage.setItem(FB_KEY, JSON.stringify(q));
      return true;
    } catch (e) { return false; }
  }
  async function fbPost(rec) {
    const base = await g.LS.llm.ensureProxy(true);
    if (!base || g.LS.offlineOnly || g.LS.save.isReadOnly()) throw new Error('服务不可用');
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 6000);
    try {
      const r = await fetch(base + '/api/feedback', {
        method: 'POST', redirect: 'error', signal: abort.signal,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rec)
      });
      if (!r.ok || !(await r.json()).ok) throw new Error('递交失败');
    } finally { clearTimeout(timer); }
  }

  // 只移除已经递交的那条，保留等待期间新写入的留言。无法暂存时保留输入框原文。
  async function fbSend(text) {
    const rec = { text, realm: g.LS.S.realm?.index || 0, version: g.LS.BAL.version || '', t: Date.now() };
    try { await fbPost(rec); return 'sent'; }
    catch (e) {
      const q = fbPending();
      return q && q.length < 50 && fbStore(q.concat(rec)) ? 'queued' : 'failed';
    }
  }
  let flushing = null;
  function fbFlush() {
    if (g.LS.offlineOnly || g.LS.save.isReadOnly() || flushing || !fbPending()?.length) return flushing;
    const run = async lock => {
      if (!lock) return;
      const queue = fbPending();
      for (const rec of queue || []) {
        try { await fbPost(rec); } catch (e) { break; }
        const current = fbPending();
        if (!current || JSON.stringify(current[0]) !== JSON.stringify(rec)) break;
        if (!fbStore(current.slice(1))) break;
      }
    };
    flushing = (navigator.locks ? navigator.locks.request(FB_KEY, { ifAvailable: true }, run) : run(true))
      .catch(() => {}).finally(() => { flushing = null; });
    return flushing;
  }

  /* ── 设置面板 ── */
  /** 低性能模式（设置开关）：给 html 挂 .lowfx 交给 CSS 简化背景，并停掉环境 canvas 与天气粒子 */
  function applyLowFx() {
    const on = !!(g.LS.S && g.LS.S.settings && g.LS.S.settings.lowfx);
    document.documentElement.classList.toggle('lowfx', on);
    if (g.LS.ambient && g.LS.ambient.setLowFx) g.LS.ambient.setLowFx(on);
    return on;
  }

  function showSaveStatus(result) {
    if (g.LS.savePanel) g.LS.savePanel.showStatus(result);
  }

  function showSettings(initial) {
    removeModals();
    const { card, mask } = makeModal(removeModals);
    card.classList.add('settings-card');
    const s = g.LS.S;
    const label = (k) => (g.LS.BAL.difficulty && g.LS.BAL.difficulty[k] && g.LS.BAL.difficulty[k].label) || k;
    const bindDiff = () => {
      card.querySelectorAll('[data-setdiff]').forEach(btn => {
        btn.addEventListener('click', () => {
          s.settings.difficulty = btn.dataset.setdiff;
          g.LS.save.save();
          toast('难度已切换：' + label(btn.dataset.setdiff));
          card.querySelectorAll('[data-setdiff]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.setdiff === s.settings.difficulty)));
        });
      });
    };
    const tabs = [['general', '常规'], ['save', '存档'], ['ai', '奇遇'], ['feedback', '留言']];
    card.innerHTML =
      '<div class="settings-head"><div class="modal-title">设 置</div><button class="icon-btn" id="set-close">合上</button></div>' +
      '<div class="settings-nav" role="group" aria-label="设置分类">' +
      tabs.map(([key, title]) => '<button data-settings="' + key + '" aria-controls="prefs-' + key + '">' + title + '</button>').join('') +
      '</div><section id="prefs-general" class="settings-pane" aria-label="常规">' +
      '<div class="set-row"><label>难度</label><span id="set-diff">' +
      ['easy', 'normal', 'hard'].map(k =>
        '<button class="icon-btn" data-setdiff="' + k + '" aria-pressed="' + (s.settings.difficulty === k) + '">' + escapeHtml(label(k)) + '</button>'
      ).join(' ') + '</span></div>' +
      '<div class="set-row"><label for="set-guide">修炼目标</label><input type="checkbox" id="set-guide" ' + (s.settings.show_guide !== false ? 'checked' : '') + '></div>' +
      '<div class="set-row"><label for="set-startup">启动时提醒招式和公告</label><input type="checkbox" id="set-startup" ' + (s.settings.startup_prompts ? 'checked' : '') + '></div>' +
      '<div class="set-row"><button class="icon-btn" id="set-guide-replay">重看入门指引</button></div>' +
      '<div class="set-row"><label for="set-sound">音效</label><input type="checkbox" id="set-sound" ' + (s.settings.sound ? 'checked' : '') + '></div>' +
      '<div class="set-row"><label for="set-lowfx">精简特效</label><input type="checkbox" id="set-lowfx" ' + (s.settings.lowfx ? 'checked' : '') + '></div>' +
      '<p class="settings-note">关闭雾气、云幕和背景模糊，适合省电或画面卡顿时使用。</p>' +
      '<div class="set-row"><label for="set-music">古琴环境曲</label><input type="checkbox" id="set-music" ' + (s.settings.music && !s.settings.custom_music ? 'checked' : '') + '></div>' +
      '<div class="set-row"><label for="set-bgm-file">自定义背景乐</label><input type="file" id="set-bgm-file" accept="audio/*" style="max-width:170px;font-size:11px"></div>' +
      '<div class="set-row"><label for="set-custom-music">播放自定义音乐</label><input type="checkbox" id="set-custom-music" ' + (s.settings.custom_music ? 'checked' : '') + '></div>' +
      '<div class="set-row"><label>清除导入的音乐</label><button class="icon-btn" id="set-bgm-clear">删 除</button></div>' +
      '</section><section id="prefs-save" class="settings-pane" aria-label="存档" hidden>' +
      g.LS.savePanel.markup + '</section><section id="prefs-ai" class="settings-pane" aria-label="动态奇遇" hidden>' +
      '<div class="set-row"><label for="set-llm">AI 动态奇遇</label><input type="checkbox" id="set-llm" ' + (s.settings.llm_enabled ? 'checked' : '') + '></div>' +
      '<p class="settings-note">未连接模型时，游戏使用内置奇遇。启用并配置密钥后，生成奇遇会向模型提供商发送部分游戏数据，可能按用量计费。</p>' +
      '<label for="set-key" class="settings-note">模型密钥仅保存在本机 config.json</label>' +
      '<div class="set-row"><input class="set-input" id="set-key" type="password" autocomplete="off" placeholder="粘贴密钥"><button class="btn-primary" id="set-key-save">保存密钥</button></div>' +
      '<div class="set-row"><button class="icon-btn" id="set-retry-llm">重新连接</button></div>' +
      '</section><section id="prefs-feedback" class="settings-pane" aria-label="留言" hidden>' +
      '<div class="fb-box">' +
        '<div class="fb-title">留 言 板</div>' +
        '<div class="modal-desc" style="font-size:11px;color:var(--ink-soft)">玩着哪里别扭、想要什么新玩法、哪里数值不对——写在这里，我一条条看。</div>' +
        '<textarea class="set-textarea fb-textarea" id="fb-text" maxlength="500" placeholder="（500 字以内）"></textarea>' +
        '<div class="set-row" style="justify-content:flex-end"><button class="btn-primary" id="fb-send" style="padding:6px 22px">递 上 留 言</button></div>' +
        '<div class="fb-slogan">你们的建议都是我们前进的动力！</div>' +
      '</div>' +
      '</section>';

    if (g.LS.offlineOnly || g.LS.save.isReadOnly()) {
      for (const id of ['ai', 'feedback']) {
        const pane = card.querySelector('#prefs-' + id);
        Array.from(pane.children).forEach(el => { el.hidden = true; el.style.display = 'none'; });
        pane.querySelectorAll('input,button,textarea').forEach(el => { el.disabled = true; });
        const note = document.createElement('p');
        note.className = 'settings-note';
        note.textContent = !g.LS.offlineOnly ? '此页处于只读状态。请在可存档的游戏页面使用联网功能。' : id === 'ai'
          ? '离线版使用内置奇遇，无需联网或配置密钥。导出存档后，可在本机服务版继续游玩。'
          : '离线版不会发送留言。要在本机保存留言，请使用本机服务版。';
        pane.appendChild(note);
      }
    } else {
      const explain = card.querySelector('#prefs-feedback .modal-desc');
      explain.textContent = '留言会连同境界、版本和浏览器信息保存在当前游戏服务器。连接中断时暂存于此浏览器，下次打开时重试。请勿填写个人信息。';
    }
    const cancelReset = g.LS.savePanel.mount(card);
    const select = key => {
      cancelReset();
      card.querySelectorAll('[data-settings]').forEach(btn => {
        const active = btn.dataset.settings === key;
        btn.setAttribute('aria-pressed', String(active));
        card.querySelector('#prefs-' + btn.dataset.settings).hidden = !active;
      });
    };
    card.querySelectorAll('[data-settings]').forEach(btn => btn.addEventListener('click', () => select(btn.dataset.settings)));
    select(tabs.some(tab => tab[0] === initial) ? initial : 'general');
    bindDiff(); // 难度三选按钮事件（需在 innerHTML 渲染后绑定）
    card.querySelector('#set-guide-replay').addEventListener('click', showTutorialSteps);
    card.querySelector('#set-guide').addEventListener('change', e => {
      s.settings.show_guide = e.target.checked;
      g.LS.guidance?.render(g.LS.quest.hasClaimable());
      g.LS.save.save();
    });
    card.querySelector('#set-startup').addEventListener('change', e => {
      s.settings.startup_prompts = e.target.checked;
      if (!e.target.checked) {
        pendingDeckPrompt = false;
        pendingUpdateNotes = null;
        clearTimeout(deckPromptTimer);
        clearTimeout(updateNotesTimer);
      }
      g.LS.save.save();
    });
    card.querySelector('#set-sound').addEventListener('change', (e) => { s.settings.sound = e.target.checked; syncAudioState(); g.LS.save.save(); });
    card.querySelector('#set-lowfx').addEventListener('change', (e) => {
      s.settings.lowfx = e.target.checked;
      applyLowFx();
      g.LS.save.save();
      toast(s.settings.lowfx ? '低性能模式已开：背景特效简化。' : '低性能模式已关：背景特效恢复。');
    });
    card.querySelector('#set-music').addEventListener('change', (e) => {
      if (e.target.checked && s.settings.custom_music) { e.target.checked = false; toast('已启用自定义背景乐——如需古琴请先关闭「播放自定义乐」'); return; }
      s.settings.music = e.target.checked;
      setBgm(s.settings.music);
      g.LS.save.save();
    });
    card.querySelector('#set-bgm-file').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      if (!(await customBgmStore('put', file))) { toast('音乐文件导入失败'); return; }
      const enabled = await setCustomBgm(true);
      const box = card.querySelector('#set-custom-music');
      if (box) box.checked = enabled;
      const musicBox = card.querySelector('#set-music');
      if (musicBox) musicBox.checked = false;
      if (enabled) toast('已导入「' + file.name + '」作为背景乐');
    });
    card.querySelector('#set-custom-music').addEventListener('change', async (e) => {
      const enabled = await setCustomBgm(e.target.checked);
      e.target.checked = enabled && e.target.checked;
      const musicBox = card.querySelector('#set-music');
      if (enabled && musicBox) musicBox.checked = false;
    });
    card.querySelector('#set-bgm-clear').addEventListener('click', async () => {
      await customBgmStore('delete');
      await setCustomBgm(false, true);
      const box = card.querySelector('#set-custom-music');
      if (box) box.checked = false;
      toast('已清除自定义背景乐');
    });
    card.querySelector('#set-llm').addEventListener('change', e => {
      const on = e.target.checked;
      const changed = g.LS.save.allowAI(on);
      s.settings.llm_enabled = on && changed;
      if (!changed || !g.LS.save.save().ok) {
        s.settings.llm_enabled = false;
        e.target.checked = false;
        g.LS.save.allowAI(false);
        toast('无法保存联网设置，当前页面仅使用内置奇遇。');
      }
      g.LS.llm.checkHealth();
    });
    card.querySelector('#set-retry-llm').addEventListener('click', () => {
      if (!s.settings.llm_enabled) { toast('请先开启 AI 动态奇遇。'); return; }
      g.LS.llm.retryLLM();
      toast('正在重新连接……');
    });
    card.querySelector('#set-key-save').addEventListener('click', async e => {
      const input = card.querySelector('#set-key');
      const key = input.value.trim();
      if (!key) { toast('密钥不能为空'); return; }
      const btn = e.currentTarget;
      btn.disabled = true;
      const abort = new AbortController();
      let timer;
      try {
        const base = await g.LS.llm.ensureProxy(true);
        if (!base || g.LS.save.isReadOnly() || !g.LS.llm.isLocalProxy(base)) throw new Error('no local proxy');
        timer = setTimeout(() => abort.abort(), 6500);
        const r = await fetch(base + '/api/key', {
          method: 'POST', redirect: 'error', signal: abort.signal, headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ark_api_key: key })
        });
        if (r.ok && (await r.json()).ok) {
          if (input.value.trim() === key) input.value = '';
          toast(s.settings.llm_enabled ? '密钥已保存，正在检查连接。' : '密钥已保存。AI 动态奇遇仍处于关闭状态。');
          g.LS.llm.retryLLM();
        } else toast('未能保存密钥，请检查本机服务和密钥格式。');
      } catch (err) {
        toast('无法确认本机游戏服务。请从本机启动窗口提示的网址打开，检查服务后重试。');
      } finally { clearTimeout(timer); btn.disabled = false; }
    });
    card.querySelector('#fb-send').addEventListener('click', async () => {
      const ta = card.querySelector('#fb-text');
      const txt = ((ta && ta.value) || '').trim();
      if (!txt) { toast('先写点什么吧'); return; }
      const btn = card.querySelector('#fb-send');
      btn.disabled = true;
      const r = await fbSend(txt);
      btn.disabled = false;
      if (r === 'failed') { toast('留言未送达，也无法暂存在本机，请先复制保留。', 4800); return; }
      if (ta.value.trim() === txt) ta.value = '';
      toast(r === 'queued' ? '留言已暂存于此浏览器，服务恢复后将重试。' : '留言已保存到当前游戏服务器。', 3800);
    });
    fbFlush();   // 顺手把上次没递出去的补上
    card.querySelector('#set-close').addEventListener('click', removeModals);
  }

  /* ── 转生面板 ── */
  function showRebirthPanel() {
    removeModals();
    const { card } = makeModal();
    const bal = g.LS.BAL;
    const render = () => {
      const s = g.LS.S;
      const gain = g.LS.realm.rebirthGain();
      let rows = '';
      for (const u of bal.prestige.upgrades) {
        const st = g.LS.economy.upgradeState(u);
        const bought = st === 'bought';
        const lv = g.LS.economy.talentLv(u.id);
        const maxLv = u.max_lv || 1;
        const nextCost = (u.costs && u.costs[lv]) != null ? u.costs[lv] : u.cost;
        const lvTxt = maxLv > 1 ? '<span style="color:var(--gold,#e8c34a)">' + lv + '/' + maxLv + '重</span> ' : '';
        const stateTxt = bought
          ? '<span class="stamp">圆 满</span>'
          : '<span style="font-size:12px;margin-right:6px">' + nextCost + ' 点</span>';
        rows += '<div class="rebirth-item' + (bought ? ' bought' : '') + '">' +
          '<div><b>' + escapeHtml(u.name) + '</b> ' + lvTxt + '<div style="font-size:11px;color:var(--ink-soft)">' + escapeHtml(u.desc) + '</div></div>' +
          '<div>' + stateTxt +
          (bought ? '' : '<button class="icon-btn" data-up="' + u.id + '" ' + (st === 'ok' ? '' : 'disabled') + '>承' + (maxLv > 1 && lv > 0 ? '再承' : '悟') + '</button>') + '</div></div>';
      }
      card.innerHTML =
        '<div class="modal-title">' + bal.texts.rebirth_panel_title + '</div>' +
        '<div class="modal-desc" style="color:var(--ink-soft)">' + bal.texts.rebirth_panel_quote + '</div>' +
        '<div class="modal-desc">此世可获传承点：<b style="color:var(--cinnabar)">' + gain + '</b>　历世转生：' + s.prestige.count + ' 次　现有传承点：' + s.prestige.points + '</div>' +
        rows +
        '<div style="text-align:center;margin-top:14px"><button class="btn-primary" id="btn-do-rebirth" style="font-size:18px;padding:12px 40px">兵解转生</button> ' +
        '<button class="icon-btn" id="btn-close-rebirth">再看看</button></div>';
      card.querySelectorAll('[data-up]').forEach(btn => {
        btn.addEventListener('click', () => {
          if (g.LS.economy.buyUpgrade(btn.dataset.up)) { toast('传承已承'); render(); renderPermList(); }
        });
      });
      card.querySelector('#btn-close-rebirth').addEventListener('click', removeModals);
      card.querySelector('#btn-do-rebirth').addEventListener('click', () => {
        if (!confirm(bal.texts.rebirth_confirm)) return;
        if (g.LS.realm.doRebirth() === false) return;
        removeModals();
      });
    };
    render();
  }

  /* ── 引导 ── */
  function showTutorial(arr) {
    arr.forEach((t, i) => setTimeout(() => toast(t, 4000), i * 4200));
  }

  /* ── toast 与数字补间 ── */
  /* 突破过场期间的提示排队（2026-09-19）：过场是「点击任意处继续」的整屏大动画，
     期间冒出来的提示（境界引导 / 飞升 / 转生 / 概念提示）原本直接叠在画面上。
     改成静默入队，玩家点掉过场后按 1.2 秒间隔依次播，最多留 3 条。
     判定走 DOM 存在性，过场一被移除就自动恢复，不需要额外状态位。 */
  const btToastQueue = [];
  function btOverlayShowing() { return !!document.getElementById('breakthrough-overlay'); }
  function drainBtToastQueue() {
    if (!btToastQueue.length) return;
    const it = btToastQueue.shift();
    toast(it.msg, it.dur);
    if (btToastQueue.length) setTimeout(drainBtToastQueue, 1200);
  }

  /* 同屏提示条上限（2026-09-19，桌面/移动统一）：任何来源刷屏都顶掉最旧的，
     防“主线连领 / 批量买建筑”这类瞬时多提示把屏幕铺满、压住境界名。 */
  const TOAST_MAX = 3;
  function toast(msg, dur) {
    // 突破过场期间：先入队，等过场关掉再依次播
    if (btOverlayShowing()) {
      btToastQueue.push({ msg: msg, dur: dur });
      while (btToastQueue.length > 3) btToastQueue.shift();
      return;
    }
    // 通常把提示放在资源栏下。窄横屏资源栏比可视区还高时，把提示留在屏内。
    if (refs.topbar && refs.toastRoot) {
      refs.toastRoot.style.top = 'min(' + (refs.topbar.offsetHeight + 18) + 'px, 28vh)';
    }
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    refs.toastRoot.appendChild(el);
    while (refs.toastRoot.childElementCount > TOAST_MAX) {
      refs.toastRoot.removeChild(refs.toastRoot.firstElementChild);
    }
    setTimeout(() => el.remove(), dur || 2600);
  }

  function tweenNumber(el, from, to) {
    const t0 = performance.now();
    const dur = 500;
    function step(t) {
      const p = Math.min(1, (t - t0) / dur);
      const v = from + (to - from) * p;
      el.textContent = '+' + fmtSafe(v);
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  /* ── Canvas 远山（只画一次，resize 防抖重画） ── */
  function mulberry32(seed) {
    return function () {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function drawBg() {
    const cv = refs.bg;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    const w = cv.width = window.innerWidth;
    const h = cv.height = window.innerHeight;
    const seed = (g.LS.BAL.bg && g.LS.BAL.bg.seed) || 42;
    const alphas = (g.LS.BAL.bg && g.LS.BAL.bg.layer_alphas) || [0.10, 0.18, 0.30];
    const rnd = mulberry32(seed);
    ctx.clearRect(0, 0, w, h);
    for (let layer = 0; layer < 3; layer++) {
      ctx.beginPath();
      ctx.moveTo(0, h);
      const baseY = h * (0.55 + layer * 0.14);
      let x = 0;
      ctx.lineTo(0, baseY);
      while (x < w) {
        const span = w * (0.12 + rnd() * 0.15);
        const peak = baseY - h * (0.08 + rnd() * (0.16 - layer * 0.04));
        ctx.quadraticCurveTo(x + span / 2, peak, x + span, baseY + (rnd() - 0.5) * h * 0.05);
        x += span;
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      const mountain = g.LS.S && g.LS.S.path === 'xie' ? '119, 28, 31' : '61, 90, 108';
      ctx.fillStyle = 'rgba(' + mountain + ', ' + alphas[layer] + ')';
      ctx.fill();
    }
  }

  // 路线切换和首次进入时更新固定文案，避免每一帧替换标题和按钮文本。
  function syncPathCopy(isXie) {
    const xueshaRow = document.querySelector('.res-row[data-res="xuesha"]');
    if (xueshaRow) xueshaRow.classList.toggle('hidden', !isXie);
    const lingqiRow = document.querySelector('.res-row[data-res="lingqi"]');
    if (lingqiRow) {
      lingqiRow.querySelector('.res-name').textContent = isXie ? '煞气' : '灵气';
      lingqiRow.dataset.tip = isXie ? '煞气：天地浊煞汇入经脉，供魔功与魔道建筑运转。' : '灵气：一口吐纳，精气入体。起楼置馆、买丹换剑，都从这口上出。';
    }
    const stoneRow = document.querySelector('.res-row[data-res="lingshi"]');
    if (stoneRow) {
      stoneRow.querySelector('.res-name').textContent = isXie ? '魔晶' : '灵石';
      stoneRow.dataset.tip = isXie ? '魔晶：魔门通行的血色晶钱，用于坊市、魔器与魔功。' : '灵石：山外通行的灵钱。坊市、法器、试炼塔，处处要它。';
    }
    if (refs.buildingPanelTitle) refs.buildingPanelTitle.textContent = isXie ? '血狱根基' : '洞天福地';
    if (refs.btnBuyAll) refs.btnBuyAll.textContent = isXie ? '一键铸成' : '一键升级';
    if (refs.btnBuyAllSet) {
      const settingText = isXie ? '一键铸成设置' : '一键升级设置';
      refs.btnBuyAllSet.title = settingText;
      refs.btnBuyAllSet.setAttribute('aria-label', settingText);
    }
    const buildingTab = document.querySelector('#mob-tabs [data-tab="left"]');
    if (buildingTab) buildingTab.textContent = isXie ? '魔 窟' : '洞 天';
    const breathLabel = refs.btnBreath && refs.btnBreath.querySelector('.breath-label');
    if (breathLabel) breathLabel.textContent = isXie ? '炼 血' : '吐 纳';
    const autoLabel = document.querySelector('.auto-toggle .at-label');
    const autoText = isXie ? '自动炼血' : '自动吐纳';
    if (autoLabel) {
      autoLabel.textContent = autoText;
      const autoToggle = autoLabel.closest('.auto-toggle');
      if (autoToggle) {
        autoToggle.title = autoText;
        autoToggle.setAttribute('aria-label', autoText);
      }
    }
    if (refs.btnBreak) refs.btnBreak.textContent = isXie ? '血 祭 突 破' : '突 破';
    const title = document.querySelector('title');
    if (title) title.textContent = (isXie ? '魔山掌门' : '灵山掌门') + ' · 灯河夜渡';
    const seal = document.querySelector('.seal');
    if (seal) seal.innerHTML = isXie ? '魔山<br>掌门' : '灵山<br>掌门';
    const emblem = document.querySelector('#sect-emblem span');
    if (emblem) emblem.textContent = isXie ? '魔山' : '灵山';
    const market = $id('btn-market');
    if (market) market.textContent = isXie ? '黑 市' : '坊 市';
    const alt = $id('btn-xinmo');
    if (alt) alt.textContent = isXie ? '魔 道' : '邪 修';
    refs.btnBreath.setAttribute('aria-label', isXie ? '炼血，按住可连续修炼' : '吐纳，按住可连续修炼');
  }

  /* ── 总渲染 ── */
  function renderAll() {
    if (!g.LS.S || !g.LS.BAL) return;
    syncBreath?.();
    const reward = !!g.LS.quest?.hasClaimable();
    const qd = document.getElementById('quest-dot');
    if (qd) qd.style.display = reward ? '' : 'none';
    const isXie = g.LS.S.path === 'xie';
    document.documentElement.classList.toggle('xie', isXie);
    document.body.classList.toggle('path-xie', isXie);
    if (uiState.lastXie !== isXie) {
      uiState.lastXie = isXie;
      syncPathCopy(isXie);
      drawBg();
      try { if (refreshMiniMap) refreshMiniMap(); } catch (e) {}
    }
    renderResources();
    renderBuildings();
    renderCenter();
    renderPermList();
    g.LS.guidance?.render(reward);
  }

  window.addEventListener('resize', (() => {
    let t = null;
    return () => { clearTimeout(t); t = setTimeout(drawBg, 200); };
  })());

  g.LS.ui = {
    initRefs, renderAll, renderResources, renderBuildings, renderCenter,
    renderChronicle, renderPermList, pushLog, markNewBuildings, isModalOpen, hintOnce,
    showEventModal, showEventPicker, closeEventModal, showOfflinePopup, showBreakthroughOverlay, showFailOverlay,
    showRealmUnlockGuide, showMoUnlockGuide,
    showSettings, showSaveStatus, showRebirthPanel, showTutorial, showPillHouse, showHelpPanel, showMarket, showFriends, showDeckEditor, scheduleDeckPrompt, showSeniorPick, showCodexPage, showUpdateNotes, scheduleUpdateNotes, migrateLegacyUpdateRead, unreadUpdateCount, playEmperorTribulation, showTrial, showXinmo, showAmbushModal, showQuest, showDisciple, showDiscipleRecruit, showGenerationChoice, showTutorialSteps,
    showBattleArena, showBattleGuide, updateBattleHP, updateBattleShields, updateBattleQi, renderBattleHands, showBattleIntent,
    showBattleScreen, battleLog, battleAppend, showBattleResult, lockBattleControls, renderDiscipleSkills, updateBattleRound, removeModals,
    toast, tweenNumber, setBgm, applyLowFx, fbFlush, toggleDeckCard, removeDeckCardAt, buyAllAffordable,
    setLLMStatus, setForewarn, updateBuffBar, drawBg, sfx, playTribulation,
  };
})(typeof window !== 'undefined' ? window : globalThis);
