/* 修炼区只显示眼下的一步。点击指引只定位，不替玩家花费、领赏或突破。 */
(function (g) {
  'use strict';
  const LS = g.LS = g.LS || {};
  let panel, tag, line, button, command, cueTimer;

  function guideBuilding(id, goal, title) {
    const xie = LS.S.path === 'xie';
    const def = (xie ? LS.BAL.mo_buildings : LS.BAL.buildings).find(item => item.id === id);
    if (!def) return null;
    const level = xie ? LS.path.buildingLevel(id) : LS.S.buildings[id] || 0;
    const cost = xie ? LS.path.buildingCost(id) : LS.economy.buildingCost(id);
    const names = { lingqi: xie ? '煞气' : '灵气', lingshi: xie ? '魔晶' : '灵石', xuesha: '血煞', danyao: '丹药' };
    const gaps = [];
    for (const key in cost) {
      const have = key === 'xuesha' ? LS.S.xuesha : LS.S.resources[key];
      const diff = Math.ceil(cost[key] - (have || 0));
      if (diff > 0) gaps.push(LS.util.fmt(diff) + (names[key] || key));
    }
    const act = level > 0 ? '升至' + goal + '级' : (xie ? '铸造' : '建造');
    const target = level > 0 ? def.name + act : act + def.name;
    if (!gaps.length) return [title, target, level ? '去升级' : '去' + act, id];
    if (!xie && id === 'tunafa' && !level) {
      return ['初入山门', (LS.S.auto_breath ? '自动吐纳中' : '长按吐纳') + '，再攒' + gaps[0] + '学吐纳法', '指引', 'help'];
    }
    return [target, '还差' + gaps.join('、'), xie ? '看魔窟' : '看洞天', id];
  }

  function choose(reward) {
    const s = LS.S, xie = s.path === 'xie';
    const br = document.getElementById('btn-break');
    const wait = Math.ceil(((s.bt?.fail_cooldown_until || 0) - Date.now()) / 1000);
    if (wait > 0) return ['调息中', wait + ' 秒后可以再尝试突破', '看主线', 'quest'];
    if (br && !br.classList.contains('hidden') && !br.classList.contains('is-locked')) {
      const next = xie ? LS.BAL.mo_realms[LS.path.moIndex() + 1] : LS.BAL.realms[s.realm.index + 1];
      if (next) return ['破境在即', '已可冲击' + next.name + '境', '看突破', 'break'];
    }
    if (reward) return [xie ? '魔门血途' : '掌门之路', '有主线奖励待领取', '去查看', 'quest'];
    // 正魔切换会更换产出建筑。先指向能够持续供给灵石或魔晶的第一处产业。
    const income = xie ? 'xuequan' : 'fangshi';
    const built = xie ? LS.path.buildingLevel(income) : s.buildings[income];
    if (!built && (xie || s.realm.index >= 1) && LS.economy.computePerSecond('lingshi') <= 0) {
      const cost = xie ? LS.path.buildingCost(income) : LS.economy.buildingCost(income);
      const need = Math.ceil((cost?.lingshi || 0) - (s.resources.lingshi || 0));
      if (need > 0) return [xie ? '先开血泉' : '先开坊市', '还差' + LS.util.fmt(need) + (xie ? '魔晶' : '灵石') + '，可闯塔', '去试炼', 'trial'];
      if (xie && s.xuesha < cost.xuesha && LS.path.xueshaRate() <= 0) {
        if (s.xuesha < LS.path.buildingCost('xuetian').xuesha) {
          return ['缺血煞', '迎战来敌，取胜可获血煞', '看主线', 'quest'];
        }
        return guideBuilding('xuetian', 1, '先产血煞');
      }
      return guideBuilding(income, 1, xie ? '稳定产出魔晶' : '稳定产出灵石');
    }
    if (!xie) {
      const a = s.buildings.tunafa || 0, b = s.buildings.lingtian || 0;
      if (!a) return guideBuilding('tunafa', 1, '修为入门');
      if (!b) return guideBuilding('lingtian', 1, '让灵气自行积累');
      if (a < 3 || b < 3) return guideBuilding(a < 3 ? 'tunafa' : 'lingtian', 3, '掌门之路');
    } else {
      const pool = LS.path.buildingLevel('xuechi');
      if (pool < 3) return guideBuilding('xuechi', 3, pool ? '魔门血途' : '炼血入门');
      if (LS.path.buildingLevel('xuetian') < 3) return guideBuilding('xuetian', 3, '魔门血途');
      const gap = (LS.path.moNeed(LS.path.moIndex() + 1)?.xuesha || 0) - s.xuesha;
      if (gap > 0) return ['血祭突破', '还需' + LS.util.fmt(Math.ceil(gap)) + '血煞', '看魔窟', 'xuetian'];
    }
    const story = LS.BAL.story;
    const chapters = (xie ? story?.xie_chapters : story?.chapters) || [];
    const check = xie ? LS.quest.xieTaskState : LS.quest.taskState;
    for (let i = 0; i < chapters.length; i++) {
      const task = chapters[i].tasks.find((t, j) => check(i, j) === 'progress');
      if (task) return ['主线', task.desc, '去查看', 'quest'];
    }
    return ['山门', '查看修炼体系与境界', '阅卷', 'codex'];
  }

  function render(reward) {
    if (!panel) return;
    const next = LS.S.settings.show_guide === false ? null : choose(reward);
    if (panel.hidden !== !next) panel.hidden = !next;
    if (!next) return;
    if (tag.textContent !== next[0]) tag.textContent = next[0];
    if (line.textContent !== next[1]) line.textContent = next[1];
    if (button.textContent !== next[2]) button.textContent = next[2];
    command = next[3];
  }

  function locate() {
    if (command === 'trial') return LS.ui.showTrial();
    if (command === 'quest') return LS.ui.showQuest();
    if (command === 'help') return LS.ui.showTutorialSteps();
    if (command === 'codex') return LS.ui.showCodexPage();
    let target;
    if (command === 'break') {
      target = document.getElementById('btn-break');
    } else {
      const tab = document.querySelector('#mob-tabs [data-tab="left"]');
      if (tab?.getClientRects().length) tab.click();
      const row = document.querySelector('.b-card[data-id="' + command + '"]');
      if (!row) return;
      const buy = row.querySelector('.b-buy');
      target = buy && !buy.disabled ? buy : row;
      if (target === row) row.tabIndex = -1;
    }
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    target.focus({ preventScroll: true });
    clearTimeout(cueTimer);
    document.querySelector('.guide-target')?.classList.remove('guide-target');
    target.classList.add('guide-target');
    cueTimer = setTimeout(() => target.classList.remove('guide-target'), 2100);
  }

  function updateNotice() {
    const notice = document.getElementById('btn-updates');
    if (!notice) return;
    const n = LS.ui.unreadUpdateCount(LS.CHANGELOG);
    notice.classList.toggle('unread', n > 0);
    notice.setAttribute('aria-label', n ? '公告，' + n + '条未读更新' : '公告');
  }

  function init() {
    panel = document.getElementById('practice-guide');
    if (!panel) return;
    tag = document.getElementById('guide-tag');
    line = document.getElementById('guide-line');
    button = document.getElementById('guide-action');
    button.addEventListener('click', locate);
    const map = document.getElementById('map-mini');
    map?.addEventListener('click', () => LS.page.go('map'));
    map?.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      LS.page.go('map');
    });
    updateNotice();
    render(LS.quest.hasClaimable());
  }
  LS.guidance = { init, render, updateNotice };
})(window);
