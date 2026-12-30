import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTokenSpent, OFFLINE_MESSAGE, otpErrorMessage, requestCode, resendCode, sendCode, verifyCode } from '../src/lib/otpFlow.ts';

const TOKEN = 'header.payload.signature-long-enough';
const sdk = (reply) => {
  const calls = [];
  const fn = async (body) => {
    calls.push(body);
    if (reply instanceof Error) throw reply;
    return reply;
  };
  return { calls, sendOTP: fn, retryOTP: fn, verifyOTP: fn };
};

test('send adds the country code and returns the request id', async () => {
  const client = sdk({ type: 'success', message: 'req-1' });
  assert.deepEqual(await sendCode(client, '9876543210'), { reqId: 'req-1' });
  assert.deepEqual(client.calls, [{ identifier: '919876543210' }]);
});

test('resend keeps the request id unless a new one comes back', async () => {
  assert.deepEqual(await resendCode(sdk({ type: 'success', message: 'sent' }), 'req-1'), { reqId: 'req-1' });
  assert.deepEqual(await resendCode(sdk({ type: 'success', reqId: 'req-2' }), 'req-1'), { reqId: 'req-2' });
});

test('a verified or refused request is not resent', async () => {
  const run = async (reply, pending) => {
    const calls = [];
    const fn = (name) => async () => {
      calls.push(name);
      return reply;
    };
    let forgotten = false;
    const client = { sendOTP: fn('send'), retryOTP: fn('resend'), verifyOTP: fn('verify') };
    await requestCode(client, '9876543210', pending, () => (forgotten = true)).catch(() => {});
    return { calls, forgotten };
  };
  const ok = { type: 'success', message: 'req-2' };
  assert.deepEqual(await run(ok, { reqId: null, verified: false }), { calls: ['send'], forgotten: false });
  assert.deepEqual(await run(ok, { reqId: 'req-1', verified: false }), { calls: ['resend'], forgotten: false });
  assert.deepEqual(await run(ok, { reqId: 'req-1', verified: true }), { calls: ['send'], forgotten: false });
  const pending = { reqId: 'req-1', verified: false };
  assert.equal((await run({ type: 'error', message: 'Request not found' }, pending)).forgotten, true);
  assert.equal((await run({ type: 'error', message: 'retry limit reached' }, pending)).forgotten, false);
});

test('verify returns the access token from either field', async () => {
  assert.equal(await verifyCode(sdk({ type: 'success', message: TOKEN }), 'r', '1234'), TOKEN);
  assert.equal(await verifyCode(sdk({ type: 'success', message: 'ok', 'access-token': TOKEN }), 'r', '1234'), TOKEN);
});

test('a success reply without a usable token or id is an error', async () => {
  await assert.rejects(verifyCode(sdk({ type: 'success', message: 'ok' }), 'r', '1234'), /could not check/);
  await assert.rejects(sendCode(sdk({ type: 'success' }), '9876543210'), /could not send/);
  await assert.rejects(sendCode(sdk(undefined), '9876543210'), /could not send/);
});

test('network failure', async () => {
  await assert.rejects(sendCode(sdk(new Error('Network request failed')), '9876543210'), { message: OFFLINE_MESSAGE });
});

test('wrong, expired, used and rate-limited codes get their own message', async () => {
  await assert.rejects(verifyCode(sdk({ type: 'error', message: 'OTP not match' }), 'r', '1'), /not right/);
  await assert.rejects(verifyCode(sdk({ type: 'error', message: 'invalid_otp' }), 'r', '1'), /not right/);
  assert.match(otpErrorMessage('verify', 'OTP expired'), /expired/);
  assert.match(otpErrorMessage('verify', 'Mobile no. already verified'), /already used/);
  assert.match(otpErrorMessage('resend', 'OTP retry count maxed out'), /Too many/);
  // A configuration error must not be reported as a wrong code.
  assert.match(otpErrorMessage('send', 'Invalid authkey'), /could not send/);
});

test('the access token is dropped only when the server refuses it', () => {
  assert.equal(isTokenSpent({ status: 400 }), true);
  assert.equal(isTokenSpent({ status: 400, details: { email: ['Invalid'] } }), false);
  for (const status of [409, 429, 503]) assert.equal(isTokenSpent({ status }), false);
  assert.equal(isTokenSpent(new Error('Network request failed')), false);
});
