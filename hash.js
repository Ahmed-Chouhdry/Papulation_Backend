const bcrypt = require('bcrypt');

bcrypt.hash('Admin123098', 10).then(hash => {
  console.log(hash);
});