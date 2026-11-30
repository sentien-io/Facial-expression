// Emoji shown as images (app/emoji/, Google's Noto Emoji, Apache-2.0) rather than
// with the system's emoji font, which older systems lack the newer emoji in.

// Noto's file name for one emoji: its code points in hex, without the
// variation selector FE0F (✌️ -> emoji_u270c.svg, 🫰 -> emoji_u1faf0.svg)
export function emojiFile(emoji) {
  const cps = [...emoji].map((c) => c.codePointAt(0)).filter((cp) => cp !== 0xfe0f);
  return `emoji_u${cps.map((cp) => cp.toString(16)).join('_')}.svg`;
}

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('en', { granularity: 'grapheme' }) : null;
const graphemes = (s) => (segmenter ? [...segmenter.segment(s)].map((x) => x.segment) : [s]);

// HTML for an emoji (or a pair such as 🫰❤️) as images; `label` is read out by
// screen readers. new URL keeps the path right wherever the page is served from.
export function emojiHTML(emoji, label = emoji) {
  const imgs = graphemes(emoji)
    .map((g) => `<img class="emoji" src="${new URL(`emoji/${emojiFile(g)}`, import.meta.url).href}" alt="" draggable="false" />`)
    .join('');
  return `<span class="emoji-set" role="img" aria-label="${label.replace(/"/g, '&quot;')}">${imgs}</span>`;
}
