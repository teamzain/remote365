import assert from 'node:assert/strict';
import { emailBlockedByRule, normalizeBlockedDomains } from './disposableEmail';

// Public list
assert.equal(emailBlockedByRule('a@mailinator.com', null), true);
assert.equal(emailBlockedByRule('a@10minutemail.com', null), true);
assert.equal(emailBlockedByRule('A@MAILINATOR.COM', null), true);
// Real providers and company domains pass
assert.equal(emailBlockedByRule('a@gmail.com', null), false);
assert.equal(emailBlockedByRule('a@outlook.com', null), false);
assert.equal(emailBlockedByRule('a@techvision365.com', null), false);
// Extra list, including subdomains
assert.equal(emailBlockedByRule('a@olipii.com', null), false);
assert.equal(emailBlockedByRule('a@olipii.com', { signupBlockedDomains: ['olipii.com'] }), true);
assert.equal(emailBlockedByRule('a@mx.olipii.com', { signupBlockedDomains: ['olipii.com'] }), true);
// Rule switched off
assert.equal(emailBlockedByRule('a@mailinator.com', { signupBlockDisposable: false }), false);
// No domain is not this rule's business
assert.equal(emailBlockedByRule('nodomain', null), false);
// Admin list cleanup
assert.deepEqual(normalizeBlockedDomains(' @Olipii.com\n*.temp.io, bad, olipii.com ;x.y'), ['olipii.com', 'temp.io', 'x.y']);
console.log('disposableEmail tests passed');
process.exit(0);
