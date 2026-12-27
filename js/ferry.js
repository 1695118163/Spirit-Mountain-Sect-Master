/* 灯河夜渡 · 双线六幕。主线照常计时，夜渡图录与灵气在同一次写档中提交。 */
(function (g) {
  'use strict';
  const LS=g.LS=g.LS||{}, R=LS.ferryRules;
  const nums='一二三四五六';
  const tales={
    zheng:{
      name:'渡人', path:'正道', time:'今夜', skill:'御风', reach:'直越一格', rule:'横竖越过一格，途中不接灯，也不耗油。',
      lines:[
        ['三年前，弟子阿满随洪水失踪。今夜，他的空船逆流而来。','师父，最后一趟，劳您替我撑。娘在老地方等。'],
        ['渡口的老妇端着一碗面。她说，阿满没回来，面就不能坨。','娘，别加姜。我已是掌门的弟子了，也还是怕辣。'],
        ['一尾木鱼撞着船舷。那是你削给阿满的，肚里藏着一张渡单。','船限十八人。雨大，字洇了，替我再点一遍名。'],
        ['村民挨家点起灯。渡单上十八个名字，十八个人都应了声。','我娘站在最后一排。她怕我先救她，躲在别人伞下。'],
        ['你把渡单翻过来。背面有半枚指印，正缺阿满断过的那截小指。','师父，你总说我算术不好。这回我知道，撑船的也算一个。'],
        ['对岸有人挥手，还是三年前的模样。老妇把那碗面搁在了船头。','我没在渡单上。今晚，能不能把我的名字添上？']
      ],
      end:['渡单上多了一个名字。','老妇把门留了条缝。河面静下来，远处还有几封信没捞起。'],
      full:['第十九位乘客','你写下「阿满」，把渡单塞进木鱼。老妇摸了摸空船里那只碗。面吃光了，姜丝一根一根挑在碗沿。']
    },
    xie:{
      name:'渡影',path:'魔道',time:'三年前',skill:'掠影',reach:'斜行一格',rule:'斜走到相邻的水面，可从两块山石的夹缝穿过。',
      lines:[
        ['你是阿满脚下的影子。洪水撞断石桥，他把船绳绕在你的手腕上。','别怕。我看不见水下的路，你替我看。'],
        ['篷里全是湿透的鞋。船吃水太深，阿满把剑沉进河底。','那把剑是师父送的。回头你就说，是我弄丢了。'],
        ['一个女孩掉进回水湾。阿满割断半截衣袖，把她从漩涡里拖回来。','她手里攥着一尾木鱼，怎么哄也不肯松手。'],
        ['船帮只露出一指宽。隔着满船的伞，你们同时认出了最后一位乘客。','娘说先渡别人。别听她的，把船往左靠。'],
        ['船上已有十八人。阿满朝你眨眼，自己翻过船舷，用肩顶住船底。','我松手的时候，你替我再撑十步。数慢一点。'],
        ['岸边十八双脚踩上泥地。你回头找阿满，掌心只剩一根断绳。','想办法让船回山门。要是三年都找不到我，就请师父再来一趟。']
      ],
      end:['空船逆流而上。','你把断绳系回船头。河中的灯还亮着，缺失的那夜仍有回音。'],
      full:['水下的第十步','你终于数到十。一个人站在旧桥底下等你，头发往上飘。「我就说嘛，你算得比师父还慢。」']
    }
  };
  // 纸灯、篷船、渡亭及两岸均为本章绘制的矢量图。按钮与图层分开，触控热区占满整格。
  const icons={
    L:'<path d="M20 1v6m0 25v7" stroke="#f6cf79" stroke-width="1.8"/><rect x="8" y="7" width="24" height="25" rx="10" fill="#ed6944" stroke="#ffca77" stroke-width="1.5"/><ellipse cx="20" cy="19.5" rx="6.5" ry="12.5" fill="#ffae57" stroke="#b64823"/><path d="M14 6h12m-12 27h12" stroke="#ffdf92" stroke-width="3" stroke-linecap="round"/><path d="M20 9v21" stroke="#ffea9e" stroke-width="2"/>',
    '#':'<path d="M1 31L7 18l5 2 7-15 5 8 4-1 11 19z" fill="#122733" stroke="#71908c"/><path d="M8 29l11-24-1 13 4 9-5-2-2 4m7-10 6-7 5 11-5-5-3 5" fill="#7a9994" opacity=".62"/><path d="M5 34h26m-16 3h19" stroke="#8fb2a7" opacity=".63"/>',
    '+':'<path d="M15 8h10v7c0 4 8 5 8 13-1 11-25 11-26 0 0-8 8-9 8-13z" fill="#69bbaa" stroke="#d2ffe0" stroke-width="1.4"/><path d="M14 7h12" stroke="#ffe2a4" stroke-width="4" stroke-linecap="round"/><path d="M20 20v12m-6-6h12" stroke="#163638" stroke-width="3"/>',
    '~':'<g fill="none" stroke-linecap="round"><path d="M3 21C4 10 30 5 37 17S17 37 10 28 20 13 28 19 20 28 19 24" stroke="#aca7ef" stroke-width="3"/><path d="M34 29q-8 12-25 5M8 11q7-9 20-6" stroke="#8f98d4" stroke-width="1.6"/></g>',
    E:'<path d="M4 32h32M8 36h24M12 31V17m16 14V17m-8-7V3" fill="none" stroke="#eac584" stroke-width="2.5"/><path d="M1 15Q9 17 20 6 30 16 39 15l-5 4H6Z" fill="#f8d397"/><path d="M16 29v-9h8v9z" fill="#f79e52"/><path d="M6 21h4v5H6zm24 0h4v5h-4z" fill="#e66241"/>',
    boat:'<ellipse cx="20" cy="32" rx="19" ry="4" fill="#82e0cb" opacity=".28"/><path d="M4 29l10-15h13l8 15z" fill="#bd8754"/><path d="M9 28q1-16 11-16t11 16M13 28q0-11 7-11t7 11" fill="#604431" stroke="#ffdb99" stroke-width="1.4"/><path d="M5 28V5m0 3h8m-3 0v4" stroke="#ffd597" stroke-width="1.7"/><rect x="7" y="11" width="6" height="7" rx="2" fill="#ff8551" stroke="#fff0a3"/><path d="M1 24q17 6 38 0l-6 8H8z" fill="#ffc973" stroke="#593f2f" stroke-width="1.4"/><path d="M5 34h31m-22 3h14" stroke="#c6f5d9" stroke-width="1.3"/>',
    '.':'<circle cx="20" cy="20" r="3" fill="currentColor"/><path d="M12 26q5 3 16 0" fill="none" stroke="currentColor" stroke-width="1.3" opacity=".6"/>'
  };
  const names={L:'河灯',E:'渡口',S:'出发处','#':'山石','+':'灯油，行舟后补三油','~':'漩涡，耗二油','.':'水面'};
  const icon=k=>'<svg class="fr-icon" viewBox="0 0 40 40" aria-hidden="true">'+icons[k]+'</svg>';
  const hills=`<svg viewBox="0 0 540 112" class="fr-hills" preserveAspectRatio="none" aria-hidden="true">
    <circle cx="398" cy="44" r="32" fill="#fbe7af"/><path d="M340 38h66m-25 9h100m-44 4h43" fill="none" stroke="#ffdb9a" opacity=".35" stroke-width="2"/>
    <path d="M0 59L51 21 76 42 115 22 123 32 149 17 196 53 220 44 246 69 263 57 282 65 309 43 358 63 363 56 380 67 419 49 467 55 492 31 540 59V112H0Z" fill="var(--mist)"/>
    <path d="M0 42L26 36 55 60 89 41 126 67 155 35 173 47 198 46 270 81 305 75 341 87 378 69 413 67 446 32 486 50 519 38 540 47V112H0Z" fill="var(--ridge)"/>
    <path d="M0 56Q37 71 54 66Q112 62 163 93L206 99 259 103 103 107 0 105M540 48L491 60 478 72 429 84 403 94 365 98 422 104 540 108" fill="var(--deep)"/>
    <g fill="var(--deep)"><path d="M69 79V52h6v26m-26-19q14 0 23-16 5 12 26 17-28 8-49-1M41 69q18 3 31-11 15 14 31 10l-8 7H50z"/><path d="M52 78h40v-9H52z"/></g><path d="M59 72v5m6-5v5m15-5v5m5-5v5" stroke="#ffb661" stroke-width="3"/>
    <g stroke="#ffe2aa" fill="none" opacity=".66"><path d="M312 36q6 0 11 5 6-7 13-7m-43 10q7 1 10 5 6-6 10-6m21-16q6 1 9 5 6-6 11-6"/></g></svg>`;
  const water=Array.from({length:48},(_,i)=>{
    const x=(i*389+46)%493, y=(i*613+89)%484;
    return '<path d="M'+x+' '+y+'q8 -2 17 0t'+(i%4*5+8)+' 0" stroke-width="'+(i%3===1?1.2:.8)+'"/>';
  }).join('');
  const cells=Array.from({length:25},(_,i)=>'<button type="button" class="fr-cell" data-pos="'+i+'"></button>').join('');
  const shell=`
    <header class="fr-head">
      <h1 id="fr-title">灯河夜渡</h1>
      <div class="fr-route" aria-label="切换故事视角"><button data-side="zheng">渡人</button><button data-side="xie">渡影</button></div>
      <button data-act="atlas">图录</button><button data-act="rules">玩法</button>
      <button data-act="close" title="返回山门" aria-label="返回山门" class="fr-close">×</button>
    </header>
    <div class="fr-body">
      <div class="fr-scene">${hills}
        <div class="fr-board">
          <svg class="fr-river" viewBox="0 0 500 500" aria-hidden="true">
            <g fill="none" stroke="#bfebd4" opacity=".2">${water}</g>
            <path d="M50 50H450M50 150H450M50 250H450M50 350H450M50 450H450M50 50V450M150 50V450M250 50V450M350 50V450M450 50V450" fill="none" stroke="currentColor" opacity=".35" stroke-width="1.4" stroke-dasharray="3 8"/>
            <polyline class="fr-trail-shade" fill="none" stroke="#15232d" opacity=".65" stroke-width="9" stroke-linejoin="round"/>
            <polyline class="fr-trail" fill="none" stroke="#ffcd87" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
          </svg>
          <div class="fr-cells" role="group" aria-label="五行五列的河图">${cells}</div>
          <div class="fr-boat">${icon('boat')}</div>
        </div>
      </div>
      <section class="fr-notes">
        <div class="fr-title"><span class="fr-chapter"></span><h2 class="fr-name"></h2><span class="fr-practice" hidden>只读试演</span></div>
        <p class="fr-story"></p>
        <div class="fr-meter">
          <div><span>灯油</span><b id="fr-oil"></b></div>
          <div><span>已接</span><b id="fr-count"></b><i>/ 3</i></div>
          <div><span id="fr-art"></span><b id="fr-art-state"></b></div>
        </div>
        <div class="fr-next">
          <p class="fr-guide"></p>
          <div class="fr-legend"></div>
          <p class="fr-feedback" role="status" aria-live="polite"></p>
        </div>
        <div class="fr-actions">
          <button data-act="undo">撤一步</button><button data-act="restart">重走</button>
          <button class="fr-primary" data-act="hint">问路</button>
          <button class="fr-primary" data-act="next" hidden>下一幕</button>
        </div>
        <div class="fr-foot"></div>
      </section>
    </div>
    <section class="fr-sheet" hidden></section>`;

  let launch, dialog, owner, book, hint=null, rehearsal=false, openPage='', message='', received=0;
  const $=q=>dialog.querySelector(q);
  const isOpen=()=>!!dialog?.isConnected;
  const bookForGame=()=>LS.S.ferry || R.newBook(LS.S.path);
  const currency=()=>LS.S.path==='xie'?'煞气':'灵气';
  const total=()=>R.levels.length*3;
  function badge() {
    if (!launch) return;
    const j=LS.S.ferry;
    let label='新篇';
    if (j) {
      const a=R.summary(j,'zheng'),b=R.summary(j,'xie');
      const active=j[j.side];
      if (a.lamps+b.lamps===total()*2) label='归航';
      else if (active.trail.length && !R.progress(j).state.win) label='续渡';
      else label=(a.clear+b.clear)+'/12';
    }
    launch.querySelector('small').textContent=label;
    launch.setAttribute('aria-label','灯河夜渡，'+label);
  }
  function init() {
    launch=document.getElementById('ferry-launch');
    if (!launch || launch.dataset.ready) return;
    launch.dataset.ready='1';
    launch.addEventListener('click',open);
    badge();
  }
  function close() {
    if (!dialog) return;
    const old=dialog;
    dialog=null;
    document.body.classList.remove('fr-open');
    if (old.open && old.isConnected) old.close();
    if (old.isConnected) LS.ui.removeModals();
    LS.ambient?.resume?.();
    badge();
    LS.ui.renderAll();
    if (!LS.ui.isModalOpen()) launch.focus({preventScroll:true});
  }
  function open() {
    if (dialog || LS.ui.isModalOpen() || LS.battle?.active) return;
    owner=LS.S;
    rehearsal=LS.save.isReadOnly();
    book=bookForGame();
    hint=null; received=0; message=''; openPage='';
    const node=document.createElement('dialog');
    node.id='ferry';
    node.setAttribute('aria-labelledby','fr-title');
    node.innerHTML=shell;
    document.getElementById('modal-root').appendChild(node);
    dialog=node;
    document.body.classList.add('fr-open');
    LS.ambient?.suspend?.();
    node.addEventListener('click',click);
    node.addEventListener('cancel',ev=>{ev.preventDefault(); if (openPage) dismiss(); else close();});
    node.addEventListener('keydown',keyboard);
    const observer=new MutationObserver(()=>{
      if (node.isConnected) return;
      observer.disconnect();
      if (dialog===node) close();
    });
    observer.observe(node.parentNode,{childList:true});
    node.showModal();
    render();
    focusRiver();
  }
  // 死路上没有可走格，完成键也未显示。焦点必须留在可操作的按钮上，否则 Z / 方向键会失效。
  function focusRiver() {
    const first=$('.fr-cell[data-move="step"][data-tile="L"]') || $('.fr-cell[data-move="step"]') || $('.fr-cell[data-move]');
    const target=dialog.classList.contains('fr-win') ? $('[data-act="next"]') : first || $('[data-act="undo"]');
    target.focus({preventScroll:true});
  }
  function play(cmd,value) {
    if (LS.S!==owner) {close();return;}
    const change=R.act(book,cmd,value);
    if (!change) return;
    if (!rehearsal) {
      const prev=owner.ferry, before=owner.resources.lingqi;
      const ceiling=LS.BAL.sim?.value_ceiling || LS.BAL.value_ceiling || 9e15;
      owner.ferry=change.book;
      const paid=Math.max(0,Math.min(change.reward,ceiling-before));
      if (paid) owner.resources.lingqi=before+paid;
      const saved=LS.save.save();
      if (!saved.ok) {
        owner.ferry=prev;
        owner.resources.lingqi=before;
        message=LS.save.isReadOnly() ? '存档有变化，本步已退回。请返回山门并刷新。' : '存储空间不足或不可写，本步已退回。可再点一次。';
        if(openPage) dismiss();
        render();
        return;
      }
      received=change.reward ? Math.max(0,owner.resources.lingqi-before) : 0;
    } else received=0;
    book=change.book;
    hint=null; message='';
    dismiss(false);
    render();
    const current=document.activeElement;
    if (cmd==='stage' || cmd==='side' || !dialog.contains(current) || current.disabled ||
        current.hidden || dialog.classList.contains('fr-win') || !$('.fr-cell[data-move]')) focusRiver();
  }
  function clickedCell(at) {
    const {state,level,targets}=R.progress(book);
    if (state.win) return;
    if (targets.some(t=>t.p===at)) {play('move',at);return;}
    const key=level.cells[at];
    message= at===state.p ? '船在这里。点亮圈选择下一步。'
      : key==='#'?'山石不能停船。'
      : state.mask & (1<<at) ? '已走过这里。想换路可撤一步。'
      : key==='E'&&!state.lamps?'先接至少一盏灯，再靠岸。'
      : key==='~'&&state.oil<2?'漩涡要两份灯油。'
      : names[key]+'暂时够不着。点亮圈行舟。';
    $('.fr-feedback').textContent=message;
  }
  function click(e) {
    const target=e.target.closest('button');
    if (!target || !dialog?.contains(target)) return;
    const {stage,trail,state,side}=R.progress(book), {pos,act,side:other,stage:pick}=target.dataset;
    if (pos!==undefined) return clickedCell(+pos);
    if (other) return play('side',other);
    if (pick!==undefined) {
      if (+pick===stage) return dismiss();
      if (trail.length && !state.win) return ask(+pick);
      return play('stage',+pick);
    }
    switch(act) {
      case 'close':close();break;
      case 'dismiss':dismiss();break;
      case 'restart':if (state.win) play('stage',stage); else ask(stage);break;
      case 'confirm': play('stage',Number(target.dataset.pick));break;
      case 'undo':play('undo');break;
      case 'rules':help();break;
      case 'atlas':atlas();break;
      case 'finish':ending();break;
      case 'next': if (stage===R.levels.length-1) ending(); else play('stage',stage+1); break;
      case 'hint':{
        const solved=R.solve(R.levels[stage],side,trail);
        hint=solved?.trail[trail.length]??null;
        message=solved?'第'+((hint/5|0)+1)+'行第'+(hint%5+1)+'列，可带回 '+solved.state.lamps+' 盏灯。':'前路已断，撤一步再试。';
        render();
        break;
      }
    }
  }
  function keyboard(e) {
    if (openPage || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    const shift={ArrowLeft:-1,ArrowRight:1,ArrowUp:-5,ArrowDown:5};
    if (e.key.toLowerCase()==='z') {e.preventDefault();if (!e.repeat) play('undo');return;}
    if (!(e.key in shift)) return;
    const {state}=R.progress(book);
    const cell=Number(e.target.closest('.fr-cell')?.dataset.pos ??state.p);
    const dest=cell+shift[e.key];
    e.preventDefault();
    if (dest<0||dest>24||Math.abs(dest%5-cell%5)>1) return;
    $('.fr-cell[data-pos="'+dest+'"]').focus({preventScroll:true});
  }
  function drawMap({stage,level,state,trail,targets}) {
    const at=state.p;
    const points=[level.start,...trail].map(i=>((i%5)*100+50)+','+((i/5|0)*100+50)).join(' ');
    $('.fr-trail').setAttribute('points',points);
    $('.fr-trail-shade').setAttribute('points',points);
    const boat=$('.fr-boat'), map=book.side+stage;
    boat.classList.toggle('fr-skip',boat.dataset.map!==map);
    boat.dataset.map=map;
    boat.style.transform='translate('+(at%5*100)+'%,'+((at/5|0)*100)+'%)';
    dialog.querySelectorAll('.fr-cell').forEach((b,p)=>{
      const tile=level.cells[p];
      const used=(state.mask & (1<<p))!==0;
      const choice=targets.find(t=>t.p===p);
      const shape=used?'trail':tile;
      if (b.dataset.tile!==shape) {
        b.dataset.tile=shape;
        b.innerHTML=shape==='trail'?'<span class="fr-point"></span>':icon(tile)+(tile==='E'?'<i>渡口</i>':'');
      }
      if (choice) b.dataset.move=choice.kind; else delete b.dataset.move;
      b.classList.toggle('fr-hint',p===hint);
      b.classList.toggle('fr-here',p===at);
      const caption=at===p?'小舟所在':used?'经过的航迹':names[tile];
      // 不可落脚的格子仍能点击查原因。aria-disabled 会让读屏器误以为无操作可用。
      b.setAttribute('aria-label','第'+((p/5|0)+1)+'行第'+(p%5+1)+'列，'+caption+(choice?'，可'+(choice.kind==='step'?'行舟':tales[book.side].skill):state.win?'':'，查看说明'));
      b.tabIndex=choice?0:-1;
      b.title=caption+(choice?' · '+(choice.kind==='step'?'行舟':tales[book.side].skill):'');
    });
  }
  function render() {
    const p=R.progress(book);
    const {stage,side,state,level,trail,targets}=p;
    const tale=tales[side], done=state.win, perfect=state.lamps===3, stuck=!targets.length&&!done;
    dialog.dataset.side=side;
    dialog.dataset.stage=stage;
    dialog.classList.toggle('fr-win',done);
    for(const button of dialog.querySelectorAll('.fr-head [data-side]')) {
      button.setAttribute('aria-pressed',String(side===button.dataset.side));
    }
    drawMap(p);
    $('.fr-chapter').textContent=tale.time+' · 第'+nums[stage]+'幕';
    $('.fr-name').textContent=level.name;
    $('.fr-practice').hidden=!rehearsal;
    $('.fr-story').textContent=done&&perfect?'「'+tale.lines[stage][1]+'」':tale.lines[stage][0];
    $('#fr-oil').textContent=state.oil;
    $('#fr-count').textContent=state.lamps;
    $('#fr-art').textContent=tale.skill;
    $('#fr-art-state').textContent=state.used?'已用':'可用';
    $('.fr-guide').textContent=done?(perfect?'三灯俱全 · 信已收录':'已靠岸 · 三灯齐可拆信')
      :stuck?(state.oil?'前路已断 · 可撤回':'灯油已尽 · 可撤回'):'点亮圈接灯，再去渡口。';
    const key=$('.fr-legend');
    if (done) {
      key.textContent=rehearsal?'只读试演，不记进度或奖励。':received>0?'首渡 +'+Number(received.toFixed(2))+currency():'本幕首渡已结算';
    } else {
      key.innerHTML='<span>'+icon('L')+'接灯</span><span>'+icon('E')+'上岸</span>'+
        (level.cells.includes('+')?'<span>'+icon('+')+'补 3</span>':'')+
        (level.cells.includes('~')?'<span>'+icon('~')+'耗 2</span>':'');
    }
    $('.fr-feedback').textContent=message || (done ? (perfect?'图录里可以重读信件。':'这趟接回 '+state.lamps+' 盏。重走可补齐。')
      : stuck?'撤一步或重走，不扣主线资源。'
      : (state.used?'术法已用，只能走相邻水面。':'虚线圈 · '+tale.reach+'，限一次。'));
    $('[data-act="undo"]').disabled=trail.length===0;
    $('[data-act="restart"]').disabled=trail.length===0;
    $('[data-act="hint"]').hidden=done;
    $('[data-act="next"]').hidden=!done;
    $('[data-act="next"]').textContent=stage===R.levels.length-1?'读终章':'下一幕';
    $('.fr-foot').textContent=rehearsal?'当前是只读页，退出夜渡后本次试演清空。'
      :done?'航线已收录 · 可随时返回山门'
      :'每步耗 1 油，旧格不能再走 · '+(R.claimed(book,stage)?'三灯齐可拆信':'首渡 +'+level.reward+currency());
  }

  function sheet(id,title,content) {
    const el=$('.fr-sheet');
    openPage=id;
    $('.fr-head').inert=true;
    $('.fr-body').inert=true;
    el.hidden=false;
    el.innerHTML='<article><div class="fr-sheet-head"><h2 tabindex="-1">'+title+'</h2><button data-act="dismiss">返回河图</button></div>'+content+'</article>';
    el.scrollTop=0;
    el.querySelector('h2').focus({preventScroll:true});
  }
  function dismiss(focus=true) {
    if (!openPage) return;
    openPage='';
    $('.fr-head').inert=false;
    $('.fr-body').inert=false;
    $('.fr-sheet').hidden=true;
    $('.fr-sheet').replaceChildren();
    if (focus) focusRiver();
  }
  function ask(stage) {
    sheet('confirm',stage===book[book.side].stage?'从起点重走？':'切换这一幕？','<p>当前航线会清空。最佳渡单和首渡奖励保留。</p><button class="fr-primary" data-act="confirm" data-pick="'+stage+'">确定</button>');
  }
  function help() {
    sheet('rules','一盏灯也能靠岸',`
      <p>点实线亮圈，向相邻的上、下、左、右行舟。每步耗 1 油，走过的格子不能再落脚。先接至少一盏河灯，再到渡口。刚好用完灯油也算赢。</p>
      <div class="fr-key">
        <div>${icon('L')}河灯 · 经过即接起</div><div>${icon('E')}渡口 · 到达即收船</div>
        <div>${icon('+')}油壶 · 先耗 1 再补 3</div><div>${icon('~')}漩涡 · 共耗 2 油</div>
        <div>${icon('#')}山石 · 不能停船</div><div>${icon('boat')}小舟 · 你在此处</div>
      </div>
      <p><b>虚线圈是术法，每幕限用一次。</b> 渡人卷用御风，${tales.zheng.rule}渡影卷用掠影，${tales.xie.rule}照常计算落点的油耗和效果。</p>
      <p>走错可以撤一步。问路优先找出能接回最多灯的下一格。键盘可用方向键移动焦点，回车落子，Z 撤步，Esc 返回。</p>
      <p>两卷是正道和魔道的不同视角。切卷不改主线阵营，各记各的航线。每幕首渡奖励两卷共享，重走、切卷和转生都不会重复发放。</p>
      <p>带回三灯便可拆信，六封齐全可读该卷完整结局。两卷都集齐，图录里另有尾声。关窗再点夜渡即可接着走，主线继续计时。只读页仅可试演。</p>`);
  }
  function atlas() {
    const {side,stage}=R.progress(book), tale=tales[side], {wins,lamps,clear}=R.summary(book,side);
    sheet('atlas',tale.path+' · '+tale.name+'卷',`
      <p class="fr-sub">已渡 ${clear} / 6 幕　接灯 ${lamps} / ${total()}　${clear===6?'<button class="fr-primary" data-act="finish">读终章</button>':''}</p>
      <div class="fr-book">${R.levels.map((lv,i)=>{
        const won=wins[i], locked=i>clear;
        return '<div><button data-stage="'+i+'" '+(locked?'disabled':'')+'><b>'+nums[i]+' · '+lv.name+'</b><span>'+(locked?'未抵达':won?won.lamps+' / 3 灯':i===stage?'继续':'未渡')+'</span></button>'+
          '<p>'+(won?.lamps===3?'「'+tale.lines[i][1]+'」':locked?'过前一幕解锁。':i===stage?'你在此处。接齐三灯可读信。':'三灯齐可拆信。')+'</p></div>';
      }).join('')}</div>
      <p>点幕名可以重走。最佳渡单优先记录灯数，其次看剩油、步数和是否保留术法。另一卷可在河图顶栏切换。</p>`);
  }
  function ending() {
    const {side}=book, tale=tales[side], s=R.summary(book,side);
    if (s.clear!==R.levels.length) return;
    const full=s.lamps===total(), both=full && R.summary(book,side==='xie'?'zheng':'xie').lamps===total();
    const [title,text]=full?tale.full:tale.end;
    sheet('end',title,`<p class="fr-sub">${tale.name}卷 · ${full?'全信':'终章'} · 接回 ${s.lamps} 盏灯</p><p class="fr-ending">${text}</p>
      ${both?'<h3>两卷同明 · 留灯</h3><p>第二天，你在船行添了一条规矩。每条船，给撑船的人留一个位子。那只缺了口的面碗，后来一直挂在渡口。</p>':'<p>'+(full?'再集齐另一卷，可读两卷共有的尾声。':'去图录补齐每幕的三盏灯，找回余下的信。')+'</p>'}
      <button data-act="atlas">翻看图录</button> <button class="fr-primary" data-act="close">回山门</button>`);
  }
  LS.ferry={init,isOpen};
})(window);
