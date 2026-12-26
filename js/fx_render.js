/**
 * fx_render.js —— 斗法高级演出层（纯 Canvas2D，零依赖）。
 *  在 DOM 特效（#bfx-fx）之上铺一块画布，供应 DOM/CSS 不方便做的：
 *  弹道拖尾、冲击波、径向光晕、高密度粒子、打击停帧（hitstop）、舞台震屏。
 *  设计：零业务、无时序断言，全部是"撒一把效果就放走"的纯绘制原语，
 *  是否触发、何时触发由 battle_fx.js 的演出层决定。
 *
 *  2026-09-24 光感升级（V2）：
 *    - 粒子改用离屏预渲染 Sprite 贴图（drawImage + lighter 加色混合），
 *      替代逐粒子的 fillRect/arc，硬边色块 → 柔边辉光光点；
 *    - FX 对象池：粒子对象与 fxns 队列复用，降低 GC 抖动；
 *    - 命中四拍时序：白热核闪 → 十字星芒 → 双层冲击环 + 定向拖影 → 粒子喷发；
 *    - 低成本 Bloom：strong 命中时在低分辨率离屏画"辉光碟"再以 lighter 贴回；
 *    - trail 拖尾三线错位 + 头部光球留尘。
 *
 *  API（演出层调用，其余组件不直接使用）：
 *   mount(stage) / unmount()
 *   avail()                   可画？（非 html.lowfx / prefers-reduced-motion:reduce）
 *   trail(from, to, color)    弹道拖尾线（与 CSS 飞影同为约 0.45s）
 *   hit(x, y, theme, strong, dir)  命中编排：核闪→星芒→冲击环+定向拖影→粒子；dir 为攻击方向角（弧度）
 *   poke(x, y, color)         轻触/克制点（小型光晕 + 几粒碎屑）
 *   shieldPing(x, y, color)   罡罩受击一颤（紧凑环）
 *   burst(x, y, opts)         通用粒子爆点（opts.delay 可让喷发滞后，用于编排）
 *   flash(color)              半秒全场合屏淡闪
 *   stageShake(strong)        rAF 驱动舞台位移震屏（与 DOM 抖动叠加）
 *   hitstop(ms)               打击停帧：冻结本层所有 rAF 推进
 *   spriteOf(type, color)     （供 battle_fx.pBurst 共用）取一张预渲染粒子贴图
 */
(function (g) {
  'use strict';
  g.LS = g.LS || {};

  var stage = null, cv = null, ctx = null;
  var fxns = [], raf = null, lastTs = 0, freezeUntil = 0;
  var shakeRaf = null, shakeEnd = 0, shakeDur = 0, shakeAmp = 0;
  var CAP_PART = 400;               // 桌面端粒子上限（贴图化后 drawImage 更快，260→400）
  var CAP_PART_NARROW = 180;        // 窄屏（<520px）上限（原 120）

  /* ── V2: 粒子对象池（复用字段，减分配） ─────────────── */
  var PART_POOL = [];
  function allocPart() { return PART_POOL.length ? PART_POOL.pop() : {}; }
  function freeParts(list) { for (var i = 0; i < list.length; i++) PART_POOL.push(list[i]); list.length = 0; }

  /* ── V2: 离屏 Sprite 贴图（预渲染柔边辉光，drawImage 替代路径填充） ──
     白色模板先画一次，spriteOf(type,color) 用 source-in 染目标色并缓存，
     粒子颜色都来自少量主题色，LRU 截断防无限增长。 */
  var SPR_LIB = {};
  var SPR_CACHE = {};
  var SPR_CACHE_N = 0;
  var SPR_CACHE_MAX = 48;

  function templateSprite(type) {
    var cv2 = document.createElement('canvas');
    cv2.width = 64; cv2.height = 64;
    var c = cv2.getContext('2d');
    var cx = 32, cy = 32, i, rg;
    if (type === 'dot') {
      // 柔边光点：亮核 → 光晕 → 透明
      rg = c.createRadialGradient(cx, cy, 1, cx, cy, 28);
      rg.addColorStop(0, 'rgba(255,255,255,1)');
      rg.addColorStop(0.22, 'rgba(255,255,255,.72)');
      rg.addColorStop(0.5, 'rgba(255,255,255,.22)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = rg;
      c.beginPath(); c.arc(cx, cy, 28, 0, Math.PI * 2); c.fill();
    } else if (type === 'mist') {
      // 柔波灵气：极软的大光斑
      rg = c.createRadialGradient(cx, cy, 2, cx, cy, 31);
      rg.addColorStop(0, 'rgba(255,255,255,.5)');
      rg.addColorStop(0.4, 'rgba(255,255,255,.18)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = rg;
      c.beginPath(); c.arc(cx, cy, 31, 0, Math.PI * 2); c.fill();
    } else if (type === 'spark') {
      // 拖线火花：水平方向亮条，头部高亮、尾端渐隐（绘制时按速度方向旋转）
      var lg = c.createLinearGradient(6, cy, 58, cy);
      lg.addColorStop(0, 'rgba(255,255,255,0)');
      lg.addColorStop(0.5, 'rgba(255,255,255,.9)');
      lg.addColorStop(0.86, 'rgba(255,255,255,1)');
      lg.addColorStop(1, 'rgba(255,255,255,0)');
      c.strokeStyle = lg;
      c.lineWidth = 8; c.lineCap = 'round';
      c.beginPath(); c.moveTo(8, cy); c.lineTo(58, cy); c.stroke();
      rg = c.createRadialGradient(50, cy, 0, 50, cy, 11);
      rg.addColorStop(0, 'rgba(255,255,255,1)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = rg;
      c.beginPath(); c.arc(50, cy, 11, 0, Math.PI * 2); c.fill();
    } else if (type === 'star') {
      // 十字星芒：横竖 + 斜向四条细棱
      var len = 30, wd = 1.6;
      for (i = 0; i < 4; i++) {
        c.save();
        c.translate(cx, cy);
        c.rotate(i * Math.PI / 4);
        rg = c.createLinearGradient(0, 0, len, 0);
        rg.addColorStop(0, 'rgba(255,255,255,.15)');
        rg.addColorStop(0.6, 'rgba(255,255,255,.95)');
        rg.addColorStop(1, 'rgba(255,255,255,0)');
        c.fillStyle = rg;
        c.fillRect(0, -wd / 2, len, wd);
        c.fillRect(-len, -wd / 2, len, wd);
        c.restore();
      }
    } else {
      // core：白热硬核
      rg = c.createRadialGradient(cx, cy, 0, cx, cy, 16);
      rg.addColorStop(0, 'rgba(255,255,255,1)');
      rg.addColorStop(0.55, 'rgba(255,255,255,.55)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = rg;
      c.beginPath(); c.arc(cx, cy, 16, 0, Math.PI * 2); c.fill();
    }
    return cv2;
  }

  function spriteOf(type, color) {
    var key = (type || 'dot') + ':' + (color || '#ffffff');
    var hit = SPR_CACHE[key];
    if (hit) return hit;
    var base = SPR_LIB[type] || (SPR_LIB[type] = templateSprite(type));
    var cv3 = document.createElement('canvas');
    cv3.width = 64; cv3.height = 64;
    var c = cv3.getContext('2d');
    c.drawImage(base, 0, 0);
    c.globalCompositeOperation = 'source-in';
    c.fillStyle = color || '#ffffff';
    c.fillRect(0, 0, 64, 64);
    c.globalCompositeOperation = 'source-over';
    SPR_CACHE[key] = cv3;
    if (++SPR_CACHE_N > SPR_CACHE_MAX) { SPR_CACHE = {}; SPR_CACHE_N = 1; }   // LRU 截断
    return cv3;
  }

  function dpr() { return Math.min(2, window.devicePixelRatio || 1); }
  function cssW() { return cv ? (cv.width / dpr()) : 0; }
  function cssH() { return cv ? (cv.height / dpr()) : 0; }

  function rgba(hex, a) {
    var h = String(hex || '#fff').replace('#', '');
    if (h.length === 3) {
      h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
    }
    var n = parseInt(h, 16);
    if (isNaN(n)) return 'rgba(255,255,255,' + a + ')';
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  function readable() {
    if (!cv || !ctx) return false;
    var de = document.documentElement;
    if (de && de.classList.contains('lowfx')) return false;
    var rm = window.matchMedia && window.matchMedia('(prefers-reduced-motion:reduce)');
    if (rm && rm.matches) return false;
    return true;
  }

  function sizeCanvas() {
    if (!stage || !cv) return;
    var w = stage.clientWidth || 300;
    var h = stage.clientHeight || 200;
    var p = dpr();
    if (cv.width !== Math.round(w * p) || cv.height !== Math.round(h * p)) {
      cv.width = Math.round(w * p);
      cv.height = Math.round(h * p);
    }
    ctx = cv.getContext('2d');
    ctx.setTransform(p, 0, 0, p, 0, 0);
  }

  function clearAll() {
    if (!ctx || !cv) return;
    ctx.clearRect(0, 0, cssW(), cssH());
  }

  function onWinResize() { if (cv && ctx) sizeCanvas(); }   // 窗口/横竖屏变化时重排画布

  function partCount() {
    var n = 0;
    for (var i = 0; i < fxns.length; i++) {
      var f = fxns[i];
      if (f.parts) n += f.parts.length;
    }
    return n;
  }

  function narrow() { return stage ? stage.clientWidth < 520 : false; }

  function wake() {
    if (!readable()) return;
    if (!raf) { lastTs = 0; raf = requestAnimationFrame(tick); }
  }

  function pushFxn(f) { fxns.push(f); wake(); }

  /* ── rAF 主循环：单数组原地双缓冲（写索引回填，免每帧重建）；在 delay 未到前存活 ── */
  function tick(ts) {
    raf = null;
    if (!readable()) return;
    var dt = Math.min(40, (ts && !isNaN(ts) && lastTs ? ts - lastTs : 16));
    lastTs = ts;
    if (ts < freezeUntil) { raf = requestAnimationFrame(tick); return; }   // hitstop 冻结
    if (shakeRaf) shakeStep(ts);
    clearAll();
    var n = 0;
    for (var i = 0; i < fxns.length; i++) {
      var f = fxns[i];
      if (f.delay > 0) { f.delay -= dt; fxns[n++] = f; continue; }   // 未到开演时刻，保留待播
      f.t += dt;
      if (f.t >= f.life) { if (f.parts) freeParts(f.parts); continue; }   // 回收粒子对象
      f.draw(ctx, Math.max(0, f.t / f.life), dt);
      fxns[n++] = f;
    }
    fxns.length = n;
    if (fxns.length || shakeRaf) raf = requestAnimationFrame(tick);
    else { lastTs = 0; clearAll(); }
  }

  /* ── 震屏（舞台 transform，独立 rAF） ───────────────── */
  function shakeStep(ts) {
    if (!stage || ts >= shakeEnd) {
      if (stage) stage.style.transform = '';
      shakeRaf = null;
      if (!fxns.length) clearAll();
      return;
    }
    var remain = Math.max(0, (shakeEnd - ts) / shakeDur);
    var a = shakeAmp * remain;
    stage.style.transform = 'translate(' + (Math.random() * 2 - 1) * a + 'px,' +
      (Math.random() * 2 - 1) * a + 'px)';
    shakeRaf = requestAnimationFrame(shakeStep);
  }

  function stageShake(strong) {
    if (!stage) return;
    if (shakeRaf) { shakeEnd = Math.max(shakeEnd, performance.now() + (strong ? 260 : 180)); return; }
    shakeAmp = strong ? 4 : 2;
    shakeDur = strong ? 260 : 180;
    shakeEnd = performance.now() + shakeDur;
    shakeRaf = requestAnimationFrame(shakeStep);
  }

  function hitstop(ms) {
    if (!readable()) return;
    freezeUntil = performance.now() + Math.max(0, (ms | 0) || 0);
    if (!raf) raf = requestAnimationFrame(tick);
  }

  /* ── V2: 低成本 Bloom（辉光碟）──
     strong 命中时在低分辨率离屏画一碟主题色辉光，模糊后以 lighter 贴回主画布并扩张淡出。
     窄屏/lowfx 直接跳过（走纯 lighter 辉光，见 hit 的 mist 层）。 */
  var bloomCan = null, bloomOff = false;

  function makeBloom(x, y, colors) {
    if (bloomOff || narrow() || !stage || !cv) return;
    var w = Math.max(90, Math.min(cssW() * 0.5, 220));
    bloomCan = document.createElement('canvas');
    bloomCan.width = Math.round(w);
    bloomCan.height = Math.round(w);
    var bc = bloomCan.getContext('2d');
    var cxx = w / 2, cyy = w / 2, i;
    for (i = 0; i < colors.length; i++) {
      var rg = bc.createRadialGradient(cxx, cyy, 2, cxx, cyy, w * 0.5);
      rg.addColorStop(0, rgba(colors[i], 0.26));
      rg.addColorStop(1, rgba(colors[i], 0));
      bc.fillStyle = rg;
      bc.beginPath(); bc.arc(cxx, cyy, w * 0.5, 0, Math.PI * 2); bc.fill();
    }
    if ('filter' in bc) {   // 能力检测：不支持 blur 的环境退化为纯渐变碟
      bc.filter = 'blur(' + Math.max(2, Math.round(w / 56)) + 'px)';
      bc.drawImage(bloomCan, 0, 0);
      bc.filter = 'none';
    }
    pushFxn({
      t: 0, life: 460, x: x, y: y,
      draw: function (c, k) {
        if (!bloomCan) return;
        var sc = 1 + 0.34 * k;
        c.globalCompositeOperation = 'lighter';
        c.globalAlpha = (1 - k * 0.55) * 0.9;
        var w2 = bloomCan.width * sc, h2 = bloomCan.height * sc;
        c.drawImage(bloomCan, this.x - w2 / 2, this.y - h2 / 2, w2, h2);
        c.globalAlpha = 1;
        c.globalCompositeOperation = 'source-over';
      }
    });
  }

  /* ── V2: 贴图化粒子绘制 ───────────────────────────── */
  function drawParticle(c, p, kk) {
    var spr = spriteOf(p.shape === 'spark' ? 'spark' : p.shape === 'star' ? 'star' : p.shape === 'mist' ? 'mist' : 'dot', p.col);
    var s = p.size * (1.35 + 0.5 * kk);
    c.globalAlpha = kk < 0.25 ? kk / 0.25 : 1;
    if (p.shape === 'spark') {
      c.save();
      c.translate(p.x, p.y);
      c.rotate(Math.atan2(p.vy, p.vx) + Math.PI / 2);
      c.drawImage(spr, -s, -s / 4, s * 2, s / 2);
      c.restore();
    } else if (p.shape === 'star') {
      c.save();
      c.translate(p.x, p.y);
      c.rotate(p.rot || 0);
      c.drawImage(spr, -s, -s, s * 2, s * 2);
      c.restore();
    } else {
      c.drawImage(spr, p.x - s, p.y - s, s * 2, s * 2);   // dot / mist 免 save/restore
    }
    c.globalAlpha = 1;
  }

  /* ── 弹道拖尾：主线 + 两条错位副线（慢速回摆模拟螺旋）+ 头部光球留尘 ── */
  function trail(from, to, color) {
    if (!readable()) return;
    var ang = Math.atan2(to.y - from.y, to.x - from.x);
    pushFxn({
      t: 0, life: 480, from: from, to: to, color: color,
      draw: function (c, k) {
        var e = k * k;
        var hx = this.from.x + (this.to.x - this.from.x) * e;
        var hy = this.from.y + (this.to.y - this.from.y) * e;
        if (k < 0.05) return;
        var fad = k < 0.55 ? k / 0.55 : (1 - k) / 0.45;
        if (fad <= 0) return;
        c.globalCompositeOperation = 'lighter';
        var off = Math.sin(k * Math.PI * 2.2) * 7;
        var g = c.createLinearGradient(this.from.x, this.from.y, hx, hy);
        g.addColorStop(0, rgba(this.color, 0));
        g.addColorStop(1, rgba(this.color, fad * 0.75));
        c.strokeStyle = g;
        c.lineWidth = 4;
        c.lineCap = 'round';
        c.beginPath(); c.moveTo(this.from.x, this.from.y); c.lineTo(hx, hy); c.stroke();
        c.lineWidth = 1.8;
        c.globalAlpha = fad * 0.5;
        for (var s2 = 0; s2 < 2; s2++) {
          var px = Math.cos(ang + Math.PI / 2) * off * (s2 ? -1 : 1);
          var py = Math.sin(ang + Math.PI / 2) * off * (s2 ? -1 : 1);
          c.beginPath();
          c.moveTo(this.from.x + px * 0.4, this.from.y + py * 0.4);
          c.quadraticCurveTo(
            this.from.x + px, this.from.y + py,
            hx + px, hy + py);
          c.stroke();
        }
        c.globalAlpha = 1;
        var rg = c.createRadialGradient(hx, hy, 0, hx, hy, 13);
        rg.addColorStop(0, rgba(this.color, fad * 0.6));
        rg.addColorStop(1, rgba(this.color, 0));
        c.fillStyle = rg;
        c.beginPath(); c.arc(hx, hy, 13, 0, Math.PI * 2); c.fill();
        c.globalCompositeOperation = 'source-over';
      }
    });
  }

  /* ── V2: 贴图化粒子爆点（对象池，opts.delay 用于命中编排滞后喷发） ── */
  function burst(x, y, opts) {
    if (!readable()) return;
    var o = opts || {};
    var n = Math.max(1, (o.count | 0) || 10);
    var cap = narrow() ? CAP_PART_NARROW : CAP_PART;
    var rest = Math.max(0, cap - partCount());
    if (n > rest) n = rest;
    if (n <= 0) return;
    var cols = o.colors || ['#ffe9b8', '#e88a4a'];
    var power = typeof o.power === 'number' ? o.power : 0.5;
    var gr = typeof o.gravity === 'number' ? o.gravity : -160;
    var spr = typeof o.spread === 'number' ? o.spread : Math.PI;
    var smin = o.sizes && o.sizes[0] != null ? o.sizes[0] : 2;
    var smax = o.sizes && o.sizes[1] != null ? o.sizes[1] : 4.5;
    var lmin = o.life && o.life[0] != null ? o.life[0] : 420;
    var lmax = o.life && o.life[1] != null ? o.life[1] : 860;
    var shapes = o.shapes || (narrow() ? ['dot'] : ['dot', 'spark']);
    var parts = [];
    var i, p, a, sp, sh2;
    for (i = 0; i < n; i++) {
      a = -Math.PI / 2 + (Math.random() - 0.5) * spr * 2;
      sp = 30 + Math.random() * 110 * power;
      p = allocPart();
      p.x = x + (Math.random() - 0.5) * 6;
      p.y = y + (Math.random() - 0.5) * 6;
      p.vx = Math.cos(a) * sp;
      p.vy = Math.sin(a) * sp;
      p.size = smin + Math.random() * (smax - smin);
      p.col = cols[(Math.random() * cols.length) | 0];
      p.life = lmin + Math.random() * (lmax - lmin);
      p.t = 0;
      p.grav = gr * (0.6 + Math.random() * 0.8);
      sh2 = shapes[(Math.random() * shapes.length) | 0];
      p.shape = sh2 === 'spark' ? 'spark' : sh2 === 'star' ? 'star' : sh2 === 'mist' ? 'mist' : 'dot';
      p.rot = Math.random() * Math.PI;
      parts.push(p);
    }
    var lifeMax = parts[0].life;
    for (i = 1; i < parts.length; i++) if (parts[i].life > lifeMax) lifeMax = parts[i].life;
    pushFxn({
      t: 0, delay: Math.max(0, (o.delay | 0) || 0), life: lifeMax + 120, parts: parts,
      draw: function (c, k, dt) {
        var j, q;
        for (j = 0; j < this.parts.length; j++) {
          q = this.parts[j];
          if (this.t >= q.life) continue;
          var kk = 1 - this.t / q.life;
          if (kk <= 0) continue;
          q.vy += q.grav * dt / 1000;
          q.x += q.vx * dt / 1000;
          q.y += q.vy * dt / 1000;
          drawParticle(c, q, kk);
        }
        c.globalAlpha = 1;
      }
    });
  }

  /* ── V2: 命中四拍编排 ──────────────────────────────
      拍1 白热核闪（0ms）  → 拍2 十字星芒（+25ms）
      拍3 双层冲击环 + 定向拖影（+70ms；dir 为攻击方向角，缺省沿横轴）→ 拍4 粒子喷发（+130ms）
      strong 另叠一层柔边灵气波与 Bloom 辉光碟。 */
  function hit(x, y, theme, strong, dir) {
    if (!readable()) return;
    var a = (theme && theme[0]) || '#ffe9b8';
    var b = (theme && theme[1]) || '#e88a4a';
    var s = !!strong;
    var R = s ? 64 : 44;
    var d = typeof dir === 'number' ? dir : Math.atan2(0, x < cssW() / 2 ? -1 : 1);
    if (s) makeBloom(x, y, [a, b]);

    pushFxn({                                   // 拍1 白热核闪：硬核 + 主题色辉光
      t: 0, life: 170,
      draw: function (c, k) {
        var rr = 9 + 20 * k;
        var g2 = c.createRadialGradient(x, y, 0, x, y, rr);
        g2.addColorStop(0, 'rgba(255,255,255,' + (1 - k) * 0.95 + ')');
        g2.addColorStop(1, 'rgba(255,255,255,0)');
        c.fillStyle = g2;
        c.beginPath(); c.arc(x, y, rr, 0, Math.PI * 2); c.fill();
        c.globalCompositeOperation = 'lighter';
        var g3 = c.createRadialGradient(x, y, 0, x, y, R * (0.4 + 0.6 * k));
        g3.addColorStop(0, rgba(a, (1 - k) * (s ? 0.6 : 0.45)));
        g3.addColorStop(1, rgba(a, 0));
        c.fillStyle = g3;
        c.beginPath(); c.arc(x, y, R * (0.4 + 0.6 * k), 0, Math.PI * 2); c.fill();
        c.globalCompositeOperation = 'source-over';
      }
    });

    pushFxn({                                   // 拍2 十字星芒：两条棱线自中心拉开并旋转
      t: 0, delay: 25, life: 250,
      draw: function (c, k) {
        var len = 10 + (R + 30) * k * k;
        c.globalCompositeOperation = 'lighter';
        c.globalAlpha = (1 - k) * (s ? 0.95 : 0.8);
        c.lineWidth = 2.2;
        c.strokeStyle = a;
        c.lineCap = 'round';
        for (var rr2 = 0; rr2 < 2; rr2++) {
          c.save();
          c.translate(x, y);
          c.rotate(d + Math.PI / 2 + rr2 * Math.PI / 2 + k * 0.7);
          c.beginPath();
          c.moveTo(-len, 0); c.lineTo(len, 0);
          c.stroke();
          c.restore();
        }
        c.globalCompositeOperation = 'source-over';
        c.globalAlpha = 1;
      }
    });

    for (var w = 0; w < (s ? 3 : 2); w++) pushFxn({  // 拍3a 双层冲击环
      t: 0, delay: 70, life: 400,
      draw: function (c, k) {
        var r0 = 6 + w * 8;
        var r = r0 + (R - r0 + (s ? 12 : 0)) * k * k;
        c.globalAlpha = (1 - k) * (s ? 0.9 : 0.72);
        c.strokeStyle = b;
        c.lineWidth = s ? 3.4 : 2.6;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.stroke();
        if (s && k > 0.5) {
          c.globalAlpha = (1 - k) * 0.5;
          c.beginPath();
          c.arc(x, y, r - 5, 0, Math.PI * 2);
          c.stroke();
        }
        c.globalAlpha = 1;
      }
    });

    pushFxn({                                   // 拍3b 定向拖影：沿攻击方向的扇形刃光
      t: 0, delay: 70, life: 320,
      draw: function (c, k) {
        var rr0 = 6 + (R + 26) * k;
        c.globalCompositeOperation = 'lighter';
        var g4 = c.createRadialGradient(x, y, 0, x, y, rr0);
        g4.addColorStop(0, rgba(a, (1 - k) * (s ? 0.5 : 0.34)));
        g4.addColorStop(0.7, rgba(b, (1 - k) * 0.3));
        g4.addColorStop(1, rgba(a, 0));
        c.fillStyle = g4;
        c.beginPath();
        c.arc(x, y, rr0, d - 0.62, d + 0.62);   // 以攻击方向为中心的扇形
        c.closePath();
        c.fill();
        // 指向性短刃线（强化"被打飞"方向）
        c.globalAlpha = (1 - k) * 0.55;
        c.lineWidth = 2;
        c.strokeStyle = b;
        c.beginPath();
        for (var tt = -2; tt <= 2; tt++) {
          var aa2 = d + tt * 0.3;
          c.moveTo(x + Math.cos(aa2) * rr0 * 0.35, y + Math.sin(aa2) * rr0 * 0.35);
          c.lineTo(x + Math.cos(aa2) * rr0 * 0.85, y + Math.sin(aa2) * rr0 * 0.85);
        }
        c.stroke();
        c.globalAlpha = 1;
        c.globalCompositeOperation = 'source-over';
      }
    });

    if (s) pushFxn({                            // strong 额外柔波，把爆点"鼓起来"
      t: 0, delay: 30, life: 380,
      draw: function (c, k) {
        var spr2 = spriteOf('mist', a);
        var s2 = (R + 36) * (0.6 + 0.55 * k);
        c.globalCompositeOperation = 'lighter';
        c.globalAlpha = (1 - k) * 0.55;
        c.drawImage(spr2, x - s2, y - s2, s2 * 2, s2 * 2);
        c.globalCompositeOperation = 'source-over';
        c.globalAlpha = 1;
      }
    });

    burst(x, y, s ? {
      count: 26, colors: [a, b, a], power: 0.8,
      gravity: -130, spread: Math.PI, sizes: [2, 4.5], life: [460, 920], delay: 130, shapes: ['dot', 'spark', 'star']
    } : {
      count: 14, colors: [a, b], power: 0.5,
      gravity: -150, spread: Math.PI, sizes: [1.6, 3.6], life: [380, 780], delay: 130
    });
  }

  /* ── 轻触 / 克制点 ─────────────────────────────── */
  function poke(x, y, color) {
    if (!readable()) return;
    var a = '#ffffff';
    pushFxn({
      t: 0, life: 230,
      draw: function (c, k) {
        var r = 5 + 20 * k;
        var g = c.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, rgba(a, 0.35));
        g.addColorStop(1, rgba(a, 0));
        c.fillStyle = g;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
        c.globalAlpha = (1 - k) * 0.6;
        c.strokeStyle = color || '#ffffff';
        c.lineWidth = 2;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.stroke();
        c.globalAlpha = 1;
      }
    });
    burst(x, y, { count: 5, colors: [color || '#ffffff', '#ffffff'], power: 0.35, gravity: -120, sizes: [1.2, 2.4], life: [300, 520] });
  }

  /* ── 罡罩受击一颤 ──────────────────────────────── */
  function shieldPing(x, y, color) {
    if (!readable()) return;
    pushFxn({
      t: 0, life: 250,
      draw: function (c, k) {
        var r = 4 + 15 * k;
        c.globalAlpha = (1 - k) * 0.85;
        c.strokeStyle = color || '#a8d8f0';
        c.lineWidth = 2.2;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.stroke();
        c.globalAlpha = 1;
      }
    });
  }

  /* ── 全场合屏淡闪 ──────────────────────────────── */
  function flash(color) {
    if (!readable()) return;
    pushFxn({
      t: 0, life: 200,
      draw: function (c, k) {
        c.fillStyle = rgba(color || '#ffffff', (1 - k) * 0.5);
        c.fillRect(0, 0, cssW(), cssH());
      }
    });
  }

  function mount(el) {
    unmount();
    stage = el;
    if (!stage) return;
    cv = document.createElement('canvas');
    cv.className = 'bfx-fxrender';
    cv.setAttribute('aria-hidden', 'true');
    stage.appendChild(cv);
    sizeCanvas();
    window.addEventListener('resize', onWinResize);
  }

  function unmount() {
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    if (shakeRaf) cancelAnimationFrame(shakeRaf);
    shakeRaf = null;
    if (fxns.length) {               // 卸妆时把未播完的粒子对象收回池
      for (var i = 0; i < fxns.length; i++) if (fxns[i].parts) freeParts(fxns[i].parts);
    }
    fxns = [];
    bloomCan = null;
    window.removeEventListener('resize', onWinResize);
    if (stage) stage.style.transform = '';
    if (cv && cv.parentNode) cv.parentNode.removeChild(cv);
    stage = null; cv = null; ctx = null; lastTs = 0; freezeUntil = 0;
  }

  g.LS.fxStage = {
    mount: mount,
    unmount: unmount,
    avail: function () { return !!cv && !!ctx && readable(); },
    trail: trail,
    hit: hit,
    poke: poke,
    shieldPing: shieldPing,
    burst: burst,
    flash: flash,
    stageShake: stageShake,
    hitstop: hitstop,
    spriteOf: spriteOf
  };
})(window);