let app;
let bootError = null;

try {
  app = require('../server');
} catch (err) {
  bootError = err;
}

module.exports = (req, res) => {
  if (bootError) {
    return res.status(500).json({
      bootError: bootError.message,
      stack: bootError.stack
    });
  }
  return app(req, res);
};