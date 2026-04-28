const router = require('express').Router();
const db = require('../config/db');
const { authenticateToken } = require('../middleware/auth');

function computeAge(dateOfBirth, rawAge) {
  if (rawAge !== undefined && rawAge !== null && rawAge !== '') {
    const parsed = Number(rawAge);
    if (!Number.isNaN(parsed) && parsed >= 0) return parsed;
  }

  if (!dateOfBirth) return null;
  const dob = new Date(dateOfBirth);
  if (Number.isNaN(dob.getTime())) return null;

  const today = new Date();
  let age = today.getFullYear() - dob.getFullYear();
  const m = today.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) age--;
  return age < 0 ? 0 : age;
}

function isCnicRequired(memberAge) {
  if (memberAge === null || memberAge === undefined) return true;
  return Number(memberAge) > 1;
}

/**
 * @swagger
 * tags:
 *   name: Members
 *   description: Member management APIs
 */

// ======================= GET ALL MEMBERS =======================
/**
 * @swagger
 * /members:
 *   get:
 *     summary: Get all members for logged-in user
 *     tags: [Members]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of members
 */
router.get('/', authenticateToken, async (req, res) => {
  try {
    const [members] = await db.execute(
      'SELECT m.* FROM members m INNER JOIN houses h ON m.house_id = h.house_id WHERE h.user_id = ?',
      [req.user.id]
    );
    res.json(members);
  } catch (err) {
    console.error('Get Members Error:', err);
    res.status(500).json({ message: 'Database error' });
  }
});

// ======================= MEMBERS WITH HOUSE INFO =======================
/**
 * @swagger
 * /members/with-house:
 *   get:
 *     summary: Get all members with house info
 *     tags: [Members]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Members with house details
 */
router.get('/with-house', authenticateToken, async (req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT 
        m.id, m.name, m.husband_name, m.wife_name,
        m.age, m.gender, m.status AS maritalStatus,
        m.cnic, m.father_name, m.mother_name,
        h.house_no AS houseNumber,
        h.household_name AS sarbaraName
      FROM members m
      LEFT JOIN houses h ON m.house_id = h.house_id
      WHERE h.user_id = ?
    `, [req.user.id]);

    res.json(rows);
  } catch (err) {
    console.error('Members With House Error:', err);
    res.status(500).json({ message: 'Database error' });
  }
});

// ======================= GET MEMBERS BY HOUSE =======================
/**
 * @swagger
 * /members/house/{house_id}:
 *   get:
 *     summary: Get members by house ID
 *     tags: [Members]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: house_id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Members of the house
 *       404:
 *         description: House not found
 */
router.get('/house/:house_id', authenticateToken, async (req, res) => {
  try {
    // Verify house belongs to user
    const [house] = await db.execute(
      'SELECT house_id FROM houses WHERE house_id=? AND user_id=?',
      [req.params.house_id, req.user.id]
    );
    if (!house.length) return res.status(404).json({ message: 'House not found' });

    const [members] = await db.execute('SELECT * FROM members WHERE house_id=?', [req.params.house_id]);
    res.json(members);
  } catch (err) {
    console.error('Get Members By House Error:', err);
    res.status(500).json({ message: 'Database error' });
  }
});

// ======================= CREATE MEMBER =======================
/**
 * @swagger
 * /members:
 *   post:
 *     summary: Create a new member
 *     tags: [Members]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/Member'
 *     responses:
 *       200:
 *         description: Member created
 *       403:
 *         description: House doesn't belong to user
 */
router.post('/', authenticateToken, async (req, res) => {
  try {
    const {
      house_id, name, husband_name, wife_name, gender,
      relation, cnic, father_name, mother_name,
      date_of_birth, status
    } = req.body;
    const normalizedCnic = cnic ? String(cnic).trim() : '';
    const memberAge = computeAge(date_of_birth, req.body.age);

    if (!house_id || !name || !gender) {
      return res.status(400).json({ message: 'house_id, name, and gender are required' });
    }

    if (isCnicRequired(memberAge) && !normalizedCnic) {
      return res.status(400).json({ message: 'CNIC is required for members older than 1 year' });
    }

    // Verify house belongs to user
    const [house] = await db.execute(
      'SELECT house_id FROM houses WHERE house_id=? AND user_id=?',
      [house_id, req.user.id]
    );
    if (!house.length) return res.status(403).json({ message: 'Not your house' });

    if (normalizedCnic) {
      const [cnicExists] = await db.execute(
        `SELECT m.id
         FROM members m
         INNER JOIN houses h ON m.house_id = h.house_id
         WHERE h.user_id = ? AND m.cnic = ?
         LIMIT 1`,
        [req.user.id, normalizedCnic]
      );

      if (cnicExists.length) {
        return res.status(409).json({ message: 'CNIC already exists for this user' });
      }
    }

    const [result] = await db.execute(
      `INSERT INTO members 
       (house_id, name, husband_name, wife_name, age, gender, relation, cnic, father_name, mother_name, date_of_birth, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [house_id, name, husband_name || null, wife_name || null, memberAge ?? 0, gender, relation || null, normalizedCnic || null, father_name || null, mother_name || null, date_of_birth || null, status || null]
    );

    res.json({ message: 'Member added successfully', id: result.insertId });
  } catch (err) {
    console.error('Create Member Error:', err);

    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'CNIC already exists for this user' });
    }

    res.status(500).json({ message: 'Database error', error: err.message });
  }
});

// ======================= UPDATE MEMBER =======================
/**
 * @swagger
 * /members/{id}:
 *   put:
 *     summary: Update member by ID
 *     tags: [Members]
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
 *             $ref: '#/components/schemas/Member'
 *     responses:
 *       200:
 *         description: Member updated
 *       400:
 *         description: Missing required fields
 *       403:
 *         description: Not your house
 */
router.put('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const {
      house_id, name, husband_name, wife_name, age, gender,
      relation, cnic, father_name, mother_name, date_of_birth, status
    } = req.body;
    const normalizedCnic = cnic ? String(cnic).trim() : '';
    const memberAge = computeAge(date_of_birth, age);

    if (!house_id || !name || !gender || !relation || !date_of_birth) {
      return res.status(400).json({ message: 'Missing required fields' });
    }

    if (isCnicRequired(memberAge) && !normalizedCnic) {
      return res.status(400).json({ message: 'CNIC is required for members older than 1 year' });
    }

    // Verify house belongs to user
    const [house] = await db.execute(
      'SELECT house_id FROM houses WHERE house_id=? AND user_id=?',
      [house_id, req.user.id]
    );
    if (!house.length) return res.status(403).json({ message: 'Not your house' });

    if (normalizedCnic) {
      const [cnicExists] = await db.execute(
        `SELECT m.id
         FROM members m
         INNER JOIN houses h ON m.house_id = h.house_id
         WHERE h.user_id = ? AND m.cnic = ? AND m.id <> ?
         LIMIT 1`,
        [req.user.id, normalizedCnic, id]
      );

      if (cnicExists.length) {
        return res.status(409).json({ message: 'CNIC already exists for this user' });
      }
    }

    await db.execute(
      `UPDATE members
       SET house_id=?, name=?, husband_name=?, wife_name=?, age=?, gender=?, relation=?, cnic=?, father_name=?, mother_name=?, date_of_birth=?, status=?
       WHERE id=?`,
      [house_id, name, husband_name || null, wife_name || null, memberAge ?? 0, gender, relation, normalizedCnic || null, father_name || null, mother_name || null, date_of_birth, status || null, id]
    );

    res.json({ message: 'Member updated successfully' });
  } catch (err) {
    console.error('Update Member Error:', err);

    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'CNIC already exists for this user' });
    }

    res.status(500).json({ message: 'Database error' });
  }
});

// ======================= DELETE MEMBER =======================
/**
 * @swagger
 * /members/{id}:
 *   delete:
 *     summary: Delete member by ID
 *     tags: [Members]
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
 *         description: Member deleted
 *       404:
 *         description: Member not found
 */
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const memberId = Number(req.params.id);
    if (!Number.isInteger(memberId) || memberId <= 0) {
      return res.status(400).json({ message: 'Invalid member id' });
    }

    const [result] = await db.execute(
      `DELETE m
       FROM members m
       INNER JOIN houses h ON m.house_id = h.house_id
       WHERE m.id = ? AND h.user_id = ?`,
      [memberId, req.user.id]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Member not found' });
    }

    res.json({ message: 'Member deleted successfully' });
  } catch (err) {
    console.error('Delete Member Error:', err);

    if (err.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({
        message: 'Member cannot be deleted because related records exist'
      });
    }

    if (['ENETUNREACH', 'ETIMEDOUT', 'ECONNREFUSED', 'PROTOCOL_CONNECTION_LOST'].includes(err.code)) {
      return res.status(503).json({ message: 'Database temporarily unreachable' });
    }

    res.status(500).json({ message: 'Database error', error: err.code || err.message });
  }
});

module.exports = router;
