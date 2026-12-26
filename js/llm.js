/**
 * llm.js —— 组装历史摘要、调本地代理、二道校验、LLM 结果与 slots 合并、失败降级。
 * boot 调 startHealthChecks()；切换 AI 后调 checkHealth()；用户明确重试调 retryLLM()。
 * 启动读取、留言、设置可独立 await ensureProxy()。提交前用 ensureProxy(true) 重验，
 * 空串表示不可提交；密钥仅发往 isLocalProxy(base) 的本机地址。离线包不发网络请求。
 * QUOTA 即停用 LLM 并提示，绝不自动尝试其他计费路径。
 */
(function (g) { 'use strict';
  g.LS = g.LS || {};

  const PROXY_PORTS = [8090, 8787, 8080, 8091];
  let verified = null;
  let probe = null;
  let eventRequest = null;
  let watching = false;
  let healthTimer = null;
  let health = 'off';          // ok | degraded | off
  let disabledByQuota = false;
  let mockRaw = null;          // dev.mockLLM 注入，测校验降级

  function BAL() { return g.LS.BAL; }
  function S() { return g.LS.S; }

  function enabled() {
    return !g.LS.offlineOnly && !g.LS.save?.isReadOnly?.() && !disabledByQuota && !!S()?.settings?.llm_enabled
      && !g.document?.hidden && g.document?.visibilityState !== 'hidden';
  }
  function isHealthy() { return enabled() && health === 'ok'; }
  function getStatus() { return enabled() ? health : 'off'; }

  function setStatus(st) {
    health = st;
    if (g.LS.ui && g.LS.ui.setLLMStatus) g.LS.ui.setLLMStatus(getStatus(), verified?.info.model || '');
  }

  function isLocalProxy(base) {
    try {
      const u = new URL(base);
      return u.origin === base && /^https?:$/.test(u.protocol)
        && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
    } catch (e) { return false; }
  }

  // 远端页面仅连接同源。只有本地页面和 file:// 可以选择本机的备用端口。
  function candidateProxies() {
    const loc = g.location;
    if (!loc || g.LS.offlineOnly) return [];
    const list = new Set();
    if (/^https?:$/.test(loc.protocol)) {
      if (!isLocalProxy(loc.origin)) return [loc.origin];
      list.add(loc.origin);
    } else if (loc.protocol !== 'file:') return [];
    const ports = Array.isArray(g.LS.PROXY_PORTS) && g.LS.PROXY_PORTS.length ? g.LS.PROXY_PORTS : PROXY_PORTS;
    for (const p of ports) {
      if ((typeof p === 'number' || typeof p === 'string') && /^\d+$/.test(p) && +p > 0 && +p <= 65535) {
        list.add(new URL('http://127.0.0.1:' + Number(p)).origin);
      }
    }
    return [...list];
  }

  function currentProxy() { return !g.LS.offlineOnly && verified ? verified.base : ''; }

  // 新版有应用标识。旧版只认完整的健康响应，不能仅凭其他程序也会返回的 ok 接受它。
  function gameHealth(j, base) {
    if (!j || j.ok !== true || typeof j.has_key !== 'boolean' || typeof j.model !== 'string'
        || typeof j.local_mode !== 'boolean') return false;
    if (j.port !== undefined && base !== g.location.origin && j.port !== Number(new URL(base).port || 80)) return false;
    if (j.service !== undefined) return j.service === 'lingshan';
    return j.version === '1.0.0' && Number.isInteger(j.uptime_s) && j.uptime_s >= 0
      && Number.isInteger(j.consecutive_failures) && j.consecutive_failures >= 0;
  }

  async function fetchJson(url, controller, ms, opts) {
    if (g.LS.offlineOnly) throw new Error('OFFLINE_ONLY');
    const timer = setTimeout(() => controller.abort(), ms);
    try {
      const r = await fetch(url, { ...opts, signal: controller.signal, redirect: 'error',
        referrerPolicy: 'no-referrer', cache: 'no-store' });
      if (r.redirected) throw new Error('PROXY_REDIRECT');
      const data = await r.json();
      if (controller.signal.aborted) throw new Error('PROXY_ABORTED');
      return { ok: r.ok, data };
    } finally { clearTimeout(timer); }
  }

  // 启动数据加载与状态灯共用同一轮探测。提交数据时 force=true，防止端口已换成其他服务。
  function ensureProxy(force = false) {
    if (g.LS.offlineOnly || typeof fetch !== 'function') return Promise.resolve('');
    if (probe) return probe.promise;
    if (!force && verified && Date.now() - verified.time < 3000) return Promise.resolve(verified.base);
    const pending = {};
    probe = pending;
    verified = null;
    pending.promise = (async () => {
      for (const base of candidateProxies()) {
        if (probe !== pending || g.LS.offlineOnly) return '';
        pending.controller = new AbortController();
        try {
          const { ok, data } = await fetchJson(base + '/api/health', pending.controller, 1500);
          if (probe !== pending || g.LS.offlineOnly) return '';
          if (ok && gameHealth(data, base)) {
            verified = { base, info: data, time: Date.now() };
            return base;
          }
        } catch (e) { /* 此端口不可用，继续尝试获准的候选地址。 */ }
      }
      return '';
    })().finally(() => { if (probe === pending) probe = null; });
    return pending.promise;
  }

  function cancelChecks() {
    clearTimeout(healthTimer);
    probe?.controller?.abort();
    probe = null;
    eventRequest?.abort();
    eventRequest = null;
    verified = null;
    setStatus('off');
  }

  function updateHealth() {
    const info = verified?.info;
    if (!info?.has_key || !info.model.trim()) setStatus('off');
    else setStatus(info.local_mode ? 'degraded' : 'ok');
  }

  async function checkHealth(force = false) {
    clearTimeout(healthTimer);
    if (!enabled() || typeof fetch !== 'function') {
      cancelChecks();
      return false;
    }
    await ensureProxy(force);
    if (!enabled()) return false;
    updateHealth();
    clearTimeout(healthTimer);
    if (watching) healthTimer = setTimeout(() => checkHealth(), 60000);
    return isHealthy();
  }

  function startHealthChecks() {
    if (!watching && !g.LS.offlineOnly) {
      watching = true;
      g.document?.addEventListener?.('visibilitychange', () => {
        if (S()?.settings?.llm_enabled && !disabledByQuota) return checkHealth();
      });
    }
    return checkHealth();
  }

  function retryLLM() {
    if (S()?.settings?.llm_enabled) disabledByQuota = false;
    return checkHealth(true);
  }

  /** 槽类型+稀有度 → 无数字语义短语（映射表在 balance.json events.briefs） */
  function briefFor(slot) {
    const b = BAL().events.briefs;
    const prefix = (b.prefix_by_rarity && b.prefix_by_rarity[slot.rarity]) || '';
    return prefix + (b.by_type[slot.type] || '有所遭遇');
  }

  function buildHistoryPayload(slots, hint) {
    const s = S();
    const byStance = {};
    Object.keys(s.tags).forEach(k => {
      const t = s.tags[k];
      (byStance[t.stance] = byStance[t.stance] || []).push(t);
    });
    const tags = [];
    for (const st in byStance) {
      byStance[st].sort((a, b) => b.weight - a.weight).slice(0, 2)
        .forEach(t => tags.push({ type: st, label: t.key, weight: t.weight }));
    }
    const recent = (s.event_state.log || []).slice(0, 5).map(l => ({ title: l.title, chosen: l.choice }));
    return {
      realm: { index: s.realm.index, name: BAL().realms[s.realm.index].name },
      // 游戏内道心 ±100，映射到 system prompt 约定的 0-100 区间
      dao_heart: Math.round((s.dao_heart + 100) / 2),
      tags,
      recent,
      stats: { play_seconds: Math.floor(s.stats.play_seconds), total_events: s.stats.events_total },
      slots: slots.map((sl, i) => ({ key: ['A', 'B', 'D', 'E', 'F'][i], type: sl.type, rarity: sl.rarity || '', brief: briefFor(sl) })),
      hint: hint || ''
    };
  }

  function stripFences(raw) {
    return String(raw || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  }

  function extractLocal(text) {
    let t = stripFences(text);
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    if (a === -1 || b <= a) return null;
    t = t.slice(a, b + 1);
    const tries = [t, t.replace(/,\s*([}\]])/g, '$1')];
    for (const s of tries) { try { return JSON.parse(s); } catch (e) {} }
    return null;
  }

  /** 页面侧二道校验（与代理同规则，双保险） */
  function validateLLMJson(obj) {
    const F = ['title', 'desc', 'optionA', 'optionB', 'optionD', 'optionE', 'optionF'];
    if (!obj || F.some(k => typeof obj[k] !== 'string')) return 'field_missing';
    const caps = { title: 12, desc: 80, optionA: 16, optionB: 16, optionD: 16, optionE: 16, optionF: 16 };
    for (const k of F) {
      const s = obj[k].trim();
      if (!s) return 'empty';
      if ([...s].length > caps[k]) return 'too_long';
      if (/[\d%]|×\s*\d|倍/.test(s)) return 'contains_numbers';
    }
    if (new Set(F.slice(2).map(k => obj[k].trim())).size !== 5) return 'same_options';
    return null;
  }

  async function requestEvent(payload) {
    // dev mock：下一次 LLM 响应被替换为 raw 字符串（测校验降级）
    if (mockRaw !== null) {
      const raw = mockRaw;
      mockRaw = null;
      const parsed = extractLocal(raw);
      const bad = validateLLMJson(parsed);
      if (bad) { setStatus('degraded'); throw new Error('mock invalid: ' + bad); }
      return parsed;
    }
    if (!enabled() || typeof fetch !== 'function') throw new Error('LLM_DISABLED');
    if (eventRequest) throw new Error('LLM_BUSY');
    const owner = S();
    const controller = new AbortController();
    eventRequest = controller;
    const active = () => enabled() && S() === owner && eventRequest === controller;
    // events.js 在 20 秒后改用内置奇遇。探测时间也计入本次预算。
    const deadline = Date.now() + 19500;
    try {
      const base = await ensureProxy(true);
      if (!active()) throw new Error('LLM_CANCELLED');
      updateHealth();
      if (!base || base !== currentProxy() || !isHealthy()) throw new Error('LLM_UNAVAILABLE');
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('LLM_TIMEOUT');
      const { ok, data: j } = await fetchJson(base + '/api/event', controller, remaining, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!active()) throw new Error('LLM_CANCELLED');
      if (!ok || j?.ok !== true) {
        const code = j?.code || 'LLM_FAIL';
        if (code === 'QUOTA') {
          disabledByQuota = true;
          cancelChecks();
          g.LS.ui?.toast?.('额度可能已用完，已切换内置奇遇。确认额度后可在设置里点「重试 LLM」。');
        } else if (code === 'NO_CONFIG' || code === 'LOCAL_MODE') {
          setStatus('off');
        }
        throw new Error(code);
      }
      const bad = validateLLMJson(j);
      if (bad) throw new Error('validate: ' + bad);
      setStatus('ok');
      return { title: j.title, desc: j.desc, optionA: j.optionA, optionB: j.optionB, optionD: j.optionD, optionE: j.optionE, optionF: j.optionF };
    } catch (e) {
      if (active() && health === 'ok') setStatus('degraded');
      throw e;
    } finally {
      if (eventRequest === controller) eventRequest = null;
    }
  }

  function mergeLLMEvent(obj, slots, rarity) {
    return {
      id: g.LS.util.uid(),
      source: 'llm',
      rarity: rarity || '凡',
      title: obj.title,
      desc: obj.desc,
      options: [
        { text: obj.optionA, fits: [slots[0].type], daoxin: 0 },
        { text: obj.optionB, fits: [slots[1].type], daoxin: 0 },
        { text: obj.optionD, fits: [slots[2].type], daoxin: 0 },
        { text: obj.optionE, fits: [slots[3].type], daoxin: 0 },
        { text: obj.optionF, fits: [slots[4].type], daoxin: 0 }
      ]
    };
  }

  function _setMock(raw) { mockRaw = raw; }

  const api = {
    isHealthy, getStatus, retryLLM, checkHealth, startHealthChecks,
    ensureProxy, candidateProxies, currentProxy, isLocalProxy,
    buildHistoryPayload, stripFences, validateLLMJson, requestEvent, mergeLLMEvent,
    _setMock
  };
  // 保留同步读取接口，未确认服务时给空串，绝不猜测端口。
  Object.defineProperty(api, 'PROXY', { enumerable: true, get: currentProxy });
  g.LS.llm = api;
})(typeof window !== 'undefined' ? window : globalThis);
