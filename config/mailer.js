const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: 'anasjutt769@gmail.com',
    pass: 'fuih ysik qapf arqi'
  }
});

module.exports = transporter;
