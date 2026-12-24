const multer = require('multer');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 20, fieldSize: 20000 } }).single('photo');
/** Read a form that may carry one photo. A bad photo is reported beside the field, keeping what was typed. */
module.exports = (req, res, next) => upload(req, res, err => {
  if (err && !(err instanceof multer.MulterError)) return next(err);
  if (err) req.photoError = err.code === 'LIMIT_FILE_SIZE' ? 'That photo is over 8 MB. Choose a smaller one.' : 'Send one photo at a time.';
  next();
});
