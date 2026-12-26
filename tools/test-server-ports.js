#!/usr/bin/env node
'use strict';
// 仅用回环地址、系统分配的空闲端口和独立配置，不访问玩家的本地配置或其他代理。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const HOST = '127.0.0.1';
const args = ['server.js', '--local'];

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, HOST, () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

function get(port, p) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: HOST, port, path: p, timeout: 4000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function startServer(options, port) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, args.concat('--port', String(port)), options);
    const closed = new Promise(done => proc.once('close', done));
    let out = '';
    let settled = false;
    const timer = setTimeout(() => finish(new Error('启动超时：\n' + out)), 8000);

    function finish(err, port) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        proc.kill();
        closed.then(() => reject(err));
      } else resolve({ proc, port, closed, get out() { return out; } });
    }

    function onData(chunk) {
      out += chunk;
      const m = /已启动 127\.0\.0\.1:(\d+)（/.exec(out);
      if (m) finish(null, Number(m[1]));
      else if (out.includes('已启动 0.0.0.0:')) finish(new Error('未限制为本机监听：' + out));
    }
    proc.stdout.setEncoding('utf8').on('data', onData);
    proc.stderr.setEncoding('utf8').on('data', onData);
    proc.once('error', finish);
    proc.on('exit', (code) => finish(new Error('实例提前退出（code ' + code + '）：\n' + out)));
  });
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingshan-ports-'));
  const options = { cwd: dir, windowsHide: true, env: { PORT: '' } };
  const servers = [];
  try {
    const [preferred, configured, backup] = await Promise.all([freePort(), freePort(), freePort()]);
    fs.mkdirSync(path.join(dir, 'data'));
    for (const file of ['server.js', 'index.html', '修炼体系一览.html', 'data/version.json',
      'data/balance.json', 'data/events.json', 'data/levels.json', 'data/story.json', 'data/changelog.json']) {
      fs.copyFileSync(path.join(ROOT, file), path.join(dir, file));
    }
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ port: configured, port_fallbacks: [backup] }));
    for (const expected of [preferred, configured, backup]) {
      const server = await startServer(options, preferred);
      servers.push(server);
      assert.equal(server.port, expected, '依次使用显式端口、配置端口、备用端口');
    }
    const [a, b] = servers;

    const version = JSON.parse((await get(a.port, '/data/version.json')).body).version;
    const game = JSON.parse((await get(a.port, '/api/balance')).body);
    assert.equal(game.game_version, version);
    for (const key of ['levels', 'story']) {
      const data = JSON.parse((await get(a.port, '/data/' + key + '.json')).body);
      assert.deepEqual(game.balance[key], data, '代理数据应包含 ' + key);
    }
    for (const s of servers) {
      const h = JSON.parse((await get(s.port, '/api/health?check=1')).body);
      assert(h.ok && h.service === 'lingshan' && h.version && h.port === s.port && !h.has_key);
      assert.equal(h.game_version, version);
      assert.equal((s.out.match(/已启动 /g) || []).length, 1, '成功启动只报告一次');
      assert.doesNotMatch(s.out, /arkcli auth|DEP0169/);
    }
    assert.doesNotMatch(a.out, /已回退|被占用/);
    assert(b.out.includes('端口 ' + preferred + ' 不可用') && b.out.includes('已回退'));
    console.log('PASS: 本机多实例、真实地址与两级端口回退、版本及剧情数据');

    const collision = spawnSync(process.execPath, args.concat('--no-fallback'),
      { ...options, encoding: 'utf8', timeout: 3500 });
    assert.equal(collision.status, 1, '配置端口被占用且禁止回退时应立即退出');
    assert(collision.stderr.includes(String(configured)));
    const invalid = spawnSync(process.execPath, args.concat('--port=65536'),
      { ...options, encoding: 'utf8', timeout: 3500 });
    assert.equal(invalid.status, 1, '显式端口无效时不应另选端口');
    assert(invalid.stderr.includes('65535'));
    for (const route of ['/', '/index.html?test=1', '/' + encodeURIComponent('修炼体系一览.html')]) {
      assert.equal((await get(a.port, route)).status, 200);
    }
    assert.equal((await get(a.port, '/config.json')).status, 404);
    // 仅访问无密钥临时副本。空正文不能创建留言、写配置或生成模型内容。
    for (const route of ['/api/feedback', '/api/event', '/api/key']) {
      for (const origin of ['https://example.invalid', 'null', 'http://127.0.0.1:' + b.port]) {
        const status = await new Promise((ok, fail) => {
          const req = http.request({ host: HOST, port: a.port, path: route, method: 'POST',
            headers: { Origin: origin, 'Content-Type': 'application/json' } },
          res => { res.resume(); ok(res.statusCode); });
          req.on('error', fail);
          req.end('{}');
        });
        assert.equal(status, 403, '本机模式不接受其它来源的写请求');
      }
    }
    console.log('PASS: 固定端口冲突、静态首页、中文页面及白名单');

    fs.writeFileSync(path.join(dir, 'data', 'version.json'), '{');
    fs.writeFileSync(path.join(dir, 'data', 'changelog.json'), '{"current_version":"v2.0.0"}');
    for (const expected of ['v2.0.0', game.balance.version]) {
      for (const route of ['/api/health', '/api/balance']) {
        assert.equal(JSON.parse((await get(a.port, route)).body).game_version, expected);
      }
      fs.writeFileSync(path.join(dir, 'data', 'changelog.json'), '{}');
    }
    console.log('PASS: 可选版本文件异常时，依次回退到公告、数值文件');
  } finally {
    for (const s of servers) s.proc.kill();
    await Promise.all(servers.map(s => s.closed));
    if (path.dirname(path.resolve(dir)) === path.resolve(os.tmpdir())) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
