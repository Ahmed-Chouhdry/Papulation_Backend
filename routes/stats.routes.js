const router = require('express').Router();
const db = require('../config/db');
const { authenticateToken } = require('../middleware/auth');

// ======================= USER STATS =======================
/**
 * @swagger
 * /stats:
 *   get:
 *     summary: Get statistics for logged-in user
 *     tags: [Stats]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: User statistics
 */
router.get('/', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;

    const [[houses]] = await db.query(
      'SELECT COUNT(*) AS total FROM houses WHERE user_id=?', [userId]
    );
    const [[people]] = await db.query(
      'SELECT COUNT(*) AS total FROM members m INNER JOIN houses h ON m.house_id=h.house_id WHERE h.user_id=?', [userId]
    );
    const [[male]] = await db.query(
      "SELECT COUNT(*) AS total FROM members m INNER JOIN houses h ON m.house_id=h.house_id WHERE h.user_id=? AND m.gender='Male'", [userId]
    );
    const [[female]] = await db.query(
      "SELECT COUNT(*) AS total FROM members m INNER JOIN houses h ON m.house_id=h.house_id WHERE h.user_id=? AND m.gender='Female'", [userId]
    );
    const [[married]] = await db.query(
      "SELECT COUNT(*) AS total FROM members m INNER JOIN houses h ON m.house_id=h.house_id WHERE h.user_id=? AND m.status='Married'", [userId]
    );
    const [[unmarried]] = await db.query(
      "SELECT COUNT(*) AS total FROM members m INNER JOIN houses h ON m.house_id=h.house_id WHERE h.user_id=? AND m.status='Unmarried'", [userId]
    );

    res.json({
      houses: houses.total,
      people: people.total,
      male: male.total,
      female: female.total,
      married: married.total,
      unmarried: unmarried.total
    });
  } catch (err) {
    console.error('Stats Error:', err);
    res.status(500).json({ message: 'Failed to fetch stats' });
  }
});

module.exports = router;
