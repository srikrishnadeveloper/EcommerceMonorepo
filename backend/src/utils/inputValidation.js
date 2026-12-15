const isNonEmptyString = (value, maxLength = 1000) => (
  typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength
);

const isObjectIdString = (value) => (
  typeof value === 'string' && /^[a-fA-F0-9]{24}$/.test(value)
);

module.exports = { isNonEmptyString, isObjectIdString };
