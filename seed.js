require("dotenv").config();
const rawMockData = require("./data/mockData.json");
const { sequelize, Category, User, Product, Order } = require("./models");

const dataset = rawMockData.variantA;

async function seed() {
  try {
    await sequelize.authenticate();
    await sequelize.sync({ alter: true });

    const categoryMap = new Map();
    for (const item of dataset.categories) {
      const [category] = await Category.findOrCreate({
        where: { name: item.name },
        defaults: { name: item.name },
      });
      categoryMap.set(item.id, category.id);
    }

    const userMap = new Map();
    for (const item of dataset.users) {
      const [user] = await User.findOrCreate({
        where: { login: item.login },
        defaults: {
          login: item.login,
          fullName: item.full_name,
          role: item.role_code,
        },
      });
      userMap.set(item.id, user.id);
    }

    const productMap = new Map();
    for (const item of dataset.products) {
      const totalStock = item.variants.reduce(
        (sum, variant) => sum + variant.quantity,
        0
      );
      const sizes = item.variants.map((variant) => variant.size).join(", ");
      const categoryId = categoryMap.get(item.category_id);

      const [product] = await Product.findOrCreate({
        where: { name: item.name },
        defaults: {
          name: item.name,
          manufacturer: item.manufacturer_name,
          composition: item.composition,
          sizes,
          description: item.description,
          price: item.base_price,
          stock: totalStock,
          image: item.image || null,
          categoryId,
        },
      });
      productMap.set(item.id, product.id);
    }

    for (const order of dataset.orders) {
      const userId = userMap.get(order.user_id);
      const createdAt = new Date(order.order_date);

      for (const orderItem of order.items) {
        const productId = productMap.get(orderItem.product_id);
        const totalPrice = orderItem.unit_price * orderItem.quantity;

        await Order.findOrCreate({
          where: {
            userId,
            productId,
            quantity: orderItem.quantity,
            totalPrice,
            createdAt,
          },
          defaults: {
            userId,
            productId,
            quantity: orderItem.quantity,
            totalPrice,
            status: "completed",
            createdAt,
          },
        });
      }
    }

    console.log("Seed completed successfully.");
  } catch (error) {
    console.error("Seed error:", error);
    process.exitCode = 1;
  } finally {
    await sequelize.close();
  }
}

seed();
