const isNonEmptyString = (value, maxLength = 1000) => (
  typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength
);

const isObjectIdString = (value) => (
  typeof value === 'string' && /^[a-fA-F0-9]{24}$/.test(value)
);

// Practical email shape: the loose RFC-ish class [^\s@] accepts angle brackets
// and quotes, so `<script>alert(1)</script>@x.com` passes straight into
// subscriber lists, notification emails, and export rows. This is the strict
// printable subset real mail providers actually accept.
const isValidEmail = (value) => (
  typeof value === 'string' &&
  value.length <= 254 &&
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(value)
);

module.exports = { isNonEmptyString, isObjectIdString, isValidEmail };
