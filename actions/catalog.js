// Every action the temporal recognizer can emit.
import { defaultHandCatalog } from '../emoji/handCatalog.js';

const pretty = (s) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export const ACTIONS = {
  // smiles, from least to most intense (one event can be upgraded up this ladder)
  smile: { emoji: '🙂', label: 'Smile', channel: 'face', rank: 1 },
  smile_eyes: { emoji: '😊', label: 'Warm smile', channel: 'face', rank: 2 },
  grin: { emoji: '😀', label: 'Grin', channel: 'face', rank: 2 },
  beaming: { emoji: '😁', label: 'Beaming', channel: 'face', rank: 3 },
  laugh_open: { emoji: '😄', label: 'Laughing', channel: 'face', rank: 4 },
  laugh: { emoji: '😂', label: 'Laughing hard', channel: 'face', rank: 5 },
  laugh_covered: { emoji: '🤭', label: 'Laugh behind a hand', channel: 'face' },
  // other face
  surprise: { emoji: '😮', label: 'Surprise', channel: 'face' },
  confused: { emoji: '😕', label: 'Confused', channel: 'face' },
  sad: { emoji: '😞', label: 'Sad', channel: 'face' },
  angry: { emoji: '😠', label: 'Angry', channel: 'face' },
  wink: { emoji: '😉', label: 'Wink', channel: 'face' },
  smirk: { emoji: '😏', label: 'Smirk', channel: 'face' },
  yawn: { emoji: '🥱', label: 'Yawn', channel: 'face' },
  thinking: { emoji: '🤔', label: 'Thinking', channel: 'face' },
  blow_kiss: { emoji: '😘', label: 'Blow a kiss', channel: 'face' },
  shocked: { emoji: '🫢', label: 'Shocked', channel: 'face' },
  // head
  nod: { emoji: '✅', label: 'Yes (nod)', channel: 'head' },
  head_shake: { emoji: '❌', label: 'No (head shake)', channel: 'head' },
  // hands, moving or relative to the face
  wave: { emoji: '👋', label: 'Hi (wave)', channel: 'hand' },
  raise_hand: { emoji: '🙋', label: 'Raise hand', channel: 'hand' },
  salute: { emoji: '🫡', label: 'Salute', channel: 'hand' },
  facepalm: { emoji: '🤦', label: 'Facepalm', channel: 'hand' },
  shush: { emoji: '🤫', label: 'Shush', channel: 'hand' },
  // two hands
  clap: { emoji: '👏', label: 'Clap', channel: 'hands' },
  pray: { emoji: '🙏', label: 'Thank you', channel: 'hands' },
  celebrate: { emoji: '🙌', label: 'Celebrate', channel: 'hands' },
  heart_hands: { emoji: '🫶', label: 'Heart hands', channel: 'hands' },
  see_no_evil: { emoji: '🙈', label: "Can't look", channel: 'hands' },
  // hands, held poses
  ...Object.fromEntries(defaultHandCatalog.map((g) => [g.name, { emoji: g.emoji, label: pretty(g.name), channel: 'hand' }])),
};
ACTIONS.ok.label = 'OK';
ACTIONS.finger_heart.label = 'Finger heart';
// heart gestures come with an actual heart
ACTIONS.finger_heart.emoji = '🫰❤️';
ACTIONS.heart_hands.emoji = '🫶❤️';
ACTIONS.pinched.label = 'Pinched fingers';
ACTIONS.vulcan.label = 'Vulcan salute';

// How long a held hand pose must stay still before it counts (ms). Poses that
// people also make by accident while talking need longer.
export const HOLD_MS = {
  default: 300,
  fist: 600,
  open_palm: 800, // an open hand is often the start of a wave or a raised hand
  pointing_up: 450,
  shush: 400,
  pinched: 400,
};
export const TALKING_HOLD_FACTOR = { open_palm: 1.5, pointing_up: 1.3, fist: 1.5 };
