const router = require('express').Router();
const db = require('../config/db');
const { authenticateToken } = require('../middleware/auth');

/**
 * @swagger
 * tags:
 *   name: Houses
 *   description: House management APIs
 */

// ======================= GET ALL HOUSES =======================
/**
 * @swagger
 * /houses:
 *   get:
 *     summary: Get all houses for logged-in user
 *     tags: [Houses]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of houses
 */
router.get('/', authenticateToken, async (req, res) => {
  try {
    const [results] = await db.execute(`
      SELECT h.house_id, h.house_no, h.household_name, h.mobile_number, h.area,
             COUNT(m.id) AS member_count
      FROM houses h
      LEFT JOIN members m ON h.house_id = m.house_id
      WHERE h.user_id = ?
      GROUP BY h.house_id
    `, [req.user.id]);

    res.json(results);
  } catch (err) {
    console.error('Get Houses Error:', err);
    res.status(500).json({ message: 'Database error' });
  }
});

// ======================= GET HOUSE BY ID =======================
/**
 * @swagger
 * /houses/{id}:
 *   get:
 *     summary: Get house by ID
 *     tags: [Houses]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: House details
 *       404:
 *         description: House not found
 */
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const [house] = await db.execute(
      'SELECT * FROM houses WHERE house_id=? AND user_id=?',
      [req.params.id, req.user.id]
    );

    if (!house.length) return res.status(404).json({ message: 'House not found' });
    res.json(house[0]);
  } catch (err) {
    console.error('Get House Error:', err);
    res.status(500).json({ message: 'Database error' });
  }
});

// ======================= SEARCH HOUSES =======================
/**
 * @swagger
 * /houses/search/{term}:
 *   get:
 *     summary: Search houses by number or name
 *     tags: [Houses]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: term
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Search results
 */
router.get('/search/:term', authenticateToken, async (req, res) => {
  try {
    const term = `%${req.params.term}%`;
    const [results] = await db.query(
      'SELECT * FROM houses WHERE user_id=? AND (house_no LIKE ? OR household_name LIKE ?)',
      [req.user.id, term, term]
    );
    res.json(results);
  } catch (err) {
    console.error('Search Houses Error:', err);
    res.status(500).json({ message: 'Database error' });
  }
});

// ======================= GET HOUSE BY NUMBER =======================
/**
 * @swagger
 * /houses/number/{houseNo}:
 *   get:
 *     summary: Get house by house number with members
 *     tags: [Houses]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: houseNo
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: House with members
 *       404:
 *         description: House not found
 */
router.get('/number/:houseNo', authenticateToken, async (req, res) => {
  try {
    const [house] = await db.query(
      'SELECT * FROM houses WHERE house_no=? AND user_id=?',
      [req.params.houseNo, req.user.id]
    );

    if (!house.length) return res.status(404).json({ message: 'House not found' });

    const [members] = await db.query('SELECT * FROM members WHERE house_id=?', [house[0].house_id]);
    house[0].members = members;
    res.json(house[0]);
  } catch (err) {
    console.error('Get House By Number Error:', err);
    res.status(500).json({ message: 'Database error' });
  }
});

// ======================= CREATE HOUSE =======================
/**
 * @swagger
 * /houses:
 *   post:
 *     summary: Create a new house
 *     tags: [Houses]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/House'
 *     responses:
 *       200:
 *         description: House created
 *       400:
 *         description: Missing required fields
 */
router.post('/', authenticateToken, async (req, res) => {
  try {
    const { house_no, household_name, mobile_number, area, total_members } = req.body;
    const normalizedHouseNo = String(house_no || '').trim();

    if (!normalizedHouseNo || !household_name) {
      return res.status(400).json({ message: 'house_no and household_name are required' });
    }

    const [existing] = await db.execute(
      'SELECT house_id FROM houses WHERE user_id=? AND house_no=? LIMIT 1',
      [req.user.id, normalizedHouseNo]
    );
    if (existing.length) {
      return res.status(409).json({ message: 'House number already exists for this user' });
    }

    const [result] = await db.execute(
      'INSERT INTO houses (user_id, house_no, household_name, mobile_number, area, total_members) VALUES (?, ?, ?, ?, ?, ?)',
      [req.user.id, normalizedHouseNo, household_name, mobile_number || null, area || null, total_members ?? 0]
    );

    res.json({ id: result.insertId, message: 'House created successfully' });
  } catch (err) {
    console.error('Create House Error:', err);
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'House number already exists for this user' });
    }
    res.status(500).json({ message: 'Database error', error: err.message });
  }
});

// ======================= UPDATE HOUSE =======================
/**
 * @swagger
 * /houses/{id}:
 *   put:
 *     summary: Update house by ID
 *     tags: [Houses]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/House'
 *     responses:
 *       200:
 *         description: House updated
 *       404:
 *         description: House not found
 */
router.put('/:id', authenticateToken, async (req, res) => {
  try {
    const { house_no, household_name, mobile_number, area, total_members } = req.body;
    const normalizedHouseNo = String(house_no || '').trim();

    if (!normalizedHouseNo || !household_name) {
      return res.status(400).json({ message: 'house_no and household_name are required' });
    }

    const [existing] = await db.execute(
      'SELECT house_id FROM houses WHERE user_id=? AND house_no=? AND house_id<>? LIMIT 1',
      [req.user.id, normalizedHouseNo, req.params.id]
    );
    if (existing.length) {
      return res.status(409).json({ message: 'House number already exists for this user' });
    }

    const [result] = await db.execute(
      'UPDATE houses SET house_no=?, household_name=?, mobile_number=?, area=?, total_members=? WHERE house_id=? AND user_id=?',
      [normalizedHouseNo, household_name, mobile_number || null, area || null, total_members ?? 0, req.params.id, req.user.id]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'House not found' });
    }

    res.json({ message: 'House updated successfully' });
  } catch (err) {
    console.error('Update House Error:', err);
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'House number already exists for this user' });
    }
    res.status(500).json({ message: 'Database error' });
  }
});

// ======================= DELETE HOUSE =======================
/**
 * @swagger
 * /houses/{id}:
 *   delete:
 *     summary: Delete house by ID
 *     tags: [Houses]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: House deleted
 *       404:
 *         description: House not found
 */
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const [result] = await db.execute(
      'DELETE FROM houses WHERE house_id=? AND user_id=?',
      [req.params.id, req.user.id]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'House not found' });
    }

    res.json({ message: 'House deleted' });
  } catch (err) {
    console.error('Delete House Error:', err);
    res.status(500).json({ message: 'Database error' });
  }
});

module.exports = router;
