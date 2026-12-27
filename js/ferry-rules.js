/**
 * 灯河夜渡。记录落脚处，不保存可被单独改写的油量、印记、技能或通关布尔值。
 * 5 × 5 坐标从左上角的 0 起按行递增，起点不计入 trail。正魔两线共用图和首渡奖励。
 */
(function (g) {
  'use strict';
  const LS = g.LS = g.LS || {};
  const SIDES = ['zheng', 'xie'];
  const levels = [
    { name:'空船',   fuel:10, rows:['....E','..L.#','..L##','L.#.#','S....'] },
    { name:'旧渡口', fuel:8,  rows:['S.#..','.#...','.L#+L','.L...','#.##E'] },
    { name:'逆水鱼', fuel:8,  rows:['E#.+~','#.L.#','..LL~','#.#..','....S'] },
    { name:'百家灯', fuel:8,  rows:['#...S','.+#..','L~#L.','L###+','E.~~.'] },
    { name:'故人名', fuel:8,  rows:['L...E','#L#.L','~.#~#','+..#~','S+#..'] },
    { name:'天将明', fuel:7,  rows:['S.#.L','+~L+.','.#.~.','#.~L#','#..~E'] }
  ].map((d,i) => {
    const cells = d.rows.join('');
    return Object.freeze({ name:d.name, fuel:d.fuel, cells, start:cells.indexOf('S'),
      exit:cells.indexOf('E'), reward:[10,15,20,30,40,55][i] });
  });
  const bit = n => 1 << n;
  const inside = (x,y) => x>=0 && y>=0 && x<5 && y<5;
  const grid = Array.from({length:25}, (_,p) =>
    [[0,-1],[-1,0],[1,0],[0,1], [0,-2],[-2,0],[2,0],[0,2], [-1,-1],[1,-1],[-1,1],[1,1]]
      .map(([dx,dy],i) => {
        const x=p%5+dx, y=(p/5|0)+dy;
        return inside(x,y) ? {p:y*5+x, kind: i<4?'step':i<8?'zheng':'xie'} : null;
      }).filter(Boolean));
  function initial(level) {
    return {p:level.start, mask:bit(level.start), oil:level.fuel, lamps:0, used:false, win:false};
  }
  function moves(level, side, from) {
    if (from.win || from.oil < 1) return [];
    const out=[];
    for (const {p,kind} of grid[from.p]) {
      if (kind!=='step' && (from.used || kind!==side)) continue;
      const c=level.cells[p];
      if (c==='#' || (from.mask & bit(p)) || (c==='E' && !from.lamps)) continue;
      const cost=c==='~'?2:1;
      if (from.oil<cost) continue;
      out.push({ p, mask:from.mask|bit(p), oil:from.oil-cost+(c==='+'?3:0),
        lamps:from.lamps+(c==='L'?1:0), used:from.used || kind!=='step', win:c==='E', kind });
    }
    return out;
  }
  function replay(level, side, trail) {
    if (!level || !SIDES.includes(side) || !Array.isArray(trail) || trail.length>24) return null;
    let from=initial(level);
    for (const n of trail) {
      from=moves(level,side,from).find(x=>x.p===n);
      if (!from) return null;
    }
    return from;
  }
  function score(state, steps) {
    return state?.win ? state.lamps*100000 + state.oil*100 + (25-steps)*2 + (state.used?0:1) : -1;
  }
  // 精确遍历剩余的有限路径，优先救起更多灯，其次保留灯油、少走格、不用术法。
  function solve(level, side, trail) {
    const from=replay(level,side,trail);
    if (!from || from.win) return null;
    const path=trail.slice();
    let best=null;
    function visit(at) {
      if (at.win) {
        const value=score(at,path.length);
        if (!best || value>best.value) best={state:at, trail:path.slice(), value};
        return;
      }
      for (const next of moves(level,side,at)) {
        path.push(next.p);
        visit(next);
        path.pop();
      }
    }
    visit(from);
    return best;
  }
  function newBook(side) {
    const blank=()=>({stage:0,trail:[],best:levels.map(()=>null)});
    return {v:1,side:SIDES.includes(side)?side:'zheng',zheng:blank(),xie:blank()};
  }
  function validBook(book) {
    if (!book || book.v!==1 || !SIDES.includes(book.side)) return false;
    for (const side of SIDES) {
      const branch=book[side];
      if (!branch || !Array.isArray(branch.best) || branch.best.length!==levels.length) return false;
      const {stage,trail,best}=branch;
      if (!Number.isInteger(stage) || stage<0 || stage>=levels.length) return false;
      let complete=0;
      for (let i=0;i<levels.length;++i) {
        if (best[i]===null) continue;
        if (i!==complete || !replay(levels[i],side,best[i])?.win) return false;
        complete++;
      }
      const state=replay(levels[stage],side,trail);
      if (stage>complete || !state || (state.win &&
          (!best[stage] || score(state,trail.length)>score(replay(levels[stage],side,best[stage]),best[stage].length)))) return false;
    }
    return true;
  }
  function summary(book,side) {
    const branch=book[side];
    const wins=branch.best.map((path,i)=>path?replay(levels[i],side,path):null);
    return {wins, clear:wins.filter(Boolean).length, lamps:wins.reduce((s,w)=>s+(w?.lamps||0),0)};
  }
  function claimed(book,i) { return !!(book.zheng.best[i] || book.xie.best[i]); }
  function progress(book) {
    const side=book.side, branch=book[side], {stage,trail}=branch, level=levels[stage];
    const state=replay(level,side,trail);
    return {side, branch, stage, level, trail, state, targets:moves(level,side,state)};
  }

  // 所有操作均返回新记录，不直接修改传入的记录。无效动作不写档、不消耗灯油。
  function act(book,cmd,value) {
    const {side,branch,stage,level,trail,targets}=progress(book);
    if (cmd==='side') {
      if (!SIDES.includes(value) || side===value) return null;
      return {book:{...book, side:value}, reward:0};
    }
    const b={...branch}, output={book:{...book,[side]:b},reward:0};
    if (cmd==='stage') {
      if (!Number.isInteger(value) || value<0 || value>=levels.length || (value && !b.best[value-1])) return null;
      b.stage=value; b.trail=[];
    } else if (cmd==='undo' && trail.length) {
      b.trail=trail.slice(0,-1);
    } else if (cmd==='move') {
      const next=targets.find(x=>x.p===value);
      if (!next) return null;
      b.trail=[...trail,value];
      if (next.win) {
        const prev=b.best[stage];
        if (!claimed(book,stage)) output.reward=level.reward;
        if (!prev || score(next,b.trail.length)>score(replay(level,side,prev),prev.length)) {
          b.best=b.best.slice();
          b.best[stage]=b.trail.slice();
        }
      }
    } else return null;
    return output;
  }
  LS.ferryRules=Object.freeze({levels, SIDES, initial, moves, replay, solve, score, newBook, validBook, progress, claimed, summary, act});
})(typeof window!=='undefined'?window:globalThis);
