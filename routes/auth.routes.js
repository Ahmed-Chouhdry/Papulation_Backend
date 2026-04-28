const router = require('express').Router();
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const transporter = require('../config/mailer');
const { JWT_SECRET } = require('../middleware/auth');

/**
 * @swagger
 * tags:
 *   name: Auth
 *   description: Authentication APIs (Signup, OTP, Login)
 */

// ======================= SIGNUP =======================
/**
 * @swagger
 * /signup:
 *   post:
 *     summary: Register new user and send OTP
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/Signup'
 *     responses:
 *       200:
 *         description: OTP sent to email
 *       400:
 *         description: Validation error or duplicate user
 */
router.post('/signup', async (req, res) => {
  try {
    const { username, email, password } = req.body;

    if (!username || !email || !password) {
      return res.status(400).json({ message: 'All fields required' });
    }
    if (password.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters' });
    }

    const [emailCheck] = await db.query('SELECT id FROM users WHERE email=?', [email]);
    if (emailCheck.length) return res.status(400).json({ message: 'Email already exists' });

    const [userCheck] = await db.query('SELECT id FROM users WHERE username=?', [username]);
    if (userCheck.length) return res.status(400).json({ message: 'Username already exists' });

    const hashedPassword = await bcrypt.hash(password, 10);
    const otp = Math.floor(100000 + Math.random() * 900000).toString();

    const [result] = await db.query(
      'INSERT INTO temp_users (username, email, password, otp_code, otp_expires_at) VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL 5 MINUTE))',
      [username, email, hashedPassword, otp]
    );

    await transporter.sendMail({
      from: 'Population App',
      to: email,
      subject: 'Your OTP Code',
      text: `Your OTP is ${otp}`
    });

    res.json({ message: 'OTP sent', tempUserId: result.insertId });
  } catch (err) {
    console.error('Signup Error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ======================= VERIFY OTP =======================
/**
 * @swagger
 * /verify-otp:
 *   post:
 *     summary: Verify OTP and activate account
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/VerifyOTP'
 *     responses:
 *       200:
 *         description: Account verified
 *       400:
 *         description: Invalid or expired OTP
 */
router.post('/verify-otp', async (req, res) => {
  try {
    const { tempUserId, otp } = req.body;

    if (!tempUserId || !otp) {
      return res.status(400).json({ message: 'tempUserId and otp required' });
    }

    const [rows] = await db.query(
      'SELECT * FROM temp_users WHERE id=? AND otp_code=? AND otp_expires_at > NOW()',
      [tempUserId, otp]
    );

    if (!rows.length) {
      return res.status(400).json({ message: 'Invalid or expired OTP' });
    }

    const tempUser = rows[0];
    const defaultAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(tempUser.username)}&background=random`;

    const [userResult] = await db.query(
      'INSERT INTO users (username, email, password, avatar, is_verified) VALUES (?, ?, ?, ?, 1)',
      [tempUser.username, tempUser.email, tempUser.password, defaultAvatar]
    );

    await db.query('DELETE FROM temp_users WHERE id=?', [tempUserId]);

    res.json({ message: 'Account verified', userId: userResult.insertId });
  } catch (err) {
    console.error('Verify OTP Error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ======================= RESEND OTP =======================
/**
 * @swagger
 * /send-otp:
 *   post:
 *     summary: Resend OTP to user
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               tempUserId:
 *                 type: integer
 *     responses:
 *       200:
 *         description: OTP resent
 */
router.post('/send-otp', async (req, res) => {
  try {
    const { tempUserId } = req.body;

    if (!tempUserId) {
      return res.status(400).json({ message: 'tempUserId required' });
    }

    const [rows] = await db.query('SELECT * FROM temp_users WHERE id=?', [tempUserId]);
    if (!rows.length) {
      return res.status(404).json({ message: 'User not found' });
    }

    const newOtp = Math.floor(100000 + Math.random() * 900000).toString();

    await db.query(
      'UPDATE temp_users SET otp_code=?, otp_expires_at=DATE_ADD(NOW(), INTERVAL 5 MINUTE) WHERE id=?',
      [newOtp, tempUserId]
    );

    await transporter.sendMail({
      from: 'Population App',
      to: rows[0].email,
      subject: 'Resend OTP Code',
      text: `Your new OTP is ${newOtp}`
    });

    res.json({ message: 'OTP resent successfully' });
  } catch (err) {
    console.error('Resend OTP Error:', err);
    res.status(500).json({ message: 'Failed to resend OTP' });
  }
});

// ======================= USER LOGIN =======================
/**
 * @swagger
 * /login:
 *   post:
 *     summary: Login user and return JWT
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/Login'
 *     responses:
 *       200:
 *         description: Login successful
 *       400:
 *         description: Invalid credentials
 */
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password required' });
    }

    const [users] = await db.query('SELECT * FROM users WHERE email=?', [email]);
    if (!users.length) {
      return res.status(400).json({ message: 'User not found' });
    }

    const user = users[0];
    const match = await bcrypt.compare(password, user.password);
    if (!match) {
      return res.status(400).json({ message: 'Wrong password' });
    }

    const isAdmin = user.email === 'admin@gmail.com';

    const token = jwt.sign(
      { id: user.id, email: user.email, isAdmin },
      JWT_SECRET,
      { expiresIn: '1h' }
    );

    res.json({
      message: 'Login successful',
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        avatar: user.avatar,
        isAdmin
      }
    });
  } catch (err) {
    console.error('Login Error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ======================= ADMIN LOGIN =======================
/**
 * @swagger
 * /admin-login:
 *   post:
 *     summary: Admin login
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/Login'
 *     responses:
 *       200:
 *         description: Admin login success
 *       401:
 *         description: Invalid credentials
 */
router.post('/admin-login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password required' });
    }

    if (email !== 'admin@gmail.com') {
      return res.status(401).json({ message: 'Invalid email' });
    }

    const match = await bcrypt.compare(password, '$2b$10$MqRa2b.lJvVGlDQVx8/NGOli.KlzVyRw5gL01H7EPer/gADxu7B2O');
    if (!match) {
      return res.status(401).json({ message: 'Wrong password' });
    }

    const token = jwt.sign(
      { id: 1, email, isAdmin: true },
      JWT_SECRET,
      { expiresIn: '1h' }
    );

    res.json({ message: 'Admin login success', token, isAdmin: true });
  } catch (err) {
    console.error('Admin Login Error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ======================= FORGOT PASSWORD =======================
/**
 * @swagger
 * /forgot-password:
 *   post:
 *     summary: Send password reset OTP to email
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               email:
 *                 type: string
 *     responses:
 *       200:
 *         description: OTP sent to email
 *       404:
 *         description: Email not found
 */
router.post('/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({ message: 'Email is required' });
    }

    const [users] = await db.query('SELECT id FROM users WHERE email=?', [email]);
    if (!users.length) {
      return res.status(404).json({ message: 'No account found with this email' });
    }

    const userId = users[0].id;
    const otp = Math.floor(100000 + Math.random() * 900000).toString();

    // Remove any previous OTP for this user
    await db.query('DELETE FROM otps WHERE user_id=?', [userId]);

    await db.query(
      'INSERT INTO otps (user_id, otp_code, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 10 MINUTE))',
      [userId, otp]
    );

    await transporter.sendMail({
      from: 'Population App',
      to: email,
      subject: 'Password Reset OTP',
      text: `Your password reset OTP is: ${otp}\n\nThis OTP is valid for 10 minutes.`
    });

    res.json({ message: 'OTP sent to your email' });
  } catch (err) {
    console.error('Forgot Password Error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ======================= VERIFY RESET OTP =======================
/**
 * @swagger
 * /verify-reset-otp:
 *   post:
 *     summary: Verify OTP for password reset
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               email:
 *                 type: string
 *               otp:
 *                 type: string
 *     responses:
 *       200:
 *         description: OTP verified, reset token returned
 *       400:
 *         description: Invalid or expired OTP
 */
router.post('/verify-reset-otp', async (req, res) => {
  try {
    const { email, otp } = req.body;

    if (!email || !otp) {
      return res.status(400).json({ message: 'Email and OTP are required' });
    }

    const [users] = await db.query('SELECT id FROM users WHERE email=?', [email]);
    if (!users.length) {
      return res.status(404).json({ message: 'No account found with this email' });
    }

    const userId = users[0].id;

    const [rows] = await db.query(
      'SELECT id FROM otps WHERE user_id=? AND otp_code=? AND expires_at > NOW()',
      [userId, otp]
    );

    if (!rows.length) {
      return res.status(400).json({ message: 'Invalid or expired OTP' });
    }

    // Issue a short-lived reset token (valid 15 min)
    const resetToken = jwt.sign(
      { id: userId, email, purpose: 'password_reset' },
      JWT_SECRET,
      { expiresIn: '15m' }
    );

    res.json({ message: 'OTP verified', resetToken });
  } catch (err) {
    console.error('Verify Reset OTP Error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ======================= RESET PASSWORD =======================
/**
 * @swagger
 * /reset-password:
 *   post:
 *     summary: Reset password using reset token
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               resetToken:
 *                 type: string
 *               newPassword:
 *                 type: string
 *     responses:
 *       200:
 *         description: Password updated successfully
 *       400:
 *         description: Invalid or expired token
 */
router.post('/reset-password', async (req, res) => {
  try {
    const { resetToken, newPassword } = req.body;

    if (!resetToken || !newPassword) {
      return res.status(400).json({ message: 'resetToken and newPassword are required' });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters' });
    }

    let payload;
    try {
      payload = jwt.verify(resetToken, JWT_SECRET);
    } catch {
      return res.status(400).json({ message: 'Invalid or expired reset token' });
    }

    if (payload.purpose !== 'password_reset') {
      return res.status(400).json({ message: 'Invalid reset token' });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    await db.query('UPDATE users SET password=? WHERE id=?', [hashedPassword, payload.id]);

    // Remove OTP so it cannot be reused
    await db.query('DELETE FROM otps WHERE user_id=?', [payload.id]);

    res.json({ message: 'Password updated successfully' });
  } catch (err) {
    console.error('Reset Password Error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
