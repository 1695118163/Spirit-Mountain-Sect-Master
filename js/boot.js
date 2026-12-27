/**
 * boot.js —— 启动器：数据加载链 → 迁移 → 离线结算 → 开循环（必须是最后一个加载的脚本）。
 * 数据加载链：① 相对路径（http 托管）→ ② 代理接口（file://）→ ③ 失败遮罩报错。
 */
(function (g) { 'use strict';
  g.LS = g.LS || {};

  function fatalOverlay(msg) {
    const el = document.getElementById('fatal-overlay');
    if (!el) { document.body.innerHTML = '<div style="padding:40px;font-size:20px">' + msg + '</div>'; return; }
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  async function readJson(url, fresh) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 6500);
    try {
      const r = await fetch(url, { signal: abort.signal, redirect: 'error', cache: fresh ? 'no-store' : 'default' });
      return r.ok ? await r.json() : null;
    } catch (e) { return null; }
    finally { clearTimeout(timer); }
  }

  function hasGameData(data) {
    return Array.isArray(data?.balance?.buildings) && data.balance.buildings.length > 0 &&
      Array.isArray(data.events) && data.events.length > 0;
  }

  // 内置版不依赖网络。托管版并行读取各数据文件，可选的扩展单独降级。
  async function loadData() {
    if (g.LS.offlineOnly) {
      if (hasGameData(g.LS.offlineData)) return g.LS.offlineData;
      fatalOverlay('离线文件中的游戏数据不完整，请从稳定存档中重新打开游戏。');
      return null;
    }
    const extensions = ['pills', 'help', 'cultivation', 'levels', 'story', 'offline_events', 'disciples'];
    if (location.protocol !== 'file:') {
      const files = ['balance', 'events', 'chains', 'changelog', 'version', ...extensions];
      const data = Object.fromEntries(await Promise.all(files.map(async name =>
        [name, await readJson('./data/' + name + '.json', name === 'version' || name === 'changelog')]
      )));
      if (hasGameData(data)) {
        for (const k of extensions) if (data[k]) data.balance[k] = data[k];
        return { balance: data.balance, events: data.events, chains: data.chains?.chains || [],
          changelog: data.changelog, version: data.version?.version || '' };
      }
    }
    // 夜渡版不探测本机模型或服务端口。源码只读取同站点资源，成品完全内嵌。
    const base = g.LS.ferryRules ? '' : await g.LS.llm.ensureProxy();
    if (base) {
      const data = await readJson(base + '/api/balance', true);
      if (data?.ok && hasGameData(data)) {
        for (const k of extensions) if (data[k]) data.balance[k] = data[k];
        return { ...data, version: data.game_version || '' };
      }
    }
    fatalOverlay('未能读取游戏数据。请使用本机启动脚本并打开提示的网址，或双击打包好的离线版 HTML。若使用服务器，请检查 data 目录后刷新。');
    return null;
  }

  // 同一来源只有一个页面写档。使用 ifAvailable，第二个标签页立即可读、可导出。
  // 不支持 Web Locks 时 save.js 仍会在写入前核对上一次读档原文。
  async function reserveWriter() {
    try {
      if (!navigator.locks) return true;
      return await new Promise(resolve => {
        navigator.locks.request(g.LS.save.KEY, { ifAvailable: true }, lock => {
          resolve(!!lock);
          if (!lock) return;
          return new Promise(release => {
            window.addEventListener('pagehide', ev => {
              // 准备进入往返缓存的页面也会释放锁。恢复时先检查是否已有别的写入者。
              if (ev.persisted) {
                window.addEventListener('pageshow', async () => {
                  if (!await reserveWriter()) g.LS.save.lockWrites('other_tab');
                }, { once: true });
              }
              release();
            }, { once: true });
          });
        }).catch(() => resolve(true));
      });
    } catch (e) { return true; }
  }

  async function init() {
    const data = await loadData();
    if (!data) return;
    if (g.LS.ferryRules) {
      g.LS.offlineData = data;
      g.LS.offlineOnly = true;
    }
    g.LS.BAL = data.balance;
    g.LS.EVT = data.events;
    g.LS.CHAINS = data.chains || [];
    g.LS.CHANGELOG = data.changelog || {
      current_version: data.version || data.balance.version || '',
      entries: data.balance.update_notes ? [Object.assign({ id: data.balance.update_notes.version }, data.balance.update_notes)] : []
    };
    if (data.version) g.LS.CHANGELOG.current_version = data.version;
    if (g.LS.CHANGELOG.current_version) g.LS.BAL.version = g.LS.CHANGELOG.current_version;
    const versionMark = document.getElementById('version-mark');
    if (versionMark) versionMark.textContent = '灯河夜渡 · 1.0  /  ' + (g.LS.CHANGELOG.current_version || '');

    // 存档：load → migrate（失败已备份并开新档）
    const canWrite = await reserveWriter();
    const r = g.LS.save.load();
    if (!canWrite) g.LS.save.lockWrites('other_tab');
    g.LS.S = r.ok ? r.state : g.LS.state.NEW_STATE();
    if (g.LS.save.isReadOnly()) g.LS.S.settings.llm_enabled = false;
    if (!g.LS.S.spirit_root) g.LS.S.spirit_root = g.LS.state.rollSpiritRoot();
    if (g.LS.ui && g.LS.ui.migrateLegacyUpdateRead) g.LS.ui.migrateLegacyUpdateRead(g.LS.S.seen_update);

    // UI 引用与首屏
    g.LS.ui.initRefs();
    if (!canWrite) g.LS.ui.showSaveStatus({ ok: false, reason: 'other_tab' });
    else if (r.locked || r.recovered) g.LS.ui.showSaveStatus(r);
    else if (r.fresh) g.LS.save.save();
    g.LS.ui.drawBg();

    // 离线结算（先结算再开循环，防重复结算）
    const off = g.LS.tick.settleOffline();
    g.LS.ui.renderAll();
    g.LS.page.start();
    // 刷新后恢复：先战斗（占用弹窗），后事件（弹窗被占时 pumpQueue 内部轮询等待，战斗结束后接管）
    if (g.LS.battle && g.LS.battle.resumeBattle) g.LS.battle.resumeBattle();
    if (g.LS.events && g.LS.events.resumeAfterReload) g.LS.events.resumeAfterReload();
    if (g.LS.S.generation_pending && g.LS.ui && g.LS.ui.showGenerationChoice) {
      const openGeneration = () => {
        const blocked = (g.LS.battle && g.LS.battle.active) || (g.LS.ui.isModalOpen && g.LS.ui.isModalOpen());
        if (blocked) { setTimeout(openGeneration, 500); return; }
        g.LS.ui.showGenerationChoice();
      };
      setTimeout(openGeneration, 300);
    }
    // 离线归来 = 一串事件：结算单打头，后面跟独立池事件 + 故人 / 托梦（依次弹）
    if (off) g.LS.events.queueOfflineReturn(off);

    // 主循环 + 自动存档 + LLM 状态探测
    g.LS.tick.startLoop();
    g.LS.save.scheduleAutoSave();
    g.LS.llm.startHealthChecks();
    g.LS.dev?.initDev?.();
    if (!g.LS.offlineOnly && !g.LS.save.isReadOnly()) g.LS.ui.fbFlush?.();
    if (g.LS.ui.applyLowFx) g.LS.ui.applyLowFx(); // 低性能模式（存档设置）：先于环境层初始化，省掉雾带烘焙
    if (g.LS.ambient) g.LS.ambient.init(); // 环境动画层（云雾/墨鹤/天气）
    if (g.LS.ui.applyLowFx) g.LS.ui.applyLowFx();
    if (g.LS.S.settings.music && g.LS.ui.setBgm) g.LS.ui.setBgm(true);

    // 把第一步留在修炼画面。手动指引、招式录和公告仍可随时查看。
    g.LS.guidance?.init();
    g.LS.ferry?.init();
    // 新档难度选择：未定过难度且刚开局时弹一次
    if (!g.LS.S.settings.difficulty && g.LS.S.stats.play_seconds < 5) {
      setTimeout(() => g.LS.ui.showDifficultyPick(), 800);
    }
    if (g.LS.S.settings.startup_prompts) {
      g.LS.ui.scheduleDeckPrompt(1800);
      g.LS.ui.scheduleUpdateNotes(g.LS.CHANGELOG, 2600);
    }
  }

  function start() {
    init().catch(error => {
      console.error('[灵山掌门] 启动失败', error);
      fatalOverlay('启动遇到问题，请重新打开游戏。若重复出现，请保留当前浏览器数据与导出的存档，勿清除网站数据。');
    });
  }
  g.LS.boot = { loadData, init };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})(typeof window !== 'undefined' ? window : globalThis);
