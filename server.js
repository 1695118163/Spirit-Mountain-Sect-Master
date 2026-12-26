#!/usr/bin/env node
/**
 * server.js —— 《灵山掌门》本地代理（默认 0.0.0.0:8090，端口见 config.json）
 * 职责：转发方舟 GLM-5.3-Flash（OpenAI 兼容 /chat/completions）+ CORS + 静态托管 + 健康检查。
 * 安全：静态托管只放行游戏运行必需目录，config.json / docs / tools 等一律 404；
 *       /api/key 仅允许本机回环地址调用，局域网设备可正常游玩但不能改写密钥。
 * 端口：8090 被占用时自动回退 8787 / 8080 / 8091（config.port_fallbacks），
 *       也可 node server.js --port 8787 临时指定，方便脚本测试与代跑。
 * 仅本机：node server.js --local --port 8090 --no-fallback。
 * 零依赖：仅使用 Node 内置模块。
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PROXY_VERSION = '1.0.0';

function optionalData(file) {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'data', file), 'utf8')); }
  catch (e) { return null; }
}

function gameVersion(changelog, balance) {
  // 与 js/boot.js 同源。版本发布时再按 Tag 写文件，运行时始终反映当前页面。
  return optionalData('version.json')?.version
    || (changelog ?? optionalData('changelog.json'))?.current_version
    || (balance ?? optionalData('balance.json'))?.version || '';
}

/* ── 配置加载 ── */
const CONFIG_PATH = path.join(ROOT, 'config.json');
const CONFIG_EXAMPLE_PATH = path.join(ROOT, 'config.example.json');

function validPort(n) { return Number.isInteger(n) && n > 0 && n < 65536; }

function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    try {
      fs.copyFileSync(CONFIG_EXAMPLE_PATH, CONFIG_PATH);
      console.log('[灵山掌门代理] 已从模板生成本机配置 config.json。');
    } catch (e) {
      console.error('[灵山掌门代理] 生成 config.json 失败：' + e.message);
    }
  }
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); } catch (e) { cfg = {}; }
  const fallbacks = Array.isArray(cfg.port_fallbacks)
    ? cfg.port_fallbacks.map(Number).filter(validPort)
    : [];
  return {
    port: validPort(Number(cfg.port)) ? Number(cfg.port) : 8090,
    // 备用端口：默认 8090 被占用时，依次尝试 8787 / 8080 / 8091，
    // 便于脚本测试、代跑或同时开多套实例；可在 config.json 的 port_fallbacks 自定义。
    port_fallbacks: fallbacks.length ? fallbacks : [8787, 8080, 8091],
    ark_base_url: cfg.ark_base_url || 'https://ark.cn-beijing.volces.com/api/v3',
    ark_model: cfg.ark_model || '',
    ark_api_key: cfg.ark_api_key || '',
    timeout_ms: cfg.timeout_ms || 5000,
    failure_threshold: cfg.failure_threshold || 3,
    local_mode_minutes: cfg.local_mode_minutes || 10,
    max_tokens: cfg.max_tokens || 300,
    temperature: typeof cfg.temperature === 'number' ? cfg.temperature : 0.9
  };
}

let CONFIG = loadConfig();

/* ── LLM 状态机 ── */
const state = {
  consecutive_failures: 0,
  local_mode_until: 0,
  started_at: Date.now()
};

/* ── System Prompt（山海客，全文定稿） ── */
const SYSTEM_PROMPT = [
  '你是一部修仙放置游戏《灵山掌门》的奇遇执笔人，化名"山海客"。你的文风：志怪笔记体，古白话，',
  '克制、有画面感，写具体的人与物（货郎、断碑、井底剑鸣、檐下纸鸢），不写空泛套话。',
  '',
  '任务：为玩家（一位修仙宗门的掌门）写一张奇遇卡。玩家会看到标题、描述和五个选项。',
  '',
  '硬性规则（违反即作废）：',
  '1. 只输出一个 JSON 对象，不要输出任何解释、不要使用 markdown 代码围栏以外的多余文字。',
  '2. JSON 格式：{"title":"…","desc":"…","optionA":"…","optionB":"…","optionD":"…","optionE":"…","optionF":"…"}',
  '3. 字数上限：title 不超过 12 个汉字；desc 不超过 80 个汉字；五个 option 字段各不超过 16 个汉字。',
  '4. 全部字段禁止出现阿拉伯数字、百分号、"倍"字，禁止出现任何具体效果数值或收益描述',
  '   （效果由系统结算，你只负责叙事）。',
  '5. 五个选项必须是五种不同的行动，语义上分别对应"用户消息"里同名 slots 的含义，选项文案要能',
  '   让玩家预感代价或收获的方向，但不许写出量。',
  '6. 呼应玩家的过往：参考"tags"（恩/怨/缘/债）与"recent"（近期奇遇）。若存在高权重 tag，',
  '   描述或选项中点到一处分歧或回响即可（老熟人、旧怨上门、前缘再续），不许堆砌复述历史。',
  '7. "dao_heart"（道心 0-100）决定叙事底色：低于 30 偏阴郁诡谲，高于 70 偏澄明开阔，中间持平实。',
  '8. 称呼玩家用"你"。不要出现"玩家""系统""游戏"字样。',
  '',
  '输出示例（仅示意格式与文风，不要照抄内容）：',
  '{"title":"雨夜叩门人","desc":"山雨骤急，一名湿透的货郎叩门借宿，担中隐约有铃音。你说铃是旧物，他笑而不答。","optionA":"留他一夜","optionB":"闭门谢客","optionD":"查验担中旧物","optionE":"问清青铃来历","optionF":"召弟子暗中盯梢"}'
].join('\n');

/* ── 健壮解析与校验 ── */
function extractJSON(text) {
  if (typeof text !== 'string') return null;
  let t = text.trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a === -1 || b <= a) return null;
  t = t.slice(a, b + 1);
  const tries = [t, t.replace(/,\s*([}\]])/g, '$1')];
  for (const s of tries) { try { return JSON.parse(s); } catch (e) {} }
  return null;
}

function validateLLM(obj) {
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

/* ── 通用响应 ── */
function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400'
  };
}

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, corsHeaders()));
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 1024 * 1024) { reject(new Error('body_too_large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/* ── 上游调用 ── */
async function callArk(payload) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), CONFIG.timeout_ms);
  const started = Date.now();
  try {
    const resp = await fetch(CONFIG.ark_base_url.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + CONFIG.ark_api_key,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: CONFIG.ark_model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(payload) }
        ],
        temperature: CONFIG.temperature,
        max_tokens: CONFIG.max_tokens,
        stream: false,
        // GLM-5.2 等思考型模型默认开启思考，会吃满超时；奇遇文案不需要思考链
        thinking: { type: 'disabled' }
      }),
      signal: ctrl.signal
    });
    const latency = Date.now() - started;
    const text = await resp.text();
    if (!resp.ok) {
      let code = 'UPSTREAM_ERROR';
      if (resp.status === 401 || resp.status === 403) code = 'AUTH';
      else if (resp.status === 429 || /quota|额度|欠费/i.test(text)) code = 'QUOTA';
      const err = new Error(text.slice(0, 300));
      err.code = code;
      err.status = resp.status;
      throw err;
    }
    let data;
    try { data = JSON.parse(text); } catch (e) {
      const err = new Error('上游响应非 JSON');
      err.code = 'UPSTREAM_ERROR';
      throw err;
    }
    const content = data && data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content : null;
    const obj = extractJSON(content);
    if (!obj) {
      const err = new Error('模型输出无法提取 JSON');
      err.code = 'INVALID_JSON';
      throw err;
    }
    const bad = validateLLM(obj);
    if (bad) {
      const err = new Error('模型输出校验未通过：' + bad);
      err.code = 'VALIDATION_FAIL';
      throw err;
    }
    return { ok: true, latency_ms: latency, title: obj.title, desc: obj.desc, optionA: obj.optionA, optionB: obj.optionB, optionD: obj.optionD, optionE: obj.optionE, optionF: obj.optionF };
  } catch (e) {
    if (e.code) throw e;
    if (e.name === 'AbortError') {
      const err = new Error('上游超时 ' + CONFIG.timeout_ms + 'ms');
      err.code = 'TIMEOUT';
      throw err;
    }
    const err = new Error(e.message || '网络错误');
    err.code = 'UPSTREAM_ERROR';
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function recordFailure() {
  state.consecutive_failures += 1;
  if (state.consecutive_failures >= CONFIG.failure_threshold) {
    state.local_mode_until = Date.now() + CONFIG.local_mode_minutes * 60 * 1000;
    console.log('[灵山掌门代理] 连续失败 ' + state.consecutive_failures + ' 次，进入纯本地模式 ' + CONFIG.local_mode_minutes + ' 分钟。');
  }
}

function inLocalMode() {
  return Date.now() < state.local_mode_until;
}

/* ── 静态托管 ──
 * 白名单：只放行游戏运行必需的文件，避免把 config.json（含 API Key）、
 * docs/tools/.claude 等开发文件暴露到局域网或公网。
 * 新增资源目录时，记得同步扩充 PUBLIC_DIRS。 */
const MIME = {
  '.webp': 'image/webp',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};

const PUBLIC_DIRS = ['/css/', '/js/', '/data/', '/screenshots/'];
const PUBLIC_FILES = new Set(['/index.html', '/修炼体系一览.html', '/art/day.webp', '/art/night.webp', '/art/xie.webp']);

function isPublicStatic(rel) {
  if (rel === '/' || PUBLIC_FILES.has(rel)) return true;
  if (!PUBLIC_DIRS.some(prefix => rel.startsWith(prefix))) return false;
  // data 目录只放行 JSON 数据，feedback.jsonl 等运行产物不对外
  if (rel.startsWith('/data/')) return /\.json$/i.test(rel);
  return true;
}

function serveStatic(req, res, pathname) {
  let p;
  try { p = decodeURIComponent(pathname); } catch (e) { res.writeHead(400); res.end(); return; }
  if (p === '/' || p === '') p = '/index.html';
  const full = path.normalize(path.join(ROOT, p));
  if (full !== ROOT && !full.startsWith(ROOT + path.sep)) {
    res.writeHead(403, corsHeaders());
    res.end('403');
    return;
  }
  // 以归一化后的相对路径做白名单判定，防止 /js/../config.json 这类绕行
  const rel = '/' + path.relative(ROOT, full).split(path.sep).join('/');
  if (!isPublicStatic(rel)) {
    res.writeHead(404, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, corsHeaders()));
    res.end(JSON.stringify({ ok: false, message: 'not found' }));
    return;
  }
  const ext = path.extname(full).toLowerCase();
  if (!MIME[ext] || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.writeHead(404, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, corsHeaders()));
    res.end(JSON.stringify({ ok: false, message: 'not found' }));
    return;
  }
  res.writeHead(200, Object.assign({ 'Content-Type': MIME[ext], 'Cache-Control': 'no-cache' }, corsHeaders()));
  fs.createReadStream(full).pipe(res);
}

/* ── 本机请求判定 ──
 * 无论本机模式还是局域网模式，改写 API Key 都只允许本机：
 * 1) 连接来源必须是回环地址；
 * 2) 浏览器跨站请求（Origin 非本机）一律拒绝，避免任意网页借 CORS 改 Key。
 * 不带 Origin 的 curl / 本机脚本仍可正常调用。 */
function isLoopback(req) {
  const addr = (req.socket && req.socket.remoteAddress) || '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function isLocalOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;                 // 本机脚本 / curl
  if (origin === 'null') return true;       // file:// 页面
  try {
    const u = new URL(origin);
    if (u.protocol !== 'http:') return false;
    // 同源（含用局域网 IP 打开本机页面）放行；跨站域名一律拒绝
    const host = String(req.headers.host || '').toLowerCase();
    if (host && u.host.toLowerCase() === host) return true;
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]';
  } catch (e) { return false; }
}

/* ── 路由 ── */
async function handle(req, res) {
  let pathname;
  try { pathname = new URL(req.url, 'http://127.0.0.1').pathname; }
  catch (e) { return sendJSON(res, 400, { ok: false, message: '请求地址格式不正确' }); }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders());
    res.end();
    return;
  }

  // 独立本机入口只接受自己页面的写请求，避免其它网页触发计费或改配置。
  // 不带 Origin 的本机命令行仍可使用。旧版联机启动方式仍兼容本机回退端口。
  if (req.method === 'POST' && pathname.startsWith('/api/')) {
    const origin = req.headers.origin;
    const localPage = !origin || [`http://127.0.0.1:${activePort}`, `http://localhost:${activePort}`].includes(origin);
    if ((CLI.local && !localPage) || !isLocalOrigin(req)) {
      return sendJSON(res, 403, { ok: false, message: '请从本游戏服务的页面操作' });
    }
  }

  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJSON(res, 200, {
      ok: true,
      service: 'lingshan',
      model: CONFIG.ark_model || '',
      has_key: !!CONFIG.ark_api_key,
      local_mode: inLocalMode(),
      consecutive_failures: state.consecutive_failures,
      uptime_s: Math.floor((Date.now() - state.started_at) / 1000),
      port: activePort || CONFIG.port,
      version: PROXY_VERSION,
      game_version: gameVersion()
    });
  }

  if (req.method === 'GET' && pathname === '/api/balance') {
    try {
      const balance = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'balance.json'), 'utf8'));
      const events = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'events.json'), 'utf8'));
      const chains = optionalData('chains.json')?.chains || [];
      const pills = optionalData('pills.json') || {};
      const help = optionalData('help.json') || {};
      const cultivation = optionalData('cultivation.json') || {};
      const disciples = optionalData('disciples.json') || {};
      const offlineEvents = optionalData('offline_events.json') || {};
      const changelog = optionalData('changelog.json');
      // 通过代理回退时，页面也需要与直接读取 JSON 相同的境界和剧情数据。
      for (const key of ['levels', 'story']) {
        const data = optionalData(key + '.json');
        if (data) balance[key] = data;
      }
      return sendJSON(res, 200, { ok: true, balance, events, chains, pills, help, cultivation, disciples, offline_events: offlineEvents, changelog, game_version: gameVersion(changelog, balance) });
    } catch (e) {
      return sendJSON(res, 500, { ok: false, message: '读取数据文件失败：' + e.message });
    }
  }

  if (req.method === 'POST' && pathname === '/api/key') {
    if (!isLoopback(req) || !isLocalOrigin(req)) {
      return sendJSON(res, 403, { ok: false, message: 'API Key 只允许在运行代理的本机上修改' });
    }
    try {
      const body = JSON.parse(await readBody(req));
      const key = typeof body.ark_api_key === 'string' ? body.ark_api_key.trim() : '';
      if (!key) return sendJSON(res, 400, { ok: false, message: 'ark_api_key 不能为空' });
      const cfgObj = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      if (!cfgObj || typeof cfgObj !== 'object' || Array.isArray(cfgObj)) throw new Error('config.json 配置格式有误');
      cfgObj.ark_api_key = key;
      const pending = CONFIG_PATH + '.tmp';
      const fd = fs.openSync(pending, 'wx', 0o600);
      try {
        try { fs.writeFileSync(fd, JSON.stringify(cfgObj, null, 2) + '\n', 'utf8'); }
        finally { fs.closeSync(fd); }
        fs.renameSync(pending, CONFIG_PATH);
      }
      catch (e) { fs.rmSync(pending, { force: true }); throw e; }
      CONFIG.ark_api_key = key;
      console.log('[灵山掌门代理] API Key 已更新（热重载生效）。');
      return sendJSON(res, 200, { ok: true });
    } catch (e) {
      return sendJSON(res, 400, { ok: false, message: '请求不合法：' + e.message });
    }
  }

  if (req.method === 'POST' && pathname === '/api/event') {
    if (inLocalMode()) {
      return sendJSON(res, 503, { ok: false, code: 'LOCAL_MODE', message: '纯本地模式中，稍后自动恢复' });
    }
    if (!CONFIG.ark_model || !CONFIG.ark_api_key) {
      return sendJSON(res, 503, { ok: false, code: 'NO_CONFIG', message: '未配置 ark_model 或 ark_api_key' });
    }
    let payload;
    try { payload = JSON.parse(await readBody(req)); } catch (e) {
      return sendJSON(res, 400, { ok: false, code: 'UPSTREAM_ERROR', message: '请求体非 JSON' });
    }
    try {
      const r = await callArk(payload);
      state.consecutive_failures = 0;
      state.local_mode_until = 0;
      return sendJSON(res, 200, Object.assign({ ok: true, source: 'llm', model: CONFIG.ark_model }, r));
    } catch (e) {
      recordFailure();
      return sendJSON(res, 502, { ok: false, code: e.code || 'UPSTREAM_ERROR', message: String(e.message || e).slice(0, 300) });
    }
  }

  /* 留言板（2026-09-21）：玩家建议落盘 data/feedback.jsonl，一行一条，方便直接翻看 */
  if (req.method === 'POST' && pathname === '/api/feedback') {
    try {
      const body = JSON.parse(await readBody(req));
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) return sendJSON(res, 400, { ok: false, message: '留言不能为空' });
      if ([...text].length > 500) return sendJSON(res, 400, { ok: false, message: '留言过长（500 字以内）' });
      const file = path.join(ROOT, 'data', 'feedback.jsonl');
      fs.appendFileSync(file, JSON.stringify({
        t: Date.now(),
        text: text,
        realm: body.realm != null ? body.realm : null,
        version: body.version || '',
        ua: String(req.headers['user-agent'] || '').slice(0, 120)
      }) + '\n', 'utf8');
      console.log('[灵山掌门代理] 已保存一条留言。');
      return sendJSON(res, 200, { ok: true });
    } catch (e) {
      return sendJSON(res, 400, { ok: false, message: '留言提交失败：' + e.message });
    }
  }

  if (pathname.startsWith('/api/')) {
    return sendJSON(res, 404, { ok: false, message: 'unknown api path' });
  }

  if (req.method === 'GET') return serveStatic(req, res, pathname);

  res.writeHead(405, corsHeaders());
  res.end();
}

/* ── 启动 ──
 * 端口策略：默认 8090；被占用时按 port_fallbacks 依次回退（8787 / 8080 / 8091），
 * 这样脚本测试、代跑或同时开多套实例都不必先杀进程。
 * 临时指定：node server.js --port 8787        （优选该端口，仍可回退）
 *           node server.js --port 8787 --no-fallback   （只用该端口，占用即退出）
 */
let activePort = 0;

function cliOptions() {
  const argv = process.argv.slice(2);
  const opt = { port: 0, noFallback: false, local: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--no-fallback') opt.noFallback = true;
    else if (a === '--local') opt.local = true;
    else if (a === '--port' || a === '-p' || a.startsWith('--port=')) {
      const value = a.startsWith('--port=') ? a.slice(7) : argv[++i];
      if (!/^\d+$/.test(value) || !validPort(Number(value))) {
        console.error('[灵山掌门代理] 端口应为 1 至 65535 之间的整数。');
        process.exit(1);
      }
      opt.port = Number(value);
    }
  }
  if (!opt.port) {
    const envPort = Number(process.env.PORT);
    if (validPort(envPort)) opt.port = envPort;
  }
  return opt;
}

const CLI = cliOptions();
const HOST = CLI.local ? '127.0.0.1' : '0.0.0.0';
const FIRST_PORT = CLI.port || CONFIG.port;
const PORT_CANDIDATES = CLI.noFallback ? [FIRST_PORT]
  : Array.from(new Set([FIRST_PORT, CONFIG.port, ...CONFIG.port_fallbacks]));

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    try { sendJSON(res, 500, { ok: false, message: '内部错误：' + e.message }); } catch (e2) {}
  });
});

let candidateIndex = 0;

function onListening() {
  const bound = server.address();
  activePort = bound.port;
  console.log('[灵山掌门代理] 已启动 ' + bound.address + ':' + activePort + '（本机访问 http://127.0.0.1:' + activePort + '/）');
  if (candidateIndex > 0) {
    console.log('[灵山掌门代理] 首选端口 ' + FIRST_PORT + ' 不可用，已回退到备用端口 ' + activePort + '。');
  }
  if (!CONFIG.ark_model || !CONFIG.ark_api_key) {
    console.log('[灵山掌门代理] 正在使用内置奇遇，可直接开始游戏。AI 奇遇为可选功能。');
  } else {
    console.log('[灵山掌门代理] AI 奇遇已配置，模型：' + CONFIG.ark_model);
  }
}

function bindPort() {
  const port = PORT_CANDIDATES[candidateIndex];
  const onReady = () => {
    server.removeListener('error', onError);
    onListening();
  };
  const onError = (e) => {
    server.removeListener('listening', onReady);
    const retriable = e.code === 'EADDRINUSE' || e.code === 'EACCES';
    if (retriable && candidateIndex < PORT_CANDIDATES.length - 1) {
      console.warn('[灵山掌门代理] 端口 ' + port + ' 不可用（' + e.code + '），尝试备用端口 ' + PORT_CANDIDATES[candidateIndex + 1] + ' …');
      candidateIndex++;
      bindPort();
      return;
    }
    if (retriable) {
      console.error('[灵山掌门代理] 以下端口不可用：' + PORT_CANDIDATES.join(' / '));
      console.error('可手动指定： node server.js ' + (CLI.local ? '--local ' : '') + '--port 9000');
    } else {
      console.error('[灵山掌门代理] 启动失败：' + (e.message || e.code || e));
    }
    process.exit(1);
  };
  server.once('error', onError);
  server.listen(port, HOST, onReady);
}

bindPort();

process.on('uncaughtException', (e) => console.error('[灵山掌门代理] uncaught:', e.message));
process.on('unhandledRejection', (e) => console.error('[灵山掌门代理] unhandled:', String(e).slice(0, 200)));
