/**
 * Escape user input before embedding it in a regular expression.
 */
module.exports = function escapeRegExp(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};
