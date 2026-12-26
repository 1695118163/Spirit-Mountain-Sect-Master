/**
 * battle_fx.js —— 斗法舞台演出层（纯 DOM + SVG + CSS 动画，零依赖）。
 *  舞台在原 #battle-log 的方框里：左我方、右对方各一修仙风小人；
 *  出招 → 招式按【五行】走出不同的形态与命中特效 → 对方受击、飘伤害数字。
 *  五行形态（2026-09-13 第二版）：
 *    金＝斜切剑光（刃影 + 白线斩痕）      木＝藤蔓缠绕（弯藤 + 绿叶）
 *    水＝水箭 + 同心波纹                  火＝火球跳动 + 火苗上窜
 *    土＝旋转岩块 + 碎石崩落              无相＝气浪圆环 + 冲击波
 *  罡气护罩：不再是一闪而过的圈，而是顶在身前的六棱罡罩（升起→缓转→受击涟漪→碎裂）。
 *  API（引擎调用）：
 *    mount(box, {my, op}) / kick() / unmount()
 *    play(side, card, events, done)   演出一次出招
 *    setShield(side, value)           护罩随罡气值增删（引擎每帧同步）
 *    intent(side, card) / down(side) / float(side, text, kind)
 */
(function (g) {
  'use strict';
  g.LS = g.LS || {};

  var EL_KEY = { '金': 'metal', '木': 'wood', '水': 'water', '火': 'fire', '土': 'earth', '五行': 'qi' };
  var EL_COLOR = { '金': '#d9b45a', '木': '#6fa96a', '水': '#5b93bd', '火': '#c85a3a', '土': '#a9885c', '五行': '#b9a06a' };

  function elKey(el) { return EL_KEY[el] || 'qi'; }

  /* 招牌招式的专属形态（按牌 id 认；没列到的按五行走）*/
  var CARD_FX = {
    // 大招（5 费以上）逐张一套
    dayan_shenlei: 'leichi',      // 大衍神雷：九雷连环 + 雷池
    tianleipo: 'giantbolt',       // 天雷破：一道巨雷
    wulei_zhengfa: 'fivebolt',    // 五雷正法：五行五色雷
    zhanxian_feidao: 'flyingblade', // 斩仙飞刀：刀气贯穿 + 血线
    xingchenzhi: 'starfingers',   // 星辰指：星芒贯穿
    fentianjin: 'skyfire',        // 焚天劲：冲天火柱
    liaoyuanhuo: 'prairiefire',   // 燎原火：地面火线蔓延
    canghaitun: 'whirl',          // 沧海吞：怒潮吞没（2026-09-23 重选）
    hunyuanyiqi: 'chaos',         // 混元一气：气旋爆
    taiqing_zaohua: 'lotus',      // 太清造化：青莲 + 生命光雨
    yujianshu: 'swordring',       // 御剑术：五剑绕身 1s 再齐射（用户指定）
    // 守式：每张一套（护体罡气走通用罡气护罩）
    jinzhongzhao: 'bell', tiebushan: 'ironbody', xuanwu_zhenyue: 'xuanwu',
    jingang_buhuai: 'sutra', zhoutian_xingdou: 'starmap', guixigong: 'turtle',
    // ── 第二批专属形态（2026-09-20 wkh 逐张选定）──
    tunazhang: 'breathring',     // 吐纳掌：吐纳一息（呼吸光环 → 掌风无声推出）
    pojunzhan: 'crosscut',       // 破军斩：十字斩（斜劈接横切）
    xunleiji: 'triplebolt',      // 迅雷击：三连小雷
    zhuifengjian: 'windblades',  // 追风剑：三道剑影掠过 + 风痕
    jingangquan: 'palmseal',     // 金刚拳：金刚一印（留印缓慢消退）
    wuxingshu: 'fivecol',        // 五行术：五行光柱（五色柱自天而降）
    qingmuchan: 'rootlock',      // 青木缠：木根锁足（根须自地面收紧）
    gengjinrui: 'goldburst',     // 庚金锐：金屑迸散
    houtu_qing: 'sinkhole',      // 厚土诀：地陷合拢
    zhoutian: 'acupoint',        // 周天运转：经脉光点依次亮起
    chunhuijue: 'sprout',        // 春回诀：枯木新芽（先枯后荣）
    benming: 'swordarc',         // 本命飞剑：剑光绕弧贯入
    // ── 2026-09-23 正道重选：形态改走批次二模板 + 护体罡气新守式 ──
    sanmeihuo: 'cinderburst',    // 三昧真火：烬血爆（原三簇螺旋 → 烬灭爆）
    xuanbingjian: 'frostshard',  // 玄冰箭：冰棱霜爆（原冰花地纹 → 玄冰疏落）
    qingtengfu: 'thornrain',     // 青藤缚：荆棘雨落（原古藤成笼 → 荆棘穿刺）
    hutigangqi: 'goldvein',      // 护体罡气：金纹罡罩（新守式：金纹六棱 + 金文旋读）
    boss_ch1_cd: 'breathring',
    boss_ch2_cd: 'flamespiral',
    boss_ch3_cd: 'earthfist',
    boss_ch4_cd: 'killarray',
    boss_ch5_cd: 'earthfist',
    boss_ch6_cd: 'whirl',
    boss_ch7_cd: 'crosscut',
    boss_ch8_cd: 'whirlpool',
    boss_ch9_cd: 'cinderburst',
    boss_ch10_cd: 'chaos',
    imperial_zhenmu_cd: 'killarray',
    imperial_tianjiao_cd: 'giantbolt',
    imperial_dadi_cd: 'chaos',
    yusui_danfang: 'cauldron'    // 玉髓丹方：丹鼎虚影洒药光
  };
  var SKILL_FX = { qi: 'qi', cleanse: 'sprout', delay: 'bindseal', drain: 'whirlpool', heal: 'lotus', shield: 'goldvein' };
  function fxOf(card, el) {
    var k = card && card.id ? CARD_FX[card.id] : null;
    if (!k && card && card.skillKind) k = SKILL_FX[card.skillKind];
    return k || elKey(el);
  }
var XIE_MELEE = {
    mo_tunazhang: 1, mo_pojunzhan: 1, mo_xunleiji: 1,
    mo_zhuifengjian: 1, mo_jingangquan: 1, mo_fentianjin: 1
  };
  /* ── 魔道命中形态（2026-09-23 用户逐张选定）：只列「攻击卡命中形态」，
       引用批次一/批次二模板 key，形状与正道同构，走 moldOn 血红覆写。
       守式/血祭卡在 XIE_GUARD_FX / XIE_BUFF_FX 中单独接线。 */
  var XIE_CARD_FX = {
    mo_tunazhang: 'breathring',      // 噬气掌：血红吐纳环（选：1A/B）
    mo_pojunzhan: 'crosscut',        // 裂骨斩：血红十字斩（2B）
    mo_xunleiji: 'triplebolt',       // 血影刺：三连血雷（3B）
    mo_zhuifengjian: 'phantomsword', // 追魂爪：三道血爪影轮斩（4B）
    mo_jingangquan: 'palmseal',      // 摧心拳：血拳印（5B）
    mo_fentianjin: 'flamespiral',    // 焚脉劲：三簇血火螺旋合一（6B）
    mo_yujianshu: 'blade',           // 血刃诀：血红飞刃（7B）
    mo_benming: 'swordarc',          // 本命血剑：剑光绕弧贯入（8B）
    mo_xingchenzhi: 'starfingers',   // 陨星指：血星坠落（9B）
    mo_hunyuanyiqi: 'whirlpool',     // 血海一气：血海漩涡（10B）
    mo_dayan_shenlei: 'leichi',      // 大衍血雷：九雷连环 + 血池（11B）
    mo_zhanxian_feidao: 'flyingblade', // 斩仙血刀：刀气贯穿 + 血线（12B）
    mo_wuxingshu: 'gravwell',        // 夺灵术：摄血漩涡（13C）
    mo_sanmeihuo: 'cinderburst',     // 血火焚：烬血爆（14C）
    mo_xuanbingjian: 'frostshard',   // 玄冰噬：血冰魄散（15C）
    mo_qingmuchan: 'rootlock',       // 青丝夺魂：血藤缠足（16B）
    mo_gengjinrui: 'goldburst',      // 庚金掠：血刃迸散（17B）
    mo_houtu_qing: 'sinkhole',       // 厚土噬：血地陷塌（18B）
    mo_qingtengfu: 'thornrain',      // 噬气藤：荆棘血雨（19C）
    mo_tianleipo: 'giantbolt',       // 血雷噬：巨血雷（20B）
    mo_liaoyuanhuo: 'prairiefire',   // 血焰噬：血焰燎原（21B）
    mo_canghaitun: 'whirl',          // 血海吞：血浪吞没（22C）
    xie_boss_ch1_cd: 'breathring',
    xie_boss_ch2_cd: 'flamespiral',
    xie_boss_ch3_cd: 'earthfist',
    xie_boss_ch4_cd: 'killarray',
    xie_boss_ch5_cd: 'earthfist',
    xie_boss_ch6_cd: 'whirl',
    xie_boss_ch7_cd: 'crosscut',
    xie_boss_ch8_cd: 'whirlpool',
    xie_boss_ch9_cd: 'cinderburst',
    xie_boss_ch10_cd: 'chaos',
    imperial_zhenmu_cd: 'killarray',
    imperial_tianjiao_cd: 'giantbolt',
    imperial_dadi_cd: 'chaos',
    mo_wulei_zhengfa: 'fivebolt'     // 五雷噬魂：血祭引雷（23C）
  };
  /* 魔道守式形态（24-30）：同正道守式模板，血红版 —— 在 shieldEvent 里叠加 */
  var XIE_GUARD_FX = {
    mo_hutigangqi: 'goldvein',      // 血罡护体：血红金纹罡罩（2026-09-23 从血雾改金纹，与正道护体罡气同构）
    mo_jinzhongzhao: 'bell',        // 骨钟罩：白骨钟影（25B）
    mo_guixigong: 'turtle',         // 龟息噬：血龟沉息（26B）
    mo_tiebushan: 'ironbody',       // 血痂衣：血砂环身（27C）
    mo_xuanwu_zhenyue: 'xuanwu',    // 玄武血岳：血玄武（28B）
    mo_jingang_buhuai: 'sutra',     // 血骨不坏：血骨金刚（29B）
    mo_zhoutian_xingdou: 'starmap'  // 血斗大阵：血斗星图（30B）
  };
  /* 魔道血祭形态（31-34）：同正道模板，血红版 —— 在 xieBuffCast 位置叠加 */
  var XIE_BUFF_FX = {
    mo_zhoutian: 'bindseal',        // 燃血诀：血红锁链封印（31C，原血丝缠身 → 封印锁链）
    mo_chunhuijue: 'jadeguard',     // 献魂印：血红玉印环护（32C，原血誓纹 → 血玉印甲）
    mo_yusui_danfang: 'killarray',  // 噬命诀：血祭法阵（33C）
    mo_taiqing_zaohua: 'bloodaltar' // 太清血祭：血坛杀阵（34B，2026-09-23 新做专属：血浪+杀阵血柱）
  };
  /* ── 技能签名表（2026-09-24）：每个形态 key 为一招专属的「动作模组 + 打击特效」。
      正魔共用同一把 key（魔道走 xiePub 血红覆写），命中共用。 */
  function xieFxType(card) {
    if (!card || (card.path !== 'xie' && !/^mo_/.test(card.id || ''))) return null;
    var kind = card.skillKind || card.kind;
    if (kind === 'defense' || kind === 'shield' || (card.shield || 0) > 0) return 'shield';
    if (kind === 'heal' || (card.blood_offering_gain || 0) > 0 || (card.atk_buff_pct || 0) > 0) return 'buff';
    return XIE_MELEE[card.id] ? 'melee' : 'ranged';
  }
  /* ── SKILL_SKINS：逐招专属「动作模组 + 打击特效」签名（2026-09-24）──
      以命中形态 key 为键（CARD_FX / XIE_CARD_FX 已各自映射到这些 key），正魔共用。
        act    出手动作模组类（bfx-sk-*，12 态见 CSS；命中时若为 melee 侧会随小人前突）
        linger 命中滞留特效类名（落地留痕节点，可选）
        part   命中爆点粒子质料（可选，only 覆盖 strong 爆点形状）
    */
  var SKILL_SKINS = {
    // ── 金 · 锋锐 ──
    crosscut:       { act: 'sk-slash-o', linger: 'sk-cut-x', part: ['spark'] },          // 破军斩：斜劈接横切十字
    swordarc:       { act: 'sk-thrust',  linger: 'sk-cut-arc', part: ['spark'] },        // 本命飞剑：绕弧贯入
    swordring:      { act: 'sk-sr',     linger: 'sk-cut-x', part: ['spark'] },          // 御剑术：上擎引剑→旋身外甩（专属）
    flyingblade:    { act: 'sk-fb',      linger: 'sk-scar', part: ['spark', 'star'] },   // 斩仙飞刀：后仰蓄刀→斜劈甩出（专属）
    starfingers:    { act: 'sk-st',      linger: 'sk-star', part: ['star'] },            // 星辰指：悬臂引指→指点落下（专属）
    goldburst:      { act: 'sk-seal',    linger: 'sk-gold', part: ['dot'] },             // 庚金锐：金屑迸散
    gengjinrui:     { act: 'sk-seal',    linger: 'sk-gold', part: ['dot'] },             // 庚金锐（同形）
    metal:          { act: 'sk-slash-o', linger: 'sk-cut', part: ['spark'] },            // 五行金
    blade:          { act: 'sk-bd',     linger: 'sk-scar', part: ['spark', 'star'] },   // 血刃诀：横刀蓄力→掷刀贯出（专属）
    // ── 木 · 生机 ──
    rootlock:       { act: 'sk-palm-down', linger: 'sk-roots', part: ['dot'] },          // 青木缠：木根锁足
    qingmuchan:     { act: 'sk-palm-down', linger: 'sk-roots', part: ['dot'] },          // 青木缠（同形）
    thornrain:      { act: 'sk-rake',    linger: 'sk-thorns', part: ['dot'] },           // 青藤缚：荆棘穿刺
    qingtengfu:     { act: 'sk-rake',    linger: 'sk-thorns', part: ['dot'] },           // 青藤缚（同形）
    wood:           { act: 'sk-palm-down', linger: 'sk-roots', part: ['dot'] },          // 五行木
    sprout:         { act: 'sk-flick',   linger: 'sk-sprout', part: ['dot'] },           // 春回诀：枯木新芽
    cauldron:       { act: 'sk-toss',    linger: 'sk-pills', part: ['dot'] },            // 玉髓丹方：丹鼎洒药
    // ── 水 · 流动 ──
    frostshard:     { act: 'sk-palm-front', linger: 'sk-frost', part: ['dot'] },         // 玄冰箭：冰棱霜爆
    whirl:          { act: 'sk-wh',    linger: 'sk-whirl', part: ['dot'] },            // 沧海吞：环抱引水→双臂外展（专属）
    whirlpool:      { act: 'sk-wp',    linger: 'sk-whirl', part: ['dot'] },            // 血海一气：单臂下探→上提牵引（专属）
    gravwell:       { act: 'sk-gw',     linger: 'sk-whirl-red', part: ['dot'] },        // 夺灵术：探地成涡→上提牵引（专属）
    water:          { act: 'sk-throw',   linger: 'sk-wave', part: ['dot'] },             // 五行水
    // ── 火 · 爆发 ──
    cinderburst:    { act: 'sk-palm-front', linger: 'sk-cinder', part: ['spark'] },      // 三昧真火：烬灭爆
    skyfire:        { act: 'sk-sf',    linger: 'sk-tower', part: ['spark'] },         // 焚天劲：双掌下压蓄火→上擎（专属）
    flamespiral:    { act: 'sk-fs',     linger: 'sk-tower-red', part: ['spark'] },      // 焚脉劲：揉血火→甩臂直刺（专属）
    prairiefire:    { act: 'sk-pf',    linger: 'sk-fireline', part: ['spark'] },       // 燎原火：横掌蓄势→横扫推出（专属）
    fire:           { act: 'sk-throw',   linger: 'sk-fireline', part: ['spark'] },       // 五行火
    // ── 土 · 沉厚 ──
    sinkhole:       { act: 'sk-stomp',   linger: 'sk-crack', part: ['dot', 'spark'] },   // 厚土诀：地陷合拢
    earth:          { act: 'sk-stomp',   linger: 'sk-crack', part: ['dot', 'spark'] },   // 五行土
    earthfist:      { act: 'sk-ef',      linger: 'sk-ef-crack', part: ['dot', 'spark'] }, // 撼地拳：沉桩蓄拳→跨步砸地（专属）
    chaos:          { act: 'sk-ch',     linger: 'sk-chaos', part: ['dot', 'star'] },    // 混元一气：抱球沉桩→双掌外推（专属）
    // ── 雷 · 天命 ──
    triplebolt:     { act: 'sk-point',   linger: 'sk-bolt-sm', part: ['spark'] },        // 迅雷击：三连落地雷
    leichi:         { act: 'sk-le',     linger: 'sk-lei-pool', part: ['spark', 'star'] },// 大衍神雷：举臂引雷→双掌逐雷下压（专属）
    giantbolt:      { act: 'sk-gt',     linger: 'sk-flash', part: ['spark', 'star'] }, // 天雷破：单臂指天蓄雷→猛挥落（专属）
    fivebolt:       { act: 'sk-fv',     linger: 'sk-five', part: ['star', 'spark'] },   // 五雷正法：双臂举天引雷→压下（专属）
    thunderchain:   { act: 'sk-jab',     linger: 'sk-arc', part: ['spark'] },            // 雷链
    trithunder:     { act: 'sk-tr',     linger: 'sk-three', part: ['spark', 'star'] },   // 三阳罡雷：双臂三连拍（专属）
    // ── 气 · 无相 ──
    breathring:     { act: 'sk-breathe', linger: 'sk-ring', part: ['dot'] },             // 吐纳掌：呼吸环 + 掌风
    palmseal:       { act: 'sk-punch',   linger: 'sk-seal', part: ['dot'] },             // 金刚拳：金刚印
    windblades:     { act: 'sk-flick',   linger: 'sk-gale', part: ['spark'] },           // 追风剑：三道剑影风痕
    fivecol:        { act: 'sk-call',    linger: 'sk-col', part: ['star'] },             // 五行术：五色光柱
    acupoint:       { act: 'sk-touch',   linger: 'sk-acu', part: ['dot'] },              // 周天运转：经脉亮线
    qi:             { act: 'sk-cup',     linger: 'sk-ring', part: ['dot'] },             // 无相气环
    phantomsword:   { act: 'sk-swipe',   linger: 'sk-cut-x', part: ['spark'] },          // 追魂爪：三道血爪轮斩
    bindseal:       { act: 'sk-seal',    linger: 'sk-chain', part: ['dot'] },            // 燃血诀：锁链封印
    jadeguard:      { act: 'sk-guard',   linger: 'sk-jade', part: ['dot'] },             // 献魂印：玉印环护
    killarray:      { act: 'sk-ka',     linger: 'sk-array', part: ['star', 'dot'] },    // 天罡杀阵：合十结印→大张开阵（专属）
    bloodaltar:     { act: 'sk-offer',   linger: 'sk-altar', part: ['spark', 'star'] }   // 太清血祭：血坛杀阵
  };
  function skinOf(fx) { return SKILL_SKINS[fx] || null; }
  function elColor(el) { return EL_COLOR[el] || EL_COLOR['五行']; }
  function esc(t) { return String(t == null ? '' : t).replace(/[<>&]/g, function (m) { return ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[m]; }); }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function cls(el, name, on) { if (el) el.classList[on ? 'add' : 'remove'](name); }

  /* ── 小人（60×96 视口） ───────────────────────────── */
  function fighter(which, cfg) {
    var c = cfg || {};
    var robe = c.robe || (which === 'my' ? '#2f6f63' : '#8c3b2e');
    var robe2 = c.robe2 || (which === 'my' ? '#255a51' : '#6d2c22');
    var trim = c.trim || '#e8dcc8';
    var hair = c.hair || '#241f1a';
    var skin = c.skin || '#e8c9a0';
    var aura = elColor(c.el);
    var sword = c.sword !== false;
    var flip = which === 'my' ? '' : ' transform="scale(-1,1) translate(-64,0)"';
    var s = '';
    s += '<svg class="bfx-body" viewBox="0 0 64 104" width="100%" height="100%">';
    s += '<ellipse class="bfx-aura" cx="32" cy="62" rx="22" ry="34" fill="' + aura + '" opacity=".14"/>';
    s += '<ellipse class="bfx-shadow" cx="32" cy="100" rx="17" ry="4.6" fill="rgba(0,0,0,.32)"/>';
    s += '<g class="bfx-fig"' + flip + '>';
    s += '<rect x="23" y="72" width="8" height="20" rx="3.4" fill="' + robe2 + '"/>';
    s += '<rect x="33" y="72" width="8" height="20" rx="3.4" fill="' + robe2 + '"/>';
    s += '<rect x="19.5" y="90" width="14" height="6" rx="3" fill="#2b2620"/>';
    s += '<rect x="30.5" y="90" width="14" height="6" rx="3" fill="#2b2620"/>';
    s += '<path d="M32 30 L48 47 L45 78 L19 78 L16 47 Z" fill="' + robe + '"/>';
    s += '<path d="M32 30 L48 47 L45 78 L32 78 Z" fill="' + robe2 + '" opacity=".5"/>';
    s += '<path d="M32 31 L25 49 L32 60 L39 49 Z" fill="' + trim + '" opacity=".85"/>';
    s += '<rect x="18" y="58" width="28" height="5.5" rx="2.6" fill="' + trim + '" opacity=".72"/>';
    s += '<path d="M22 80 q10 5 20 0" stroke="' + trim + '" stroke-width="1.4" fill="none" opacity=".5"/>';
    s += '<rect class="bfx-arm-l" x="11" y="42" width="8" height="26" rx="4" fill="' + robe + '"/>';
    s += '<rect class="bfx-arm-r" x="45" y="42" width="8" height="26" rx="4" fill="' + robe + '"/>';
    s += '<circle class="bfx-hand-l" cx="15" cy="70" r="4.2" fill="' + skin + '"/>';
    s += '<circle class="bfx-hand-r" cx="49" cy="70" r="4.2" fill="' + skin + '"/>';
    s += '<circle cx="32" cy="22" r="13.5" fill="' + skin + '"/>';
    s += '<path d="M18.5 21 a13.5 13.5 0 0 1 27 0 q-13.5 -7.5 -27 0 Z" fill="' + hair + '"/>';
    s += '<circle cx="32" cy="6" r="5.6" fill="' + hair + '"/>';
    s += '<rect x="24.5" y="6.5" width="15" height="3" rx="1.5" fill="' + trim + '" opacity=".9"/>';
    s += '<circle cx="27" cy="23" r="1.9" fill="#3b3229"/>';
    s += '<circle cx="37" cy="23" r="1.9" fill="#3b3229"/>';
    s += '<path d="M28.5 28.5 q3.5 2.4 7 0" stroke="#b98a63" stroke-width="1.2" fill="none" opacity=".8"/>';
    if (sword) {
      s += '<g class="bfx-sword" transform="rotate(-10 53.5 70)">';
      s += '<path d="M53.5 28 L56.8 34 L56.2 60 L53.5 66 L50.8 60 L51.4 34 Z" fill="#dbe3ea"/>';
      s += '<path d="M53.5 28 L56.8 34 L56.2 60 L53.5 66 Z" fill="#aebbc7" opacity=".5"/>';
      s += '<path d="M53.5 28 L53.5 60" stroke="#ffffff" stroke-width="0.8" opacity=".55"/>';
      s += '<rect x="48.5" y="64" width="10.5" height="3.4" rx="1.7" fill="' + trim + '"/>';
      s += '<rect x="52" y="67.4" width="3" height="9.5" rx="1.5" fill="#5a4a34"/>';
      s += '</g>';
    }
    s += '</g></svg>';
    return s;
  }

var box = null, layer = null, floatLayer = null, myEl = null, opEl = null;
  var myCamp = null, opCamp = null, busy = false;
  var elem = { my: null, op: null };      // 各自的灵根元素（root 牌要换成它）
  var guards = { my: null, op: null };     // 护罩节点
  var guardVal = { my: 0, op: 0 };
  var guardTheme = { my: null, op: null };

  /* ── 粒子层（Canvas，2026-09-23）──────────────────────────────
     与 DOM 特效分饰两角的可选层：高阶大招的破碎火星/血雾靠它。
     pBurst(x, y, opts) 以舞台坐标撒一把粒子；单 rAF 只在有存活粒子时跑。
     降级：html.lowfx 或 prefers-reduced-motion 由 CSS 隐藏 canvas，这里直接短路。 */
  var prtCanvas = null, prtCtx = null, prtParts = [], prtRaf = null;
  var PRT_CAP = 500;                 // 桌面端对象池上限（贴图化后 drawImage 更快，400→500）
  var PRT_CAP_MOBILE = 220;          // 移动端上限（原 150）

  function prtInit() {
    prtParts = [];
    if (!box) return;
    var c = box.querySelector('#bfx-particles');
    if (!c) return;
    var st = box.querySelector('.bfx-stage');
    var w = st ? st.clientWidth : box.clientWidth || 300;
    var h = st ? st.clientHeight : (box.clientHeight || 200);
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    prtCanvas = c; prtCtx = c.getContext('2d');
    prtCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function prtDown() {
    if (prtRaf) { cancelAnimationFrame(prtRaf); prtRaf = null; }
    prtParts = []; prtCanvas = null; prtCtx = null;
  }

  function prtOK() {
    if (!prtCtx || !prtCanvas) return false;
    if (document.documentElement.classList.contains('lowfx')) return false;
    var rm = window.matchMedia && window.matchMedia('(prefers-reduced-motion:reduce)');
    if (rm && rm.matches) return false;
    return true;
  }

  function prtCap() {
    // 移动端按触摸粗筛（stage 宽度 < 520px 即视为窄屏）
    var st = box && box.querySelector('.bfx-stage');
    return ((st ? st.clientWidth : 0) < 520) ? PRT_CAP_MOBILE : PRT_CAP;
  }

  /** pBurst(x, y, opts) —— 舞台坐标喷粒子。
      opts: count, colors:[亮,暗], power(0-1), gravity(px/s²,默认-160 向上),
            spread(角度±,默认 Math.PI), sizes:[min,max], life:[min,max]ms,
            shapes:['spark','dot']（spark 沿速度拉线，dot 圆粒）
      粒子形状走 fx_render 的柔边贴图（fxStage.spriteOf），观感与高级层一致。 */
  function pBurst(x, y, opts) {
    if (!prtOK()) return;
    var o = opts || {};
    var count = Math.max(1, Math.min(48, (o.count | 0) || 10));
    var cap = prtCap();
    if (prtParts.length + count > cap) count = Math.max(0, cap - prtParts.length);
    if (count <= 0) return;
    var cols = o.colors || ['#ffe9b8', '#e88a4a'];
    var power = typeof o.power === 'number' ? o.power : 0.5;
    var grav = typeof o.gravity === 'number' ? o.gravity : -160;
    var spread = typeof o.spread === 'number' ? o.spread : Math.PI;
    var sMin = o.sizes && o.sizes[0] != null ? o.sizes[0] : 2;
    var sMax = o.sizes && o.sizes[1] != null ? o.sizes[1] : 4.5;
    var lMin = o.life && o.life[0] != null ? o.life[0] : 420;
    var lMax = o.life && o.life[1] != null ? o.life[1] : 860;
    var shapes = o.shapes || ['spark', 'dot'];
    for (var i = 0; i < count; i++) {
      var a = -Math.PI / 2 + (Math.random() - 0.5) * spread * 2;
      var sp = 30 + Math.random() * 110 * power;
      prtParts.push({
        x: x + (Math.random() - 0.5) * 6,
        y: y + (Math.random() - 0.5) * 6,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        size: sMin + Math.random() * (sMax - sMin),
        color: cols[(Math.random() * cols.length) | 0],
        life: lMin + Math.random() * (lMax - lMin),
        t: 0,
        grav: grav * (0.6 + Math.random() * 0.8),
        shape: shapes[(Math.random() * shapes.length) | 0],
        rot: Math.random() * Math.PI
      });
    }
    if (!prtRaf) prtRaf = requestAnimationFrame(prtStep);
  }

function prtStep(ts) {
    if (!prtOK()) { prtRaf = null; prtParts = []; return; }
    var ctx = prtCtx;
    var w = prtCanvas.width / (Math.min(2, window.devicePixelRatio || 1));
    var h = prtCanvas.height / (Math.min(2, window.devicePixelRatio || 1));
    ctx.clearRect(0, 0, w, h);
    var sprOf = (g.LS.fxStage && g.LS.fxStage.spriteOf) ? g.LS.fxStage.spriteOf : null;   // 与高级层共用柔边贴图
    var alive = [];
    var dt = Math.min(34, ts && !isNaN(ts) ? (ts - (prtStep._last || ts)) : 16);
    prtStep._last = ts;
    for (var i = 0; i < prtParts.length; i++) {
      var p = prtParts[i];
      p.t += dt;
      if (p.t >= p.life) continue;
      var k = 1 - p.t / p.life;
      p.vy += p.grav * dt / 1000;
      p.x += p.vx * dt / 1000;
      p.y += p.vy * dt / 1000;
      ctx.globalAlpha = k < 0.25 ? k / 0.25 : 1;
      if (sprOf) {
        var fmt = p.shape === 'spark' ? 'spark' : (p.shape === 'star' ? 'star' : 'dot');
        var spr = sprOf(fmt, p.color);
        var ss = p.size * (1.35 + 0.5 * k);
        if (p.shape === 'spark') {
          ctx.globalCompositeOperation = 'lighter';
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(Math.atan2(p.vy, p.vx) + Math.PI / 2);
          ctx.drawImage(spr, -ss, -ss / 4, ss * 2, ss / 2);
          ctx.restore();
        } else if (p.shape === 'star') {
          ctx.globalCompositeOperation = 'lighter';
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot || 0);
          ctx.drawImage(spr, -ss, -ss, ss * 2, ss * 2);
          ctx.restore();
        } else {
          ctx.globalCompositeOperation = 'lighter';
          ctx.drawImage(spr, p.x - ss, p.y - ss, ss * 2, ss * 2);
        }
        ctx.globalCompositeOperation = 'source-over';
      } else if (p.shape === 'spark') {
        var lx = 1 + p.size * 1.6 * (0.4 + k);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(Math.atan2(p.vy, p.vx) + Math.PI / 2);
        ctx.fillRect(-p.size / 2, -lx / 2, p.size, lx);
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.6 + 0.4 * k), 0, Math.PI * 2);
        ctx.fill();
      }
      alive.push(p);
    }
ctx.globalAlpha = 1;
    prtParts = alive;
    if (prtParts.length) prtRaf = requestAnimationFrame(prtStep);
    else { prtRaf = null; ctx.clearRect(0, 0, w, h); }
  }

  function mount(el, info) {
    unmount();
    box = el;
    if (!box) return;
    var my = (info && info.my) || {}, op = (info && info.op) || {};
    elem.my = my.el || null; elem.op = op.el || null;
box.innerHTML =
      '<div class="bfx-stage" id="bfx-stage">' +
        '<div class="bfx-ground"></div>' +
        '<div class="bfx-fighter bfx-side-my" id="bfx-my">' + fighter('my', { el: my.el }) + '</div>' +
        '<div class="bfx-fighter bfx-side-op" id="bfx-op">' + fighter('op', { el: op.el, sword: op.sword !== false }) + '</div>' +
        '<div class="bfx-fx" id="bfx-fx"></div>' +
        '<canvas class="bfx-particles" id="bfx-particles" aria-hidden="true"></canvas>' +
        '<div class="bfx-floats" id="bfx-floats"></div>' +
        '<div class="bfx-name bfx-name-my">' + esc(my.dao) + '</div>' +
        '<div class="bfx-name bfx-name-op">' + esc(op.dao) + '</div>' +
      '</div>';
    layer = box.querySelector('#bfx-fx');
    floatLayer = box.querySelector('#bfx-floats');
    myEl = box.querySelector('#bfx-my');
    opEl = box.querySelector('#bfx-op');
    prtInit();
    if (g.LS.fxStage) g.LS.fxStage.mount(box.querySelector('#bfx-stage'));
    myCamp = null; opCamp = null;
    guards = { my: null, op: null };
    guardVal = { my: 0, op: 0 };
    guardTheme = { my: null, op: null };
    busy = false;
  }

  function unmount() {
    prtDown();
    if (g.LS.fxStage) g.LS.fxStage.unmount();
    if (box) box.innerHTML = '';
    box = null; layer = null; floatLayer = null; myEl = null; opEl = null;
    myCamp = null; opCamp = null; guards = { my: null, op: null }; guardVal = { my: 0, op: 0 }; guardTheme = { my: null, op: null }; busy = false;
  }

  function sideEl(side) { return side === 'my' ? myEl : opEl; }
  function foeSide(side) { return side === 'my' ? 'op' : 'my'; }

  function centerOf(side) {
    var el = sideEl(side);
    if (!el || !box) return { x: 0, y: 0 };
    var r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    return { x: r.left - b.left + r.width / 2, y: r.top - b.top + r.height * 0.42 };
  }

  /* ── 飘字 ─────────────────────────────────────────── */
  function float(side, text, kind) {
    if (!floatLayer) return;
    var d = mkNode();
    // kind 必须挂在 bfx-float- 之下：bfx-heal / bfx-shield 会撞上舞台光晕/护罩的样式
    d.className = 'bfx-float bfx-float-' + side + (kind ? ' bfx-float-' + kind : '');
    d.style.left = ((side === 'my' ? 18 : 82) + (Math.random() * 12 - 6)) + '%';
    d.textContent = text;
    floatLayer.appendChild(d);
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 1400);
  }

  /* ── 招式飞影：按五行给不同形态 ───────────────────── */
  function projNode(fx) {
    var d = mkNode();
    var k = fx;
    d.className = 'bfx-proj proj-' + k;
    if (k === 'leichi') {
      d.innerHTML = '<i class="lc-cloud"></i><svg viewBox="0 0 20 24" width="20" height="24">' +
        '<path d="M12 1 L5 13 L10 13 L8 23" stroke="#e6e0ff" stroke-width="2" fill="none" stroke-linejoin="round"/></svg>';
    } else if (k === 'giantbolt') {
      d.innerHTML = '<i class="gb-cloud"></i>';
    } else if (k === 'fivebolt') {
      d.innerHTML = '<i></i><i></i><i></i><i></i><i></i>';
    } else if (k === 'flyingblade') {
      d.innerHTML = '<i class="fb-blade"></i>';
    } else if (k === 'starfingers') {
      d.innerHTML = '<i class="sf-ray"></i><i class="sf-ray v"></i><i class="sf-core"></i>';
    } else if (k === 'swordblade') {
      d.innerHTML = '<i class="sw"></i>';
    } else if (k === 'skyfire' || k === 'prairiefire') {
      d.innerHTML = '<i class="fire-core"></i><i class="fire-tail"></i><i class="fire-spark"></i>';
    } else if (k === 'whirlpool') {
      d.innerHTML = '<i class="wp-ring b"></i><i class="wp-ring"></i><i class="wp-core"></i>';
    } else if (k === 'chaos') {
      d.innerHTML = '<i class="ch-core"></i>';
    } else if (k === 'thunder') {
      d.innerHTML = '<i class="th-cloud"></i><svg viewBox="0 0 24 28" width="24" height="28">' +
        '<path d="M15 1 L6 15 L12 15 L9 27" stroke="#f6f2ff" stroke-width="2.4" fill="none" stroke-linejoin="round"/></svg>';
    } else if (k === 'blade') {
      d.innerHTML = '<i class="knife-handle"></i><i class="knife"></i>';
    } else if (k === 'star') {
      d.innerHTML = '<i class="star-ray"></i><i class="star-ray v"></i><i class="star-core"></i>';
    } else if (k === 'fist') {
      d.innerHTML = '<i class="fist-core"></i>';
    } else if (k === 'fireblast') {
      d.innerHTML = '<i class="fire-core"></i><i class="fire-tail"></i><i class="fire-spark"></i>';
    } else if (k === 'whirl') {
      d.innerHTML = '<i class="wh-ring b"></i><i class="wh-ring"></i><i class="wh-core"></i>';
    } else if (k === 'burst') {
      d.innerHTML = '<i class="bu-core"></i>';
    } else if (k === 'xie-ranged') {
      d.innerHTML = '<i class="xie-trail t1"></i><i class="xie-trail t2"></i>' +
        '<i class="xie-crescent"></i><i class="xie-core"></i><i class="xie-rune">煞</i>';
    } else if (k === 'metal') {
      d.innerHTML = '<i class="blade-glow"></i><i class="blade-core"></i>';
    } else if (k === 'wood') {
      d.innerHTML = '<svg viewBox="0 0 52 20" width="52" height="20">' +
        '<path d="M2 16 Q14 3 26 13 T50 5" stroke="#6ea85f" stroke-width="3.6" fill="none" stroke-linecap="round"/>' +
        '<path d="M20 12 q7 -8 14 -3 q-8 8 -14 3" fill="#8cc47a" opacity=".95"/>' +
        '<path d="M30 8 q6 -6 11 -1 q-6 6 -11 1" fill="#a8d693" opacity=".9"/></svg>';
    } else if (k === 'water') {
      d.innerHTML = '<i class="water-tip"></i><i class="water-wake"></i>';
    } else if (k === 'fire') {
      d.innerHTML = '<i class="fire-core"></i><i class="fire-tail"></i><i class="fire-spark"></i>';
    } else if (k === 'earth') {
      d.innerHTML = '<i class="rock r1"></i><i class="rock r2"></i>';
    } else if (k === 'phantomsword') {
      // 幻影剑诀：三道半透明剑影先后掠出（批次二·备用模组 01）
      d.innerHTML = '<i class="ph-sword a"></i><i class="ph-sword b"></i><i class="ph-sword c"></i>';
    } else if (k === 'moonedge') {
      // 玄月斩：一枚月牙剑气（批次二·备用模组 02）
      d.innerHTML = '<i class="me-crescent"></i><i class="me-glow"></i>';
    } else if (k === 'chainblade') {
      // 连环斩：短斩痕连珠（批次二·备用模组 03）
      d.innerHTML = '<i class="cb-cut"></i><i class="cb-cut d2"></i><i class="cb-cut d3"></i>';
    } else if (k === 'thunderchain') {
      // 雷链：雷光球裹着电弧（批次二·备用模组 04）
      d.innerHTML = '<i class="tc-ball"></i><i class="tc-jag"></i>';
    } else if (k === 'trithunder') {
      // 三阳罡雷：三团罡雷齐坠（批次二·备用模组 05）
      d.innerHTML = '<i class="tt-orb o1"></i><i class="tt-orb o2"></i><i class="tt-orb o3"></i>';
    } else if (k === 'cinderburst') {
      // 烬星爆：收敛的火球拖一条烬尾（批次二·备用模组 06）
      d.innerHTML = '<i class="ci-core"></i><i class="ci-tail"></i><i class="ci-ember"></i>';
    } else if (k === 'frostshard') {
      // 冰魄散：一支冰锥破空（批次二·备用模组 07）
      d.innerHTML = '<i class="fs-ice"></i><i class="fs-cold"></i>';
    } else if (k === 'thornrain') {
      // 荆棘雨：一簇纠缠荆棘（批次二·备用模组 09）
      d.innerHTML = '<i class="tr-ball"></i><i class="tr-spine s1"></i><i class="tr-spine s2"></i><i class="tr-spine s3"></i>';
    } else {
      d.innerHTML = '<i class="qi-ring"></i><i class="qi-core"></i>';
    }
    return d;
  }

  function spawnFx(el, from, to, dur, variant) {
    if (!layer) return;
    var d = projNode(el);
    if (variant) d.classList.add(variant);
    d.style.setProperty('--fx-to-x', (to.x - from.x) + 'px');
    d.style.setProperty('--fx-to-y', (to.y - from.y) + 'px');
    d.style.left = from.x + 'px';
    d.style.top = from.y + 'px';
    d.style.animationDuration = (dur || 420) + 'ms';
    layer.appendChild(d);
    if (g.LS.fxStage && g.LS.fxStage.avail()) {
      var tc = FX_KEY_THEME[el] || sceneTheme(el, null); // 弹道拖尾走 fx_render 高级层
      g.LS.fxStage.trail(from, to, tc[0]);
    }
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, (dur || 420) + 160);
    return d;
  }

  /* ── 命中：按五行给不同的爆点 ─────────────────────── */
  function sparkAt(at, cls2, dx, dy, delay) {
    var d = mkNode();
    d.className = 'bfx-spark ' + (moldOn && cls2 !== 'sp-blood' ? 'sp-blood' : cls2);
    d.style.left = at.x + 'px';
    d.style.top = at.y + 'px';
    d.style.setProperty('--sx', dx + 'px');
    d.style.setProperty('--sy', dy + 'px');
    if (delay) d.style.animationDelay = delay + 'ms';
    layer.appendChild(d);
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 900 + (delay || 0));
    return d;
  }

  function flashAt(at) {
    var fl = mkNode();
    fl.className = 'bfx-flashbig';
    fl.style.setProperty('--fx-x', at.x + 'px');
    fl.style.setProperty('--fx-y', at.y + 'px');
    layer.appendChild(fl);
    (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 520); })(fl);
  }

  function boltAt(at, dx, delay, scale) {
    var d = mkNode();
    d.className = 'bfx-bolt';
    d.innerHTML = '<svg viewBox="0 0 28 100" width="28" height="100">' +
      '<path d="M17 0 L6 44 L14 46 L9 100" stroke="#eae4ff" stroke-width="3" fill="none" stroke-linejoin="round"/></svg>';
    d.style.left = (at.x + dx) + 'px';
    d.style.top = at.y + 'px';
    if (delay) d.style.animationDelay = delay + 'ms';
    if (scale) { d.style.width = (28 * scale) + 'px'; d.style.height = (100 * scale) + 'px'; d.style.margin = (-100 * scale) + 'px 0 0 ' + (-14 * scale) + 'px'; }
    layer.appendChild(d);
    (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 700 + (delay || 0)); })(d);
  }

  /* ── 招式专属形态（批次一，2026-09-20）──────────────────────────
     独立成函数、在 impact 入口前置调用，原 impact 一行未动。
     设计取向：招式之间要一眼能分辨，所以「起手方式 + 命中瞬间」都各写各的。 */
  function impactNew(fx, at, strong) {
    if (!layer) return true;
    var i, ang, dist, n, el, d;
    var add = function (node, ms) {
      layer.appendChild(node);
      setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, ms);
    };
    var box = function (cls2, x, y) {
      var e2 = mkNode();
      e2.className = cls2;
      e2.style.left = (x == null ? at.x : x) + 'px';
      e2.style.top = (y == null ? at.y : y) + 'px';
      return e2;
    };

    if (fx === 'breathring') {
      // 吐纳掌：先起一圈呼吸光环（吸气），再无声推出一记掌风
      var ring = box('bfx-breathring');
      add(ring, 900);
      setTimeout(function () { add(box('bfx-palmwave'), 700); }, 220);
      for (i = 0; i < 6; i++) {
        ang = Math.PI * 2 * i / 6;
        sparkAt(at, 'sp-qi', Math.cos(ang) * 16, Math.sin(ang) * 10, 260 + i * 26);
      }
    } else if (fx === 'crosscut') {
      // 破军斩：斜劈接横切，两道斩痕叠成十字
      var cut = function (rot, delay, wide) {
        var sl = box('bfx-cut');
        sl.style.setProperty('--r', rot + 'deg');     // 角度走变量，keyframes 会读它
        sl.style.animationDelay = delay + 'ms';
        add(sl, 560 + delay);
      };
      cut(38, 0);
      cut(128, 150, 1.15);
      flashAt(at);
      setTimeout(function () {
        for (i = 0; i < 7; i++) {
          ang = Math.PI * 2 * i / 7;
          dist = 20 + Math.random() * 22;
          sparkAt(at, 'sp-metal', Math.cos(ang) * dist, Math.sin(ang) * dist, i * 26);
        }
      }, 150);
      shake(foeSideByAt(at), 1);
    } else if (fx === 'triplebolt') {
      // 迅雷击：极快三下，一下比一下短
      var d3 = [-18, 2, 18];
      for (i = 0; i < 3; i++) {
        (function (idx) {
          setTimeout(function () {
            boltAt(at, d3[idx], 0, 0.72);
            for (n = 0; n < 4; n++) {
              ang = Math.PI * 2 * n / 4 + idx;
              sparkAt(at, 'sp-thunder', Math.cos(ang) * (14 + idx * 4), Math.sin(ang) * (12 + idx * 3), 0);
            }
            if (idx === 2) flashAt(at);
          }, idx * 140);
        })(i);
      }
    } else if (fx === 'windblades') {
      // 追风剑：三道极细剑影几乎同时掠过，拖出风痕
      for (i = 0; i < 3; i++) {
        (function (idx) {
          var sl = box('bfx-slash');
          sl.classList.add('thin');
          sl.style.setProperty('--r', (80 + idx * 6) + 'deg');
          sl.style.animationDelay = (idx * 70) + 'ms';
          add(sl, 520 + idx * 70);
          setTimeout(function () { add(box('bfx-gale'), 460); }, idx * 70);
        })(i);
      }
      for (i = 0; i < 5; i++) {
        ang = Math.PI * 2 * i / 5;
        sparkAt(at, 'sp-qi', Math.cos(ang) * 24, Math.sin(ang) * 18, 40 + i * 30);
      }
    } else if (fx === 'palmseal') {
      // 金刚拳：一记重拳落下，目标身上留一枚拳印缓缓消退
      var seal = box('bfx-palmseal');
      add(seal, 1100);
      impactFlashRing(at, '#f0d78a');
      for (i = 0; i < 8; i++) {
        ang = Math.PI * 2 * i / 8;
        dist = 22 + Math.random() * 20;
        sparkAt(at, 'sp-metal', Math.cos(ang) * dist, Math.sin(ang) * dist, i * 22);
      }
      flashAt(at);
      shake('op', 2);
    } else if (fx === 'fivecol') {
      // 五行术：五色光柱自天而降，围住对手
      var cols = ['#f0e2a0', '#9ed69a', '#a8d8f0', '#f0a87c', '#d8bd8a'];
      for (i = 0; i < 5; i++) {
        (function (idx) {
          var col = box('bfx-fivecol', at.x - 32 + idx * 16, at.y - 58);
          col.style.color = cols[idx];
          col.style.animationDelay = (idx * 90) + 'ms';
          add(col, 1000 + idx * 90);
        })(i);
      }
      setTimeout(function () {
        flashAt(at);
        for (i = 0; i < 8; i++) {
          ang = Math.PI * 2 * i / 8;
          sparkAt(at, 'sp-qi', Math.cos(ang) * 26, Math.sin(ang) * 18, i * 24);
        }
      }, 420);
    } else if (fx === 'frostbite') {
      // 玄冰箭：命中处结出冰花地纹，寒气滞留一瞬
      var fr = box('bfx-frost');
      add(fr, 1400);
      setTimeout(function () {
        for (i = 0; i < 7; i++) {
          ang = Math.PI * 2 * i / 7;
          dist = 16 + Math.random() * 20;
          sparkAt(at, 'sp-drop', Math.cos(ang) * dist, Math.sin(ang) * dist * 0.7, i * 30);
        }
      }, 120);
      for (i = 0; i < 3; i++) {
        (function (idx) {
          var spike = box('bfx-icespike');
          spike.style.setProperty('--r', (idx * 120 + 20) + 'deg');
          spike.style.animationDelay = (idx * 70) + 'ms';
          add(spike, 800 + idx * 70);
        })(i);
      }
    } else if (fx === 'rootlock') {
      // 青木缠：细根须自地面升起缠住双脚，缓缓收紧
      for (i = 0; i < 6; i++) {
        (function (idx) {
          var rt = box('bfx-root');
          rt.style.setProperty('--r', (idx * 60) + 'deg');
          rt.style.animationDelay = (idx * 60) + 'ms';
          add(rt, 1200 + idx * 60);
        })(i);
      }
      setTimeout(function () {
        for (i = 0; i < 6; i++) {
          ang = Math.PI * 2 * i / 6;
          sparkAt(at, 'sp-leaf', Math.cos(ang) * 20, Math.abs(Math.sin(ang)) * 8 + 4, i * 40);
        }
      }, 300);
    } else if (fx === 'goldburst') {
      // 庚金锐：金屑迸散
      impactFlashRing(at, '#fff6d0');
      flashAt(at);
      for (i = 0; i < 12; i++) {
        ang = Math.PI * 2 * i / 12 + Math.random() * 0.3;
        dist = 18 + Math.random() * 26;
        sparkAt(at, 'sp-metal', Math.cos(ang) * dist, Math.sin(ang) * dist, i * 16);
      }
      var shine = box('bfx-goldshine');
      add(shine, 620);
    } else if (fx === 'sinkhole') {
      // 厚土诀：脚下地面下陷，两侧土石向内合拢
      var hole = box('bfx-sinkhole', at.x, at.y + 14);
      add(hole, 1100);
      for (i = 0; i < 8; i++) {
        (function (idx) {
          var side2 = idx < 4 ? -1 : 1;
          var off = (idx % 4) * 13 + 8;
          var rub = box('bfx-rubble', at.x + side2 * off, at.y + 6 + (idx % 3) * 9);
          rub.style.setProperty('--dx', (-side2 * 16) + 'px');
          rub.style.animationDelay = (idx * 55) + 'ms';
          add(rub, 1100 + idx * 55);
        })(i);
      }
      setTimeout(function () {
        for (i = 0; i < 7; i++) {
          ang = Math.PI * (0.15 + Math.random() * 0.7);
          sparkAt(at, 'sp-rock', Math.cos(ang) * (26 + Math.random() * 16),
                  -Math.abs(Math.sin(ang)) * 18, i * 32);
        }
      }, 220);
      shake(foeSideByAt(at), 1);
    } else if (fx === 'acupoint') {
      // 周天运转：己身一圈穴点依次亮起，再连成一线
      var mx = layer.clientWidth * (at.x > layer.clientWidth / 2 ? 0.22 : 0.78);
      var myy = at.y;
      for (i = 0; i < 9; i++) {
        (function (idx) {
          var aa = -Math.PI / 2 + (idx / 9) * Math.PI * 2;
          var pp = box('bfx-acupoint', mx + Math.cos(aa) * 26, myy + Math.sin(aa) * 30);
          pp.style.animationDelay = (idx * 85) + 'ms';
          add(pp, 1500 + idx * 85);
        })(i);
      }
      setTimeout(function () {
        var ln = box('bfx-meridian', mx, myy);
        add(ln, 900);
      }, 620);
    } else if (fx === 'sprout') {
      // 春回诀：先显枯纹，再抽新芽
      var mx2 = layer.clientWidth * (at.x > layer.clientWidth / 2 ? 0.22 : 0.78);
      var wit = box('bfx-wither', mx2, at.y);
      add(wit, 800);
      for (i = 0; i < 7; i++) {
        (function (idx) {
          var aa2 = -Math.PI / 2 + (idx / 7) * Math.PI * 2;
          var sp2 = box('bfx-sprout', mx2 + Math.cos(aa2) * 24, at.y + 22 + Math.sin(aa2) * 12);
          sp2.style.setProperty('--rot', (Math.cos(aa2) * 26) + 'deg');
          sp2.style.animationDelay = (330 + idx * 70) + 'ms';
          add(sp2, 1500 + idx * 70);
        })(i);
      }
      setTimeout(function () {
        for (i = 0; i < 8; i++) {
          sparkAt({ x: mx2, y: at.y - 10 }, 'sp-leaf',
                  (Math.random() - 0.5) * 46, 14 + Math.random() * 26, i * 60);
        }
      }, 420);
    } else if (fx === 'swordarc') {
      // 本命飞剑：剑光自上方绕一弧贯入
      var arc = box('bfx-swordarc', at.x - 34, at.y - 62);
      add(arc, 760);
      setTimeout(function () {
        var pierce = box('bfx-swordpierce', at.x, at.y);
        add(pierce, 560);
        flashAt(at);
        for (i = 0; i < 7; i++) {
          ang = Math.PI * 2 * i / 7;
          sparkAt(at, 'sp-metal', Math.cos(ang) * 20, Math.sin(ang) * 16, i * 22);
        }
      }, 330);
    } else if (fx === 'flamespiral') {
      // 三昧真火：三簇火苗自下窜起、螺旋合一成柱
      for (i = 0; i < 3; i++) {
        (function (idx) {
          var fl = box('bfx-flamespiral', at.x - 22 + idx * 22, at.y + 24);
          fl.style.setProperty('--sx', ((idx - 1) * 20) + 'px');
          fl.style.animationDelay = (idx * 110) + 'ms';
          add(fl, 1000 + idx * 110);
        })(i);
      }
      setTimeout(function () {
        var pil = box('bfx-flamepillar2', at.x, at.y - 20);
        add(pil, 800);
        for (i = 0; i < 10; i++) {
          ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.5;
          dist = 20 + Math.random() * 26;
          sparkAt(at, 'sp-fire', Math.cos(ang) * dist * 0.8, Math.sin(ang) * dist, i * 26);
        }
      }, 340);
    } else if (fx === 'vinecage') {
      // 青藤缚：四角粗藤升起，交织成笼
      for (i = 0; i < 4; i++) {
        (function (idx) {
          var vx = at.x + (idx < 2 ? -26 : 26);
          var vy = at.y + (idx % 2 === 0 ? -16 : 26);
          var vc = box('bfx-vinecage', vx, vy);
          vc.style.setProperty('--rot', (idx < 2 ? -8 : 8) + 'deg');
          vc.style.animationDelay = (idx * 90) + 'ms';
          add(vc, 1300 + idx * 90);
        })(i);
      }
      setTimeout(function () {
        var lid = box('bfx-vinecage-lid', at.x, at.y - 30);
        add(lid, 1000);
        for (i = 0; i < 7; i++) {
          ang = Math.PI * (0.1 + Math.random() * 0.8);
          sparkAt(at, 'sp-leaf', Math.cos(ang) * (20 + Math.random() * 14),
                  -Math.abs(Math.sin(ang)) * 14, i * 40);
        }
      }, 460);
    } else if (fx === 'cauldron') {
      // 玉髓丹方：一尊丹鼎虚影在己身头顶转一圈、洒下药光
      var mx3 = layer.clientWidth * (at.x > layer.clientWidth / 2 ? 0.22 : 0.78);
      var caul = box('bfx-cauldron', mx3, at.y - 26);
      add(caul, 1500);
      for (i = 0; i < 9; i++) {
        (function (idx) {
          var dd = box('bfx-pilldrop', mx3 + (Math.random() * 40 - 20), at.y - 12);
          dd.style.animationDelay = (300 + idx * 90) + 'ms';
          add(dd, 1500 + idx * 90);
        })(i);
      }
      setTimeout(function () { impactFlashRing({ x: mx3, y: at.y }, '#e8dcc8'); }, 500);
    } else {
      return false;   // 不是这批新增的形态，交回原 impact 处理
    }
    return true;
  }

  /* ── 备用动作模组（批次二，2026-09-23）────────────────────────────
     15 个通用形态，先备好；要启用：在 CARD_FX 里给卡 id 指定下列 key 即可，
     弹道样式在 projNode 里配对（没配对的走默认 qi 光环也不破版）。
       01 phantomsword  幻影剑诀——三道剑影交错（金）
       02 moonedge      玄月斩——月牙横斩两片（金）
       03 chainblade    连环斩——短斩痕连珠（金）
       04 thunderchain  雷链——主弧分弧电弧（雷）
       05 trithunder    三阳罡雷——三道雷柱天降（雷）
       06 cinderburst   烬星爆——先烟后爆再炸火星（火）
       07 frostshard    冰魄散——六枚冰晶迸开寒雾（冰）
       08 tidalwave     怒潮——潮浪横推卷水花（水）
       09 thornrain     荆棘雨——木刺自地升起（木）
       10 earthfist     撼地拳——地面隆起拳形土丘（土）
       11 bindseal      定身符——符文锁链缠拢（法阵）
       12 gravwell      重力阱——脚下凹陷吸入一瞬（法阵）
       13 killarray     天罡杀阵——法阵圆环亮起上冲光柱（法阵）
       14 jadeguard     玉屏守——四面玉盾绕身（护身）
       15 healcircle    疗愈阵——灵泉涟漪光粒升起（回复）
       启用：在 CARD_FX 里给卡 id 指定上述任一 key，命中即走对应演出。 */
  function impactReserve(fx, at, strong) {
    if (!layer) return true;
    var i, ang, dist, n;
    var add = function (node, ms) {
      layer.appendChild(node);
      setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, ms);
    };
    var make = function (cls2, x, y) {
      var e2 = mkNode();
      e2.className = cls2;
      e2.style.left = (x == null ? at.x : x) + 'px';
      e2.style.top = (y == null ? at.y : y) + 'px';
      return e2;
    };
    var stg = function () { return box ? box.querySelector('.bfx-stage') : null; };

    if (fx === 'phantomsword') {
      for (i = 0; i < 3; i++) {
        (function (idx) {
          var sl = make('bfx-ps-slash');
          sl.style.setProperty('--r', (30 + idx * 24) + 'deg');
          sl.style.animationDelay = (idx * 80) + 'ms';
          add(sl, 640 + idx * 80);
        })(i);
      }
      flashAt(at);
      for (i = 0; i < 8; i++) { ang = Math.PI * 2 * i / 8; sparkAt(at, 'sp-metal', Math.cos(ang) * 22, Math.sin(ang) * 16, i * 22); }
    } else if (fx === 'moonedge') {
      flashAt(at);
      var me1 = make('bfx-me-arc', at.x - 14, at.y); add(me1, 620);
      var me2 = make('bfx-me-arc', at.x + 14, at.y); me2.style.transform = 'scaleX(-1)'; add(me2, 560);
      for (i = 0; i < 7; i++) { ang = Math.PI * 2 * i / 7; sparkAt(at, 'sp-metal', Math.cos(ang) * 24, Math.sin(ang) * 16, i * 24); }
    } else if (fx === 'chainblade') {
      for (i = 0; i < 3; i++) {
        (function (idx) {
          var sl = make('bfx-cb-cut', at.x - 18 + idx * 18, at.y);
          sl.style.setProperty('--r', (-12 + idx * 6) + 'deg');
          sl.style.animationDelay = (idx * 90) + 'ms';
          add(sl, 560 + idx * 90);
        })(i);
      }
      for (i = 0; i < 6; i++) { ang = -0.5 + (Math.random() - 0.5) * 0.6; sparkAt(at, 'sp-metal', Math.cos(ang) * 24 * (i % 2 ? 1 : -1), Math.sin(ang) * 18, i * 30); }
      shake(foeSideByAt(at), 1);
    } else if (fx === 'thunderchain') {
      var ar = make('bfx-tc-arc'); add(ar, 540);
      var ar2 = make('bfx-tc-arc s2'); ar2.style.setProperty('--r', '70deg'); add(ar2, 500);
      var ar3 = make('bfx-tc-arc s3'); ar3.style.setProperty('--r', '110deg'); add(ar3, 500);
      flashAt(at);
      for (i = 0; i < 8; i++) { ang = Math.PI * 2 * i / 8; sparkAt(at, 'sp-thunder', Math.cos(ang) * 20, Math.sin(ang) * 14, i * 20); }
    } else if (fx === 'trithunder') {
      for (i = 0; i < 3; i++) {
        (function (idx) {
          var bm = make('bfx-tt-beam', at.x - 18 + idx * 18, at.y);
          bm.style.animationDelay = (idx * 90) + 'ms';
          add(bm, 920 + idx * 90);
        })(i);
      }
      setTimeout(function () { var bo = make('bfx-tt-boom'); add(bo, 700); }, 280);
      shake(foeSideByAt(at), 2);
    } else if (fx === 'cinderburst') {
      var fume = make('bfx-ci-fume'); add(fume, 620);
      setTimeout(function () {
        for (i = 0; i < 12; i++) { ang = Math.PI * 2 * i / 12; dist = 22 + Math.random() * 24; sparkAt(at, 'sp-fire', Math.cos(ang) * dist, Math.sin(ang) * dist, i * 22); }
        var st2 = stg(); if (st2) { cls(st2, 'bfx-quake', true); setTimeout(function () { cls(st2, 'bfx-quake', false); }, 380); }
      }, 220);
      impactFlashRing(at, '#ff6a3c');
    } else if (fx === 'frostshard') {
      for (i = 0; i < 6; i++) {
        (function (idx) {
          var sh = make('bfx-fs-shard');
          sh.style.setProperty('--r', (idx * 60 + 15) + 'deg');
          sh.style.setProperty('--d', (26 + (idx % 3) * 8) + 'px');
          sh.style.animationDelay = (idx * 40) + 'ms';
          add(sh, 780 + idx * 40);
        })(i);
      }
      var fog = make('bfx-fs-fog'); add(fog, 900);
    } else if (fx === 'tidalwave') {
      for (i = 0; i < 2; i++) {
        (function (idx) {
          var fr = make('bfx-tw-front', at.x, at.y + 10);
          fr.style.setProperty('--rot', (idx ? 180 : 0) + 'deg');
          fr.style.animationDelay = (idx * 60) + 'ms';
          add(fr, 760 + idx * 60);
        })(i);
      }
      for (i = 0; i < 5; i++) { ang = -0.5 + (Math.random() - 0.5); sparkAt(at, 'sp-drop', (Math.random() - 0.5) * 40, Math.abs(Math.sin(ang)) * 16, i * 50); }
    } else if (fx === 'thornrain') {
      for (i = 0; i < 6; i++) {
        (function (idx) {
          var th = make('bfx-tr-thorn', at.x - 20 + idx * 8, at.y + 20);
          th.style.setProperty('--r', (idx * 28 - 40) + 'deg');
          th.style.animationDelay = (idx * 60) + 'ms';
          add(th, 1000 + idx * 60);
        })(i);
      }
      var grass = make('bfx-tr-grass', at.x, at.y + 24); add(grass, 1000);
    } else if (fx === 'earthfist') {
      var mound = make('bfx-ef-mound', at.x, at.y + 16); add(mound, 900);
      setTimeout(function () { var ring = make('bfx-ef-ring', at.x, at.y + 18); add(ring, 700); }, 180);
      shake(foeSideByAt(at), 2);
      for (i = 0; i < 7; i++) { ang = Math.PI * (0.15 + Math.random() * 0.7); sparkAt(at, 'sp-rock', Math.cos(ang) * 22, -Math.abs(Math.sin(ang)) * 16, i * 34); }
    } else if (fx === 'bindseal') {
      for (i = 0; i < 4; i++) {
        (function (idx) {
          var ch = make('bfx-bs-chain', at.x + (idx === 0 ? -14 : idx === 1 ? 14 : 0), at.y + (idx === 2 ? 12 : idx === 3 ? -14 : 0));
          ch.style.setProperty('--r', (idx * 90) + 'deg');
          add(ch, 1000);
        })(i);
      }
      var seal = make('bfx-bs-seal', at.x, at.y); add(seal, 900);
    } else if (fx === 'gravwell') {
      var dip = make('bfx-gw-dip', at.x, at.y + 18); add(dip, 800);
      var vortex = make('bfx-gw-vortex', at.x, at.y); add(vortex, 700);
      for (i = 0; i < 6; i++) { ang = Math.PI * 2 * i / 6; sparkAt(at, 'sp-qi', Math.cos(ang) * 16, Math.sin(ang) * 12, i * 26); }
      shake(foeSideByAt(at), 1);
    } else if (fx === 'killarray') {
      var ka = make('bfx-ka-circle', at.x, at.y); add(ka, 1000);
      setTimeout(function () {
        var beam = make('bfx-ka-beam', at.x, at.y); add(beam, 760);
        for (i = 0; i < 9; i++) { ang = Math.PI * 2 * i / 9; sparkAt(at, 'sp-qi', Math.cos(ang) * 26, Math.sin(ang) * 18, i * 24); }
      }, 240);
      flashAt(at);
    } else if (fx === 'bloodaltar') {
      /* 太清血祭（魔道9费大，2026-09-23 新做专属）：血浪呼应 → 血坛+杀阵血柱贯穿 → 血刃迸雨 */
      for (i = 0; i < 2; i++) {
        (function (idx) {
          var fr = make('bfx-tw-front', at.x, at.y + 12);
          fr.style.setProperty('--rot', (idx ? 180 : 0) + 'deg');
          fr.style.animationDelay = (idx * 70) + 'ms';
          add(fr, 820 + idx * 70);
        })(i);
      }
      var altar = make('bfx-ba-altar', at.x, at.y + 16); add(altar, 1500);
      setTimeout(function () {
        var beam2 = make('bfx-ka-beam', at.x, at.y); add(beam2, 820);
        var ka2 = make('bfx-ka-circle', at.x, at.y); add(ka2, 1040);
        for (i = 0; i < 12; i++) { ang = Math.PI * 2 * i / 12; sparkAt(at, 'sp-blood', Math.cos(ang) * 30, Math.sin(ang) * 22, i * 26); }
      }, 300);
      flashAt(at);
      impactFlashRing(at, '#d4142f');
      shake(foeSideByAt(at), 2);
    } else if (fx === 'jadeguard') {
      var jmx = at.x > (layer.clientWidth || 300) / 2 ? 0.22 : 0.78;
      var jx = layer.clientWidth * jmx;
      var jd = make('bfx-jg-wrap', jx, at.y);
      jd.innerHTML = '<i class="jg-tile t0"></i><i class="jg-tile t1"></i><i class="jg-tile t2"></i><i class="jg-tile t3"></i>';
      add(jd, 1400);
      var cloak = make('bfx-jg-cloak', jx, at.y); add(cloak, 900);
    } else if (fx === 'healcircle') {
      var hmx = at.x > (layer.clientWidth || 300) / 2 ? 0.22 : 0.78;
      var hx = layer.clientWidth * hmx;
      for (i = 0; i < 3; i++) {
        (function (idx) {
          var rip = make('bfx-hc-ripple', hx, at.y);
          rip.style.animationDelay = (idx * 180) + 'ms';
          add(rip, 1400 + idx * 180);
        })(i);
      }
      for (i = 0; i < 7; i++) {
        (function (idx) {
          var orb = make('bfx-hc-orb', hx + (Math.random() * 40 - 20), at.y + 18);
          orb.style.animationDelay = (idx * 110) + 'ms';
          add(orb, 1600 + idx * 110);
        })(i);
      }
    } else {
      return false;   // 不是备用模组，交回原 impact 处理
    }
    return true;
  }

  /* ── 专属大招编舞（批次三，2026-09-24）：SKILL_SKINS 之上再进一步，
     招牌 key 各写一段多拍命中编舞（起手→贯穿→后续），正魔共用
     （魔道经 xiePub 时 forceRed → --hr-a 自动落血红）。
     节点只读 CSS 变量 --hr-a/--hr-b；未命中的 key 返回 false 交回原 inline。
     第二批（2026-09-24）：补双道缺口（flamespiral/gravwell/blade）+
     全屏大招（leichi/trithunder/earthfist/killarray）+ 招牌剑阵（swordring）。 */
  var HERO_FX = {
    flyingblade: 1, starfingers: 1, skyfire: 1, prairiefire: 1, whirl: 1, whirlpool: 1, chaos: 1, fivebolt: 1, giantbolt: 1,
    leichi: 1, trithunder: 1, earthfist: 1, flamespiral: 1, gravwell: 1, killarray: 1, swordring: 1, blade: 1
  };
  function impactHero(fx, at, strong) {
    if (!layer || !HERO_FX[fx]) return false;
    var low = document.documentElement.classList.contains('lowfx');
    var theme = forceRed ? FX_THEME.xie : (FX_KEY_THEME[fx] || sceneTheme(fx, null));
    var A = theme[0] || '#f8ebc4', B = theme[1] || '#a793d4';
    var add = function (node, ms) {
      layer.appendChild(node);
      setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, ms || 900);
    };
    var hrn = function (cls2, x, y) {
      var e2 = mkNode();
      e2.className = 'bfx-hr ' + cls2 + (strong ? ' s' : '');
      e2.style.left = (x == null ? at.x : x) + 'px';
      e2.style.top = (y == null ? at.y : y) + 'px';
      e2.style.setProperty('--hr-a', A); e2.style.setProperty('--hr-b', B);
      return e2;
    };
    var i, ang, d;
    if (fx === 'flyingblade') {
      // 斩仙飞刀：白线刀气横贯 → 两道金/血线裂开 → 刀星迸散
      add(hrn('hr-sweep'), 620);
      setTimeout(function () {
        if (low) { flashAt(at); return; }
        add(hrn('hr-split'), 560); add(hrn('hr-split r2'), 500);
        flashAt(at);
        for (i = 0; i < 8; i++) { d = 18 + Math.random() * 20; ang = Math.PI * 2 * i / 8; sparkAt(at, 'sp-metal', Math.cos(ang) * d, Math.sin(ang) * d, i * 20); }
      }, 170);
      shake(foeSideByAt(at), strong ? 2 : 1);
      if (strong && !low) pBurst(at.x, at.y, { count: 12, colors: [A, B], power: 0.8, gravity: -120, spread: Math.PI, sizes: [2, 4], life: [480, 860], shapes: ['spark', 'star'] });
    } else if (fx === 'starfingers') {
      // 星辰指：星芒一线贯穿 → 五星芒爆 → 星尘上浮
      add(hrn('hr-starline', at.x, at.y - 10), 640);
      setTimeout(function () {
        flashAt(at);
        if (!low) add(hrn('hr-starburst'), 640);
        for (i = 0; i < 8; i++) { ang = Math.PI * 2 * i / 8; sparkAt(at, 'sp-metal', Math.cos(ang) * 26, Math.sin(ang) * 18, i * 22); }
      }, 130);
      if (strong && !low) pBurst(at.x, at.y, { count: 12, colors: [A, B], power: 0.7, gravity: -160, spread: Math.PI * 1.4, sizes: [1.6, 3.4], life: [520, 920], shapes: ['star'] });
      shake(foeSideByAt(at), 1);
    } else if (fx === 'skyfire') {
      // 焚天劲：火圈着地 → 三叠火浪卷柱 → 顶部云爆 → 火雨
      impactFlashRing(at, A);
      if (!low) add(hrn('hr-firepillar'), 920);
      setTimeout(function () {
        flashAt(at);
        for (i = 0; i < 12; i++) { ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.5; d = 22 + Math.random() * 26; sparkAt(at, 'sp-fire', Math.cos(ang) * d * 0.85, Math.sin(ang) * d, i * 22); }
      }, 280);
      shake(foeSideByAt(at), 2);
      if (strong && !low) pBurst(at.x, at.y, { count: 16, colors: [A, B, '#fff3d0'], power: 0.9, gravity: -90, spread: Math.PI * 1.4, sizes: [2, 4.4], life: [520, 980], shapes: ['spark', 'dot'] });
    } else if (fx === 'prairiefire') {
      // 燎原火：火墙横推 → 左右分岔燎过 → 汇中爆火墙 → 余烬
      impactFlashRing(at, A);
      add(hrn('hr-firewall'), 820);
      if (!low) {
        setTimeout(function () {
          add(hrn('hr-firewall s1', at.x - 30, at.y), 640);
          add(hrn('hr-firewall s2', at.x + 30, at.y), 640);
        }, 160);
      }
      setTimeout(function () {
        flashAt(at);
        for (i = 0; i < 10; i++) { ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.4; d = 18 + Math.random() * 22; sparkAt(at, 'sp-fire', Math.cos(ang) * d * 0.8, Math.sin(ang) * d, i * 26); }
      }, 260);
      shake(foeSideByAt(at), 1);
    } else if (fx === 'whirl' || fx === 'whirlpool') {
      // 沧海吞/血海一气：涡旋升滚吞没 → 涡心喷涌 → 涡环震散（魔道自动血红）
      if (!low) add(hrn('hr-vortex' + (fx === 'whirlpool' ? ' sink' : '')), 1000);
      setTimeout(function () {
        if (!low) add(hrn('hr-geyser'), 700);
        for (i = 0; i < 10; i++) { ang = Math.PI * 2 * i / 10; sparkAt(at, 'sp-drop', Math.cos(ang) * 28, Math.sin(ang) * 15, i * 22); }
      }, 300);
      if (strong && !low) pBurst(at.x, at.y, { count: 14, colors: [A, B, '#eaf8ff'], power: 0.8, gravity: -110, spread: Math.PI, sizes: [2, 4], life: [520, 940], shapes: ['dot'] });
      shake(foeSideByAt(at), 2);
    } else if (fx === 'chaos') {
      // 混元一气：双混沌球相向卷聚 → 合一内爆 → 湮灭环 → 灰烬
      add(hrn('hr-chaoorb', at.x - 13, at.y), 780);
      add(hrn('hr-chaoorb r2', at.x + 13, at.y), 780);
      setTimeout(function () {
        if (!low) add(hrn('hr-chaoring'), 620);
        flashAt(at);
        for (i = 0; i < 10; i++) { ang = Math.PI * 2 * i / 10; d = 20 + Math.random() * 24; sparkAt(at, 'sp-qi', Math.cos(ang) * d, Math.sin(ang) * d * 0.8, i * 22); }
      }, 270);
      shake(foeSideByAt(at), 2);
      if (strong && !low) pBurst(at.x, at.y, { count: 14, colors: [A, B], power: 0.9, gravity: -80, spread: Math.PI, sizes: [2.2, 4.6], life: [520, 980], shapes: ['spark', 'dot'] });
    } else if (fx === 'fivebolt') {
      // 五雷正法：五色雷柱按金木水火土序劈落 → 末雷合斩 + 雷池（linger 已留）
      var cols = ['#f0e2a0', '#9ed69a', '#a8d8f0', '#f0a87c', '#d8bd8a'];
      var xs = [-36, -18, 0, 18, 36];
      for (i = 0; i < 5; i++) {
        (function (idx) {
          setTimeout(function () {
            var bm2 = hrn('hr-bolt', at.x + xs[idx], at.y);
            bm2.style.color = cols[idx];
            add(bm2, 680);
            boltAt(at, xs[idx] * 0.25, 0, 0.9);
            for (var n = 0; n < 4; n++) { ang = Math.PI * 2 * n / 4 + idx; sparkAt(at, 'sp-thunder', Math.cos(ang) * (12 + idx * 3), Math.sin(ang) * (10 + idx * 2), 0); }
          }, idx * 130);
        })(i);
      }
      setTimeout(function () { flashAt(at); shake(foeSideByAt(at), 2); }, 5 * 130 + 90);
      if (strong && !low) pBurst(at.x, at.y, { count: 12, colors: ['#eef0ff', '#9aa5e8', '#fff6d0'], power: 0.85, gravity: -120, spread: Math.PI, sizes: [2, 4], life: [480, 900], shapes: ['spark', 'star'] });
    } else if (fx === 'giantbolt') {
      // 天雷破：乌云聚 → 白光一瞬 → 巨雷贯穿 → 雷波扩散（linger 落焦痕）
      if (!low) add(hrn('hr-thundercloud', at.x, at.y - 46), 720);
      setTimeout(function () {
        flashAt(at);
        boltAt(at, 0, 0, strong ? 3.4 : 3.0);
        if (!low) add(hrn('hr-boltwave'), 720);
        for (i = 0; i < 10; i++) { ang = Math.PI * 2 * i / 10; d = 24 + Math.random() * 22; sparkAt(at, 'sp-thunder', Math.cos(ang) * d, Math.sin(ang) * d, i * 20); }
      }, 210);
      shake(foeSideByAt(at), 2);
    } else if (fx === 'leichi') {
      // 大衍神雷：三雷试引 → 主雷贯穿 → 雷池点燃（余雷逐圈跳，末雷定音）
      for (i = 0; i < 3; i++) {
        (function (idx) {
          setTimeout(function () {
            var lb = hrn('hr-le', at.x - 20 + idx * 20, at.y - 12);
            lb.style.color = idx % 2 ? A : B;
            add(lb, 560);
            boltAt(at, -18 + idx * 18, -10, 1.1);
          }, idx * 90);
        })(i);
      }
      setTimeout(function () {
        flashAt(at);
        boltAt(at, 0, 0, strong ? 3 : 2.6);
        if (!low) { add(hrn('hr-lepool'), 900); add(hrn('hr-lepool', at.x + 18, at.y + 8), 820); }
        for (i = 0; i < 8; i++) { ang = Math.PI * 2 * i / 8; d = 24 + Math.random() * 22; sparkAt(at, 'sp-thunder', Math.cos(ang) * d, Math.sin(ang) * d * .7, i * 22); }
        shake(foeSideByAt(at), 2);
      }, 300);
      if (strong && !low) pBurst(at.x, at.y, { count: 14, colors: [A, B, '#eef0ff'], power: 0.9, gravity: -100, spread: Math.PI, sizes: [2, 4.2], life: [500, 940], shapes: ['spark', 'star'] });
    } else if (fx === 'trithunder') {
      // 三阳罡雷：三雷错峰三段（一起势 / 二裂地 / 末合斩），每雷带日轮
      var trX = [-26, 0, 26], trR = [-14, 0, 14];
      for (i = 0; i < 3; i++) {
        (function (idx) {
          setTimeout(function () {
            var tb = hrn('hr-tt', at.x + trX[idx], at.y - 14);
            tb.style.setProperty('--hr-r', trR[idx] + 'deg');
            add(tb, 580);
            boltAt(at, trX[idx] * .6, -12, 1.3);
            flashAt(idx === 2 ? at : { x: at.x + trX[idx], y: at.y - 12 });
            for (var n = 0; n < 5; n++) { ang = Math.PI * 2 * n / 5 + idx; sparkAt(at, 'sp-thunder', Math.cos(ang) * (16 + idx * 4), Math.sin(ang) * (12 + idx * 3), 0); }
            if (idx === 2) shake(foeSideByAt(at), 2);
          }, idx * 165);
        })(i);
      }
      if (strong && !low) pBurst(at.x, at.y, { count: 12, colors: [A, B, '#fff6d0'], power: 0.85, gravity: -130, spread: Math.PI, sizes: [2, 4], life: [480, 900], shapes: ['spark', 'star'] });
    } else if (fx === 'earthfist') {
      // 撼地拳：地隆土丘 → 拳印冲击环双层 → 碎石喷泉（尘幕收尾）
      if (!low) add(hrn('hr-ef', at.x, at.y + 16), 700);
      shake(foeSideByAt(at), strong ? 3 : 2);
      setTimeout(function () {
        if (!low) { add(hrn('hr-efring'), 720); add(hrn('hr-efring s2'), 640); }
        for (i = 0; i < 8; i++) { ang = -Math.PI / 2 + (Math.random() - .5) * 2.1; d = 16 + Math.random() * 18; sparkAt(at, 'sp-rock', Math.cos(ang) * d, Math.sin(ang) * d - 8, i * 24); }
      }, 170);
      setTimeout(function () {
        if (!low) {
          for (i = 0; i < 6; i++) {
            var chip = hrn('hr-efchip', at.x + (Math.random() - .5) * 44, at.y + 12);
            chip.style.setProperty('--hr-cx', ((Math.random() - .5) * 46).toFixed(0) + 'px');
            chip.style.setProperty('--hr-cy', (-22 - Math.random() * 22).toFixed(0) + 'px');
            chip.style.animationDelay = (i * 50) + 'ms';
            add(chip, 720);
          }
        }
        flashAt(at);
        shake(foeSideByAt(at), 2);
      }, 330);
      if (strong && !low) pBurst(at.x, at.y, { count: 14, colors: ['#ead0a0', '#96704b', '#c8a878'], power: 0.8, gravity: 320, spread: Math.PI * 1.2, sizes: [2.2, 4.6], life: [520, 960], shapes: ['dot', 'spark'] });
    } else if (fx === 'flamespiral') {
      // 焚脉劲（魔侧·对应焚天劲）：血火揉旋聚顶 → 血柱直冲 → 火屑飞溅
      if (!low) add(hrn('hr-fs', at.x, at.y - 10), 760);
      setTimeout(function () {
        if (!low) add(hrn('hr-firepillar'), 900);
        flashAt(at);
        for (i = 0; i < 10; i++) { ang = Math.PI * 2 * i / 10; d = 18 + Math.random() * 20; sparkAt(at, 'sp-fire', Math.cos(ang) * d * .8, Math.sin(ang) * d, i * 20); }
        shake(foeSideByAt(at), 2);
      }, 210);
      if (strong && !low) pBurst(at.x, at.y, { count: 14, colors: [A, B, '#ffb0b7'], power: 0.85, gravity: -100, spread: Math.PI, sizes: [2, 4.2], life: [500, 940], shapes: ['spark', 'dot'] });
    } else if (fx === 'gravwell') {
      // 夺灵术（魔侧·对应沧海吞）：摄血沉吸涡 → 血点内旋回收 → 涡心炸开
      if (!low) add(hrn('hr-vortex sink'), 980);
      setTimeout(function () {
        if (!low) add(hrn('hr-gw'), 780);
        for (i = 0; i < 8; i++) {
          ang = Math.PI * 2 * i / 8;
          sparkAt(at, 'sp-blood', Math.cos(ang) * 30, Math.sin(ang) * 20, i * 26);
        }
      }, 240);
      setTimeout(function () {
        if (!low) add(hrn('hr-chaoorb'), 640);
        flashAt(at);
        for (i = 0; i < 8; i++) { ang = Math.PI * 2 * i / 8; d = 14 + Math.random() * 14; sparkAt(at, 'sp-blood', Math.cos(ang) * d, Math.sin(ang) * d, i * 14); }
        shake(foeSideByAt(at), 2);
      }, 520);
      if (strong && !low) pBurst(at.x, at.y, { count: 12, colors: [A, B, '#ffb0b7'], power: 0.75, gravity: -60, spread: Math.PI, sizes: [2, 4], life: [500, 920], shapes: ['dot'] });
    } else if (fx === 'killarray') {
      // 天罡杀阵：法纹环走笔成阵 → 上冲光柱 → 环点齐爆（噬命诀同构血红）
      if (!low) add(hrn('hr-ka-ring'), 1100);
      setTimeout(function () {
        if (!low) add(hrn('hr-ka-beam'), 860);
        for (i = 0; i < 9; i++) { ang = Math.PI * 2 * i / 9; sparkAt(at, 'sp-qi', Math.cos(ang) * 30, Math.sin(ang) * 20, i * 22); }
      }, 300);
      setTimeout(function () {
        flashAt(at);
        impactFlashRing(at, A);
        if (!low) add(hrn('hr-starburst'), 640);
        for (i = 0; i < 10; i++) { ang = Math.PI * 2 * i / 10; d = 22 + Math.random() * 24; sparkAt(at, 'sp-qi', Math.cos(ang) * d, Math.sin(ang) * d, i * 16); }
        shake(foeSideByAt(at), 2);
      }, 620);
      if (strong && !low) pBurst(at.x, at.y, { count: 14, colors: [A, B, '#fff6c0'], power: 0.9, gravity: -80, spread: Math.PI, sizes: [2, 4.2], life: [520, 960], shapes: ['star', 'dot'] });
    } else if (fx === 'swordring') {
      // 御剑术：五道剑痕交叉齐斩（错峰 36°）→ 剑星迸雨（追风剑同族但为剑阵）
      for (i = 0; i < 5; i++) {
        (function (idx) {
          setTimeout(function () {
            var sb = hrn('hr-sr', at.x, at.y - 6);
            sb.style.setProperty('--hr-r', (-56 + idx * 28) + 'deg');
            add(sb, 560);
            for (var n = 0; n < 3; n++) { ang = -0.6 + (Math.random() - .5) * .7; sparkAt(at, 'sp-metal', Math.cos(ang) * (18 + idx * 3) * (idx % 2 ? 1 : -1), Math.sin(ang) * 12, 0); }
          }, idx * 62);
        })(i);
      }
      setTimeout(function () { flashAt(at); shake(foeSideByAt(at), 1); }, 380);
      if (strong && !low) pBurst(at.x, at.y, { count: 12, colors: [A, B, '#dbe3ea'], power: 0.8, gravity: -150, spread: Math.PI, sizes: [1.8, 3.6], life: [480, 900], shapes: ['spark', 'star'] });
    } else if (fx === 'blade') {
      // 血刃诀：血月刃弧三连旋斩（区别于斩仙飞刀的白线贯穿）→ 血雨溅落
      add(hrn('hr-bd'), 600);
      add(hrn('hr-bd r2'), 540);
      setTimeout(function () {
        add(hrn('hr-bd r3'), 500);
        flashAt(at);
        for (i = 0; i < 10; i++) { ang = Math.PI * 2 * i / 10; d = 18 + Math.random() * 22; sparkAt(at, 'sp-blood', Math.cos(ang) * d, Math.sin(ang) * d, i * 18); }
        shake(foeSideByAt(at), 2);
      }, 200);
      if (strong && !low) pBurst(at.x, at.y, { count: 12, colors: [A, B, '#ffb0b7'], power: 0.8, gravity: 60, spread: Math.PI, sizes: [2, 4], life: [500, 920], shapes: ['spark', 'dot'] });
    }
    return true;
  }

  /* 命中处一圈泛光（金刚拳等重击的通用配件） */
  function impactFlashRing(at, color) {
    if (!layer) return;
    var r = mkNode();
    r.className = 'bfx-hitring';
    if (color) r.style.color = color;
    r.style.left = at.x + 'px';
    r.style.top = at.y + 'px';
    layer.appendChild(r);
    setTimeout(function () { if (r.parentNode) r.parentNode.removeChild(r); }, 620);
  }
  /* impact 只知道命中点，震屏要按"挨打的是谁"来 —— 命中点在对手半场就震对手 */
  function foeSideByAt(at) {
    try { return at.x < (layer.clientWidth || 300) / 2 ? 'my' : 'op'; } catch (e) { return 'op'; }
  }

  /* ── 高级演出层（fx_render）注入：每次命中统一叠加 canvas 光晕/冲击波/粒子，
      strong 再接一眼停帧；正魔共用，主题色由调用方 `fx` 决定（魔道走血红）。
      dir：攻击方向角（命中点 reverse 到攻击者 → 命中点），供新编排的定向拖影使用。 */
  function hitBoost(fx, at, strong, hardKey) {
    var fs = g.LS.fxStage;
    if (!fs || !fs.avail()) return;
    var c = forceRed ? FX_THEME.xie : (FX_KEY_THEME[fx] || sceneTheme(fx, null));
    var dir = 0;
    if (layer) {
      var atFrom = at.x < (layer.clientWidth || 300) / 2 ? 'op' : 'my';   // 命中点偏左 → 攻击者在右
      var src = centerOf(atFrom);
      dir = Math.atan2(at.y - src.y, at.x - src.x);
    }
    fs.hit(at.x, at.y, c, strong, dir);
    var hk = hardKey || fx;
    if (strong && HARD_HITS[hk]) {
      fs.hitstop(90); fs.stageShake(true); fs.flash(c[0]);
      prevail(stageEl(), hk);                       // V2：大招全屏背景（道韵扩散环）
    }
    else if (strong) fs.hitstop(34);
  }

  /* V2：大招命中瞬间，给舞台挂一瞬全屏背景（.bfx-stage.bfx-prevail） */
  function stageEl() { return box ? box.querySelector('.bfx-stage') : null; }
  function prevail(stg, hk) {
    if (!stg) return;
    if (document.documentElement.classList.contains('lowfx')) return;   // 低性能直接不挂
    var isStr = hk && /leichi|giantbolt|fivebolt|chaos|bloodaltar|killarray|trithunder/.test(String(hk));
    cls(stg, 'bfx-prevail', true);
    if (isStr) cls(stg, 'bfx-prevail-strong', true);
    (function (n) {
      setTimeout(function () {
        if (!n) return;
        cls(n, 'bfx-prevail', false);
        cls(n, 'bfx-prevail-strong', false);
      }, 940);
    })(stg);
  }

  /* ── 滞留特效（SKILL_SKINS.linger）：命中后留在地面的专属痕迹，逐招可辨。
     strong 更强更大；lowfx / reduced-motion 下自动缩短（纯 CSS 收敛）。 */
  function linger(cls2, at, fx, strong, part) {
    if (!layer || !cls2) return;
    if (document.documentElement.classList.contains('lowfx')) return;
    var n = mkNode();
    n.className = 'bfx-linger ' + cls2 + (strong ? ' is-strong' : '');
    n.style.left = at.x + 'px'; n.style.top = at.y + 'px';
    var accent = forceRed ? '#ffb0b7' : ((FX_KEY_THEME[fx] || sceneTheme(fx, null))[0] || '#f8ebc4');
    n.style.setProperty('--linger-a', accent);
    var spans = (strong ? 4 : 3);
    for (var i = 0; i < spans; i++) {
      var i2 = document.createElement('i');
      i2.style.animationDelay = (i * 70) + 'ms';
      n.appendChild(i2);
    }
    removeLater(n, strong ? 1200 : 950);
  }

  function impact(fx, at, strong) {
    if (!layer) return;
    if (g.LS.fxStage) hitBoost(fx, at, strong);
    var sk = skinOf(fx);
    if (sk) linger(sk.linger, at, fx, strong, sk.part);
    if (strong) {
      var c = forceRed ? FX_THEME.xie : sceneTheme(fx, null);
      pBurst(at.x, at.y, {
        count: 10, colors: [c[0] || '#ffe9b8', c[1] || '#e88a4a'],
        power: 0.7, gravity: -140, spread: Math.PI, sizes: [2, 4], life: [460, 860],
        shapes: (sk && sk.part) ? sk.part : ['spark', 'dot']
      });
    }
    if (impactNew(fx, at, strong)) return;   // 新增招式形态优先（批次一）
    if (impactHero(fx, at, strong)) return;   // 专属大招编舞（批次三，优先于备用模组）
    if (impactReserve(fx, at, strong)) return; // 备用动作模组（批次二）
    var k = fx;
    var i, ang, dist;
    if (k === 'leichi') {
      // 九雷连环 + 雷池
      for (i = 0; i < 9; i++) boltAt(at, -26 + (i % 3) * 26, Math.floor(i / 3) * 90 + (i % 3) * 22);
      var lp = mkNode();
      lp.className = 'bfx-leipool';
      lp.style.left = at.x + 'px';
      layer.appendChild(lp);
      (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 800); })(lp);
      flashAt(at);
      for (i = 0; i < 10; i++) {
        ang = Math.PI * 2 * i / 10;
        dist = 26 + Math.random() * 24;
        sparkAt(at, 'sp-thunder', Math.cos(ang) * dist, Math.sin(ang) * dist, i * 24);
      }
    } else if (k === 'giantbolt') {
      var bt = boltAt(at, 0, 0, 3.2);
      flashAt(at);
      for (i = 0; i < 9; i++) {
        ang = Math.PI * 2 * i / 9;
        dist = 24 + Math.random() * 22;
        sparkAt(at, 'sp-thunder', Math.cos(ang) * dist, Math.sin(ang) * dist, i * 22);
      }
    } else if (k === 'fivebolt') {
      var cols = ['#f0e2a0', '#9ed69a', '#a8d8f0', '#f0a87c', '#d8bd8a'];
      for (i = 0; i < 5; i++) {
        var fc = mkNode();
        fc.className = 'bfx-fivebolt-col';
        fc.style.color = cols[i];
        fc.style.left = (at.x - 32 + i * 16) + 'px';
        fc.style.top = at.y + 'px';
        fc.style.animationDelay = (i * 70) + 'ms';
        layer.appendChild(fc);
        (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 900); })(fc);
      }
      flashAt(at);
      for (i = 0; i < 9; i++) {
        ang = Math.PI * 2 * i / 9;
        dist = 24 + Math.random() * 20;
        sparkAt(at, 'sp-thunder', Math.cos(ang) * dist, Math.sin(ang) * dist, i * 20);
      }
    } else if (k === 'swordring') {
      // 五剑齐至：交错斩痕 + 火星
      for (i = 0; i < 3; i++) {
        var sl2 = mkNode();
        sl2.className = 'bfx-slash';
        sl2.style.left = at.x + 'px'; sl2.style.top = at.y + 'px';
        sl2.style.transform = 'rotate(' + (28 + i * 26) + 'deg)';
        sl2.style.animationDelay = (i * 60) + 'ms';
        layer.appendChild(sl2);
        (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 560); })(sl2);
      }
      for (i = 0; i < 10; i++) {
        ang = -0.6 + (Math.random() - 0.5) * 0.7;
        dist = 24 + Math.random() * 26;
        sparkAt(at, 'sp-metal', Math.cos(ang) * dist * (i % 2 ? 1 : -1), Math.sin(ang) * dist, i * 18);
      }
    } else if (k === 'flyingblade') {
      // 刀气贯穿 + 血线
      var bls = mkNode();
      bls.className = 'bfx-slash';
      bls.style.left = at.x + 'px'; bls.style.top = at.y + 'px';
      layer.appendChild(bls);
      (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 560); })(bls);
      var bl = mkNode();
      bl.className = 'bfx-bloodline';
      bl.style.left = at.x + 'px'; bl.style.top = at.y + 'px';
      layer.appendChild(bl);
      (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 620); })(bl);
      // 命中后 0.4s 在目标身上留下一道渐隐刀痕（2.6s）
      (function (p2) {
        setTimeout(function () {
          if (!layer) return;
          var sc = mkNode();
          sc.className = 'bfx-scar';
          sc.style.left = p2.x + 'px'; sc.style.top = p2.y + 'px';
          layer.appendChild(sc);
          setTimeout(function () { if (sc.parentNode) sc.parentNode.removeChild(sc); }, 2800);
        }, 400);
      })(at);
      for (i = 0; i < 10; i++) {
        ang = -0.55 + (Math.random() - 0.5) * 0.5;
        dist = 28 + Math.random() * 26;
        sparkAt(at, 'sp-metal', Math.cos(ang) * dist * (i % 2 ? 1 : -1), Math.sin(ang) * dist, i * 15);
      }
    } else if (k === 'starfingers') {
      var sb2 = mkNode();
      sb2.className = 'bfx-starburst';
      sb2.style.left = at.x + 'px'; sb2.style.top = at.y + 'px';
      layer.appendChild(sb2);
      (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 700); })(sb2);
      var ray = mkNode();
      ray.className = 'bfx-starshot';
      ray.style.left = at.x + 'px'; ray.style.top = at.y + 'px';
      layer.appendChild(ray);
      (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 620); })(ray);
      for (i = 0; i < 9; i++) {
        ang = Math.PI * 2 * i / 9 + 0.2;
        dist = 22 + Math.random() * 22;
        sparkAt(at, 'sp-qi', Math.cos(ang) * dist, Math.sin(ang) * dist, i * 18);
      }
    } else if (k === 'skyfire') {
      // 冲天火柱 + 火苗
      var pil = mkNode();
      pil.className = 'bfx-firepillar';
      pil.style.left = at.x + 'px'; pil.style.top = (at.y + 30) + 'px';
      layer.appendChild(pil);
      (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 900); })(pil);
      for (i = 0; i < 3; i++) {
        var f3 = mkNode();
        f3.className = 'bfx-flame f' + i;
        f3.style.left = (at.x - 16 + i * 16) + 'px';
        f3.style.top = (at.y + 14) + 'px';
        f3.style.animationDelay = (i * 60) + 'ms';
        layer.appendChild(f3);
        (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 1000); })(f3);
      }
      for (i = 0; i < 12; i++) {
        ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.9;
        dist = 22 + Math.random() * 30;
        sparkAt(at, 'sp-fire', Math.cos(ang) * dist * 0.8, Math.sin(ang) * dist, i * 22);
      }
    } else if (k === 'prairiefire') {
      for (i = 0; i < 2; i++) {
        var fl2 = mkNode();
        fl2.className = 'bfx-fireline';
        fl2.style.left = at.x + 'px';
        fl2.style.top = (at.y + 34) + 'px';
        if (i === 1) { fl2.style.transform = 'scaleX(-1)'; fl2.style.transformOrigin = 'left center'; }
        fl2.style.animationDelay = (i * 80) + 'ms';
        layer.appendChild(fl2);
        (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 1000); })(fl2);
      }
      for (i = 0; i < 10; i++) {
        ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.4;
        dist = 18 + Math.random() * 24;
        sparkAt(at, 'sp-fire', Math.cos(ang) * dist, Math.sin(ang) * dist, i * 26);
      }
    } else if (k === 'whirlpool') {
      for (i = 0; i < 2; i++) {
        var dv = mkNode();
        dv.className = 'bfx-devour';
        dv.style.left = at.x + 'px'; dv.style.top = at.y + 'px';
        dv.style.animationDelay = (i * 120) + 'ms';
        layer.appendChild(dv);
        (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 1100); })(dv);
      }
      for (i = 0; i < 10; i++) {
        ang = Math.PI * 2 * i / 10;
        dist = 24 + Math.random() * 18;
        sparkAt(at, 'sp-drop', Math.cos(ang) * dist, Math.sin(ang) * dist, i * 26);
      }
    } else if (k === 'chaos') {
      for (i = 0; i < 2; i++) {
        var cb = mkNode();
        cb.className = 'bfx-chaosburst';
        cb.style.left = at.x + 'px'; cb.style.top = at.y + 'px';
        cb.style.animationDelay = (i * 110) + 'ms';
        layer.appendChild(cb);
        (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 1000); })(cb);
      }
      var stg2 = box.querySelector('.bfx-stage');
      if (stg2) { cls(stg2, 'bfx-quake', true); setTimeout(function () { cls(stg2, 'bfx-quake', false); }, 380); }
      for (i = 0; i < 10; i++) {
        ang = Math.PI * 2 * i / 10;
        dist = 22 + Math.random() * 24;
        sparkAt(at, 'sp-qi', Math.cos(ang) * dist, Math.sin(ang) * dist, i * 20);
      }
    } else if (k === 'thunder') {
      for (i = 0; i < 3; i++) boltAt(at, -18 + i * 18, i * 70);
      var fl = mkNode();
      fl.className = 'bfx-flashbig';
      fl.style.setProperty('--fx-x', at.x + 'px');
      fl.style.setProperty('--fx-y', at.y + 'px');
      layer.appendChild(fl);
      (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 520); })(fl);
      for (i = 0; i < 9; i++) {
        ang = Math.PI * 2 * i / 9;
        dist = 22 + Math.random() * 20;
        sparkAt(at, 'sp-thunder', Math.cos(ang) * dist, Math.sin(ang) * dist, i * 20);
      }
    } else if (k === 'blade') {
      var sl = mkNode();
      sl.className = 'bfx-slash';
      sl.style.left = at.x + 'px'; sl.style.top = at.y + 'px';
      layer.appendChild(sl);
      (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 480); })(sl);
      for (i = 0; i < 9; i++) {
        ang = -0.5 + (Math.random() - 0.5) * 0.6;
        dist = 26 + Math.random() * 24;
        sparkAt(at, 'sp-metal', Math.cos(ang) * dist * (i % 2 ? 1 : -1), Math.sin(ang) * dist, i * 16);
      }
    } else if (k === 'star') {
      var sb = mkNode();
      sb.className = 'bfx-starburst';
      sb.style.left = at.x + 'px'; sb.style.top = at.y + 'px';
      layer.appendChild(sb);
      (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 660); })(sb);
      for (i = 0; i < 8; i++) {
        ang = Math.PI * 2 * i / 8 + 0.2;
        dist = 20 + Math.random() * 22;
        sparkAt(at, 'sp-qi', Math.cos(ang) * dist, Math.sin(ang) * dist, i * 18);
      }
    } else if (k === 'fist' || k === 'burst') {
      for (i = 0; i < (k === 'burst' ? 2 : 1); i++) {
        var wv = mkNode();
        wv.className = 'bfx-wave';
        wv.style.left = at.x + 'px'; wv.style.top = at.y + 'px';
        wv.style.animationDelay = (i * 120) + 'ms';
        layer.appendChild(wv);
        (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 900); })(wv);
      }
      var stg = box.querySelector('.bfx-stage');
      if (stg) { cls(stg, 'bfx-quake', true); setTimeout(function () { cls(stg, 'bfx-quake', false); }, 380); }
      for (i = 0; i < 8; i++) {
        ang = Math.PI * 2 * i / 8;
        dist = 20 + Math.random() * 22;
        sparkAt(at, 'sp-qi', Math.cos(ang) * dist, Math.sin(ang) * dist, i * 18);
      }
    } else if (k === 'fireblast') {
      for (i = 0; i < 4; i++) {
        var f2 = mkNode();
        f2.className = 'bfx-flame f' + i;
        f2.style.left = (at.x - 24 + i * 16) + 'px';
        f2.style.top = (at.y + 10) + 'px';
        f2.style.animationDelay = (i * 50) + 'ms';
        f2.style.width = '22px'; f2.style.height = '28px';
        layer.appendChild(f2);
        (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 1000); })(f2);
      }
      for (i = 0; i < 12; i++) {
        ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.8;
        dist = 20 + Math.random() * 28;
        sparkAt(at, 'sp-fire', Math.cos(ang) * dist * 0.8, Math.sin(ang) * dist, i * 22);
      }
    } else if (k === 'whirl') {
      for (i = 0; i < 2; i++) {
        var ww = mkNode();
        ww.className = 'bfx-waterwrap' + (i ? ' w2' : '');
        ww.style.left = at.x + 'px'; ww.style.top = at.y + 'px';
        layer.appendChild(ww);
        (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 1000); })(ww);
      }
      for (i = 0; i < 9; i++) {
        ang = Math.PI * 2 * i / 9;
        dist = 22 + Math.random() * 18;
        sparkAt(at, 'sp-drop', Math.cos(ang) * dist, Math.sin(ang) * dist - 4, i * 24);
      }
    } else if (k === 'metal') {
      // 白线斩痕 + 直线飞散的火星
      var slash = mkNode();
      slash.className = 'bfx-slash';
      slash.style.left = at.x + 'px'; slash.style.top = at.y + 'px';
      layer.appendChild(slash);
      setTimeout(function () { if (slash.parentNode) slash.parentNode.removeChild(slash); }, 420);
      for (i = 0; i < 8; i++) {
        ang = -0.55 + (Math.random() - 0.5) * 0.5;
        dist = 26 + Math.random() * 22;
        sparkAt(at, 'sp-metal', Math.cos(ang) * dist * (i % 2 ? 1 : -1), Math.sin(ang) * dist, i * 18);
      }
    } else if (k === 'wood') {
      // 藤蔓从命中点攀出 + 落叶
      for (i = 0; i < 3; i++) {
        var vine = mkNode();
        vine.className = 'bfx-vine v' + i;
        vine.style.left = at.x + 'px'; vine.style.top = at.y + 'px';
        layer.appendChild(vine);
        (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 1000); })(vine);
      }
      for (i = 0; i < 7; i++) {
        ang = Math.PI * (0.15 + Math.random() * 0.7);
        dist = 18 + Math.random() * 20;
        sparkAt(at, 'sp-leaf', Math.cos(ang) * dist, -Math.abs(Math.sin(ang)) * dist * 0.6, i * 40);
      }
    } else if (k === 'water') {
      // 同心波纹
      for (i = 0; i < 3; i++) {
        var rip = mkNode();
        rip.className = 'bfx-ripple';
        rip.style.left = at.x + 'px'; rip.style.top = at.y + 'px';
        rip.style.animationDelay = (i * 90) + 'ms';
        layer.appendChild(rip);
        (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 1100); })(rip);
      }
      for (i = 0; i < 8; i++) {
        ang = Math.PI * 2 * i / 8;
        dist = 20 + Math.random() * 16;
        sparkAt(at, 'sp-drop', Math.cos(ang) * dist, Math.sin(ang) * dist - 6, i * 22);
      }
    } else if (k === 'fire') {
      // 火苗上窜 + 火星
      for (i = 0; i < 3; i++) {
        var flame = mkNode();
        flame.className = 'bfx-flame f' + i;
        flame.style.left = (at.x - 17 + i * 17) + 'px';
        flame.style.top = (at.y + 12) + 'px';
        flame.style.animationDelay = (i * 60) + 'ms';
        layer.appendChild(flame);
        (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 1000); })(flame);
      }
      for (i = 0; i < 10; i++) {
        ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
        dist = 18 + Math.random() * 26;
        sparkAt(at, 'sp-fire', Math.cos(ang) * dist * 0.8, Math.sin(ang) * dist, i * 26);
      }
    } else if (k === 'earth') {
      // 碎石崩落
      for (i = 0; i < 6; i++) {
        ang = Math.PI * (0.15 + Math.random() * 0.7);
        dist = 24 + Math.random() * 20;
        sparkAt(at, 'sp-rock', Math.cos(ang) * dist, -Math.abs(Math.sin(ang)) * dist * 0.5, i * 30);
      }
      var dust = mkNode();
      dust.className = 'bfx-dust';
      dust.style.left = at.x + 'px'; dust.style.top = (at.y + 18) + 'px';
      layer.appendChild(dust);
      setTimeout(function () { if (dust.parentNode) dust.parentNode.removeChild(dust); }, 900);
    } else {
      // 无相：冲击波 + 气点
      var wave = mkNode();
      wave.className = 'bfx-wave';
      wave.style.left = at.x + 'px'; wave.style.top = at.y + 'px';
      layer.appendChild(wave);
      setTimeout(function () { if (wave.parentNode) wave.parentNode.removeChild(wave); }, 700);
      for (i = 0; i < 7; i++) {
        ang = Math.PI * 2 * i / 7 + Math.random() * 0.4;
        dist = 16 + Math.random() * 20;
        sparkAt(at, 'sp-qi', Math.cos(ang) * dist, Math.sin(ang) * dist, i * 20);
      }
    }
  }

  function shake(side, strong) {
    var el = sideEl(side);
    if (!el) return;
    cls(el, 'bfx-hurt', true);
    cls(el, 'bfx-hit-squash', true);          // V2：受击先压缩回弹，再接抖动
    if (strong) cls(el, 'bfx-hurt-strong', true);
    setTimeout(function () { cls(el, 'bfx-hurt', false); cls(el, 'bfx-hurt-strong', false); cls(el, 'bfx-hit-squash', false); }, 460);
  }

  var FX_ACCENT = {
    '金': '#e6c66f', '木': '#86c978', '水': '#82c9ef',
    '火': '#ff9966', '土': '#d0a878', '五行': '#e8d7a2'
  };
  function telegraph(side, fx, el) {
    var host = sideEl(side);
    var st = box && box.querySelector('.bfx-stage');
    if (!host || !st) return null;
    var node = mkNode();
    node.className = 'bfx-cast-telegraph fx-' + (fx || 'qi');
    var accent = FX_ACCENT[el] || '#e8d7a2';
    node.style.setProperty('--fx-accent', accent);
    st.style.setProperty('--fx-accent', accent);
    host.appendChild(node);
    cls(st, 'bfx-casting', true);
    st.dataset.fx = fx || 'qi';
    return node;
  }
  function clearTelegraph(node) {
    if (node && node.parentNode) node.parentNode.removeChild(node);
    var st = box && box.querySelector('.bfx-stage');
    if (st) cls(st, 'bfx-casting', false);
  }

var FX_THEME = {
    metal: ['#fff2b8', '#d8a949'], wood: ['#c6f39a', '#5caa69'],
    water: ['#d4f5ff', '#4f9ed0'], fire: ['#ffe0a0', '#e65d3f'],
    earth: ['#ead0a0', '#96704b'], qi: ['#f8ebc4', '#a793d4'],
    xie: ['#ffb0b7', '#b40824']
  };
  /* 魔道血红覆写：节点级注入 CSS 变量，批次二模板走 --fx-a/--fx-b/--fx-c 自动变血红 */
  var FX_THEME_MOLD = {
    '--fx-a': '#ffb0b7',
    '--fx-b': '#b40824',
    '--fx-c': 'rgba(255,80,110,.62)'
  };
  var moldOn = false;
  /** 血红演出强制色：魔道命中/血祭经 xiePub 一律按血红主题色跑 hitBoost 与粒子爆点 */
  var forceRed = false;
  function themeNode(n) {
    if (!n) return n;
    for (var k in FX_THEME_MOLD) n.style.setProperty(k, FX_THEME_MOLD[k]);
    return n;
  }
  /* 模块级节点工厂：moldOn 时自动落血红 CSS 变量（统一魔道形态入口） */
  function mkNode() {
    var n = document.createElement('div');
    if (moldOn) themeNode(n);
    return n;
  }
  /** 以血红主题跑一次既有形态：临时打开 moldOn + forceRed，走 impactNew/impactReserve 原逻辑，
      节点自动带血红变量，hitBoost/pBurst 也强制血红（2026-09-23 修正魔道演出配正常色问题） */
  function xiePub(key, at, strong) {
    if (!layer) return;
    var was = moldOn, wasRed = forceRed;
    moldOn = true;
    forceRed = true;
    impact(key, at, strong);
    moldOn = was;
    forceRed = wasRed;
  }
function sceneTheme(fx, el) {
    if (/^xie-/.test(fx || '')) return FX_THEME.xie;
    var k = elKey(el);
    if (k === 'qi') k = /fire|flame|sky|prairie/.test(fx || '') ? 'fire' : /water|whirl|frost/.test(fx || '') ? 'water' : /wood|vine|root|sprout/.test(fx || '') ? 'wood' : /earth|rock|sink|dust/.test(fx || '') ? 'earth' : /blade|sword|gold|metal|cut/.test(fx || '') ? 'metal' : 'qi';
    return FX_THEME[k] || FX_THEME.qi;
  }
  /* ── 高级演出配色表（弹道拖尾/命中爆点/光晕）：招式 key → [亮, 暗]。
     未列出的 key 回退 sceneTheme 推断（五行已覆盖）；
     这同时是"加新特效只需添一行"的扩展点（fx_render 高级层取色）。 */
  var FX_KEY_THEME = {
    leichi: ['#e6e0ff', '#8a7fd8'], giantbolt: ['#eef0ff', '#9aa5e8'],
    fivebolt: ['#f0e2a0', '#c8a04a'], flyingblade: ['#ffffff', '#cfd8e0'],
    starfingers: ['#fff6c0', '#e8b44a'], skyfire: ['#ffe0a0', '#e65d3f'],
    flamespiral: ['#ffd9a0', '#d9542c'],
    prairiefire: ['#ffd9a0', '#d9542c'], whirl: ['#c8ecff', '#4f9ed0'],
    whirlpool: ['#c8ecff', '#4f9ed0'], chaos: ['#f8ebc4', '#a793d4'],
    swordblade: ['#ffffff', '#cfd8e0'],
    breathring: ['#fff6d6', '#cfd89a'], crosscut: ['#ffffff', '#b9c4d0'],
    triplebolt: ['#e6e0ff', '#8a7fd8'], windblades: ['#eaf4ff', '#9cc3e0'],
    palmseal: ['#f4e2a8', '#d8a949'], fivecol: ['#f0e2a0', '#e8c06a'],
    rootlock: ['#c6f39a', '#5caa69'], goldburst: ['#fff6d0', '#d8a949'],
    sinkhole: ['#ead0a0', '#96704b'], acupoint: ['#fff6d6', '#cfd89a'],
    sprout: ['#c6f39a', '#5caa69'], swordarc: ['#ffffff', '#cfd8e0'],
    phantomsword: ['#ffffff', '#cfd8e0'], moonedge: ['#fff6d6', '#d8b44a'],
    chainblade: ['#ffffff', '#cfd8e0'], thunderchain: ['#e6e0ff', '#8a7fd8'],
    trithunder: ['#eef0ff', '#9aa5e8'], cinderburst: ['#ffd9a0', '#d9542c'],
    frostshard: ['#d8f2ff', '#7fc4e0'], tidalwave: ['#c8ecff', '#4f9ed0'],
    thornrain: ['#c6f39a', '#4f9e55'], earthfist: ['#ead0a0', '#96704b'],
    bindseal: ['#f8ebc4', '#b9a06a'], gravwell: ['#e8d7f0', '#9670c0'],
    killarray: ['#f0e2a0', '#c8a04a'], jadeguard: ['#e8f6d0', '#7fc46a'],
    healcircle: ['#c6f39a', '#5caa69'], cauldron: ['#e8dcc8', '#b98a5a'],
    lotus: ['#c8f5d8', '#4f9e55'], bloodaltar: ['#ffb0b7', '#b40824'],
    blade: ['#ffffff', '#b8c4d0'], star: ['#fff6c0', '#e8b44a'],
    fist: ['#f8ebc4', '#a793d4'], burst: ['#f8ebc4', '#a793d4'],
    fireblast: ['#ffe0a0', '#e65d3f'], thunder: ['#e6e0ff', '#8a7fd8'],
    'xie-ranged': ['#ffb0b7', '#b40824'],
    metal: ['#ffffff', '#b9c4d0'], wood: ['#c6f39a', '#5caa69'],
    water: ['#d4f5ff', '#4f9ed0'], fire: ['#ffe0a0', '#e65d3f'],
    earth: ['#ead0a0', '#96704b'], qi: ['#f8ebc4', '#a793d4']
  };
  /* 专属大招名单：命中 strong 时在普通停帧之上，再给舞台震 + 全屏闪 + 长停帧。
     正道按 fx 命中；魔道命中形态对应同样的 key（XIE_CARD_FX 复用之），共用此表。 */
  var HARD_HITS = {
    leichi: 1, giantbolt: 1, fivebolt: 1, skyfire: 1, prairiefire: 1,
    whirl: 1, whirlpool: 1, chaos: 1, flyingblade: 1, starfingers: 1,
    trithunder: 1, earthfist: 1, killarray: 1, bloodaltar: 1
  };
  function sceneAt(name, at, fx, el) {
    if (!layer) return null;
    var n = mkNode(), c = sceneTheme(fx, el);
    n.className = name + ' scene-' + (fx || 'qi');
    n.style.left = at.x + 'px'; n.style.top = at.y + 'px';
    n.style.setProperty('--scene-a', c[0]); n.style.setProperty('--scene-b', c[1]);
    return n;
  }
  function sceneCast(side, fx, el) {
    var n = sceneAt('bfx-cast-scene', centerOf(side), fx, el);
    if (!n) return null;
    n.innerHTML = '<i class="scene-orbit o1"></i><i class="scene-orbit o2"></i><i class="scene-rune r1">*</i><i class="scene-rune r2">+</i><i class="scene-rune r3">x</i><i class="scene-core"></i><i class="scene-ring"></i>';
    layer.appendChild(n); return n;
  }
  function sceneImpact(at, fx, el, strong) {
    var n = sceneAt('bfx-impact-scene' + (strong ? ' is-strong' : ''), at, fx, el);
    if (!n) return;
    var shards = '';
    for (var i = 0; i < (strong ? 14 : 9); i++) shards += '<i class="scene-shard" style="--a:' + (Math.PI * 2 * i / (strong ? 14 : 9)) + 'rad;--d:' + (30 + i % 4 * 9) + 'px"></i>';
    n.innerHTML = '<i class="scene-bloom"></i><i class="scene-ring ir1"></i><i class="scene-ring ir2"></i><i class="scene-cross"></i><i class="scene-cross c2"></i><i class="scene-core"></i>' + shards;
    layer.appendChild(n); setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, strong ? 1050 : 860);
  }

  /* ── 罡气护罩：升起 / 常驻缓转 / 受击涟漪 / 碎裂 ───── */
  function guardNode(side) {
    var d = mkNode();
    d.className = 'bfx-guard guard-' + side;
    d.innerHTML =
      '<div class="guard-dome"></div>' +
      '<div class="guard-shields"><i class="gs s0"></i><i class="gs s1"></i><i class="gs s2"></i><i class="gs s3"></i></div>' +
      '<div class="guard-hex"></div>' +
      '<div class="guard-runegrid"></div>' +
      '<div class="guard-base"></div>';
    return d;
  }
  /** 引擎每帧同步罡气值：>0 起罩，减少时涟漪，归零碎裂 */
  function setShield(side, value) {
    if (!box) return;
    var v = Math.max(0, Math.round(value || 0));
    var prev = guardVal[side] || 0;
    if (v === prev) return;
    guardVal[side] = v;
    var node = guards[side];
    if (v > 0 && !node) {
      node = guardNode(side);
      if (guardTheme[side] === 'xie') node.classList.add('guard-xie');
      var st = box.querySelector('.bfx-stage');
      if (st) st.appendChild(node);
      guards[side] = node;
      cls(node, 'guard-up', true);
    } else if (node) {
      if (v <= 0) {
        cls(node, 'guard-break', true);
        guards[side] = null;
        guardTheme[side] = null;
        (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 620); })(node);
      } else if (v < prev) {
        cls(node, 'guard-hit', true);
        if (g.LS.fxStage && g.LS.fxStage.avail()) {   // 2026-09-23：罡罩受击接线 shieldPing（fx_render 已实现，此前未调用）
          var spc = guardTheme[side] === 'xie' ? '#ffb0b7' : '#a8d8f0';
          var spp = centerOf(side);
          g.LS.fxStage.shieldPing(spp.x, spp.y, spc);
        }
        setTimeout(function () { cls(node, 'guard-hit', false); }, 500);
      } else {
        cls(node, 'guard-bump', true);
        setTimeout(function () { cls(node, 'guard-bump', false); }, 340);
      }
    }
  }

  function removeLater(node, ms) {
    if (!node || !layer) return null;
    layer.appendChild(node);
    setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, ms);
    return node;
  }

  function xieAfterimages(from, to, side) {
    if (!layer) return;
    for (var i = 0; i < 4; i++) {
      var ghost = document.createElement('i');
      ghost.className = 'bfx-xie-afterimage side-' + side;
      ghost.style.left = (from.x + (to.x - from.x) * (i + 1) / 5) + 'px';
      ghost.style.top = (from.y + (to.y - from.y) * (i + 1) / 5) + 'px';
      ghost.style.animationDelay = (i * 34) + 'ms';
      removeLater(ghost, 520 + i * 34);
    }
  }

function xieImpact(at, strong, melee, hardKey) {
    if (!layer) return;
    if (g.LS.fxStage) hitBoost('xie-blood', at, strong, hardKey);
    var burst = mkNode();
    burst.className = 'bfx-xie-impact' + (strong ? ' is-strong' : '') + (melee ? ' is-melee' : '');
    burst.style.left = at.x + 'px'; burst.style.top = at.y + 'px';
    removeLater(burst, 900);
    impactFlashRing(at, '#d4142f');
    if (strong) pBurst(at.x, at.y, {
      count: 14, colors: ['#ffb0b7', '#ff6f8a', '#b40824', '#7a0718'],
      power: 0.85, gravity: -120, spread: Math.PI, sizes: [2, 4.5], life: [520, 980]
    });
    for (var i = 0; i < (strong ? 14 : 9); i++) {
      var ang = Math.PI * 2 * i / (strong ? 14 : 9) + Math.random() * 0.24;
      var dist = 24 + Math.random() * (strong ? 42 : 26);
      sparkAt(at, 'sp-blood', Math.cos(ang) * dist, Math.sin(ang) * dist, i * 18);
    }
  }

  function xieBloodReturn(from, to) {
    if (!layer) return;
    var flow = mkNode();
    flow.className = 'bfx-xie-return-flow';
    flow.style.left = from.x + 'px'; flow.style.top = from.y + 'px';
    flow.style.setProperty('--blood-return-x', (to.x - from.x) + 'px');
    flow.style.setProperty('--blood-return-y', (to.y - from.y) + 'px');
    removeLater(flow, 760);
  }

  function xieShieldCast(side, card) {
    var at = centerOf(side);
    var seal = mkNode();
    seal.className = 'bfx-xie-shield-cast tier-' + Math.min(3, Math.max(1, Math.ceil((card.cost || 1) / 3)));
    seal.style.left = at.x + 'px'; seal.style.top = at.y + 'px';
    seal.innerHTML = '<i class="blood-shell"></i><i class="blood-ring r1"></i><i class="blood-ring r2"></i><b>血罡</b>';
    removeLater(seal, 1200);
  }

  function xieBuffCast(side, card) {
    var at = centerOf(side);
    var seal = mkNode();
    seal.className = 'bfx-xie-buff tier-' + Math.min(3, Math.max(1, Math.ceil((card.cost || 1) / 3)));
    seal.style.left = at.x + 'px'; seal.style.top = at.y + 'px';
    seal.innerHTML = '<i class="blood-column"></i><i class="blood-sigil"></i><i class="blood-orbit o1"></i>' +
      '<i class="blood-orbit o2"></i><i class="blood-orbit o3"></i><b>祭</b>';
    removeLater(seal, 1450);
  }

  function skillFeedback(event, card) {
    var side = event.side === 'op' ? 'op' : 'my';
    var at = centerOf(side);
    var kind = event.skillKind || event.type;
    var key = SKILL_FX[kind] || 'qi';
    if (kind === 'qi') {
      float(side, event.amount > 0 ? '+' + event.amount + ' 行动点' : '行动点已满', event.amount > 0 ? 'tag' : 'tag-weak');
      if (g.LS.fxStage && g.LS.fxStage.avail()) g.LS.fxStage.poke(at.x, at.y, '#f0dca0');
      pBurst(at.x, at.y, { count: event.amount > 0 ? 8 : 3, colors: ['#fff6d6', '#c8a04a'], power: 0.35, gravity: -80, spread: 1.4, sizes: [1.4, 2.8], life: [420, 760], shapes: ['dot'] });
      if (xieFxType(card)) xiePub('qi', at, false);
    } else if (kind === 'cleanse') {
      float(side, event.amount > 0 ? '丹毒 -' + event.amount : '丹毒已清', 'tag');
      if (xieFxType(card)) xiePub('sprout', at, false);
      else impact('sprout', at, false);
    } else if (kind === 'delay') {
      float(side, '镇魂', 'tag');
      if (xieFxType(card)) xiePub('bindseal', at, false);
      else impact('bindseal', at, false);
    }
  }

  /* ── 演出一次出招 ─────────────────────────────────── */
  function play(side, card, events, done, onHit) {
    if (!box || !myEl || !opEl) { if (done) done(); return; }
    var me = sideEl(side), foe = foeSide(side);
    var dmgEvent = null, healEvent = null, shieldEvent = null, specialEvent = null;
    (events || []).forEach(function (e) {
      if (e.type === 'hit') dmgEvent = dmgEvent || e;
      if (e.type === 'heal') healEvent = e;
      if (e.type === 'shield') shieldEvent = e;
      if (e.type === 'qi' || e.type === 'cleanse' || e.type === 'delay') specialEvent = specialEvent || e;
    });
    var el = (dmgEvent && dmgEvent.el) || (card && card.el) || null;
    if (el === 'root') el = elem[side] || null;
    var xieType = specialEvent ? null : xieFxType(card);
    var fx = xieType ? 'xie-' + xieType : fxOf(card, el);   // 魔道统一走血煞演出，其余按逐卡/五行形态

busy = true;
    var moFx2 = xieType ? (XIE_CARD_FX[card.id] || 'xie-ranged') : null;
    var skinFx = xieType ? moFx2 : fx;
    var skin = skinOf(skinFx);
    /* 动作模组：正魔共用 bfx-sk-* 姿态（魔道远程吃命中 key 的姿态）；
       近战闪击不吃（本体要瞬移），守式/血祭各自有守护动作 */
    var skAct = skin && (xieType === 'melee' || shieldEvent || xieType === 'buff') ? null : (skin ? skin.act : null);
    if (skAct) cls(me, skAct, true);
    cls(me, 'bfx-act', true);
    cls(me, shieldEvent || xieType === 'buff' ? 'bfx-cast' : (xieType === 'melee' ? 'bfx-xie-focus' : 'bfx-lunge'), true);

    var steps = [];
    var tele = null;
    var castScene = sceneCast(side, fx, el);
    steps.push(function () { return wait(260); });   // 起手
    var ringNode = null;
    var blinkDelta = 0;
    if (dmgEvent) {
      if (xieType === 'melee') {
        steps.push(function () {
          var from0 = centerOf(side), to0 = centerOf(foe);
          blinkDelta = to0.x - from0.x + (side === 'my' ? -42 : 42);
          me.style.setProperty('--xie-blink-x', blinkDelta + 'px');
          xieAfterimages(from0, { x: from0.x + blinkDelta, y: to0.y }, side);
          cls(me, 'bfx-xie-blink-out', true);
          return wait(230);
        });
      } else if (fx === 'swordring') {
        steps.push(function () {                      // 起剑：五剑绕身
          var host = sideEl(side);
          if (host) {
            ringNode = mkNode();
            ringNode.className = 'bfx-swordring';
            for (var si2 = 0; si2 < 5; si2++) {
              var swd = document.createElement('i');
              swd.style.setProperty('--rot', (si2 * 72) + 'deg');
              swd.style.transform = 'rotate(' + (si2 * 72) + 'deg) translateY(-54px) rotate(90deg)';
              ringNode.appendChild(swd);
            }
            host.appendChild(ringNode);
          }
          return wait(1000);                          // 绕足 1 秒
        });
        steps.push(function () {                      // 齐射
          var from2 = centerOf(side), to2 = centerOf(foe);
          if (ringNode) { cls(ringNode, 'fired', true); }
          for (var qi2 = 0; qi2 < 5; qi2++) {
            (function (n2) {
              setTimeout(function () {
                if (!layer) return;
                spawnFx('swordblade', { x: from2.x + (side === 'my' ? 16 : -16), y: from2.y - 22 + n2 * 11 }, to2, 340);
              }, n2 * 45);
            })(qi2);
          }
          if (ringNode) {
            (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 460); })(ringNode);
            ringNode = null;
          }
          return wait(420);
        });
      } else if (xieType === 'ranged') {
        steps.push(function () {
          var fromX = centerOf(side), toX = centerOf(foe);
          spawnFx('xie-ranged', { x: fromX.x + (side === 'my' ? 20 : -20), y: fromX.y }, toX, 420,
            'tier-' + Math.min(3, Math.max(1, Math.ceil((card.cost || 1) / 3))));
          return wait(430);
        });
      } else {
        steps.push(function () {                      // 飞影
          var from = centerOf(side), to = centerOf(foe);
          spawnFx(fx, { x: from.x + (side === 'my' ? 20 : -20), y: from.y }, to, 420);
          return wait(430);
        });
      }
      steps.push(function () {                        // 命中
        clearTelegraph(tele);
        if (castScene && castScene.parentNode) castScene.parentNode.removeChild(castScene);
var to = centerOf(foe);
        if (xieType) {
          var moFx = XIE_CARD_FX[card.id];
          xieImpact(to, dmgEvent.dealt >= 25, xieType === 'melee', moFx);
          if (moFx) xiePub(moFx, to, dmgEvent.dealt >= 25);
        } else impact(fx, to, dmgEvent.dealt >= 25);
        shake(foe, dmgEvent.dealt >= 25);
         var blocked = dmgEvent.absorbed && !dmgEvent.dealt;
         if (dmgEvent.evaded) float(foe, '闪 避', 'tag');
         else float(foe, blocked ? ('罡 -' + dmgEvent.absorbed) : ('-' + (dmgEvent.dealt || 0)),
           blocked ? 'block' : (dmgEvent.dealt >= 30 ? 'crit' : 'dmg'));
         if (dmgEvent.reflected) float(foe, '反照 -' + dmgEvent.reflected, 'tag');
         if (dmgEvent.shieldBreakDamage) float(side, '破盾 -' + dmgEvent.shieldBreakDamage, 'poison');
        if (dmgEvent.elMult > 1) float(foe, '克 制', 'tag');
        else if (dmgEvent.elMult < 1) float(foe, '被 克', 'tag-weak');
        if (card.ap_drain) float(foe, '行动点 -' + card.ap_drain, 'tag');
        if (dmgEvent.pierce) float(foe, '破 罡', 'tag');
        if (dmgEvent.steal) {
          float(side, '+' + dmgEvent.steal, 'heal');
          if (xieType) xieBloodReturn(to, centerOf(side));
        }
        if (dmgEvent.skillKind === 'drain') {
          float(side, '夺血', 'tag');
          if (!xieType) pBurst(to.x, to.y, { count: 6, colors: ['#ffb0b7', '#b40824'], power: 0.35, gravity: -50, spread: 1.1, sizes: [1.2, 2.4], life: [360, 680], shapes: ['dot'] });
        }
        if (dmgEvent.blockHeal) {
          float(foe, '反哺 +' + dmgEvent.blockHeal, 'heal');
          xieBloodReturn(to, centerOf(foe));
        }
        if (onHit) onHit();            // 打到身上这一刻，才让血条/罡气跟着变
        return wait(320);
      });
      if (xieType === 'melee') steps.push(function () {
        cls(me, 'bfx-xie-blink-out', false);
        cls(me, 'bfx-xie-blink-back', true);
        return wait(240).then(function () { cls(me, 'bfx-xie-blink-back', false); });
      });
    }
    if (healEvent) steps.push(function () {
      clearTelegraph(tele);
      if (castScene && castScene.parentNode) castScene.parentNode.removeChild(castScene);
      var hkey = fxOf(card, el);
      if (hkey === 'lotus') {
        var host = sideEl(side);
        if (host) {
          var lw = mkNode();
          lw.className = 'bfx-castfx';
          var jets = '<div class="bfx-spring-jet"></div><div class="bfx-spring-pool"></div>';
          for (var si = 0; si < 6; si++) {
            var sa = Math.PI * (0.15 + Math.random() * 0.7);
            jets += '<i class="bfx-spring-drop" style="left:' + (26 + Math.random() * 44) + 'px;top:34px;--sx:' +
              Math.round(Math.cos(sa) * 26) + 'px;--sy:' + Math.round(Math.sin(sa) * 12) + 'px"></i>';
          }
          lw.innerHTML = '<div class="bfx-healpillar"></div>' + jets +
            '<div class="bfx-lotus"><svg viewBox="0 0 96 56">' +
              '<ellipse cx="48" cy="48" rx="34" ry="7" fill="rgba(120,200,140,.25)"/>' +
              '<path d="M48 44 q-6 -28 0 -36 q6 8 0 36" fill="rgba(198,248,212,.9)"/>' +
              '<path d="M48 46 q-16 -19 -27 -17 q7 15 27 17" fill="rgba(164,232,184,.75)"/>' +
              '<path d="M48 46 q16 -19 27 -17 q-7 15 -27 17" fill="rgba(164,232,184,.75)"/>' +
              '<path d="M48 48 q-25 -11 -35 -2 q17 13 35 2" fill="rgba(142,216,166,.6)"/>' +
              '<path d="M48 48 q25 -11 35 -2 q-17 13 -35 2" fill="rgba(142,216,166,.6)"/>' +
              '</svg></div>';
          for (var ri = 0; ri < 8; ri++) {
            var rn = document.createElement('i');
            rn.className = 'bfx-healrain';
            rn.style.left = (12 + Math.random() * 58) + 'px';
            rn.style.top = (4 + Math.random() * 30) + 'px';
            rn.style.animationDelay = (ri * 90) + 'ms';
            lw.appendChild(rn);
          }
          host.appendChild(lw);
          (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 2000); })(lw);
          /* 2026-09-23 升级：太清造化（青莲）接高级层——柔光 + 生命光雨粒子 */
          var hAt = centerOf(side);
          if (g.LS.fxStage && g.LS.fxStage.avail()) g.LS.fxStage.poke(hAt.x, hAt.y, '#c8f5d8');
          pBurst(hAt.x, hAt.y, {
            count: 10, colors: ['#c8f5d8', '#6fbf7f', '#fffbe8'],
            power: 0.5, gravity: -60, spread: Math.PI * 1.5, sizes: [1.6, 3.2], life: [560, 1000], shapes: ['dot']
          });
        }
        float(side, '+' + healEvent.amount, 'heal');
        return wait(520);
      }
      /* 2026-09-23 升级：回式（容灵/春回/丹方）接高级层——按招式主题色的粒子回春 */
      var hAt2 = centerOf(side);
      var hC = FX_KEY_THEME[hkey] || sceneTheme(hkey, null);
      if (g.LS.fxStage && g.LS.fxStage.avail()) g.LS.fxStage.poke(hAt2.x, hAt2.y, hC[0]);
      pBurst(hAt2.x, hAt2.y, {
        count: 7, colors: [hC[0], hC[1]],
        power: 0.42, gravity: -50, spread: Math.PI * 1.4, sizes: [1.4, 2.8], life: [500, 900], shapes: ['dot']
      });
      healGlow(side, healEvent.amount);
      if (onHit) onHit();
      return wait(340);
    });
if (shieldEvent) steps.push(function () {
      clearTelegraph(tele);
      if (castScene && castScene.parentNode) castScene.parentNode.removeChild(castScene);
      var gkey = fxOf(card, el);
      if (xieType === 'shield') {
        guardTheme[side] = 'xie';
        xieShieldCast(side, card);
        var gfx = XIE_GUARD_FX[card.id];
        if (gfx) guardCast(guardXieMorph(gfx), side, card);   // 血红守式形态叠在血雾罡罩上
      } else if (GUARD_FX[gkey]) guardCast(gkey, side);   // 守式各自动画（护体罡气＝通用罡气护罩）
      float(side, '+' + shieldEvent.amount, 'shield');
      if (card.ap_next) float(side, '下次调息 +' + card.ap_next, 'tag');
      if (onHit) onHit();
      return wait(620);
    });
if (xieType === 'buff' && !dmgEvent && !healEvent && !shieldEvent) steps.push(function () {
      clearTelegraph(tele);
      if (castScene && castScene.parentNode) castScene.parentNode.removeChild(castScene);
      xieBuffCast(side, card);
      /* 2026-09-23 升级：血祭接血红粒子层 + 9 费大（太清血祭）直接走 strong 强化 */
      var bAt = centerOf(side);
      pBurst(bAt.x, bAt.y, {
        count: 10, colors: ['#ffb0b7', '#ff6f8a', '#b40824'],
        power: 0.5, gravity: -90, spread: Math.PI, sizes: [2, 4], life: [520, 940]
      });
      if (g.LS.fxStage && g.LS.fxStage.avail()) g.LS.fxStage.poke(bAt.x, bAt.y, '#ffb0b7');
      var bfx = XIE_BUFF_FX[card.id];
      if (bfx) xiePub(bfx, bAt, (card.cost || 0) >= 8);   // 血红血祭形态叠在祭坛上；大费强演出
      float(side, '血祭 +' + (card.blood_offering_gain || 1), 'xie');
      if (onHit) onHit();
      return wait(720);
    });
    if (specialEvent) steps.push(function () {
      clearTelegraph(tele);
      if (castScene && castScene.parentNode) castScene.parentNode.removeChild(castScene);
      skillFeedback(specialEvent, card);
      if (onHit) onHit();
      return wait(420);
    });
    if (!specialEvent && !xieType && !dmgEvent && !healEvent && !shieldEvent) steps.push(function () { float(side, '调 息', 'tag-weak'); return wait(300); });
    steps.push(function () { return wait(150); });

    return steps.reduce(function (p, step) {
      return p.then(step).then(function () {});
    }, Promise.resolve()).then(function () {
      cls(me, 'bfx-act', false); cls(me, 'bfx-lunge', false); cls(me, 'bfx-cast', false); cls(me, 'bfx-xie-focus', false);
      if (skAct) cls(me, skAct, false);
      cls(me, 'bfx-xie-blink-out', false); cls(me, 'bfx-xie-blink-back', false); me.style.removeProperty('--xie-blink-x');
      clearTelegraph(tele);
      if (castScene && castScene.parentNode) castScene.parentNode.removeChild(castScene);
      busy = false;
      if (done) done();
    });
  }

  /* ── 守式专属动画（在自己身上播；护体罡气＝通用罡气护罩） ── */
  var GUARD_FX = { bell: 1, ironbody: 1, xuanwu: 1, sutra: 1, starmap: 1, turtle: 1, goldvein: 1 };
  /* 魔道守式血红版配色：同结构、换血红 ------------------------------------ */
  function guardXieMorph(key) {
    return key;   // 守式模板结构不变，由 guardCast 第三参 xie 切换血红配色
  }

  function guardCast(key, side, xie) {
    var host = sideEl(side);
    if (!host || !GUARD_FX[key]) return;
    var wrap = mkNode();
    wrap.className = 'bfx-castfx' + (xie ? ' bfx-xie-guard' : '');
    if (xie) themeNode(wrap);   // 血红 CSS 变量落下，模板层由 key 定制
    var i, a, html = '';
    if (key === 'bell') {
      wrap.innerHTML = '<div class="bfx-bell"></div><div class="bfx-bell-ring"></div>';
    } else if (key === 'ironbody') {
      html = '<div class="bfx-iron"></div>';
      for (i = 0; i < 7; i++) {
        a = Math.PI * 2 * i / 7 + Math.random() * 0.4;
        html += '<i class="bfx-ironsand" style="left:50%;top:55%;--sx:' + Math.round(Math.cos(a) * 34) + 'px;--sy:' + Math.round(Math.sin(a) * 30) + 'px"></i>';
      }
      wrap.innerHTML = html;
    } else if (key === 'xuanwu') {
      var xb = xie ? ['rgba(180,20,36,.45)', '#d44b5e', 'rgba(180,20,36,.5)', '#c33548'] : ['rgba(110,155,120,.45)', '#9ec9a6', 'rgba(110,155,120,.5)', '#9ec9a6'];
      wrap.innerHTML =
        '<div class="bfx-shell-wall"></div>' +
        '<div class="bfx-xuanwu"><svg viewBox="0 0 104 48">' +
          '<ellipse cx="44" cy="28" rx="28" ry="15" fill="' + xb[0] + '" stroke="' + xb[1] + '" stroke-width="1.6"/>' +
          '<path d="M44 13 q11 15 0 30" stroke="' + xb[1] + '" stroke-width="1.1" fill="none" opacity=".8"/>' +
          '<circle cx="76" cy="23" r="6.5" fill="' + xb[0] + '" stroke="' + xb[1] + '" stroke-width="1.4"/>' +
          '<path d="M22 40 q-4 5 -11 5" stroke="' + xb[1] + '" stroke-width="2" fill="none"/>' +
          '<path d="M64 40 q5 5 12 4" stroke="' + xb[1] + '" stroke-width="2" fill="none"/>' +
          '<path d="M4 34 q18 -20 38 -5 q17 14 33 -7" stroke="' + (xie ? '#a3323e' : '#7fb8d6') + '" stroke-width="2.4" fill="none" stroke-dasharray="5 3"/>' +
        '</svg></div>';
    } else if (key === 'sutra') {
      var chars = (xie ? '血骨不坏幽冥咒' : '金刚不坏般若蜜').split('');
      html = '<div class="bfx-sutra">';
      for (i = 0; i < chars.length; i++) {
        a = Math.PI * 2 * i / chars.length - Math.PI / 2;
        html += '<span style="left:' + (52 + Math.cos(a) * 46) + 'px;top:' + (52 + Math.sin(a) * 46) + 'px">' + chars[i] + '</span>';
      }
      wrap.innerHTML = html + '</div>';
    } else if (key === 'starmap') {
      var pts = [[12, 26], [30, 20], [44, 27], [60, 22], [76, 29], [90, 24], [104, 33]];
      var d = pts.map(function (p2, i2) { return (i2 ? 'L' : 'M') + p2[0] + ' ' + p2[1]; }).join(' ');
      var dots = pts.map(function (p2) { return '<circle cx="' + p2[0] + '" cy="' + p2[1] + '" r="2.8" fill="' + (xie ? '#ff9aa4' : '#fff6d6') + '"/>'; }).join('');
      wrap.innerHTML = '<div class="bfx-starmap"><svg viewBox="0 0 116 60">' +
        '<path d="' + d + '" stroke="' + (xie ? 'rgba(255,120,138,.85)' : 'rgba(255,246,214,.75)') + '" stroke-width="1.2" fill="none"/>' + dots +
        '</svg></div><div class="bfx-star-curtain"></div>';
    } else if (key === 'turtle') {
      cls(host, 'bfx-crouch', true);
      setTimeout(function () { cls(host, 'bfx-crouch', false); }, 1400);
      html = '<div class="bfx-turtle-mist"></div>';
      for (i = 0; i < 7; i++) {
        a = Math.PI * 2 * i / 7;
        html += '<i class="bfx-qi-in' + (xie ? ' xie' : '') + '" style="left:50%;top:52%;--ix:' + Math.round(Math.cos(a) * 72) + 'px;--iy:' + Math.round(Math.sin(a) * 64) + 'px"></i>';
      }
      wrap.innerHTML = html;
    } else if (key === 'goldvein') {
      // 金纹罡罩（正道护体罡气 2026-09-23）：金纹六棱升起 + 金文旋读 + 金光柱
      wrap.innerHTML =
        '<div class="bfx-goldvein">' +
          '<div class="gv-hex"></div>' +
          '<i class="gv-rune r1"></i><i class="gv-rune r2"></i><i class="gv-rune r3"></i>' +
          '<div class="gv-beam"></div>' +
          '<b class="gv-word" style="left:50%;top:38%">罡</b>' +
        '</div>';
    }
    host.appendChild(wrap);
    /* 2026-09-23 升级：守式全部接入高级演出层——柔光在场（poke）+ 气场上浮粒子（pBurst）。
       正魔共用此函数；血色守式（xie）主题走血红，粒子同色。 */
    var gax = centerOf(side);
    var gc2 = xie ? FX_THEME.xie : (FX_KEY_THEME[key] || sceneTheme(key, null));
    if (g.LS.fxStage && g.LS.fxStage.avail()) g.LS.fxStage.poke(gax.x, gax.y - 4, gc2[0]);
    pBurst(gax.x, gax.y - 4, {
      count: 8, colors: [gc2[0], gc2[1]],
      power: 0.45, gravity: -70, spread: Math.PI * 1.4, sizes: [1.4, 2.8], life: [520, 940], shapes: ['dot']
    });
    var life = (key === 'bell' || key === 'xuanwu' || key === 'starmap') ? 2600 : 2000;
    (function (n) { setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, life); })(wrap);
  }

  function healGlow(side, amount) {
    var el = sideEl(side);
    if (!el) return;
    var d = mkNode();
    d.className = 'bfx-heal';
    el.appendChild(d);
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 1000);
    if (amount) float(side, '+' + amount, 'heal');
  }

  function intent(side, card) {
    var el = sideEl(side);
    if (!el) return;
    cls(el, 'bfx-ready', true);
    setTimeout(function () { cls(el, 'bfx-ready', false); }, 700);
  }

  function kick() {
    if (!box) return;
    cls(myEl, 'bfx-enter', true); cls(opEl, 'bfx-enter', true);
    setTimeout(function () { cls(myEl, 'bfx-enter', false); cls(opEl, 'bfx-enter', false); }, 900);
  }

  function down(side) {
    var el = sideEl(side);
    if (!el) return;
    cls(el, 'bfx-down', true);
    var gd = guards[side];
    if (gd) { cls(gd, 'guard-break', true); guards[side] = null; }
  }

  g.LS.battleFx = {
    mount: mount, unmount: unmount, play: play, intent: intent, kick: kick,
    float: float, down: down, setShield: setShield, xieFxType: xieFxType,
    get busy() { return busy; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
