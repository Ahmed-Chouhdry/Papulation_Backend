const router = require('express').Router();
const db = require('../config/db');
const transporter = require('../config/mailer');
const { authenticateToken, authenticateAdmin } = require('../middleware/auth');

// ======================= SEND NOTIFICATION TO ALL USERS =======================
/**
 * @swagger
 * /api/notify-users:
 *   post:
 *     summary: Send notification + email to all verified users (Admin only)
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               subject:
 *                 type: string
 *               text:
 *                 type: string
 *     responses:
 *       200:
 *         description: Notifications sent
 */
router.post('/notify-users', authenticateAdmin, async (req, res) => {
  try {
    const { subject, text } = req.body;

    if (!subject || !text) {
      return res.status(400).json({ message: 'Subject and text required' });
    }

    const [users] = await db.query('SELECT id, email FROM users WHERE is_verified=1');
    if (!users.length) {
      return res.status(404).json({ message: 'No verified users found' });
    }

    // Bulk insert notifications
    const values = users.map(u => [u.id, subject, text]);
    await db.query('INSERT INTO notifications (user_id, title, message) VALUES ?', [values]);

    // Send email to all
    const emails = users.map(u => u.email);
    await transporter.sendMail({
      from: 'Population App',
      bcc: emails,
      subject,
      text
    });

    res.json({ message: 'Notification + Email sent to all users' });
  } catch (err) {
    console.error('Notify Users Error:', err);
    res.status(500).json({ message: 'Failed to send notification' });
  }
});

// ======================= GET MY NOTIFICATIONS =======================
router.get('/my-notifications', authenticateToken, async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC',
      [req.user.id]
    );
    res.json(rows);
  } catch (err) {
    console.error('Get Notifications Error:', err);
    res.status(500).json({ message: 'Error fetching notifications' });
  }
});

// ======================= MARK ONE AS READ (SEEN) =======================
router.patch('/my-notifications/:id/read', authenticateToken, async (req, res) => {
  try {
    const [result] = await db.query(
      'UPDATE notifications SET is_read=1 WHERE id=? AND user_id=?',
      [req.params.id, req.user.id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Notification not found' });
    }
    res.json({ message: 'Marked as read' });
  } catch (err) {
    console.error('Mark Read Error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ======================= MARK ONE AS UNREAD (UNSEEN) =======================
router.patch('/my-notifications/:id/unread', authenticateToken, async (req, res) => {
  try {
    const [result] = await db.query(
      'UPDATE notifications SET is_read=0 WHERE id=? AND user_id=?',
      [req.params.id, req.user.id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Notification not found' });
    }
    res.json({ message: 'Marked as unread' });
  } catch (err) {
    console.error('Mark Unread Error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ======================= MARK ALL AS READ =======================
router.patch('/my-notifications/read-all', authenticateToken, async (req, res) => {
  try {
    await db.query(
      'UPDATE notifications SET is_read=1 WHERE user_id=?',
      [req.user.id]
    );
    res.json({ message: 'All notifications marked as read' });
  } catch (err) {
    console.error('Mark All Read Error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ======================= DELETE ONE NOTIFICATION =======================
router.delete('/my-notifications/:id', authenticateToken, async (req, res) => {
  try {
    const [result] = await db.query(
      'DELETE FROM notifications WHERE id=? AND user_id=?',
      [req.params.id, req.user.id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Notification not found' });
    }
    res.json({ message: 'Notification deleted' });
  } catch (err) {
    console.error('Delete Notification Error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ======================= DELETE ALL NOTIFICATIONS =======================
router.delete('/my-notifications', authenticateToken, async (req, res) => {
  try {
    await db.query('DELETE FROM notifications WHERE user_id=?', [req.user.id]);
    res.json({ message: 'All notifications deleted' });
  } catch (err) {
    console.error('Delete All Notifications Error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
