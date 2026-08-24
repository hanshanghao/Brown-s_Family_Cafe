'use strict';

const BFC_MENU_SEED = [
  ['c1', 'coffee', 'House Americano', '經典美式', 'Double-shot espresso, hot or iced.', 80, '☕', 1],
  ['c2', 'coffee', 'Velvet Latte', '絲滑拿鐵', 'Steamed milk over a double ristretto.', 110, '🥛', 1],
  ['c3', 'coffee', 'Cappuccino', '卡布奇諾', 'Classic thirds: espresso, milk, foam.', 110, '☕', 0],
  ['c4', 'coffee', "Brown's Mocha", '布朗摩卡', 'Espresso, dark cocoa, whipped cream.', 130, '🍫', 1],
  ['c5', 'coffee', 'Slow Cold Brew', '慢萃冰釀', '18-hour steep, chocolate-smooth.', 120, '🧊', 0],
  ['c6', 'coffee', 'Caramel Macchiato', '焦糖瑪奇朵', 'Vanilla milk marked with espresso.', 135, '🍮', 0],

  ['t1', 'tea', 'Jasmine Green Tea', '茉莉綠茶', 'Freshly scented jasmine leaves.', 60, '🍵', 0],
  ['t2', 'tea', 'Signature Black Tea', '招牌紅茶', 'Brewed strong, served classic.', 50, '🫖', 0],
  ['t3', 'tea', 'Oolong Milk Tea', '烏龍奶茶', 'Roast oolong with silky creamer.', 70, '🧋', 1],
  ['t4', 'tea', 'Honey Lemon Tea', '蜂蜜檸檬茶', 'Winter-warm honey and lemon.', 85, '🍋', 0],
  ['t5', 'tea', 'Winter Melon Tea', '冬瓜茶', 'Old-school Taiwanese favourite.', 55, '🧉', 0],

  ['b1', 'brunch', 'Peanut Butter Toast', '花生醬吐司', 'Thick-cut toast, house ground PB.', 60, '🍞', 0],
  ['b2', 'brunch', 'Scallion Pancake', '蔥抓餅', 'Flaky layers, nine-layer crisp.', 65, '🥞', 1],
  ['b3', 'brunch', 'Egg Salad Sandwich', '蛋沙拉三明治', 'Taiwanese breakfast staple.', 75, '🥪', 0],
  ['b4', 'brunch', 'Curry Chicken Rice', '咖哩雞飯', 'Slow-simmered Japanese curry.', 150, '🍛', 0],
  ['b5', 'brunch', 'Beef Noodle Soup', '紅燒牛肉麵', 'Braised shank, hand-pulled broth.', 180, '🍜', 1],
  ['b6', 'brunch', 'Crispy Chicken Leg Rice', '脆皮雞腿飯', 'Pepper-fried, pickled greens.', 160, '🍗', 0],

  ['d1', 'dessert', 'Walnut Brownie', '核桃布朗尼', 'Fudgy centre, toasted walnuts.', 95, '🍫', 0],
  ['d2', 'dessert', 'Basque Cheesecake', '巴斯克乳酪蛋糕', 'Burnt top, molten heart.', 120, '🍰', 1],
  ['d3', 'dessert', 'Tiramisu', '提拉米蘇', 'Mascarpone, espresso, cocoa dust.', 130, '🎂', 0],
  ['d4', 'dessert', 'Mango Shaved Ice', '芒果綿雪冰', 'Seasonal mango, condensed milk.', 140, '🥭', 1]
].map((row, i) => ({
  id: row[0], category: row[1], name: row[2], name_zh: row[3], description: row[4],
  price: row[5], emoji: row[6], popular: row[7], available: 1, sort: i
}));

if (typeof module !== 'undefined' && module.exports) module.exports = BFC_MENU_SEED;
if (typeof window !== 'undefined') window.BFC_MENU = BFC_MENU_SEED;
