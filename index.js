require("dotenv").config();
const express = require("express");
const cors = require("cors");
const { Op } = require("sequelize");
const { sequelize, Category, User, Product, Order } = require("./models");
const requireAuth = require("./middleware/auth");
const {
  getProductDiscount,
  attachDiscountsToProducts,
} = require("./utils/discount");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// Авторизация
app.post("/api/auth/login", async (req, res) => {
  try {
    const { login } = req.body;
    if (!login || typeof login !== "string") {
      return res.status(400).json({ error: "Поле login обязательно" });
    }

    const user = await User.findOne({ where: { login: login.trim() } });
    if (!user) {
      return res.status(404).json({ error: "Пользователь не найден" });
    }

    return res.json({
      id: user.id,
      login: user.login,
      fullName: user.fullName,
      role: user.role,
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

// Категории
app.get("/api/categories", async (req, res) => {
  try {
    const categories = await Category.findAll({ order: [["id", "ASC"]] });
    return res.json(categories);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

// Каталог товаров
app.get("/api/products", async (req, res) => {
  try {
    const { search, categoryId, sort } = req.query;
    const where = {};

    if (search && search.trim()) {
      const pattern = `%${search.trim()}%`;
      where[Op.or] = [
        { name: { [Op.iLike]: pattern } },
        { description: { [Op.iLike]: pattern } },
      ];
    }

    if (categoryId) {
      where.categoryId = Number(categoryId);
    }

    const products = await Product.findAll({
      where,
      include: [{ model: Category }],
      order: [["id", "ASC"]],
    });

    const result = await attachDiscountsToProducts(products);

    if (sort === "price_asc") {
      result.sort((a, b) => a.finalPrice - b.finalPrice);
    } else if (sort === "price_desc") {
      result.sort((a, b) => b.finalPrice - a.finalPrice);
    }

    return res.json(result);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

// Один товар по id
app.get("/api/products/:id", async (req, res) => {
  try {
    const product = await Product.findByPk(req.params.id, {
      include: [{ model: Category }],
    });

    if (!product) {
      return res.status(404).json({ error: "Товар не найден" });
    }

    const { discountPercent, finalPrice } = await getProductDiscount(product);
    return res.json({
      ...product.toJSON(),
      discountPercent,
      finalPrice,
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

// Список заказов (менеджер и админ видят все, клиент — только свои)
app.get("/api/orders", requireAuth, async (req, res) => {
  try {
    const where = {};
    if (req.user.role === "client") {
      where.userId = req.user.id;
    }

    const orders = await Order.findAll({
      where,
      include: [{ model: Product }, { model: User }],
      order: [["createdAt", "DESC"]],
    });

    return res.json(orders);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

// Создание заказа
app.post("/api/orders", requireAuth, async (req, res) => {
  try {
    const { productId, quantity } = req.body;
    const parsedProductId = Number(productId);
    const parsedQuantity = Number(quantity);

    if (
      !Number.isInteger(parsedProductId) ||
      parsedProductId <= 0 ||
      !Number.isInteger(parsedQuantity) ||
      parsedQuantity < 1
    ) {
      return res.status(400).json({
        error: "Укажите корректные productId и целое quantity >= 1",
      });
    }

    const createdOrder = await sequelize.transaction(async (transaction) => {
      const product = await Product.findByPk(parsedProductId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (!product) {
        const err = new Error("Товар не найден");
        err.statusCode = 400;
        throw err;
      }

      if (product.stock < parsedQuantity) {
        const err = new Error(
          `Недостаточно товара на складе (доступно: ${product.stock})`
        );
        err.statusCode = 400;
        throw err;
      }

      const { finalPrice } = await getProductDiscount(product, transaction);
      const totalPrice = finalPrice * parsedQuantity;

      product.stock -= parsedQuantity;
      await product.save({ transaction });

      return Order.create(
        {
          userId: req.user.id,
          productId: product.id,
          quantity: parsedQuantity,
          totalPrice,
          status: "new",
        },
        { transaction }
      );
    });

    const fullOrder = await Order.findByPk(createdOrder.id, {
      include: [{ model: Product }, { model: User }],
    });

    return res.status(201).json(fullOrder);
  } catch (error) {
    const status = error.statusCode || 500;
    return res.status(status).json({ error: error.message });
  }
});

// Смена статуса или отмена заказа
app.patch("/api/orders/:id", requireAuth, async (req, res) => {
  try {
    const { status } = req.body;
    const allowedStatuses = ["new", "completed", "cancelled"];

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({
        error: "Недопустимый статус (допустимы: new, completed, cancelled)",
      });
    }

    const updatedOrder = await sequelize.transaction(async (transaction) => {
      const order = await Order.findByPk(req.params.id, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (!order) {
        const err = new Error("Заказ не найден");
        err.statusCode = 404;
        throw err;
      }

      if (status === "cancelled") {
        if (order.status === "cancelled") {
          const err = new Error("Заказ уже отменён");
          err.statusCode = 400;
          throw err;
        }

        const product = await Product.findByPk(order.productId, {
          transaction,
          lock: transaction.LOCK.UPDATE,
        });

        if (product) {
          product.stock += order.quantity;
          await product.save({ transaction });
        }
      }

      order.status = status;
      await order.save({ transaction });
      return order;
    });

    const fullOrder = await Order.findByPk(updatedOrder.id, {
      include: [{ model: Product }, { model: User }],
    });

    return res.json(fullOrder);
  } catch (error) {
    const statusCode = error.statusCode || 500;
    return res.status(statusCode).json({ error: error.message });
  }
});

// Удаление заказа (только для Администратора)
app.delete("/api/orders/:id", requireAuth, async (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({
        error: "Удаление заказов доступно только Администратору",
      });
    }

    const order = await Order.findByPk(req.params.id);
    if (!order) {
      return res.status(404).json({ error: "Заказ не найден" });
    }

    await order.destroy();
    return res.json({ message: "Заказ удалён", id: order.id });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

async function start() {
  try {
    await sequelize.authenticate();
    await sequelize.sync();
    app.listen(PORT, () => {
      console.log(`Server is running on http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
}

start();
