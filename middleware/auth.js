const { User } = require("../models");

async function requireAuth(req, res, next) {
  try {
    const rawUserId = req.headers["x-user-id"];
    if (!rawUserId) {
      return res.status(401).json({ error: "Отсутствует заголовок x-user-id" });
    }

    const userId = Number(rawUserId);
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(401).json({ error: "Некорректный x-user-id" });
    }

    const user = await User.findByPk(userId);
    if (!user) {
      return res.status(401).json({ error: "Пользователь не найден" });
    }

    req.user = user;
    return next();
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
}

module.exports = requireAuth;
