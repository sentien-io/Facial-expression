// Reaction settings as a JSON file that can be saved, edited by hand and loaded again.
//
// {
//   "format": "facial-expression-capture/settings",
//   "version": 1,
//   "overall": 0.5,                 // overall sensitivity, 0 (strict) to 1 (sensitive)
//   "repeatAfterMs": 60000,         // how soon the same emoji may show again
//   "reactions": {
//     "smile": { "emoji": "🙂", "on": true, "sensitivity": 0.5 },
//     ...
//   }
// }
//
// "emoji" is only there to make the file readable; it's ignored when loading. A
// reaction left out of the file gets its defaults (on, 0.5); unknown names are skipped.
export const PROFILE_FORMAT = 'facial-expression-capture/settings';
export const PROFILE_VERSION = 1;

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// settings: { all, each: {name: 0..1}, off: [name], historyMs }
export function toProfile(settings, reactions) {
  const out = {};
  for (const [name, r] of Object.entries(reactions)) {
    out[name] = { emoji: r.emoji, on: !settings.off.includes(name), sensitivity: settings.each[name] ?? 0.5 };
  }
  return {
    format: PROFILE_FORMAT,
    version: PROFILE_VERSION,
    overall: settings.all,
    repeatAfterMs: settings.historyMs,
    reactions: out,
  };
}

// -> settings, or throws an Error whose message can be shown to the user
export function fromProfile(data, reactions, defaults) {
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      throw new Error("this file isn't valid JSON");
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error("this file doesn't hold reaction settings");
  if (data.format !== undefined && data.format !== PROFILE_FORMAT) throw new Error("this file doesn't hold reaction settings");
  if (data.format === undefined && data.reactions === undefined && data.overall === undefined) {
    throw new Error("this file doesn't hold reaction settings");
  }
  if (isNum(data.version) && data.version > PROFILE_VERSION) throw new Error('this file was saved by a newer version of the app');

  const settings = { all: defaults.all, each: {}, off: [], historyMs: defaults.historyMs };
  if (isNum(data.overall)) settings.all = clamp01(data.overall);
  if (isNum(data.repeatAfterMs)) settings.historyMs = Math.min(3600000, Math.max(0, Math.round(data.repeatAfterMs)));
  const list = data.reactions && typeof data.reactions === 'object' ? data.reactions : {};
  for (const [name, r] of Object.entries(list)) {
    if (!(name in reactions) || !r || typeof r !== 'object') continue;
    if (isNum(r.sensitivity) && clamp01(r.sensitivity) !== 0.5) settings.each[name] = clamp01(r.sensitivity);
    if (r.on === false) settings.off.push(name);
  }
  return settings;
}
