/*
 * Development-mode auth smoke test. Boots an isolated API process so it can
 * use the deliberate development-only devOtp fallback without exposing that
 * fallback in production deployments.
 */
const { spawn } = require('child_process');
const mongoose = require('mongoose');

const database = process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci';
const port = Number(process.env.AUTH_SMOKE_PORT || 5098);
const baseUrl = `http://localhost:${port}`;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function post(path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

async function waitForServer(child) {
  for (let i = 0; i < 40; i += 1) {
    if (child.exitCode !== null) throw new Error(`auth smoke server exited with ${child.exitCode}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch { /* not ready */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('auth smoke server did not become healthy');
}

function startServer() {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: __dirname + '/..',
    env: {
      ...process.env,
      JWT_SECRET: process.env.JWT_SECRET || 'ci-test-secret-with-at-least-32-characters',
      DATABASE: database,
      PORT: String(port),
      NODE_ENV: 'development',
      SENDGRID_API_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  return child;
}

async function restartServer(child) {
  child.kill();
  await new Promise((resolve) => child.once('exit', resolve));
  const restarted = startServer();
  await waitForServer(restarted);
  return restarted;
}

(async () => {
  let child = startServer();

  const email = `otp-smoke-${Date.now()}@example.com`;
  try {
    await waitForServer(child);

    let result = await post('/api/auth/send-otp', { email });
    assert(result.status === 200 && result.body?.devOtp, `send-otp failed: ${JSON.stringify(result.body)}`);
    const originalOtp = result.body.devOtp;

    for (let attempt = 0; attempt < 4; attempt += 1) {
      result = await post('/api/auth/verify-otp', { email, otp: '000000' });
      assert(result.status === 400, `wrong OTP attempt ${attempt + 1} returned ${result.status}`);
    }
    result = await post('/api/auth/verify-otp', { email, otp: '000000' });
    assert(result.status === 429, `fifth wrong OTP returned ${result.status}`);
    result = await post('/api/auth/verify-otp', { email, otp: originalOtp });
    assert(result.status === 400, `correct OTP after lockout returned ${result.status}`);

    result = await post('/api/auth/resend-otp', { email });
    assert(result.status === 200 && result.body?.devOtp, `resend-otp failed: ${JSON.stringify(result.body)}`);
    const persistedOtp = result.body.devOtp;

    // Verification state is durable: a process restart must not strand users
    // who received a valid code just before a deploy/restart.
    child = await restartServer(child);

    result = await post('/api/auth/verify-otp', { email, otp: persistedOtp });
    assert(result.status === 200, `correct OTP returned ${result.status}`);

    result = await post('/api/auth/signup', {
      name: 'OTP Smoke',
      email,
      password: 'password123',
      passwordConfirm: 'password123',
    });
    assert(result.status === 201, `signup after OTP returned ${result.status}: ${JSON.stringify(result.body)}`);

    result = await post('/api/auth/login', { email, password: 'password123' });
    assert(result.status === 200, `login after signup returned ${result.status}`);

    result = await post('/api/auth/forgotPassword', { email: `missing-${Date.now()}@example.com` });
    assert(result.status === 200, `unknown-account forgot-password returned ${result.status}`);

    console.log('Auth OTP smoke test passed');
  } finally {
    child.kill();
    try {
      await mongoose.connect(database);
      await mongoose.connection.collection('users').deleteOne({ email });
      await mongoose.connection.collection('pendingverifications').deleteOne({ email });
      await mongoose.disconnect();
    } catch { /* best-effort cleanup */ }
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
