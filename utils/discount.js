const { Op } = require("sequelize");
const { Order } = require("../models");

function getOneMonthAgoDate() {
  const date = new Date();
  date.setMonth(date.getMonth() - 1);
  return date;
}

async function getProductDiscount(product, transaction) {
  const oneMonthAgo = getOneMonthAgoDate();

  const recentOrdersCount = await Order.count({
    where: {
      productId: product.id,
      status: { [Op.ne]: "cancelled" },
      createdAt: { [Op.gte]: oneMonthAgo },
    },
    transaction,
  });

  const discountPercent = recentOrdersCount === 0 ? 25 : 0;
  const finalPrice = Math.round(product.price * (1 - discountPercent / 100));

  return { discountPercent, finalPrice };
}

async function attachDiscountsToProducts(products) {
  const oneMonthAgo = getOneMonthAgoDate();

  const recentOrders = await Order.findAll({
    attributes: ["productId"],
    where: {
      status: { [Op.ne]: "cancelled" },
      createdAt: { [Op.gte]: oneMonthAgo },
    },
  });

  const recentProductIds = new Set(recentOrders.map((order) => order.productId));

  return products.map((product) => {
    const plain = product.toJSON();
    const discountPercent = recentProductIds.has(plain.id) ? 0 : 25;
    const finalPrice = Math.round(plain.price * (1 - discountPercent / 100));

    return {
      ...plain,
      discountPercent,
      finalPrice,
    };
  });
}

module.exports = {
  getProductDiscount,
  attachDiscountsToProducts,
};
