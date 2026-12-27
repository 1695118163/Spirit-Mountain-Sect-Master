#!/usr/bin/env node
'use strict';
// node tools/build-offline.js <新文件.html>    或    node tools/build-offline.js --test
const fs = require('node:fs');
const path = require('node:path');
const root = fs.realpathSync(path.resolve(__dirname, '..'));
const scripts = [
  'util', 'ferry-rules', 'ferry', 'state', 'economy', 'path', 'disciples', 'realm', 'events', 'llm', 'save', 'save-panel',
  'mapart', 'ui', 'ambient', 'fx_render', 'battle_fx', 'battle', 'trial', 'quest', 'market', 'page', 'tick', 'boot'
].map(name => 'js/' + name + '.js');
const styles = ['css/main.css', 'css/ms-upgrade.css', 'css/settings.css', 'css/ferry.css'];
const allowed = new Set([...scripts, ...styles, 'js/guidance.js', 'js/landscape.js', 'css/cultivation.css']);

function read(file) {
  const full = path.join(root, file);
  if (fs.realpathSync(full) !== full) throw new Error('不能跟随资源链接 ' + file);
  return fs.readFileSync(full, 'utf8');
}

// 只读与 boot.js 对应的 12 份公开游戏数据，不扫描目录。
function data() {
  const json = name => JSON.parse(read('data/' + name + '.json'));
  const balance = json('balance');
  for (const name of ['pills', 'help', 'cultivation', 'levels', 'story', 'offline_events', 'disciples']) {
    balance[name] = json(name);
  }
  return {
    balance, events: json('events'), chains: json('chains').chains,
    changelog: json('changelog'), version: json('version').version, codexHtml: read('修炼体系一览.html')
  };
}

function inline(file, tag) {
  if (!allowed.has(file) || !file.endsWith(tag === 'style' ? '.css' : '.js')) {
    throw new Error('不在离线资源清单中 ' + file);
  }
  let source = read(file);
  if (new RegExp('</' + tag + '\\b', 'i').test(source)) throw new Error('资源含未转义的闭合标签 ' + file);
  if (tag === 'style') {
    if (file === 'css/cultivation.css') {
      source = source.replace(/url\("\.\.\/art\/(day|night|xie)\.webp"\)/g, (_, name) => {
        const full = path.join(root, 'art', name + '.webp');
        if (fs.realpathSync(full) !== full) throw new Error('画卷路径无效');
        const data = fs.readFileSync(full);
        if (data.toString('ascii', 8, 12) !== 'WEBP') throw new Error('画卷格式不符');
        return 'url("data:image/webp;base64,' + data.toString('base64') + '")';
      });
    }
    for (const [, , url] of source.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi)) {
      if (!/^(data:|#)/i.test(url)) throw new Error('离线样式含外部资源 ' + file);
    }
    if (/@import\b/i.test(source)) throw new Error('离线样式不能使用 @import ' + file);
  }
  return '<' + tag + ' data-source="' + file + '">\n' + source + '\n</' + tag + '>';
}

function build(index) {
  const license = read('LICENSE').trim();
  if (license.includes('-->') || !index.includes('<meta charset="utf-8">')) throw new Error('无法安全嵌入许可或游戏数据');
  // 以首页的出现顺序为准。脚本位于 body 末尾，逐一内联执行，跳过开发调试入口。
  const seen = new Set();
  const asset = (file, tag) => {
    if (seen.has(file)) throw new Error('重复引用 ' + file);
    seen.add(file);
    return inline(file, tag);
  };
  const html = index
    .replace(/<link\s+rel="stylesheet"\s+href="([^"]+)"\s*\/?>/gi, (_, file) => asset(file, 'style'))
    .replace(/<script\s+defer\s+src="([^"]+)">\s*<\/script>/gi,
      (_, file) => file === 'js/dev.js' ? '' : asset(file, 'script'));
  for (const file of [...styles, ...scripts]) if (!seen.has(file)) throw new Error('入口缺少资源 ' + file);
  if (/<script\b[^>]*\bsrc\s*=|<link\b[^>]*stylesheet/i.test(html)) throw new Error('尚有未内联的脚本或样式');
  const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; " +
    "frame-src blob: data:; media-src blob: data:; connect-src 'none'; base-uri 'none'; form-action 'none'";
  const payload = JSON.stringify({ offlineOnly: true, offlineData: data() }).replace(/</g, '\\u003c');
  return html.replace('<meta charset="utf-8">', match => match +
    '\n<meta http-equiv="Content-Security-Policy" content="' + policy + '">' +
    '\n<!--\n' + license + '\n-->' +
    '\n<script>window.LS = ' + payload + ';</script>');
}

function test() {
  const assert = require('node:assert/strict');
  const vm = require('node:vm');
  const index = read('index.html'), html = build(index);
  const order = [...index.matchAll(/(?:src|href)="((?:css|js)\/[^"]+)"/g)].map(m => m[1]).filter(f => f !== 'js/dev.js');
  assert.deepEqual([...html.matchAll(/data-source="((?:css|js)\/[^"]+)"/g)].map(m => m[1]), order);
  assert.ok(html.includes(read('LICENSE').trim()));
  if (index.includes('css/cultivation.css')) assert.equal((html.match(/data:image\/webp;base64,/g) || []).length, 3);
  const payload = html.match(/<script>window\.LS = (.+?);<\/script>/)[1];
  assert.deepEqual(JSON.parse(payload), { offlineOnly: true, offlineData: data() });
  assert.ok(!payload.includes('<') && !html.includes('data-source="js/dev.js"'));
  for (const [, code] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) new vm.Script(code);
  for (const file of ['server.js', 'config.json', 'data/feedback.jsonl', '../js/boot.js', 'js/dev.js']) {
    assert.throws(() => inline(file, 'script'), /不在离线资源清单/);
  }
  console.log('PASS 离线资源、数据、脚本语法及白名单检查');
}

try {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--test') test();
  else {
    if (args.length !== 1 || !/\.html$/i.test(args[0])) throw new Error('请指定一个新文件，例如 node tools/build-offline.js 试玩.html');
    const output = path.resolve(args[0]);
    fs.writeFileSync(output, build(read('index.html')), { encoding: 'utf8', flag: 'wx' });
    console.log('已生成 ' + output);
  }
} catch (e) {
  console.error(e.code === 'EEXIST' ? '目标已存在，请换一个文件名。' : e.message);
  process.exitCode = 1;
}
