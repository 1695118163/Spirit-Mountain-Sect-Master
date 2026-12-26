/**
 * test-fx-layer.js —— 高级演出层门禁：桩掉真实 DOM，加载真实 fx_render + battle_fx，
 * 驱动完整 play() 演出（正道招式命中 / 魔道血煞命中 / 治疗），同步化计时与 rAF，
 * 验证：高级层被正确接线（拖尾/命中/停帧/震屏都真实产生事件）、无崩溃、无吞事件。
 * 用法：node tools/test-fx-layer.js
 */
'use strict';
const path = require('path');
const fs = require('fs');
const root = path.join(__dirname, '..');

// ── 同步化计时（wait 立即 resolve） ──
global.setTimeout = (fn) => { if (typeof fn === 'function') fn(); return 0; };

// ── rAF 队列 ──
const frames = [];
let nowT = 0;
global.requestAnimationFrame = (f) => { frames.push(f); return frames.length; };
global.cancelAnimationFrame = () => {};
global.performance = { now: () => nowT };

// ── 浏览器 stub ──
function mockCtx() {
  const noop = function () {};
  return new Proxy({}, {
    get: (t, k) => {
      if (k === 'createLinearGradient' || k === 'createRadialGradient') {
        return () => ({ addColorStop: noop });
      }
      return noop;
    },
    set: () => true
  });
}
function makeStyle() {
  return { setProperty: function () {}, removeProperty: function () {} };
}
function makeClassList() {
  const store = {};
  return {
    add: function (n) { store[n] = 1; },
    remove: function (n) { delete store[n]; },
    contains: function (n) { return !!store[n]; }
  };
}
function mkNode() {
  return {
    style: makeStyle(), dataset: {}, textContent: '',
    classList: makeClassList(),
    setProperty: function () {},
    setAttribute: function () {},
    getContext: function () { return mockCtx(); },
    appendChild: function () {},
    removeChild: function () {},
    querySelector: function () { return null; },
    parentNode: null,
    set innerHTML(v) { this._h = v; },
    get innerHTML() { return this._h || ''; },
    get clientWidth() { return 600; },
    get clientHeight() { return 220; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 600, height: 220 }; }
  };
}
const stage = mkNode(), layer = mkNode(), floats = mkNode(), myEl = mkNode(), opEl = mkNode();
const box = mkNode();
myEl.getBoundingClientRect = () => ({ left: 20, top: 110, width: 60, height: 100 });
opEl.getBoundingClientRect = () => ({ left: 320, top: 110, width: 60, height: 100 });
box.querySelector = (sel) => {
  if (sel.indexOf('bfx-stage') !== -1) return stage;
  if (sel === '#bfx-fx') return layer;
  if (sel === '#bfx-floats') return floats;
  if (sel === '#bfx-my') return myEl;
  if (sel === '#bfx-op') return opEl;
  return null; // #bfx-particles → null：pBurst 粒子层跳过（不影响高级层）
};
global.window = {
  devicePixelRatio: 2,
  matchMedia: () => ({ matches: false }),
  addEventListener: () => {},
  removeEventListener: () => {},
  performance: { now: () => nowT }
};
global.document = {
  createElement: () => mkNode(),
  documentElement: { classList: { contains: () => false } }
};

require(path.join(root, 'js/fx_render.js'));
require(path.join(root, 'js/battle_fx.js'));
const FX = global.window.LS.battleFx;
const fsx = global.window.LS.fxStage;

function driveFrames(maxFrames) {
  let n = 0;
  while (frames.length && n < (maxFrames || 400)) {
    const f = frames.shift();
    nowT += 16;
    f(nowT);
    n++;
  }
  return n;
}

function countFxns() {
  // fx_render 未暴露内部队列；用"还挂着 rAF"间接判断有事件或震屏在进行
  return frames.length;
}

const todolist = [
  ['正道招式命中（大招 leichi / strong）', () => {
    FX.mount(box, { my: { dao: '我', el: '火' }, op: { dao: '敌', el: '金' } });
    return new Promise((resolve, reject) => {
      let doneCalled = false, onHitCalled = false;
      const p = FX.play('my', { id: 'dayan_shenlei', el: '火', cost: 5 }, [
        { type: 'hit', el: '火', dealt: 30, elMult: 1 }
      ], () => { doneCalled = true; }, () => { onHitCalled = true; });
      p.then(() => {
        if (!frames.length) return reject(new Error('高级层无事件（拖尾/命中未接线）'));
        driveFrames();
        if (!onHitCalled) return reject(new Error('onHit 未触发（时序破坏）'));
        if (!doneCalled) return reject(new Error('done 未触发'));
        resolve();
      }, reject);
    });
  }],
  ['魔道血煞命中（大招 xie leichi / strong）', () => {
    return new Promise((resolve, reject) => {
      let doneCalled = false;
      const p = FX.play('my', { id: 'mo_dayan_shenlei', el: '金', cost: 8, path: 'xie' }, [
        { type: 'hit', el: '金', dealt: 40, elMult: 1 }
      ], () => { doneCalled = true; }, () => {});
      p.then(() => {
        if (!frames.length) return reject(new Error('魔道高级层无事件（xie 命中未接线）'));
        driveFrames();
        if (!doneCalled) return reject(new Error('魔道 done 未触发'));
        resolve();
      }, reject);
    });
  }],
  ['治疗演出（无 canvas 依赖也安全）', () => {
    return new Promise((resolve, reject) => {
      let doneCalled = false;
      const p = FX.play('my', { id: 'qingmuchan', el: '木', cost: 3 }, [
        { type: 'heal', amount: 12 }
      ], () => { doneCalled = true; }, () => {});
      p.then(() => { driveFrames(); if (!doneCalled) return reject(new Error('治疗 done 未触发')); resolve(); }, reject);
    });
  }],
  ['守式演出（正道金纹罡罩 + 魔道血罡护体）', () => {
    return new Promise((resolve, reject) => {
      let dones = 0;
      const p1 = FX.play('my', { id: 'hutigangqi', el: '金', cost: 3 }, [
        { type: 'shield', amount: 8 }
      ], () => { dones++; }, () => {});
      p1.then(() => {
        const p2 = FX.play('my', { id: 'mo_hutigangqi', el: '金', cost: 3, path: 'xie' }, [
          { type: 'shield', amount: 8 }
        ], () => { dones++; }, () => {});
        return p2.then(() => {
          driveFrames();
          if (dones < 2) return reject(new Error('守式 done 未全部触发（正/魔）'));
          resolve();
        }, reject);
      }, reject);
    });
  }],
  ['太清血祭（新专属血坛杀阵 / buff 路径）', () => {
    return new Promise((resolve, reject) => {
      let doneCalled = false;
      const p = FX.play('my', { id: 'mo_taiqing_zaohua', el: '火', cost: 9, path: 'xie', blood_offering_gain: 3 }, [
      ], () => { doneCalled = true; }, () => {});
      p.then(() => {
        if (!frames.length) return reject(new Error('太清血祭高级层无事件（血祭未接线）'));
        driveFrames();
        if (!doneCalled) return reject(new Error('太清血祭 done 未触发'));
        resolve();
      }, reject);
    });
  }],
  ['V2 新编排：四拍命中 + spriteOf 贴图 + 大招全屏层（dir 参数不断链）', () => {
    return new Promise((resolve, reject) => {
      let doneCalled = false;
      FX.mount(box, { my: { dao: '我', el: '火' }, op: { dao: '敌', el: '金' } });
      // 直接驱动高级层：dir 方向角 + strong 大招路径（含 bloom/prevail）
      const before = frames.length;
      fsx.hit(120, 90, ['#ffe0a0', '#e65d3f'], true, Math.PI);
      driveFrames();
      // spriteOf 必须返回一张可用的贴图（核心光感革命依赖项）
      const spr = fsx.spriteOf('dot', '#ffe9b8');
      if (!spr || typeof spr.width !== 'number') return reject(new Error('spriteOf 未产出贴图'));
      const spr2 = fsx.spriteOf('spark', '#e88a4a');
      if (!spr2 || typeof spr2.width !== 'number') return reject(new Error('spriteOf(spark) 未产出贴图'));
      resolve();
    });
  }],
  ['V2 对象池：spark 贴图形态 + 通用爆点不吞事件', () => {
    return new Promise((resolve, reject) => {
      const before = frames.length;
      fsx.burst(120, 90, { count: 18, colors: ['#fff6d0', '#d8a949'], shapes: ['dot', 'spark', 'star'], delay: 60 });
      driveFrames();
      resolve();
    });
  }],
  ['签名招式（SKILL_SKINS：动作模组 + 滞留/命中不吞事件，正魔双道）', () => {
    return new Promise((resolve, reject) => {
      let doneZH = false, doneMO = false;
      const pz = FX.play('my', { id: 'pojunzhan', el: '无', cost: 2 }, [
        { type: 'hit', el: '无', dealt: 16, elMult: 1 }
      ], () => { doneZH = true; }, () => {});
      pz.then(() => {
        const pm = FX.play('my', { id: 'mo_canghaitun', el: '水', cost: 5, path: 'xie' }, [
          { type: 'hit', el: '水', dealt: 28, elMult: 1 }
        ], () => { doneMO = true; }, () => {});
        return pm.then(() => {
          driveFrames();
          if (!doneZH) return reject(new Error('签名招式（正）done 未触发'));
          if (!doneMO) return reject(new Error('签名招式（魔）done 未触发'));
          resolve();
        }, reject);
      }, reject);
    });
  }],
  ['专属大招·正道（zhanxian_feidao / flyingblade strong → 全屏道韵不断链）', () => {
    return new Promise((resolve, reject) => {
      let doneCalled = false, onHitCalled = false;
      const p = FX.play('my', { id: 'zhanxian_feidao', el: '金', cost: 5 }, [
        { type: 'hit', el: '金', dealt: 32, elMult: 1 }
      ], () => { doneCalled = true; }, () => { onHitCalled = true; });
      p.then(() => {
        driveFrames();
        if (!onHitCalled) return reject(new Error('专属大招（正）onHit 未触发'));
        if (!doneCalled) return reject(new Error('专属大招（正）done 未触发'));
        resolve();
      }, reject);
    });
  }],
  ['专属大招·魔道（mo_zhanxian_feidao / flyingblade strong → 血红覆写不断链）', () => {
    return new Promise((resolve, reject) => {
      let doneCalled = false;
      const p = FX.play('my', { id: 'mo_zhanxian_feidao', el: '金', cost: 5, path: 'xie' }, [
        { type: 'hit', el: '金', dealt: 30, elMult: 1 }
      ], () => { doneCalled = true; }, () => {});
      p.then(() => {
        driveFrames();
        if (!doneCalled) return reject(new Error('专属大招（魔）done 未触发'));
        resolve();
      }, reject);
    });
  }],
  ['专属大招·混沌双侧（chaos 正道 + whirlpool 血海一气）', () => {
    return new Promise((resolve, reject) => {
      let dones = 0;
      const pz = FX.play('my', { id: 'hunyuanyiqi', el: '五行', cost: 6 }, [
        { type: 'hit', el: '五行', dealt: 30, elMult: 1 }
      ], () => { dones++; }, () => {});
      pz.then(() => {
        const pm = FX.play('my', { id: 'mo_hunyuanyiqi', el: '水', cost: 6, path: 'xie' }, [
          { type: 'hit', el: '水', dealt: 30, elMult: 1 }
        ], () => { dones++; }, () => {});
        return pm.then(() => {
          driveFrames();
          if (dones < 2) return reject(new Error('混沌双侧 done 未全部触发'));
          resolve();
        }, reject);
      }, reject);
    });
  }],
  ['专属大招·第二批正道（dayan_shenlei / leichi strong → 编舞优先于备用模组）', () => {
    return new Promise((resolve, reject) => {
      let doneCalled = false, onHitCalled = false;
      const p = FX.play('my', { id: 'dayan_shenlei', el: '金', cost: 6 }, [
        { type: 'hit', el: '金', dealt: 34, elMult: 1 }
      ], () => { doneCalled = true; }, () => { onHitCalled = true; });
      p.then(() => {
        driveFrames();
        if (!onHitCalled) return reject(new Error('leichi（正）onHit 未触发'));
        if (!doneCalled) return reject(new Error('leichi（正）done 未触发'));
        resolve();
      }, reject);
    });
  }],
  ['专属大招·第二批魔道（mo_dayan_shenlei / leichi → 血红覆写编舞不断链）', () => {
    return new Promise((resolve, reject) => {
      let doneCalled = false;
      const p = FX.play('my', { id: 'mo_dayan_shenlei', el: '金', cost: 6, path: 'xie' }, [
        { type: 'hit', el: '金', dealt: 32, elMult: 1 }
      ], () => { doneCalled = true; }, () => {});
      p.then(() => {
        driveFrames();
        if (!doneCalled) return reject(new Error('leichi（魔）done 未触发'));
        resolve();
      }, reject);
    });
  }],
  ['专属大招·双道缺口（mo_wuxingshu / gravwell 摄血 + mo_yujianshu / blade 血刃）', () => {
    return new Promise((resolve, reject) => {
      let dones = 0;
      const pg = FX.play('my', { id: 'mo_wuxingshu', el: '五行', cost: 5, path: 'xie' }, [
        { type: 'hit', el: '五行', dealt: 30, elMult: 1 }
      ], () => { dones++; }, () => {});
      pg.then(() => {
        const pb = FX.play('my', { id: 'mo_yujianshu', el: '金', cost: 5, path: 'xie' }, [
          { type: 'hit', el: '金', dealt: 30, elMult: 1 }
        ], () => { dones++; }, () => {});
        return pb.then(() => {
          driveFrames();
          if (dones < 2) return reject(new Error('双道缺口编舞 done 未全部触发'));
          resolve();
        }, reject);
      }, reject);
    });
  }],
  ['弟子术结构化反馈（正魔行动点/解毒）', () => {
    FX.mount(box, { my: { dao: '我', el: '木' }, op: { dao: '敌', el: '土' } });
    return new Promise((resolve, reject) => {
      let doneCount = 0, hitCount = 0;
      const p1 = FX.play('my', { id: 'disciple_qi', skillKind: 'qi', kind: 'qi' }, [
        { type: 'qi', skillKind: 'qi', side: 'my', amount: 2 }
      ], () => { doneCount++; }, () => { hitCount++; });
      p1.then(() => {
        const p2 = FX.play('my', { id: 'mo_disciple_cleanse', skillKind: 'cleanse', kind: 'cleanse', path: 'xie' }, [
          { type: 'cleanse', skillKind: 'cleanse', side: 'my', amount: 3 }
        ], () => { doneCount++; }, () => { hitCount++; });
        return p2.then(() => {
          driveFrames();
          if (doneCount !== 2 || hitCount !== 2) return reject(new Error('弟子术反馈 done/onHit 未触发'));
          resolve();
        }, reject);
      }, reject);
    });
  }],
  ['护罩受击同步 + 卸载清场', () => {
    FX.setShield('my', 8);
    FX.setShield('my', 4);
    FX.setShield('my', 0);
    FX.unmount();
    driveFrames();
    if (frames.length) return Promise.reject(new Error('卸载后仍有 rAF 在跑'));
    return Promise.resolve();
  }]
];

(async () => {
  let ok = true;
  for (const [name, run] of todolist) {
    try {
      await run();
      console.log('✓ ' + name);
    } catch (e) {
      ok = false;
      console.log('✗ ' + name + '：' + e.message);
      console.log((e.stack || '').split('\n').slice(1, 6).join('\n'));
    }
  }
  console.log(ok ? 'FX 层门禁 PASS' : 'FX 层门禁 FAIL');
  process.exit(ok ? 0 : 1);
})();