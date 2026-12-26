#!/usr/bin/env node
'use strict';
/** 生成独立手册。node tools/gen_codex_page.js --check 只核对现有文件。 */
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = name => JSON.parse(fs.readFileSync(path.join(root, 'data', name + '.json'), 'utf8'));
const { version } = read('version');
const B = read('balance'), C = read('cultivation'), P = read('pills');
const bt = B.breakthrough, mo = B.path.xie, mb = mo.breakthrough, wx = C.wuxing;
const q = P.quality, toxic = q.toxic_penalty, battle = C.battle;
const cards = C.battle_cards.my_cards, senior = C.battle_cards.ai_cards.lingyunzi;
const realms = B.realms, dark = B.mo_realms;
const enter = B.path.enter, chain = read('chains').chains.find(c => c.id === enter.chain_id);
if (!version || !chain?.stages?.length) throw new Error('缺少游戏版本或入魔奇遇数据。');

const esc = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const pct = value => Number((value * 100).toFixed(3)) + '%';
const signed = value => (value > 0 ? '+' : '') + pct(value);
const num = value => {
  for (const [unit, suffix] of [[1e12, '万亿'], [1e8, '亿'], [1e4, '万']]) {
    if (value >= unit && value % (unit / 1000) === 0) return value / unit + suffix;
  }
  return String(value);
};
const formatEl = el => Array.isArray(el) ? el.join('·') + '（兼修）' : el || '无相';
const price = item => num(item.price) + (item.path === 'xie' ? ' 魔晶' : ' 灵石')
  + (item.xuesha_cost ? ' + ' + item.xuesha_cost + ' 血煞' : '');
const moBuilding = id => B.mo_buildings.find(x => x.id === id).name;
const route = item => item.path === 'xie' ? '魔道' : '正道';
const routeName = item => `<span class="route${item.path === 'xie' ? ' dark' : ''}">${route(item)}</span>${esc(item.name)}`;
const hint = text => `<span class="aside">${esc(text)}</span>`;
const realmName = r => /^#[0-9a-f]{6}$/i.test(r.bar?.[0])
  ? `<span class="dot" aria-hidden="true" style="background:${r.bar[0]}"></span>${esc(r.name)}` : esc(r.name);

// 保留真实表格的行列关系。窄屏分行后，每个值旁边仍有对应的列名。
function table(title, labels, rows, wide = []) {
  const head = labels.map(label => `<th scope="col">${esc(label)}</th>`).join('');
  const body = rows.map(([name, ...fields]) => {
    if (fields.length + 1 !== labels.length) throw new Error(title + ' 的列数不匹配');
    const values = fields.map((field, i) => {
      const label = labels[i + 1];
      return `<td data-label="${esc(label)}"${wide.includes(label) ? ' class="wide"' : ''}><span>${field}</span></td>`;
    }).join('');
    return `<tr><th scope="row">${name}</th>${values}</tr>`;
  });
  return `<table aria-label="${esc(title)}"><thead><tr>${head}</tr></thead><tbody>\n${body.join('\n')}\n</tbody></table>`;
}

const names = [
  ['path', '正魔双途', '双途'], ['realm', '正道境界', '正道'], ['mo', '魔道境界', '魔道'],
  ['build', '魔道建筑', '建筑'], ['root', '灵根五行', '灵根'], ['weapon', '兵器谱', '兵器'],
  ['tech', '功法谱', '功法'], ['pill', '丹药五阶', '丹药'], ['cards', '斗法与卡组', '斗法'], ['misc', '段位与难度', '段位']
];
const nav = names.map(([id, title, short]) =>
  `<a href="#${id}" aria-label="${title}"><span>${title}</span><span>${short}</span></a>`).join('\n');
function section(id, subtitle, content) {
  const index = names.findIndex(a => a[0] === id);
  const title = names[index][1];
  return `<section id="${id}" tabindex="-1" aria-labelledby="h-${id}">
  <h2 id="h-${id}"><i aria-hidden="true">${'一二三四五六七八九十'[index]}</i>${title}</h2>
  <p class="sub">${esc(subtitle)}</p>
  ${content.trim()}
</section>`;
}

function realmRows() {
  let total = 1;
  return realms.map((r, index) => {
    if (index) total *= r.mult_passive;
    const traits = [];
    const interval = (r.traits || []).find(t => t.startsWith('interval_mult_'));
    if (interval) traits.push('奇遇间隔 ×' + Number(interval.slice('interval_mult_'.length)));
    if (index === B.prestige.unlock_realm_index) traits.push('可转生');
    if (r.traits?.includes('ascension')) traits.push('飞升立碑');
    if (index === 8) traits.push('转生点 ×' + B.prestige.points_formula.dujie_mult);
    if (index === 10) traits.push('帝劫，转生点再 ×' + (B.prestige.points_formula.dadi_mult ?? 1.3));
    const unlock = B.buildings.filter(b => b.unlock_realm === index).map(b => b.name).join('、');
    return [realmName(r), r.need_xp == null ? '起始境界' : num(r.need_xp), '×' + r.mult_passive + hint('累计 ×' + num(total)),
      esc(unlock || '—'), esc(traits.join('，') || '—')];
  });
}

// 正常游戏中血煞与其他产业一同走 economy.computePerSecond，均取 growth_mult。
// path.xueshaRate 只有独立运行、缺少经济模块时才使用 xuesha_rate_mult。
function darkRows() {
  let suppress = 0;
  return dark.map((r, i) => {
    suppress = Math.min(mo.xinmo_suppress_cap, suppress + r.xinmo_suppress);
    return [realmName(r), i ? pct(r.need_xp_mult) : '入魔即得', i ? num(r.need_xuesha) : '—',
      '×' + r.growth_mult, '×' + r.cp_mult, pct(suppress)];
  });
}

function buildingRows() {
  const resource = { lingshi: '魔晶', xuesha: '血煞', lingqi: '煞气' };
  const sorted = [...B.mo_buildings].sort((a, b) => a.unlock_mo_realm - b.unlock_mo_realm);
  return sorted.map(b => {
    const e = b.effects;
    const effects = Object.entries(e.rate || {}).map(([key, value]) => resource[key] + ' +' + value + '/秒');
    const all = e.all_mult_per_level || e.perm_all_pct;
    if (all) effects.push('产量 ' + signed(all));
    if (e.xp_mult_per_level) effects.push('修为 ' + signed(e.xp_mult_per_level));
    if (e.xinmo_per_min) effects.push('心魔 +' + e.xinmo_per_min + '/分钟');
    if (e.pill_speed_per_level) effects.push('炼丹速度 ' + signed(e.pill_speed_per_level));
    if (e.pill_per_level) effects.push('增加一炉，每颗丹耗 ' + e.xuesha_cost_per_pill + ' 血煞');
    if (e.offline_eff_per_level) effects.push('离线效率 ' + signed(B.offline.efficiency_per_level));
    if (e.neg_weight_per_level) effects.push('负面奇遇净化率 ' + signed(Math.abs(e.neg_weight_per_level)));
    if (e.xinmo_cd_mult) effects.push('心魔邪行冷却 ×' + e.xinmo_cd_mult);
    const costs = Object.entries(b.base_cost).map(([key, value]) =>
      num(value) + ' ' + resource[key] + '（×' + (b.cost_growth_by_resource?.[key] ?? b.cost_growth) + '）');
    return [esc(b.name), esc(dark[b.unlock_mo_realm].name), esc(costs.join('，')), esc(effects.join('，') || b.desc)];
  });
}

function gearTable(kind) {
  const weapon = kind === 'weapon';
  const noun = weapon ? '兵器' : '功法';
  const items = weapon ? C.weapons : C.techniques;
  const moves = C.moves[kind + '_moves'];
  const rows = items.map(item => {
    const mv = moves[item.id];
    const move = mv ? mv.name + ' ×' + mv.mult + (mv.guard ? '，附罡气' : '') : '—';
    const gain = item.bonus?.xp_mult ? signed(item.bonus.xp_mult) : '—';
    const upkeep = item.mo_cost?.daoxin_per_game_year;
    return [routeName(item), esc(item.grade), esc(formatEl(item.element)), ...(weapon ? [item.sharp] : []),
      gain + (upkeep ? hint('每年道心 ' + upkeep) : ''), esc(move),
      esc(price(item)) + (item.sold_at ? hint('需建' + moBuilding(item.sold_at)) : '')];
  });
  return table(noun + '谱', [noun, '品阶', '五行', ...(weapon ? ['锋锐'] : []), '修为加成', '谱中招式', '价格'],
    rows, ['谱中招式', '价格']);
}

function pillEffect(p) {
  const e = p.effect;
  switch (p.category) {
    case 'prod': return '产量 ×' + e.mult + '，持续 ' + e.duration_s + ' 秒';
    case 'click': return '点击 ×' + e.click_mult + '，持续 ' + e.duration_s + ' 秒';
    case 'xp': return '获得下一境所需修为的 ' + pct(e.xp_pct_of_need_min) + ' 至 ' + pct(e.xp_pct_of_need_max);
    case 'breakthrough': return '下次正道或魔道冲关成功率 ' + signed(e.rate_add) + '，帝劫计入每道天雷，仍受各自上限约束';
    case 'perm': return '永久产量 ' + signed(e.perm_all_pct) + (e.toxic_clear ? '，清空丹毒并解除丹毒攻心' : '');
    case 'cure': return '解除走火、心魔侵扰、丹毒攻心和修炼迟滞。' + Object.entries(p.effect_by_quality).map(([k, v]) =>
      k + '品减毒 ' + v.toxic_reduce + (v.toxic_add ? '，再积 ' + v.toxic_add : '') +
      (v.xinmo_reduce ? '，降心魔 ' + v.xinmo_reduce : '')).join('，');
    case 'shield': return '护身 ' + e.duration_s + ' 秒，避开普通奇遇中的负面效果';
    case 'heal': return '恢复停产的产业';
    case 'fortune': return '将下一次奇遇定在 ' + e.next_event_in_s + ' 秒后';
    case 'insight': return '获得下一境所需修为的 40%，点击 ×3，持续 60 秒';
    case 'luck': return '获得约 120 秒的灵气和灵石产量，魔道对应煞气和魔晶';
    case 'lingshi': return '获得约 ' + e.lingshi_seconds_min + ' 至 ' + e.lingshi_seconds_max +
      ' 秒的灵石产量，随后 ' + p.curse_debuff.duration_s + ' 秒产量 ×' + p.curse_debuff.mult;
    case 'rescue': return '当前不高于正道' + realms[e.guarantee_max_index].name + '或魔道' + dark[e.guarantee_max_index].name +
      '时，下次普通冲关必成。更高境界成功率 ' + signed(e.rate_add_high) + '，帝劫按每道天雷加成，受上限约束。会种下跨世丹瘾';
    default: return p.desc;
  }
}

function cardEffect(c) {
  const parts = [];
  if (c.dmg) parts.push('杀 ' + c.dmg);
  if (c.heal) parts.push('回 ' + c.heal);
  if (c.shield) parts.push('护 ' + c.shield);
  if (c.lifesteal_pct) parts.push('按实伤吸血 ' + c.lifesteal_pct + '%');
  if (c.block_heal_pct) parts.push('按挡伤回复 ' + c.block_heal_pct + '%');
  if (c.block_heal) parts.push('盾未破回气 ' + c.block_heal);
  if (c.thorns_pct) parts.push('罡气反伤 ' + c.thorns_pct + '%');
  if (c.ap_drain) parts.push('对手下次调息 −' + c.ap_drain + ' 点');
  if (c.ap_next) parts.push('行动点 +' + c.ap_next);
  if (c.blood_offering_gain) parts.push('血祭 +' + c.blood_offering_gain + ' 层');
  if (c.pierce) parts.push('破罡');
  if (c.hp_cost_pct) parts.push('耗当前气血 ' + c.hp_cost_pct + '%');
  if (c.cd) parts.push('冷却 ' + c.cd + ' 回合');
  return parts.join('，') || '调整气息';
}
function cardRows() {
  const kinds = { attack: '攻式', element: '五行', defense: '守式', heal: '回式' };
  const darkKinds = { ...kinds, element: '劫掠', heal: '血祭' };
  return cards.map(c => {
    const xie = c.path === 'xie';
    const min = xie ? c.unlock_mo_realm : c.unlock_realm;
    const realm = (xie ? dark : realms)[min || 0].name;
    const auto = !xie ? !!min : min != null && !c.price;
    let get = c.default ? '初始参悟' : auto ? esc(realm) + '自动参悟' : '秘传';
    if (c.price) get += hint((auto ? '坊市标价 ' : '') + price(c));
    if (min && !auto) get = esc(realm) + ' · ' + get;
    const el = c.weapon ? '随兵器' : c.el === 'root' ? '随灵根' : formatEl(c.el);
    return [routeName(c), esc((xie ? darkKinds : kinds)[c.kind]), c.cost, esc(el), esc(cardEffect(c)), get];
  });
}

function jumpDark(items) {
  return `<a class="jump" href="#${items === C.weapons ? 'weapon' : items === C.techniques ? 'tech' : 'cards'}-xie">转到魔道 · ${items.filter(x => x.path === 'xie').length} 条 ↓</a>`;
}
const start = realms[1], last = realms.at(-1);
const normalBase = realms[Math.min(enter.chapter_min + 1, realms.length - 1)];
const moExample = Math.max(1, Math.floor(normalBase.need_xp * dark[1].need_xp_mult));
const rootTotal = B.spirit_root.types.reduce((sum, t) => sum + t.weight, 0);
const wxCycle = Object.entries(wx.cycle).map(([a, b]) => esc(a) + '克' + esc(b)).join('　');
const pillFit = k => {
  const [lo, hi] = q.fit_realms[k];
  return esc(realms[lo].name + '至' + realms[hi].name) + hint(dark[lo].name + '至' + dark[hi].name);
};
const chapters = [
  section('path', '两条路共用修为。每次破境成功只扣本次所需，多出的修为留给下一境。', `
    ${table('正魔双途', ['路线', '修炼', '资源与建筑', '斗法'], [
      ['正道', '吐纳灵气，升至' + esc(last.name) + '。' + esc(realms[B.prestige.unlock_realm_index].name) + '起可转生。',
        '建灵田、灵泉，用灵石购置兵器、功法和秘传。', '攻式、五行、守式、回式。看对手的五行换招，边守边回气。'],
      ['魔道', '炼血养煞，以修为和血煞冲关。达到' + esc(dark.at(-1).name) + '可转生。',
        '灵气改称煞气，灵石改称魔晶。血煞另计，由血池、血田等产业产出。', '攻式、劫掠、守式、血祭。耗血叠层，再以劫掠回血。']
    ], ['修炼', '资源与建筑', '斗法'])}
    <p class="note"><b>入魔之机</b>　到达${esc(realms[enter.chapter_min].name)}、心魔达 ${enter.chain_xinmo_min} 后，可遇「${esc(chain.stages[0].title)}」。走完 ${chain.stages.length} 幕，心魔达 ${enter.xinmo_min} 可堕魔，达 ${mo.deep_xinmo} 可选深潜，深潜会舍去 ${pct(mo.deep_daoxing_cost)} 修为。拒绝后本世不再开启。</p>
    <p><b>重归正道</b>　心魔降至 ${mo.exit.xinmo_max} 或更低时可还俗。还俗扣 ${mo.exit.daoxin_penalty} 点道心，散尽血煞，清空魔道建筑等级和已学魔道秘传，并卸下魔道装备。</p>`),
  section('realm', realms[0].name + '至' + last.name + '，共 ' + realms.length + ' 境。产量倍率逐境相乘，修为进度依次为初期、中期、后期、大圆满。', `
    <p class="note"><b>修为溢出</b>　攒到 ${num(start.need_xp + 100)} 修为再冲${esc(start.name)}，成功时扣 ${num(start.need_xp)}，余下 100 带入${esc(start.name)}。即使已攒够下一境，也要再冲关一次。</p>
    ${table('正道各境', ['境界', '所需修为', '产量倍率', '新建筑', '特性'], realmRows(), ['新建筑', '特性'])}
    <h3>冲关与天劫</h3>
    <ul>
      <li>冲${esc(realms[2].name)}起要渡天劫。普通冲关连败 ${bt.pity_success - 1} 次后，第 ${bt.pity_success} 次有保底。心魔暴走仍可能打断冲关。</li>
      <li>失败时保留 ${pct(bt.fail_keep_xp_ratio)} 当前修为，调息 ${bt.fail_cooldown_s} 秒。若走火，剩余修为再减 ${pct(bt.qihuo.xp_loss_ratio)}，产量 ×${bt.qihuo.debuff_mult}，持续 ${bt.qihuo.debuff_duration_s_min} 至 ${bt.qihuo.debuff_duration_s_max} 秒，严重时可能身死。护心镜可挡一次走火。</li>
      <li>冲${esc(last.name)}须单独闯过 ${bt.tribulation.strikes} 道帝劫，普通保底不生效。每道基础过关率 ${pct(bt.tribulation.base_p)}，最高 ${pct(bt.tribulation.cap)}。通常最多可失手 ${bt.tribulation.death_layers} 道，备有完好的名刀可多容一次。</li>
    </ul>`),
  section('mo', dark[0].name + '至' + dark.at(-1).name + '，共 ' + dark.length + ' 阶。破魔境时，原有正道境界不变。', `
    <p class="note"><b>怎么算修为</b>　取正道下一境所需修为，乘目标魔境的比例并向下取整。正道已到顶时取${esc(last.name)}门槛。若在${esc(realms[enter.chapter_min].name)}入魔，冲${esc(dark[1].name)}需 ${num(normalBase.need_xp)} × ${pct(dark[1].need_xp_mult)}，即 ${num(moExample)} 修为和 ${dark[1].need_xuesha} 血煞。</p>
    ${table('魔道各阶', ['魔境', '修为比例', '所需血煞', '产量倍率', '战力倍率', '心魔压制'], darkRows())}
    <p>产量倍率取当前魔境，作用于血煞、煞气和魔晶，也影响修炼。心魔压制逐阶累计，最多抵消 ${pct(mo.xinmo_suppress_cap)} 的心魔惩罚。</p>
    <p>血祭冲关基础成功率 ${pct(mb.base)}，上限 ${pct(mb.cap)}，受心魔和传承影响。失败时保留 ${pct(mb.fail_keep_xp_ratio)} 当前修为，损失所需血煞的一半，向上取整，调息 ${mb.fail_cooldown_s} 秒。连续失败 ${mb.pity_success - 1} 次后，下次必成。</p>`),
  section('build', '共 ' + B.mo_buildings.length + ' 座，按解锁先后排列。括号内是下一级的成本倍率，效果按每级的基础值列出。', `
    ${table('魔道建筑', ['建筑', '解锁魔境', '首级成本', '每级效果'], buildingRows(), ['解锁魔境', '首级成本', '每级效果'])}`),
  section('root', '开局随机，转生重抽。传承可提高异灵根和天灵根的权重，表中为基础概率。', `
    ${table('灵根', ['灵根', '基础概率', '修为倍率', '特性'], B.spirit_root.types.map(t =>
      [esc(t.key), pct(t.weight / rootTotal), '×' + t.xp_mult, esc(t.desc)]), ['特性'])}
    <p class="cycle">${wxCycle}</p>
    <p>斗法时克制 ×${wx.counter_mult}，被克 ×${wx.countered_mult}。两仪剑、混沌钟等兼修兵器可取有利的一行，也可从秘传中选一张能克制对方的五行牌。</p>
    <p class="note"><b>择法修行</b>　功法与灵根五行相合时，修为获取 ×${wx.tech_fit_mult}。兼修功法只需其中一行吻合。</p>`),
  section('weapon', '共 ' + C.weapons.length + ' 件。锋锐影响气血上限和兵器牌的伤害。兼修兵器出招时可取有利的一行。', `
    ${jumpDark(C.weapons)}
    <p>谱中招式列出兵器所载招名与威力，实际出战以招式录的编成为准。</p>
    ${gearTable('weapon')}`),
  section('tech', '共 ' + C.techniques.length + ' 部。功法和兵器的修为加成相加，灵根契合的倍率另外计算。', `
    ${jumpDark(C.techniques)}
    <p>魔典须建成相应产业方可购得。装备期间，部分魔典每过一年会损耗道心。</p>
    ${gearTable('technique')}`),
  section('pill', '丹药共 ' + P.pills.length + ' 种。适配范围先列正道，后列魔道。品阶越高，通常积毒越少。', `
    ${table('丹药品阶', ['品阶', '药效倍率', '基础积毒', '适配境界'], q.keys.map(k =>
      [esc(k), '×' + q.effect_mult[k], '+' + q.toxic_by_quality[k], pillFit(k)]), ['适配境界'])}
    <p class="note"><b>留心丹毒</b>　每 10 点丹毒降低 ${pct(toxic.per_10_points)} 产量，最多降 ${pct(toxic.cap)}。达到 ${toxic.poisoning_threshold} 点时会丹毒攻心，产量另乘 ${toxic.poisoning_mult}，持续 ${toxic.poisoning_duration_s} 秒。每分钟自然消散 ${q.toxic_decay_per_minute} 点，可用清心丹排毒，转生后清空。</p>
    <p>境界不符时，受品质影响的药效 ×${q.mismatch.effect_mult}，积毒 ×${q.mismatch.toxic_mult}。丹毒达 50 点且药效倍率大于 1 时，倍率再减半。清心丹的排毒量不受这两项影响。心魔达 60 点时，清心丹降低心魔的效果减半。</p>
    ${table('丹药药效', ['丹药', '通常品阶', '基础药效'], P.pills.map(p =>
      [esc(p.name), esc(p.rarity_default) + (p.toxic_add != null ? hint('积毒 +' + p.toxic_add) : ''), esc(pillEffect(p))]), ['通常品阶', '基础药效'])}`),
  section('cards', '共 ' + cards.length + ' 招。出战八槽，攻式三、五行或劫掠二、守式二、回式或血祭一。', `
    ${jumpDark(cards)}
    <ul>
      <li>从招式录编成卡组。空位会从当前路线已参悟、境界达标且用得起的招式中补足。正魔招式不能混用。</li>
      <li>行动点上限按当前路线从 1 起算，升一境加 1 点。每回合交一招，行动点不足或招式仍在冷却时不能出招。调息会回满行动点，也会让对方先出一招。</li>
      <li>先看对手意图。对手准备杀招就凝罡，准备守式可趁机回气。普通护罩只保当回合。雨雪助水行、压火行，丹毒累积至 10 点起会在回合开始时伤身。</li>
      <li>第 ${battle.endgame.exhaust_start_round} 回合起气机枯竭，双方每回合按最大气血受损，单次最多 ${pct(battle.endgame.exhaust_cap)}。</li>
    </ul>
    <p class="note"><b>血祭与劫掠</b>　耗血按出招时的当前气血计算，至少留 1 点。血祭最多 ${battle.blood_offering_max_layers} 层，每层使魔道攻击 ${signed(battle.blood_offering_attack_pct_per_layer)}、护盾 ${signed(battle.blood_offering_defense_pct_per_layer)}。劫掠按实际伤害回血，每层血祭额外放大一半吸血量。魔道守式按实际挡伤回血。</p>
    ${table('斗法卡组', ['招式', '类别', '行动点', '五行', '基础效果', '获取'], cardRows(), ['五行', '基础效果', '获取'])}
    <h3>${esc(senior.title)} · ${esc(senior.name)}</h3>
    <p>同门陪练分为师弟切磋、同门论道和师兄指教三档。师兄档气血倍率为 1.35，前两境不会高出你一境。</p>
    <ul class="moves">${senior.moves.map(m => `<li><b>${esc(m.name)}</b>　${m.cost} 点 · ${esc(cardEffect(m))}</li>`).join('')}</ul>
    <p>切磋取胜得 ${battle.win_honor_base} 点论道积分，对手每高一境再加 ${battle.win_honor_per_realm_diff} 点。胜则道心 +${battle.dao_win}，败则道心 ${battle.dao_lose}。</p>`),
  section('misc', '论道积分决定段位，修炼难度影响修为获取与正道冲关。', `
    <ol class="moves">${B.battle.ranks.map(r => `<li><b>${esc(r.name)}</b>　${r.min} 分起</li>`).join('')}</ol>
    ${table('修炼难度', ['难度', '修为倍率', '冲关修正', '说明'], Object.values(B.difficulty).filter(d => d.label).map(d =>
      [esc(d.label), '×' + d.xp_mult, signed(d.fail_rate_add), esc(d.desc)]), ['说明'])}
    <p>表中列出单项修正，实际冲关还受道心、心魔、策略和丹药等影响。魔境冲关与帝劫另行判定。</p>`)
].join('\n');

const html = String.raw`<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>灵山掌门 · 修炼体系一览 · ${esc(version)}</title>
<style>
  :root {
    --sheet:#f5f0e6; --ink:#2b302d; --muted:#595e53; --line:#d5cbb8;
    --jade:#25594f; --red:#9e352d; --wash:#eae5d8; --mark:#f7e3aa;
    --brush:"KaiTi","Kaiti SC","STKaiti","FangSong",serif;
  }
  * { box-sizing:border-box }
  html { scroll-padding-top:68px }
  body {
    margin:0; color:var(--ink); background:var(--sheet);
    font:16px/1.72 "PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif;
    font-variant-numeric:tabular-nums; overflow-wrap:anywhere;
  }
  .wrap { width:min(1060px,95%); margin:auto }
  header { position:relative; display:flex; align-items:center; gap:18px; padding:34px 15px; isolation:isolate }
  header svg { position:absolute; right:0; bottom:0; width:min(58%,560px); height:100%; z-index:-1 }
  h1,h2,h3 { font-family:var(--brush); margin:0; line-height:1.38 }
  h1 { font-size:clamp(24px,4vw,37px); letter-spacing:.13em }
  header p { font:14px/1.65 system-ui,sans-serif; margin:4px 0 0; color:var(--muted) }
  .seal {
    background:var(--red); color:var(--sheet); transform:rotate(-4deg);
    padding:5px 7px; border:3px double var(--sheet); border-radius:6px 3px;
    font:bold 22px/1.05 var(--brush); flex:none;
  }
  .tools { position:sticky; z-index:2; top:0; background:var(--sheet); box-shadow:0 4px 6px -6px #34200f73 }
  .bar { display:flex; align-items:stretch; border-block:1px solid #b6a686 }
  nav { flex:1; display:grid; grid-template-columns:repeat(10,minmax(0,1fr)) }
  a, button, input { font:inherit }
  a { color:var(--jade); text-underline-offset:4px }
  button { cursor:pointer; background:none; color:inherit; border:none; min-width:36px }
  button:disabled { opacity:.45; cursor:default }
  button:enabled:hover, a:hover { color:var(--red) }
  :is(button,input,a):focus-visible { outline:2px solid var(--jade); outline-offset:-3px }
  nav a { display:grid; place-items:center; min-height:46px; text-decoration:none; font:bold 15px/1.3 var(--brush); color:var(--ink) }
  nav a span+span { display:none }
  nav a[aria-current] { background:#efe0d2; color:var(--red); box-shadow:inset 0 -3px var(--red) }
  #find { border-left:1px solid var(--line); width:50px; color:var(--jade) }
  #find svg { vertical-align:middle }
  #find[aria-expanded=true] { background:var(--jade); color:var(--sheet) }
  #search:not([hidden]) { display:flex; align-items:center; gap:6px; padding:6px 0; font:14px/1.5 system-ui,sans-serif }
  #search input { flex:1; min-width:0; padding:6px 9px; color:var(--ink); background:#fffaf1; border:1px solid var(--line); border-radius:3px }
  #search button { font-size:19px; height:36px }
  #counter { color:var(--muted); white-space:nowrap }
  section { padding:30px 12px 10px; outline:none }
  section + section { margin-top:18px; border-top:1px solid #b5a98f }
  h2 { display:flex; align-items:center; gap:12px; font-size:24px; letter-spacing:.09em }
  h2 i { border:1px solid var(--red); color:var(--red); font:18px/1.42 var(--brush); text-align:center; width:28px; border-radius:50%; letter-spacing:0 }
  h3 { margin-top:22px; font-size:20px; color:var(--jade) }
  .sub { margin:9px 0 14px; color:var(--muted) }
  p { margin:12px 0 }
  ul { padding-left:1.45em }
  li { margin:6px 0 }
  li::marker { color:var(--red) }
  .note { background:#ede4d5; border-left:3px solid var(--red); padding:10px 14px; margin:16px 0 }
  .note b { color:var(--red) }
  .cycle { text-align:center; margin:17px 0 8px; font:bold 20px/1.6 var(--brush); color:var(--jade) }
  .moves { display:flex; flex-wrap:wrap; gap:5px 26px; padding:8px 14px; list-style:none; background:var(--wash) }
  .moves b { color:var(--jade) }
  .jump { float:right; margin:0 0 8px 16px; font-weight:bold }
  table { clear:both; width:100%; border-collapse:collapse; font-size:15px; line-height:1.5; margin:16px 0 4px }
  td,th { border-block:1px solid var(--line); padding:11px 10px; text-align:left; vertical-align:middle }
  thead th { color:var(--jade); background:#e4e6d9; white-space:nowrap; border-top:1px solid #849882 }
  tbody th { white-space:nowrap }
  tbody tr:nth-child(even) { background:#fbf8f067 }
  tbody tr:hover { background:#e5e5d68c }
  .aside { display:block; color:var(--muted); font-size:.92em; margin-top:3px }
  .dot { display:inline-block; width:9px; height:9px; border-radius:50%; margin-right:7px; border:1px solid #493b2230 }
  .route { margin-right:8px; color:var(--jade); font-size:13px; font-weight:normal }
  .dark { color:var(--red) }
  .hit, tbody .hit:nth-child(n) { background:var(--mark); outline:2px solid var(--red); outline-offset:-2px }
  footer { padding:36px 0; text-align:center; color:var(--muted); font-size:14px }
  footer a { margin-left:1em }
  @media (max-width:960px) {
    nav a span:first-child { display:none }
    nav a span+span { display:block }
    td,th { padding:9px 6px }
    section { padding-inline:5px }
  }
  @media (max-width:720px) {
    header { padding:19px 5px; gap:10px }
    header svg { width:48%; opacity:.65 }
    header p { font-size:12px }
    .seal { font-size:17px; padding:4px 5px }
    body { font-size:15px; line-height:1.68 }
    html { scroll-padding-top:92px }
    section { padding-top:19px }
    h2 { font-size:21px }
    .sub { margin-top:7px }
    nav { grid-template-columns:repeat(5,minmax(0,1fr)) }
    nav a { min-height:37px }
    #find { width:40px }
    #search:not([hidden]) { gap:2px }
    #search input { padding-inline:6px }
    .note { padding:9px 11px }
    .cycle { font-size:17px }
    .jump { float:none; display:inline-block; margin:0 0 2px }
    table, tbody { display:block }
    thead { position:absolute; clip-path:inset(50%); width:1px; height:1px; overflow:hidden }
    tbody tr { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:5px 12px; padding:11px 8px; border-bottom:1px solid var(--line) }
    tbody tr:first-child { border-top:1px solid #849882 }
    tbody th, tbody td { border:none; padding:0; white-space:normal }
    tbody th, .wide { grid-column:1/-1 }
    tbody th { color:var(--jade); font-size:17px }
    tbody td { display:flex; gap:.6em; min-width:0 }
    td::before { content:attr(data-label); color:var(--muted); font-size:14px; flex:none; line-height:1.6 }
    .aside { display:inline; margin-left:.5em }
    .route { font-size:14px }
    .dark { color:var(--red) }
    .moves { gap:0 15px; padding:6px 10px }
  }
  @media (max-width:375px) {
    .wrap { width:96% }
    h1 { letter-spacing:.05em }
    header p { font-size:11px }
    header svg { opacity:.3 }
    tbody tr { grid-template-columns:1fr; gap:4px }
    body { font-size:14px }
    #counter { font-size:12px }
  }
  @media print {
    .tools,.jump,footer a { display:none }
    body { background:white }
    tr, .note { break-inside:avoid }
    h2,h3 { break-after:avoid }
  }
</style>
</head>
<body>
<div class="wrap">
<header id="top">
  <span class="seal" aria-hidden="true">灵山<br>掌门</span>
  <div><h1 aria-label="灵山掌门 · 修炼体系一览">修炼体系一览</h1><p>${esc(version)}　正道 ${realms.length} 境　魔道 ${dark.length} 阶</p></div>
  <svg viewBox="0 0 540 130" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
    <defs><linearGradient id="mist"><stop stop-color="#658374" stop-opacity="0"/><stop offset="1" stop-color="#315648" stop-opacity=".38"/></linearGradient></defs>
    <circle cx="380" cy="46" r="22" fill="#c35340" opacity=".76"/>
    <path fill="url(#mist)" d="M0 109L63 94 109 75 125 78 169 53 176 56 205 35 227 52 238 50 269 73 298 63 318 78 353 71 388 88 431 53 445 64 473 30 491 19 515 43 540 33V118H0Z"/>
    <path fill="url(#mist)" d="M0 122L97 109 160 84 211 95 254 72 268 73 295 44 328 76 367 98 416 82 431 66 451 72 499 39 540 67V130H0Z"/>
    <path fill="url(#mist)" d="M148 130L284 105 329 111 365 106 417 91 457 94 485 72 511 65 540 48V130Z"/>
    <path d="M224 27q7 0 10 6q2-7 11-8m8 15q6 0 8 4q2-5 8-6m-72-17q5 0 7 4q3-5 8-5" fill="none" stroke="#46554e" stroke-linecap="round" stroke-width="1.4"/>
  </svg>
</header>
<div class="tools">
  <div class="bar">
    <nav aria-label="手册目录">${nav}</nav>
    <button id="find" type="button" aria-expanded="false" aria-controls="search" aria-label="查找条目" title="查找条目">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
    </button>
  </div>
  <form id="search" role="search" hidden>
    <input type="search" placeholder="查找境界、招式、丹药…" aria-label="查找手册内容" autocomplete="off" maxlength="64">
    <output id="counter" aria-live="polite"></output>
    <button type="button" id="prev" disabled aria-label="上一条">↑</button>
    <button type="submit" id="next" disabled aria-label="下一条">↓</button>
    <button type="button" id="close" aria-label="关闭查找">×</button>
  </form>
</div>
<main>
${chapters}
</main>
<footer>灵山掌门 · ${esc(version)}<a href="#top">回到卷首 ↑</a></footer>
</div>
<script>
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const tools = $('.tools'), form = $('#search'), input = $('#search input');
  const find = $('#find'), prev = $('#prev'), next = $('#next'), counter = $('#counter');
  const links = Array.from(document.querySelectorAll('nav a'));
  const sections = links.map(link => $(link.hash));
  for (const a of document.querySelectorAll('.jump')) {
    const first = a.closest('section').querySelector('.route.dark');
    if (first) first.closest('tr').id = a.hash.slice(1);
    else a.hidden = true;
  }

  // srcdoc 中 #片段 以父文档为基址。直接滚动本页，既不重载父游戏，也不移动外层弹窗。
  function reveal(el) {
    const top = window.scrollY + el.getBoundingClientRect().top - tools.offsetHeight - 8;
    window.scrollTo(0, Math.max(0, top));
    current();
  }
  let active;
  function current() {
    const line = tools.offsetHeight + 25;
    const atEnd = Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight;
    const index = atEnd ? links.length - 1 : sections.reduce((i, s, n) =>
      s.getBoundingClientRect().top <= line ? n : i, 0);
    if (active === links[index]) return;
    if (active) active.removeAttribute('aria-current');
    active = links[index];
    active.setAttribute('aria-current', 'location');
  }
  document.addEventListener('click', e => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    e.preventDefault();
    const target = document.getElementById(a.hash.slice(1));
    if (!target) return;
    setSearch(false);
    if (location.protocol === 'http:' || location.protocol === 'https:' || location.protocol === 'file:') {
      try { history.replaceState(null, '', a.hash); } catch (_) {}
    }
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    reveal(target);
  });
  window.addEventListener('scroll', current, { passive:true });
  window.addEventListener('resize', current);
  if (location.hash && document.getElementById(location.hash.slice(1))) reveal(document.getElementById(location.hash.slice(1)));
  else current();

  const entries = Array.from(document.querySelectorAll('main tbody tr,main p,main li,main h2,main h3'))
    .map(el => ({ el, text:el.textContent.toLowerCase() }));
  let hits = [], position = 0;
  function mark(delta) {
    $('.hit')?.classList.remove('hit');
    const n = hits.length;
    prev.disabled = next.disabled = n < 2;
    if (!n) { counter.textContent = input.value.trim() ? '未找到' : ''; return; }
    position = (position + delta + n) % n;
    counter.textContent = (position + 1) + '/' + n;
    hits[position].el.classList.add('hit');
    reveal(hits[position].el);
  }
  function match() {
    const words = input.value.trim().toLowerCase().split(/\s+/);
    hits = words[0] ? entries.filter(row => words.every(w => row.text.includes(w))) : [];
    position = 0;
    mark(0);
  }
  function setSearch(open) {
    find.setAttribute('aria-expanded', String(open));
    form.hidden = !open;
    if (open) input.focus({ preventScroll:true });
    else { input.value = ''; match(); }
  }
  find.onclick = () => setSearch(form.hidden);
  $('#close').onclick = () => { setSearch(false); find.focus({ preventScroll:true }); };
  input.oninput = e => { if (!e.isComposing) match(); };
  input.oncompositionend = match;
  prev.onclick = () => mark(-1);
  form.onsubmit = e => { e.preventDefault(); mark(1); };
  document.addEventListener('keydown', e => {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Escape' && !form.hidden) { e.preventDefault(); $('#close').click(); }
    if (e.key === '/' && form.hidden) { e.preventDefault(); setSearch(true); }
  });
})();
</script>
</body>
</html>
`;

const out = path.join(root, '修炼体系一览.html');
if (process.argv.includes('--check')) {
  const saved = fs.existsSync(out) ? fs.readFileSync(out, 'utf8').replace(/\r\n/g, '\n') : '';
  if (saved !== html) {
    console.error('修炼体系一览.html 缺失或与游戏数据不一致，请运行 node tools/gen_codex_page.js');
    process.exitCode = 1;
  } else console.log('修炼手册与游戏数据一致，版本 ' + version);
} else {
  fs.writeFileSync(out, html, 'utf8');
  console.log('已生成修炼体系一览.html，版本 ' + version + '，' + Buffer.byteLength(html) + ' 字节');
}
