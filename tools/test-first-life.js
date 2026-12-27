#!/usr/bin/env node
'use strict';
// 经济层的加速首世回归。只驱动公开的修炼、购建、奖励、境界和魔门抉择接口。
// 不预加修为，不跳过冷却，不强制成功。不模拟战斗、普通随机奇遇或真人操作速度。
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const data=name=>JSON.parse(fs.readFileSync(path.join(__dirname,'../data',name+'.json'),'utf8'));
const BAL=data('balance');
for (const key of ['levels','pills','cultivation','disciples','story','offline_events']) BAL[key]=data(key);
const LS=globalThis.LS={BAL, CHAINS:data('chains').chains,EVT:data('events'),offlineOnly:true};
for (const key of ['util','state','economy','path','realm','save','events','quest','tick']) require('../js/'+key+'.js');
// 取真实的一键铸成策略，界面层不在经济仿真中绘制。
globalThis.window=globalThis;
globalThis.addEventListener=()=>{};
globalThis.document={addEventListener(){}};
require('../js/ui.js');
const buyAll=LS.ui.buyAllAffordable;
delete LS.ui;delete globalThis.document;delete globalThis.window;
const start=Date.UTC(2026,11,27);
let time=start,seed=0;
Date.now=()=>time;
Math.random=()=>{seed=seed*16807%2147483647;return seed/2147483647;};
let kv=new Map();
globalThis.localStorage={getItem:k=>kv.get(k)??null,setItem:(k,v)=>kv.set(k,v),removeItem:k=>kv.delete(k)};
function stage(side){return side==='xie'?LS.path.moIndex():LS.S.realm.index;}
function run(side,rng){
  time=start;seed=rng;kv=new Map();
  assert.ok(LS.save.load().fresh);
  LS.S=LS.state.NEW_STATE();
  LS.S.spirit_root=LS.state.rollSpiritRoot();
  assert.equal(LS.S.resources.xiufu,0);
  const eco=LS.economy, route=LS.path;
  const trace=[], rewards=[],choices=[], series=[];
  function checkpoint(label,s){
    series.push({s,label});
    assert.ok(LS.save.save().ok);
    const loaded=LS.save.load();
    assert.ok(loaded.ok && !loaded.recovered);
    assert.equal(loaded.state.realm.index,LS.S.realm.index);
    assert.equal(loaded.state.path,LS.S.path);
    assert.deepEqual(loaded.state.resources,LS.S.resources);
    LS.S=loaded.state;
  }
  for(let t=1;t<=86400;t++){
    time+=1000;
    for(let i=0;i<3;i++) eco.breath();
    LS.tick.advanceGame(1,{mode:'online'});
    const s=LS.S;
    for(const k of ['lingqi','xiufu','lingshi'])assert.ok(Number.isFinite(s.resources[k])&&s.resources[k]>=0);
    if(t%10===0){
      if(s.path==='zheng'){
        const available=BAL.buildings.filter(b=>b.unlock_realm<=s.realm.index)
          .sort((a,b)=>eco.bLevel(a.id)-eco.bLevel(b.id));
        for(const b of available){
          if(eco.canAfford(eco.buildingCost(b.id)))eco.buyBuilding(b.id);
        }
        for(let j=0;j<BAL.story.chapters[0].tasks.length;j++)
          if(LS.quest.taskState(0,j)==='claimable'){LS.quest.claim(0,j);rewards.push('掌门之路 '+j);}
      } else {
        for(let j=0;j<BAL.story.xie_chapters[0].tasks.length;j++)
          if(LS.quest.xieTaskState(0,j)==='claimable'){LS.quest.xieClaim(0,j);rewards.push('魔门血途 '+j);}
        if (!route.buildingLevel('xuequan')) buyAll();
        else for(const id of ['xuetian','xuechi','xuequan']) {
          if(route.buildingLevel(id)<3) route.buyBuilding(id);
        }
      }
    }
    if(side==='xie' && s.path==='zheng'){
      for(const id of ['guanxiang','jinyan','lve']) {
        if(eco.xinmoAct(id).ok) choices.push({at:t,action:id});
      }
      if(s.realm.index>=2 && s.xinmo>=BAL.path.enter.chain_xinmo_min && !s.flags.dark_chain_started){
        assert.ok(LS.events.maybeStartDarkChain());
        for(let k=0;k<3;k++){
          LS.events.pumpQueue();
          const e=s.event_state.open;
          assert.equal(e.id,'chain:mo_xin_chu_dong:'+k);
          choices.push({at:t,event:e.title,choice:e.options[0].text});
          LS.events.chooseOption(e.options[0].key,e);
          assert.equal(s.event_state.open,null);
        }
        assert.equal(s.path,'xie');
        checkpoint('入魔',t);
        continue;
      }
    }
    if(s.path==='zheng' && LS.realm.canBreakthrough() && (side==='zheng'||s.realm.index<2)){
      const ok=LS.realm.doBreakthrough({tactic:'steady'});
      trace.push({at:t,ok,name:BAL.realms[s.realm.index].name,path:s.path});
      checkpoint('正道冲关',t);
    } else if(s.path==='xie'){
      const need=LS.path.moNeed(LS.path.moIndex()+1);
      if(need && s.resources.xiufu>=need.xiufu && s.xuesha>=need.xuesha && s.bt.fail_cooldown_until<=time){
        const r=LS.path.moBreakthrough();
        assert.ok(r.ok);
        trace.push({at:t,ok:r.success,name:LS.path.moRealm().name,path:s.path});
        checkpoint('魔道突破',t);
      }
    }
    if(LS.S.path===side && LS.realm.canRebirth()){
      const before=LS.S;
      const gateway=stage(side);
      const preview=LS.realm.rebirthGain();
      const paid=LS.realm.doRebirth();
      assert.equal(paid,preview);
      assert.equal(LS.S.prestige.points,paid);
      assert.equal(LS.S.prestige.count,1);
      assert.equal(LS.S.path,'zheng');
      assert.equal(LS.S.realm.index,0);
      assert.equal(LS.S.auto_breath,false);
      checkpoint('转生回读',t);
      return {side,rng,gate:gateway,at:t,preview,paid,clicks:before.stats.clicks,trace,rewards,choices,checkpoints:series.length};
    }
  }
  throw Error(JSON.stringify({route:side,trace,choices,path:LS.S.path,realm:stage(LS.S.path),xp:LS.S.resources,xuesha:LS.S.xuesha,build:LS.S.mo_buildings_level}));
}
const results=[];
for(const side of ['zheng','xie'])for(const n of [1201,1713,2701]) {
  const test=run(side,n);
  results.push(test);
  if(!process.argv.includes('--json'))console.log(side,n,'转生前境界索引',test.gate,'预览及到账',test.paid,'各次冲关',test.trace.map(e=>e.name+(e.ok?'':'[败]')).join(' → '),'回读',test.checkpoints);
}
if(process.argv.includes('--json'))console.log(JSON.stringify(results,null,2));
