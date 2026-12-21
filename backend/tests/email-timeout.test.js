const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

test('SendGrid timeout is reported as indeterminate rather than a clean send failure', async (t) => {
  const timeoutError = new Error('simulated sendgrid timeout');
  timeoutError.isGatewayTimeout = true;
  const fakeMail = {
    setApiKey() {},
    send: async () => { throw timeoutError; }
  };
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === '@sendgrid/mail') return fakeMail;
    return originalLoad.call(this, request, parent, isMain);
  };

  const savedKey = process.env.SENDGRID_API_KEY;
  process.env.SENDGRID_API_KEY = 'test-sendgrid-key';
  try {
    delete require.cache[require.resolve('../src/utils/email.js')];
    const { sendEmail } = require('../src/utils/email.js');
    const result = await sendEmail({ email: 'customer@example.com', subject: 'probe', message: 'probe' });
    assert.equal(result.success, false);
    assert.equal(result.indeterminate, true);
    assert.match(result.error, /may still have been accepted/);
  } finally {
    Module._load = originalLoad;
    delete require.cache[require.resolve('../src/utils/email.js')];
    if (savedKey !== undefined) process.env.SENDGRID_API_KEY = savedKey;
    else delete process.env.SENDGRID_API_KEY;
  }
});
