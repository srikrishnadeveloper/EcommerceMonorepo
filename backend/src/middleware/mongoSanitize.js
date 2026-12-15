// Defense-in-depth Mongo operator sanitizer.
// Route handlers still validate scalar shapes explicitly; this middleware strips
// object keys that could become MongoDB operators or dotted-path writes if a
// future endpoint forgets that validation.
const sanitizeValue = (value) => {
  if (Buffer.isBuffer(value)) return value;

  if (Array.isArray(value)) {
    value.forEach(sanitizeValue);
    return value;
  }

  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      if (key.startsWith('$') || key.includes('.') || ['__proto__', 'constructor', 'prototype'].includes(key)) {
        delete value[key];
      } else {
        sanitizeValue(value[key]);
      }
    }
  }

  return value;
};

module.exports = (req, res, next) => {
  sanitizeValue(req.body);
  sanitizeValue(req.query);
  sanitizeValue(req.params);
  next();
};

module.exports.sanitizeValue = sanitizeValue;
