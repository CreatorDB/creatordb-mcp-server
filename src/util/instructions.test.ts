import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SERVER_INSTRUCTIONS, MAX_INSTRUCTIONS_LENGTH } from '../instructions.js';

test('server instructions fit the 4,096-character limit clients apply', () => {
  assert.ok(
    SERVER_INSTRUCTIONS.length <= MAX_INSTRUCTIONS_LENGTH,
    `instructions are ${SERVER_INSTRUCTIONS.length} characters; the model sees only the first ${MAX_INSTRUCTIONS_LENGTH}`,
  );
});

test('the user-facing lines are present', () => {
  for (const s of ['plan in one line', 'preview', 'vet_creators', 'creatorBio']) assert.ok(SERVER_INSTRUCTIONS.includes(s), s);
});
