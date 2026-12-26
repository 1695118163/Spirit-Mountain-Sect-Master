const path = require('path');

global.LS = { BAL: {}, S: {} };
require(path.join(__dirname, '..', 'js', 'state.js'));
require(path.join(__dirname, '..', 'js', 'quest.js'));

const chapters = [
  { name: '序章', tasks: [{ desc: '甲', check: ['res', 'lingshi', 0] }, { desc: '乙', check: ['res', 'lingshi', 0] }] },
  { name: '一章', tasks: [{ desc: '丙', check: ['res', 'lingshi', 1] }] }
];
const states = {
  '0_0': 'claimed',
  '0_1': 'claimable',
  '1_0': 'progress'
};
const visible = global.LS.quest.visibleChapterTasks(chapters, (chapterIndex, taskIndex) => states[chapterIndex + '_' + taskIndex]);

if (visible.length !== 2) throw new Error('含未领取任务的章节被错误隐藏');
if (visible[0].tasks.length !== 1 || visible[0].tasks[0].taskIndex !== 1) throw new Error('已领取任务未隐藏或原始任务下标丢失');
if (visible[0].claimableCount !== 1) throw new Error('可领取任务数量计算错误');

states['0_1'] = 'claimed';
const afterChapterClaim = global.LS.quest.visibleChapterTasks(chapters, (chapterIndex, taskIndex) => states[chapterIndex + '_' + taskIndex]);
if (afterChapterClaim.length !== 1 || afterChapterClaim[0].chapterIndex !== 1) throw new Error('全部领取的章节没有隐藏');

const fresh = global.LS.state.NEW_STATE();
if (fresh.mainquest.claimed_set) throw new Error('转生初始状态残留正道领奖记录');
if (Object.keys(fresh.xie_claimed || {}).length) throw new Error('转生初始状态残留魔道领奖记录');

global.LS.BAL.story = {
  chapters,
  xie_chapters: [{ name: '血途', tasks: [
    { desc: '魔甲', check: ['path', 'xie'] },
    { desc: '魔乙', check: ['path', 'xie'] }
  ] }]
};
global.LS.S = fresh;
fresh.path = 'xie';
fresh.mainquest.claimed_set = { '0_0': 1 };
fresh.xie_claimed = { '0_0': 1 };

const righteousVisible = global.LS.quest.visibleChapterTasks(global.LS.BAL.story.chapters, global.LS.quest.taskState);
const demonicVisible = global.LS.quest.visibleChapterTasks(global.LS.BAL.story.xie_chapters, global.LS.quest.xieTaskState);
if (righteousVisible[0].tasks.some(item => item.taskIndex === 0)) throw new Error('正道真实领奖状态未隐藏');
if (demonicVisible[0].tasks.some(item => item.taskIndex === 0)) throw new Error('魔道真实领奖状态未隐藏');
if (righteousVisible[0].tasks[0].taskIndex !== 1 || demonicVisible[0].tasks[0].taskIndex !== 1) throw new Error('正魔补领原始下标错误');

console.log('PASS: 正魔主线领取后隐藏、未领取任务保留原下标，空章节隐藏，转生状态清空');

// 以下用真实任务表及游戏逻辑。存档往返只经过内存中的 JSON，不读写浏览器。
const assert = require('node:assert/strict');
const { test } = require('node:test');
const game = global.LS;
game.BAL = { ...require('../data/balance.json') };
for (const name of ['story', 'pills', 'disciples', 'cultivation']) game.BAL[name] = require('../data/' + name + '.json');
for (const name of ['util', 'save', 'economy', 'path', 'events', 'disciples', 'battle']) require('../js/' + name + '.js');
game.save.save = () => ({ ok: true });
const q = game.quest;

function start(route = 'zheng') {
  const s = game.S = game.state.NEW_STATE();
  if (route === 'xie') {
    s.xinmo = 60;
    assert.equal(game.path.enterXie(false).ok, true);
  }
  return s;
}
function reload() {
  const result = game.save.migrate(game.save.exportToText());
  assert.equal(result.ok, true);
  game.S = result.state;
}
function take(id, quality) {
  assert.equal(game.economy.grantPill(id, quality, 1), 1);
  assert.equal(game.economy.consumePill(id, quality).ok, true);
}

for (const route of ['zheng', 'xie']) {
  const dark = route === 'xie';
  const list = dark ? game.BAL.story.xie_chapters : game.BAL.story.chapters;
  const task = dark ? q.xieTaskState : q.taskState;
  test(route + ' 新档逐条核对奖励，只有完成堕魔抉择才有初始奖励', () => {
    const s = start(route);
    const ready = list.flatMap((chapter, c) => chapter.tasks.map((t, i) =>
      task(c, i) === 'claimable' ? t.check : null).filter(Boolean));
    assert.deepEqual(ready, dark ? [['path', 'xie']] : []);
    assert.equal(q.hasClaimable(), dark);
    if (dark) {
      assert.ok(q.xieClaim(0, 0));
      assert.equal(s.xuesha, 20);
      assert.equal(s.resources.lingshi, 200);
      assert.equal(q.xieClaim(0, 0), null);
    } else {
      assert.equal(q.claim(8, 2), null);
      assert.equal(s.resources.lingshi, 0);
    }
    assert.equal(q.hasClaimable(), false);
  });

  test(route + ' 清心丹需真正清空丹毒，达标后跨读档仍可补领一次', () => {
    const s = start(route);
    take('qingxin', '灵');
    assert.equal(q.taskState(8, 2), 'progress');
    take('lingli', '凡');
    assert.ok(s.pill_toxic > 0);
    take('qingxin', '凡');
    assert.equal(s.pill_toxic, 2, '凡品清心丹会反积少量丹毒');
    assert.equal(q.taskState(8, 2), 'progress');
    take('qingxin', '灵');
    assert.equal(s.pill_toxic, 0);
    take('lingli', '凡');
    assert.ok(s.pill_toxic > 0);
    if (dark) {
      s.xinmo = 0;
      assert.equal(game.path.exitXie().ok, true);
    }
    reload();
    assert.equal(q.taskState(8, 2), 'claimable');
    assert.ok(q.claim(8, 2));
    assert.equal(game.S.resources.lingshi, 30000);
    reload();
    assert.equal(q.claim(8, 2), null);
    assert.equal(game.S.resources.lingshi, 30000);
  });

  test(route + ' 读档后自然消退至零也达标，本世未达标不能提前领取', () => {
    start(route);
    take('lingli', '凡');
    reload();
    game.economy.toxicDecay(1);
    assert.equal(q.taskState(8, 2), 'progress');
    game.economy.toxicDecay(3600);
    assert.equal(game.S.pill_toxic, 0);
    reload();
    assert.equal(q.taskState(8, 2), 'claimable');
    start(route);
    assert.equal(q.taskState(8, 2), 'progress');
  });

  test(route + ' 弟子解毒术以真实丹毒归零为准', () => {
    const s = start(route);
    const id = dark ? 'du_gu' : 'qing_xin';
    const noop = () => {};
    game.ui = {
      showBattleArena: (info, begin) => begin(), showBattleScreen: noop,
      updateBattleHP: noop, updateBattleShields: noop, updateBattleQi: noop, updateBattleRound: noop,
      renderBattleHands: noop, renderDiscipleSkills: noop, showBattleIntent: noop, battleLog: noop, toast: noop
    };
    s.seen_hints.battle_guide = 1;
    s.disciples = [{ id: 'd1', status: 'active', stage: 1, realm: 1, traits: [], events_log: [],
      skills: [{ id, revealed: true }], battle_selected: true, battle_skill_id: id }];
    s.pill_toxic = 1;
    game.battle.challengeSenior('easy');
    try {
      assert.equal(game.battle.useDiscipleSkill(0, id).ok, true);
      assert.equal(s.pill_toxic, 0);
      s.pill_toxic = 1;
      assert.equal(q.taskState(8, 2), 'claimable');
    } finally {
      game.battle.abort();
      delete game.ui;
    }
  });

  test(route + ' 关押弟子不能由旧镜像绕过，保留未关押弟子及旧档资格', () => {
    const s = start(route);
    s.disciples = [{ id: 'd1', status: 'active', realm: 3, jailed_until_day: 30 }];
    game.disciples.syncLegacy();
    assert.equal(s.disciple.realm, 3);
    assert.equal(task(4, 0), 'progress');
    if (!dark) assert.equal(task(6, 1), 'progress');
    s.disciples.push({ id: 'd2', status: 'active', realm: 2 });
    assert.equal(task(4, 0), 'claimable');
    s.game_days = 30;
    if (!dark) assert.equal(task(6, 1), 'claimable');
    s.disciples = [];
    s.disciple = { recruited: true, realm: 3 };
    assert.equal(task(4, 0), 'claimable');
  });
}

test('碑林实际达到三块可补领，兼容已领旧档', () => {
  const s = start();
  s.chronicle_lines = ['山志'];
  game.events.carveStele();
  game.events.carveStele();
  assert.equal(q.taskState(8, 1), 'progress');
  game.events.carveStele();
  reload();
  assert.equal(q.taskState(8, 1), 'claimable');
  assert.ok(q.claim(8, 1));
  assert.equal(q.claim(8, 1), null);
  start().mainquest = { ch: 9, idx: 0, claimed: 0 };
  assert.equal(q.taskState(8, 1), 'claimed');
  assert.equal(q.taskState(8, 2), 'claimed');
  assert.equal(q.claim(8, 2), null);
});
