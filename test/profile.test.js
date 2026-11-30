// The settings file: save, load back, hand edits and bad files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { REACTIONS } from 'facial-expression-capture';
import { toProfile, fromProfile, PROFILE_FORMAT } from 'facial-expression-capture/profile';

const DEFAULTS = { all: 0.5, historyMs: 60000 };

test('settings saved to a file load back the same', () => {
  const settings = { all: 0.3, each: { thumbs_up: 0.9, smile: 0.2 }, off: ['fist', 'yawn'], historyMs: 120000 };
  const json = JSON.stringify(toProfile(settings, REACTIONS));
  const back = fromProfile(json, REACTIONS, DEFAULTS);
  assert.deepEqual({ ...back, off: back.off.sort() }, { ...settings, off: settings.off.sort() });
});

test('the file lists every reaction, readable', () => {
  const p = toProfile({ all: 0.5, each: {}, off: ['fist'], historyMs: 60000 }, REACTIONS);
  assert.equal(p.format, PROFILE_FORMAT);
  assert.equal(Object.keys(p.reactions).length, Object.keys(REACTIONS).length);
  assert.deepEqual(p.reactions.fist, { emoji: REACTIONS.fist.emoji, on: false, sensitivity: 0.5 });
});

test('a hand-edited file: missing reactions get defaults, unknown ones and bad values are ignored', () => {
  const back = fromProfile(
    { overall: 7, repeatAfterMs: -3, reactions: { thumbs_up: { sensitivity: 0.8 }, smile: { on: false, sensitivity: 'high' }, unicorn: { on: false } } },
    REACTIONS,
    DEFAULTS,
  );
  assert.deepEqual(back, { all: 1, each: { thumbs_up: 0.8 }, off: ['smile'], historyMs: 0 });
});

test('files that are not reaction settings are refused with a reason', () => {
  assert.throws(() => fromProfile('not json', REACTIONS, DEFAULTS), /valid JSON/);
  assert.throws(() => fromProfile('[1, 2]', REACTIONS, DEFAULTS), /reaction settings/);
  assert.throws(() => fromProfile({ format: 'other' }, REACTIONS, DEFAULTS), /reaction settings/);
  assert.throws(() => fromProfile({ name: 'x' }, REACTIONS, DEFAULTS), /reaction settings/);
  assert.throws(() => fromProfile({ format: PROFILE_FORMAT, version: 99 }, REACTIONS, DEFAULTS), /newer version/);
});
