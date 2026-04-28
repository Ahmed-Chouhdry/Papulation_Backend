const router = require('express').Router();
const db = require('../config/db');
const { authenticateAdmin } = require('../middleware/auth');

/**
 * @swagger
 * tags:
 *   name: Admin
 *   description: Admin-only APIs
 */

// ======================= GET ALL USERS (with counts) =======================
/**
 * @swagger
 * /api/admin/users:
 *   get:
 *     summary: Get all users with house/member counts
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of users with stats
 */
router.get('/users', authenticateAdmin, async (req, res) => {
  try {
    const [users] = await db.query(`
      SELECT u.id, u.username, u.email, u.avatar, u.is_verified, u.created_at,
             COUNT(DISTINCT h.house_id) AS house_count,
             COUNT(DISTINCT m.id) AS member_count
      FROM users u
      LEFT JOIN houses h ON u.id = h.user_id
      LEFT JOIN members m ON h.house_id = m.house_id
      GROUP BY u.id
    `);
    res.json(users);
  } catch (err) {
    console.error('Admin Get Users Error:', err);
    res.status(500).json({ message: 'Failed to fetch users' });
  }
});

// ======================= GET USER'S HOUSES =======================
/**
 * @swagger
 * /api/admin/users/{userId}/houses:
 *   get:
 *     summary: Get specific user's houses
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: User's houses
 */
router.get('/users/:userId/houses', authenticateAdmin, async (req, res) => {
  try {
    const [houses] = await db.query(`
      SELECT h.house_id, h.house_no, h.household_name, h.mobile_number, h.area,
             COUNT(m.id) AS member_count
      FROM houses h
      LEFT JOIN members m ON h.house_id = m.house_id
      WHERE h.user_id = ?
      GROUP BY h.house_id
    `, [req.params.userId]);

    res.json(houses);
  } catch (err) {
    console.error('Admin Get User Houses Error:', err);
    res.status(500).json({ message: 'Failed to fetch user houses' });
  }
});

// ======================= GET USER'S MEMBERS =======================
/**
 * @swagger
 * /api/admin/users/{userId}/members:
 *   get:
 *     summary: Get specific user's members
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: User's members
 */
router.get('/users/:userId/members', authenticateAdmin, async (req, res) => {
  try {
    const [members] = await db.query(`
      SELECT m.*, h.house_no, h.household_name
      FROM members m
      INNER JOIN houses h ON m.house_id = h.house_id
      WHERE h.user_id = ?
    `, [req.params.userId]);

    res.json(members);
  } catch (err) {
    console.error('Admin Get User Members Error:', err);
    res.status(500).json({ message: 'Failed to fetch user members' });
  }
});

// ======================= GET USER'S STATS =======================
/**
 * @swagger
 * /api/admin/users/{userId}/stats:
 *   get:
 *     summary: Get specific user's stats
 *     tags: [Admin]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: User's statistics
 */
router.get('/users/:userId/stats', authenticateAdmin, async (req, res) => {
  try {
    const userId = req.params.userId;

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
    console.error('Admin Get User Stats Error:', err);
    res.status(500).json({ message: 'Failed to fetch user stats' });
  }
});

// ======================= GET ALL USERS (basic) =======================
/**
 * @swagger
 * /api/users:
 *   get:
 *     summary: Get all users (basic list)
 *     tags: [Admin]
 *     responses:
 *       200:
 *         description: List of users
 */
router.get('/all-users', async (req, res) => {
  try {
    const [users] = await db.query('SELECT id, username, email, is_verified, created_at FROM users');
    res.json(users);
  } catch (err) {
    console.error('Get Users Error:', err);
    res.status(500).json({ message: 'Failed to fetch users' });
  }
});

// ======================= GET SINGLE USER =======================
/**
 * @swagger
 * /api/user/{id}:
 *   get:
 *     summary: Get single user by ID
 *     tags: [Admin]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: User details
 *       404:
 *         description: User not found
 */
router.get('/user/:id', async (req, res) => {
  try {
    const [users] = await db.query(
      'SELECT id, username, email, is_verified, created_at FROM users WHERE id=?',
      [req.params.id]
    );
    if (!users.length) return res.status(404).json({ message: 'User not found' });
    res.json(users[0]);
  } catch (err) {
    console.error('Get User Error:', err);
    res.status(500).json({ message: 'Failed to fetch user' });
  }
});

// ======================= DELETE USER =======================
/**
 * @swagger
 * /api/users/{id}:
 *   delete:
 *     summary: Delete user by ID
 *     tags: [Admin]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: User deleted
 *       404:
 *         description: User not found
 */
router.delete('/users/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await db.execute('DELETE FROM notifications WHERE user_id=?', [id]);
    await db.execute('DELETE FROM otps WHERE user_id=?', [id]);
    const [result] = await db.execute('DELETE FROM users WHERE id=?', [id]);

    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.json({ message: 'User deleted successfully' });
  } catch (err) {
    console.error('Delete User Error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
