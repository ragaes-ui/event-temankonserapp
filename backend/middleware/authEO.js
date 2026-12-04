const jwt = require('jsonwebtoken');

module.exports = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ message: 'Akses ditolak. Silakan login sebagai EO.' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.eo = decoded;
    next();
  } catch (error) {
    return res.status(403).json({ message: 'Sesi EO tidak valid atau kadaluarsa.' });
  }
};