import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { notificationTestSequence, resumeReport } from '../../custom_agent_stuff/lib/rex-protocol.mjs';

test('resume and clear preserve authenticated OSC framing, escaping and seconds', () => {
  const prefix = 'pid=42:time=123';
  for (const [suffix, target] of [
    ['clear=1', undefined],
    ['argv=cGk=,LS1zZXNzaW9u,aWQ=:cwd=L3RtcC9zcGFjZSDOuw==', { argv: ['pi', '--session', 'id'], cwd: '/tmp/space λ' }],
  ]) {
    const body = `${prefix}:${suffix}`;
    const hash = createHash('sha256').update(`${body}:fixture-token`).digest('hex');
    assert.equal(resumeReport('fixture-token', 42, 123999, target), `\x1b]7577;${body}:mac=${hash}\x1b\\`);
  }
});

test('both notification envelopes retain app identity and encode title control characters', () => {
  for (const app of ['pi', 'opencode']) {
    assert.equal(notificationTestSequence(app, 'x:\x1b'), `\x1b]7501;id=${app}-notification-test:state=done:app=${app}:title=eDob\x1b\\`);
  }
  assert.throws(() => notificationTestSequence('pi:state=error', 'title'), TypeError);
});
