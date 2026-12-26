const fs = require('fs');
const path = require('path');

global.LS = {};
require(path.join(__dirname, '..', 'js', 'market.js'));

const cultivation = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'cultivation.json'), 'utf8'));
const itemInPath = global.LS.market.itemInPath;
const cards = (cultivation.battle_cards || {}).my_cards || [];
const groups = [cultivation.weapons || [], cultivation.techniques || [], cards.filter(card => card.price)];

if (!itemInPath({ id: 'legacy-zheng' }, 'zheng')) throw new Error('无 path 的旧商品没有按正道处理');
if (itemInPath({ id: 'legacy-zheng' }, 'xie')) throw new Error('无 path 的旧商品混入魔道');
if (!itemInPath({ id: 'xie', path: 'xie' }, 'xie')) throw new Error('魔道商品没有进入魔道池');

for (const group of groups) {
  const zheng = group.filter(item => itemInPath(item, 'zheng'));
  const xie = group.filter(item => itemInPath(item, 'xie'));
  if (!zheng.length) throw new Error('正道坊市商品池为空');
  if (!xie.length) throw new Error('魔道坊市商品池为空');
  if (zheng.some(item => item.path === 'xie')) throw new Error('正道坊市混入魔道商品');
  if (xie.some(item => item.path !== 'xie')) throw new Error('魔道坊市混入正道商品');
}

const randomPagePool = cards.filter(card => itemInPath(card, 'zheng'));
if (randomPagePool.some(card => card.path === 'xie')) throw new Error('正道秘传残页可能抽到魔道技能');

console.log('PASS: 正道坊市兼容无 path 的旧商品，正魔商品池与秘传残页互不串线');
