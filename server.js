
const express = require('express');
const cors = require('cors');
const swaggerUi = require('swagger-ui-express');
const path = require('path');

// Config
const swaggerDocs = require('./config/swagger');

// Routes
const authRoutes = require('./routes/auth.routes');
const houseRoutes = require('./routes/house.routes');
const memberRoutes = require('./routes/member.routes');
const statsRoutes = require('./routes/stats.routes');
const scanRoutes = require('./routes/scan.routes');
const notificationRoutes = require('./routes/notification.routes');
const adminRoutes = require('./routes/admin.routes');

const app = express();
const port = 3000;

// ======================= MIDDLEWARE =======================
app.use(cors({ origin: 'http://localhost:4200' }));
app.use(express.json());
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ======================= SWAGGER =======================
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerDocs));

// ======================= ROUTES =======================
app.get('/', (req, res) => res.send('Backend running'));

app.use('/', authRoutes);              // /signup, /login, /admin-login, /verify-otp, /send-otp
app.use('/houses', houseRoutes);       // /houses, /houses/:id, /houses/search/:term
app.use('/members', memberRoutes);     // /members, /members/house/:id, /members/with-house
app.use('/stats', statsRoutes);        // /stats
app.use('/scan-house', scanRoutes);    // /scan-house
app.use('/api', notificationRoutes);   // /api/notify-users, /api/my-notifications
app.use('/api/admin', adminRoutes);    // /api/admin/users, /api/admin/users/:id/houses, etc.
app.use('/api', adminRoutes);          // /api/users, /api/user/:id, /api/users/:id (delete)

// ======================= START SERVER =======================
app.listen(port, () => {
  console.log(`Server running at http://localhost:${port}`);
  console.log(`Swagger docs at http://localhost:${port}/api-docs`);
});

