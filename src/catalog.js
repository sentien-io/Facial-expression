// Every reaction the recognizer can emit: its emoji, a short label, and a group
// (for settings screens). Smiles carry a rank: one smile event can be upgraded
// up the ladder as it grows (🙂 -> 😀 -> 😄 -> 😂).
export const REACTIONS = {
  // face
  smile: { emoji: '🙂', label: 'Smile', group: 'face', rank: 1 },
  smile_eyes: { emoji: '😊', label: 'Warm smile', group: 'face', rank: 2 },
  grin: { emoji: '😀', label: 'Grin', group: 'face', rank: 2 },
  beaming: { emoji: '😁', label: 'Beaming', group: 'face', rank: 3 },
  laugh_open: { emoji: '😄', label: 'Laughing', group: 'face', rank: 4 },
  laugh: { emoji: '😂', label: 'Laughing hard', group: 'face', rank: 5 },
  surprise: { emoji: '😮', label: 'Surprise', group: 'face' },
  confused: { emoji: '😕', label: 'Confused', group: 'face' },
  sad: { emoji: '😞', label: 'Sad', group: 'face' },
  angry: { emoji: '😠', label: 'Angry', group: 'face' },
  wink: { emoji: '😉', label: 'Wink', group: 'face' },
  smirk: { emoji: '😏', label: 'Smirk', group: 'face' },
  yawn: { emoji: '🥱', label: 'Yawn', group: 'face' },
  // head
  nod: { emoji: '✅', label: 'Yes (nod)', group: 'head' },
  head_shake: { emoji: '❌', label: 'No (head shake)', group: 'head' },
  // a hand and the face
  thinking: { emoji: '🤔', label: 'Thinking', group: 'hand-face' },
  facepalm: { emoji: '🤦', label: 'Facepalm', group: 'hand-face' },
  salute: { emoji: '🫡', label: 'Salute', group: 'hand-face' },
  shush: { emoji: '🤫', label: 'Shush', group: 'hand-face' },
  shocked: { emoji: '🫢', label: 'Shocked', group: 'hand-face' },
  laugh_covered: { emoji: '🤭', label: 'Laugh behind a hand', group: 'hand-face' },
  blow_kiss: { emoji: '😘', label: 'Blow a kiss', group: 'hand-face' },
  // one hand
  thumbs_up: { emoji: '👍', label: 'Thumbs up', group: 'hand' },
  thumbs_down: { emoji: '👎', label: 'Thumbs down', group: 'hand' },
  victory: { emoji: '✌️', label: 'Victory', group: 'hand' },
  pointing_up: { emoji: '☝️', label: 'Pointing up', group: 'hand' },
  open_palm: { emoji: '✋', label: 'Open palm', group: 'hand' },
  vulcan: { emoji: '🖖', label: 'Vulcan salute', group: 'hand' },
  fist: { emoji: '✊', label: 'Fist', group: 'hand' },
  rock_on: { emoji: '🤘', label: 'Rock on', group: 'hand' },
  love_you: { emoji: '🤟', label: 'Love you', group: 'hand' },
  call_me: { emoji: '🤙', label: 'Call me', group: 'hand' },
  ok: { emoji: '👌', label: 'OK', group: 'hand' },
  finger_heart: { emoji: '🫰❤️', label: 'Finger heart', group: 'hand' },
  pinched: { emoji: '🤌', label: 'Pinched fingers', group: 'hand' },
  wave: { emoji: '👋', label: 'Hi (wave)', group: 'hand' },
  raise_hand: { emoji: '🙋', label: 'Raise hand', group: 'hand' },
  // two hands
  clap: { emoji: '👏', label: 'Clap', group: 'hands' },
  pray: { emoji: '🙏', label: 'Thank you', group: 'hands' },
  celebrate: { emoji: '🙌', label: 'Celebrate', group: 'hands' },
  heart_hands: { emoji: '🫶❤️', label: 'Heart hands', group: 'hands' },
  see_no_evil: { emoji: '🙈', label: "Can't look", group: 'hands' },
};

export const GROUPS = {
  face: 'Face',
  head: 'Head',
  'hand-face': 'Hand and face',
  hand: 'One hand',
  hands: 'Two hands',
};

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
