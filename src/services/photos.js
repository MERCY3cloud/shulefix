/* The only module that knows where photos live. To move them to cloud storage, change this file. */
const sharp = require('sharp'), { one } = require('../db'), { Problem } = require('../errors');

/** Shrink, turn upright and re-save. Re-saving also removes hidden data such as where it was taken. */
async function prepare(file) {
  if (!file) return null;
  try {
    const image = sharp(file.buffer, { limitInputPixels: 50e6, failOn: 'error' });
    const { format } = await image.metadata();
    if (!['jpeg', 'png', 'webp', 'heif'].includes(format)) throw new Error('type');
    const { data, info } = await image.rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#fff' }).jpeg({ quality: 72, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  } catch { throw new Problem('We couldn’t read that photo. Use a JPG, PNG or WebP picture.', 400, 'photo'); }
}
const save = (q, user, reportId, kind, p) => q('INSERT INTO photos (school_id, report_id, kind, data, width, height, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6, $7)', [user.school_id, reportId, kind, p.data, p.width, p.height, user.id]);
const find = (user, id) => one('SELECT p.data, r.number FROM photos p JOIN reports r ON r.id = p.report_id WHERE p.id = $1 AND p.school_id = $2', [id, user.school_id]);
module.exports = { prepare, save, find };
