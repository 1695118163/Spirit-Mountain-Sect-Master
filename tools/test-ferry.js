#!/usr/bin/env node
'use strict';
// 独立枚举器只读取地图。用二维坐标、已走路径数组和费用重算核对引擎的位图实现。
const assert=require('node:assert/strict');
const {test}=require('node:test');
const vm=require('node:vm'), fs=require('node:fs'), path=require('node:path');
require('../js/ferry-rules.js');
const R=globalThis.LS.ferryRules;
const expected=[ [50,71],[18,14],[8,5],[14,6],[3,3],[1,2] ];
const copy=x=>JSON.parse(JSON.stringify(x));
const paths=new Map();

function audit(l,side) {
  const counts=[0,0,0,0], plan=[];
  let visited=0, best=null, partial=null;
  function walk(p,oil,lamps,skill) {
    const at=R.replay(l,side,plan);
    assert.ok(at);
    assert.equal(at.p,p);
    assert.equal(at.oil,oil);
    assert.equal(at.lamps,lamps);
    assert.equal(at.used,skill);
    assert.equal(at.win,p===l.exit);
    visited++;
    const options=R.moves(l,side,at);
    if (p===l.exit) {
      assert.equal(options.length,0);
      assert.ok(lamps>0);
      counts[lamps]++;
      const v=[lamps,oil,-plan.length,Number(!skill)];
      const delta=best?v.map((a,i)=>a-best.v[i]).find(a=>a!==0):1;
      if (delta>0) best={v,trail:plan.slice()};
      if (!partial && lamps<3) partial=plan.slice();
      return;
    }
    const next=[];
    for(let n=0;n<25;n++) {
      if(n===l.start || plan.includes(n)) continue;
      const c=l.cells[n];
      if(c==='#'||(c==='E'&&!lamps)) continue;
      const dx=Math.abs(n%5-p%5),dy=Math.abs(Math.floor(n/5)-Math.floor(p/5));
      const use=dx+dy!==1;
      if(use && (skill || (side==='zheng'?!(dx+dy===2&&dx*dy===0):!(dx===1 && dy===1)))) continue;
      const left=oil-(c==='~'?2:1);
      if(left<0) continue;
      next.push(n);
      plan.push(n);
      walk(n,left+(c==='+'?3:0),lamps+(c==='L'?1:0),skill||use);
      plan.pop();
    }
    assert.deepEqual(options.map(o=>o.p).sort((a,b)=>a-b),next);
  }
  walk(l.start,l.fuel,0,false);
  return {visited,counts,best,partial};
}
for(const [i,l] of R.levels.entries()) {
  assert.equal(l.cells.length,25);
  assert.equal(l.cells.split('L').length,4);
  for(const side of R.SIDES) {
    const result=audit(l,side);
    paths.set(side+i,result);
    test(l.name+' / '+side+' 逐格对照，全部前缀 '+result.visited+'，一二三灯分别可行 '+result.counts.slice(1).join('/'),()=>{
      assert.equal(result.counts[3],expected[i][side==='zheng'?0:1]);
      assert.ok(result.partial);
      const solution=R.solve(l,side,[]);
      assert.deepEqual([solution.state.lamps,solution.state.oil,-solution.trail.length,Number(!solution.state.used)],result.best.v);
      for(let n=0;n<solution.trail.length;n++) {
        const prefix=solution.trail.slice(0,n), hint=R.solve(l,side,prefix);
        assert.ok(hint && hint.state.lamps===3);
        assert.deepEqual(hint.trail.slice(0,n),prefix);
      }
      assert.equal(R.solve(l,side,solution.trail),null);
    });
  }
}
const move=(b,cmd,v)=>{
  const before=copy(b),next=R.act(b,cmd,v);
  assert.deepEqual(b,before);
  assert.ok(next && R.validBook(next.book));
  return next;
};
function full(side) {
  let b=R.newBook(side),pay=0;
  const apply=(cmd,n)=>{
    const result=move(b,cmd,n);b=result.book;pay+=result.reward;
    return result.reward;
  };
  for(const story of side==='zheng'?R.SIDES:R.SIDES.slice().reverse()){
    if (b.side!==story)apply('side',story);
    for(const [i,l] of R.levels.entries()){
      const {partial,best}=paths.get(story+i);
      assert.equal(R.act(b,'stage',i+1),null);
      apply('stage',i);
      const s=pay;
      partial.forEach(at=>apply('move',at));
      assert.equal(pay-s,story===side?l.reward:0);
      assert.equal(R.act(b,'move',l.exit),null);
      const now=pay;
      apply('undo');apply('move',l.exit);
      apply('stage',i);
      for (let j=0;j<best.trail.length;j++){
        const n=best.trail[j],before=copy(b);
        apply('move',n);
        if(j<best.trail.length-1){apply('undo');assert.deepEqual(b,before);apply('move',n);}
        assert.deepEqual(R.progress(copy(b)),R.progress(b));
      }
      assert.equal(R.summary(b,story).lamps,3*(i+1));
      apply('stage',i);
      partial.forEach(at=>apply('move',at));
      assert.equal(R.summary(b,story).lamps,3*(i+1));
      assert.equal(pay,now);
    }
  }
  assert.equal(pay,170);
  return b;
}
for(const side of R.SIDES) {
  test(side+' 先渡，双卷重走、撤步、读档、最佳渡单和首渡限额',()=>full(side));
}
test('非法棋盘、越级、进度、落点和重走旧格不被接受',()=>{
  const good=full('zheng');
  const fresh=R.newBook('zheng');
  assert.ok(R.validBook(good) && R.validBook(fresh));
  assert.equal(R.act(fresh,'stage',1),null);
  assert.equal(R.act(fresh,'move',24),null);
  assert.equal(R.act(fresh,'undo'),null);
  for(const change of [
    x=>x.v=11,x=>x.side='__proto__',x=>x.zheng=null,x=>x.xie.best.splice(0,1),
    x=>x.zheng.stage=6,x=>x.zheng.best[2]=null,x=>x.zheng.best[2]=['1'],x=>x.xie.best[0]=[15,20],
    x=>x.xie.trail=[400],x=>x.xie.trail=Array(28).fill(1),x=>x.xie.stage=-1,
    x=>x.zheng.trail=[0.2],x=>x.zheng.trail=[true],x=>x.zheng.trail=[22,24,22],
    x=>x.xie.best[5]=null,x=>x.zheng.best[5]=[0],x=>x.zheng.stage='0'
  ]){
    const fake=copy(good);change(fake);assert.equal(R.validBook(fake),false,String(change));
  }
});
test('旧 v15 档缺少字段自动补空，坏渡单和未来格式拒收，原进度保留',()=>{
  const store=new Map();
  const c=vm.createContext({
    console,LS:{offlineOnly:true},localStorage:{
      getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)
    }
  });
  for(const n of ['util','state','ferry-rules','save','realm']) {
    new vm.Script(fs.readFileSync(path.join(__dirname,'../js/'+n+'.js'),'utf8')).runInContext(c);
  }
  const L=c.LS;
  L.BAL=JSON.parse(fs.readFileSync(path.join(__dirname,'../data/balance.json'),'utf8'));
  L.S=L.state.NEW_STATE();delete L.S.ferry;L.S.stats.clicks=731;
  assert.ok(L.save.importFromText(L.save.exportToText()).ok);
  assert.equal(L.S.ferry,null);
  L.S.ferry=full('xie');
  assert.ok(L.save.save().ok);
  const old=L.save.exportToText();
  assert.equal(L.save.KEY,'ls_ferry101_file_lingshan_save_v1');
  for(const field of ['trail','stage','version']) {
    const broken=JSON.parse(old);
    if(field==='version')broken.ferry.v=2;
    else broken.ferry.xie[field]=field==='trail'?[94]:8;
    assert.equal(L.save.importFromText(JSON.stringify(broken)).ok,false);
    assert.equal(L.save.exportToText(),old);
  }
  assert.equal(L.S.stats.clicks,731);
  L.realm.doRebirth(true);
  assert.equal(L.ferryRules.summary(L.S.ferry,'xie').lamps,18);
  assert.equal(L.ferryRules.summary(L.S.ferry,'zheng').lamps,18);
  assert.ok(L.save.migrate(L.save.exportToText()).ok);
});
