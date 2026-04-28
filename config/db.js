const mysql = require('mysql2/promise');

const db = mysql.createPool({
  host: '34.61.168.67',
  user: 'ahmed_remote',
  password: 'CreateAnotherStrongPassword123!',
  database: 'population_db',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

module.exports = db;
