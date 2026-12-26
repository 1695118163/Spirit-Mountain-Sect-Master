#!/usr/bin/env node
'use strict';
// 所有请求均止于独立 VM 中的内存响应。无需启动服务，无真实端口、密钥、模型或存档。
const assert = require('node:assert/strict');
const { test } = require('node:test');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const script = new vm.Script(fs.readFileSync(path.join(__dirname, '../js/llm.js'), 'utf8'), { filename: 'llm.js' });
const REMOTE = 'https://game.invalid';
const FILE = 'file:///game/index.html';
const LOCAL = 'http://127.0.0.1:8090';
const legacy = { ok: true, has_key: true, model: 'mock', local_mode: false,
  version: '1.0.0', uptime_s: 7, consecutive_failures: 0 };
const health = { ...legacy, service: 'lingshan', game_version: '1.5.2' };
const event = { ok: true, title: '夜雨', desc: '山雨过后，有人叩门。',
  optionA: '应门', optionB: '静候', optionD: '点灯', optionE: '问名', optionF: '备茶' };
const json = (data, flags = {}) => ({ ok: true, json: async () => data, ...flags });

function game(href = REMOTE, enabled = true, offlineOnly = false) {
  let seq = 0, now = 100000;
  const timers = new Map(), listeners = [], calls = [], toasts = [], status = [];
  const document = { hidden: false, visibilityState: 'visible',
    addEventListener(name, fn) { if (name === 'visibilitychange') listeners.push(fn); } };
  const LS = { S: { settings: { llm_enabled: enabled } }, offlineOnly,
    ui: { toast: text => toasts.push(text), setLLMStatus: (...args) => status.push(args) } };
  const h = {
    LS, timers, listeners, calls, toasts, status,
    reply: req => json(req.method === 'GET' ? health : event),
    durations: () => [...timers.values()].map(t => t.ms),
    async fire(ms) {
      const next = [...timers].find(([, t]) => t.ms === ms);
      assert(next, '找不到计时器 ' + ms);
      timers.delete(next[0]);
      now += ms;
      await next[1].fn();
    },
    async hide(hidden) {
      document.hidden = hidden;
      document.visibilityState = hidden ? 'hidden' : 'visible';
      await Promise.all(listeners.map(fn => fn()));
    }
  };
  const ctx = {
    LS, location: new URL(href), URL, document, AbortController, Date: { now: () => now },
    setTimeout(fn, ms) { timers.set(++seq, { fn, ms }); return seq; },
    clearTimeout(id) { timers.delete(id); },
    async fetch(url, opts = {}) {
      const req = { method: 'GET', url, ...opts };
      calls.push(req);
      return h.reply(req);
    }
  };
  ctx.window = ctx;
  script.runInNewContext(ctx);
  h.api = LS.llm;
  return h;
}

test('同源启动并发与状态灯共用一次探测，前台只保留一个定时器', async () => {
  const h = game(LOCAL);
  const { api } = h;
  assert.equal(api.PROXY, '');
  const both = await Promise.all([api.ensureProxy(), api.startHealthChecks(), api.startHealthChecks()]);
  assert.deepEqual(both, [LOCAL, true, true]);
  assert.equal(await api.checkHealth(), true);
  assert.equal(api.currentProxy(), LOCAL);
  assert.equal(api.PROXY, LOCAL);
  assert.equal(h.calls.length, 1);
  assert.equal(h.listeners.length, 1);
  assert.deepEqual(h.durations(), [60000]);
  assert.deepEqual(h.status.at(-1), ['ok', 'mock']);
  await h.fire(60000);
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.durations(), [60000]);
  await h.hide(true);
  assert.equal(api.isHealthy(), false);
  assert.equal(h.timers.size, 0);
  await h.hide(false);
  assert.equal(h.calls.length, 3);
  assert.deepEqual(h.durations(), [60000]);
});

test('远端页面只查同源，拒绝通用状态、异常响应和重定向', async () => {
  for (const reply of [
    json({ ok: true }), json({ ...legacy, version: '2.1.0' }), json({ ...legacy, uptime_s: undefined }),
    json({ ...health, service: 'other' }), json({ ...health, has_key: 'yes' }),
    json(health, { ok: false }), json(health, { redirected: true })
  ]) {
    const h = game(REMOTE + '/play');
    h.reply = () => reply;
    await assert.rejects(h.api.requestEvent({}), /LLM_UNAVAILABLE/);
    assert.deepEqual(h.calls.map(req => req.url), [REMOTE + '/api/health']);
    assert.equal(h.api.PROXY, '');
    assert.equal(h.timers.size, 0);
  }
});

test('本地页面及 file 仅按顺序查环回端口，兼容旧版服务', async () => {
  const h = game(FILE);
  h.reply = req => json(req.url.startsWith(LOCAL) ? { ok: true } : legacy);
  assert.equal(await h.api.ensureProxy(), 'http://127.0.0.1:8787');
  assert.equal(h.calls.length, 2);
  const b = game('http://localhost:3690');
  b.LS.PROXY_PORTS = [8090, '08090', 0, 65536, 1.5, 'bad', [123], '8080'];
  assert.deepEqual([...b.api.candidateProxies()], ['http://localhost:3690', LOCAL, 'http://127.0.0.1:8080']);
  b.reply = req => {
    if (req.url.includes('localhost')) throw new Error('no service');
    return json({ ...health, port: 8080 });
  };
  assert.equal(await b.api.ensureProxy(), 'http://127.0.0.1:8080');
  assert.equal(b.calls.length, 3);
  for (const local of [LOCAL, 'http://localhost', 'https://[::1]:9443']) assert(b.api.isLocalProxy(local));
  for (const other of [REMOTE, LOCAL + '/path', FILE, '', 'http://localhost.invalid']) assert(!b.api.isLocalProxy(other));
});

test('AI 开关控制自动请求，手动读取游戏数据可独立进行', async () => {
  const h = game(FILE, false);
  const { api } = h;
  await api.startHealthChecks();
  await api.retryLLM();
  await h.hide(true);
  await h.hide(false);
  await assert.rejects(api.requestEvent({}), /LLM_DISABLED/);
  assert.equal(h.calls.length, 0);
  assert.equal(h.timers.size, 0);
  assert.equal(await api.ensureProxy(), LOCAL);
  assert.equal(api.isHealthy(), false);
  h.LS.S.settings.llm_enabled = true;
  assert.equal(await api.checkHealth(), true);
  assert.deepEqual(h.durations(), [60000]);
  h.LS.S.settings.llm_enabled = false;
  await api.checkHealth();
  assert.equal(api.getStatus(), 'off');
  assert.equal(h.timers.size, 0);
  assert.equal(h.calls.length, 1);
});

test('专用离线包即使载入启用 AI 的存档也无任何网络或定时任务', async () => {
  const h = game(FILE, true, true);
  const { api } = h;
  assert.deepEqual([...api.candidateProxies()], []);
  assert.equal(await api.ensureProxy(true), '');
  await api.checkHealth(true);
  await api.retryLLM();
  await api.startHealthChecks();
  await assert.rejects(api.requestEvent({}), /LLM_DISABLED/);
  assert.equal(h.calls.length + h.listeners.length + h.timers.size, 0);
  assert.equal(api.PROXY, '');
});

test('事件提交前复验，端口改由其他服务使用、缺配置、降级均不提交', async () => {
  for (const [info, status] of [
    [{ ok: true }, 'off'], [{ ...health, has_key: false }, 'off'],
    [{ ...health, model: ' ' }, 'off'], [{ ...health, local_mode: true }, 'degraded']
  ]) {
    const h = game();
    assert(await h.api.checkHealth());
    h.reply = () => json(info);
    await assert.rejects(h.api.requestEvent({}), /LLM_UNAVAILABLE/);
    assert.deepEqual(h.calls.map(r => r.method), ['GET', 'GET']);
    assert.equal(h.api.getStatus(), status);
    if (!info.service) assert.equal(h.api.currentProxy(), '');
  }
});

test('正魔两道仅提交一次，无盲目重试，仍校验生成的选项', async () => {
  for (const route of ['zheng', 'xie']) {
    const h = game(LOCAL);
    const payload = { hint: route };
    const result = await h.api.requestEvent(payload);
    assert.equal(result.optionF, event.optionF);
    assert.deepEqual(h.calls.map(r => r.method), ['GET', 'POST']);
    assert.equal(h.calls[1].url, LOCAL + '/api/event');
    assert.deepEqual(JSON.parse(h.calls[1].body), payload);
    for (const req of h.calls) {
      assert.equal(req.redirect, 'error');
      assert.equal(req.referrerPolicy, 'no-referrer');
      assert.equal(req.cache, 'no-store');
    }
    h.reply = req => json(req.method === 'GET' ? health : { ...event, optionA: event.optionB });
    await assert.rejects(h.api.requestEvent(payload), /same_options/);
    assert.equal(h.api.getStatus(), 'degraded');
    assert.equal(h.timers.size, 0);
  }
});

test('额度停用后清空计时器，切换页面或开关都不会自动重新启用', async () => {
  const h = game();
  await h.api.startHealthChecks();
  h.reply = req => req.method === 'GET' ? json(health) : json({ code: 'QUOTA' }, { ok: false });
  await assert.rejects(h.api.requestEvent({}), /QUOTA/);
  assert.equal(h.toasts.length, 1);
  assert.equal(h.api.getStatus(), 'off');
  assert.equal(h.timers.size, 0);
  const before = h.calls.length;
  await h.hide(true);
  await h.hide(false);
  h.LS.S.settings.llm_enabled = false;
  await h.api.checkHealth();
  h.LS.S.settings.llm_enabled = true;
  await h.api.checkHealth();
  await assert.rejects(h.api.requestEvent({}), /LLM_DISABLED/);
  assert.equal(h.calls.length, before);
  assert(await h.api.retryLLM());
  assert.equal(h.calls.length, before + 1);
  assert.deepEqual(h.durations(), [60000]);
});

test('探测中关闭开关，不再查下一个端口，旧存档的请求不会发送', async () => {
  for (const mode of ['disable', 'load']) {
    const h = game(FILE);
    let finish;
    h.reply = () => new Promise(resolve => { finish = resolve; });
    const result = assert.rejects(h.api.requestEvent({}), /LLM_CANCELLED/);
    if (mode === 'disable') {
      h.LS.S.settings.llm_enabled = false;
      await h.api.checkHealth();
      assert(h.calls[0].signal.aborted);
    } else h.LS.S = { settings: { llm_enabled: true } };
    finish(json(health));
    await result;
    assert.equal(h.calls.length, 1);
    assert.equal(h.timers.size, 0);
  }
});

test('挂起、超时或换档时丢弃迟到的响应，禁止同一时刻生成两次', async () => {
  for (const mode of ['hide', 'timeout', 'load']) {
    const h = game();
    await h.api.startHealthChecks();
    let finish;
    h.reply = req => req.method === 'GET' ? json(health) : new Promise(resolve => { finish = resolve; });
    const result = assert.rejects(h.api.requestEvent({}), /PROXY_ABORTED|LLM_CANCELLED/);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.calls.at(-1).method, 'POST');
    await assert.rejects(h.api.requestEvent({}), /LLM_BUSY/);
    if (mode === 'hide') await h.hide(true);
    if (mode === 'timeout') await h.fire(19500);
    if (mode === 'load') h.LS.S = { settings: { llm_enabled: true } };
    finish(json({ code: 'QUOTA' }));
    await result;
    assert.equal(h.toasts.length, 0);
    assert.equal(h.api.getStatus(), { hide: 'off', timeout: 'degraded', load: 'ok' }[mode]);
    assert.deepEqual(h.durations(), mode === 'hide' ? [] : [60000]);
  }
});
