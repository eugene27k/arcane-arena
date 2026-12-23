// The name over the door. Five letters spell the whole of it, so they are cut
// here by hand: chisel strokes that swell towards their ends, the way a mason
// letters a tomb, and no font for the page to go and fetch.

const f = (v) => +v.toFixed(2);

// One stroke of the chisel from a to b: w wide at the waist, opening out to p
// and q (half-widths) where it stops. A stop of 0 is a point.
function stroke([ax, ay], [bx, by], w, p, q, bite = 15) {
  const L = Math.hypot(bx - ax, by - ay), dx = (bx - ax) / L, dy = (by - ay) / L, nx = -dy, ny = dx;
  const P = (t, n) => `${f(ax + dx * t + nx * n)} ${f(ay + dy * t + ny * n)}`;
  const side = (s, a, b, from, to) => `C${P(from + s * bite, a * 0.25 + w * 0.75 * Math.sign(a || b))} ${P(to - s * bite, b * 0.25 + w * 0.75 * Math.sign(a || b))} ${P(to, b)}`;
  return `M${P(0, -p)}${side(1, -p, -q, 0, L)}L${P(L, q)}${side(-1, q, p, L, 0)}Z`;
}

const star = (x, y, r, k = 0.26) => `M${Array.from({ length: 8 }, (_, i) => { const a = (i / 8) * Math.PI * 2, q = i % 2 ? r * k : r; return `${f(x + Math.sin(a) * q)} ${f(y - Math.cos(a) * q)}`; }).join('L')}Z`;

// Each on a cap height of 100, with the width it takes up.
const CUT = {
  A: [74, stroke([35.4, -12], [6, 100], 2.3, 0.5, 9) + stroke([35.2, -12], [64, 100], 6.4, 0.9, 12)
    + `M17.5 64L35 73L53 64L54 67.5L35 78L16.5 67.5Z` + star(35, 75.5, 9)],
  R: [73, stroke([13, 0], [13, 100], 6.2, 12, 12)
    + 'M8 0H31C52 0 59 12 59 26C59 41 48 53 29 53H17V48H27C39 48 45.5 39 45.5 26C45.5 13 39 5 27 5H8Z' + stroke([28, 52.5], [71, 106], 6.2, 4, 7, 22)],
  C: [77, 'M70 7L71 31C65 14 56 4.5 44 4.5C26 4.5 15 23 15 49C15 77 28 95.5 47 95.5C59 95.5 68 88 74 74C70 93 58 102.5 41 102.5C16 102.5 0 80 0 50C0 20 17 -2.5 42 -2.5C53 -2.5 61 1 66 7.5Z'],
  N: [82, stroke([10, 0], [10, 100], 2.6, 9, 8) + stroke([2, -11], [70, 108], 6.8, 0.7, 0.4, 18) + stroke([69, 0], [69.6, 108], 2.6, 9, 0.6)],
  E: [62, stroke([13, 0], [13, 100], 6.2, 12, 12) + 'M8 0H53L54 22C50 10 44 5 33 5H8Z' + 'M16 47.6H36C39 47.6 40 45 41 40V60C40 55 39 52.4 36 52.4H16Z'
    + 'M8 100V95H35C47 95 54 89 60 76L56 100Z'],
};

function word(text, y, scale) {
  let x = 0;
  const parts = [];
  for (const c of text) {
    const [w, d] = CUT[c];
    parts.push(`<path transform="translate(${f(x)} 0)" d="${d}"/>`);
    x += w + 21;
  }
  const width = x - 21;
  return { width: width * scale, svg: (x0) => `<g transform="translate(${f(x0)} ${y}) scale(${scale})">${parts.join('')}</g>` };
}

// Seven points, every third one joined: the sign on the mage's back.
const seven = (x, y, r) => `M${Array.from({ length: 7 }, (_, i) => { const a = ((i * 3) / 7) * Math.PI * 2; return `${f(x + Math.sin(a) * r)} ${f(y - Math.cos(a) * r)}`; }).join('L')}Z`;

/** The title, as an SVG that fills whatever width it is given. */
export function logo() {
  const top = word('ARCANE', 34, 1.0), low = word('ARENA', 168, 1.0);
  const W = Math.max(top.width, low.width), pad = 14, right = W + pad * 2;
  const rule = 224, x0 = pad + low.width + 24;             // what the shorter word leaves, a line finishes
  const letters = top.svg(pad) + low.svg(pad);
  return `<svg class="logo" viewBox="0 0 ${f(right)} 292" role="img" aria-label="Arcane Arena">
    <defs>
      <linearGradient id="lg-gold" gradientUnits="userSpaceOnUse" x1="0" y1="-8" x2="0" y2="106"><stop offset="0" stop-color="#fff6d6"/><stop offset=".34" stop-color="#f0cd86"/><stop offset=".62" stop-color="#c08a3e"/><stop offset="1" stop-color="#7c4c1c"/></linearGradient>
      <linearGradient id="lg-rule" gradientUnits="userSpaceOnUse" x1="${f(x0)}" x2="${f(right - pad)}" y1="0" y2="0"><stop offset="0" stop-color="#e3b864"/><stop offset="1" stop-color="#e3b864" stop-opacity="0"/></linearGradient>
    </defs>
    <g fill="#05030a" fill-opacity=".85" transform="translate(2.4 3.4)">${letters}</g>
    <g fill="url(#lg-gold)" stroke="#fff2cc" stroke-opacity=".5" stroke-width=".8" paint-order="stroke">${letters}</g>
    <g fill="none" stroke="url(#lg-rule)" stroke-width="1.4"><path d="M${f(x0 + 34)} ${rule + 2.5}H${f(right - pad)}"/></g>
    <g fill="none" stroke="#b592ff" stroke-width="1.5" stroke-linejoin="round"><circle cx="${f(x0 + 14)}" cy="${rule + 2.5}" r="16"/><path d="${seven(x0 + 14, rule + 2.5, 14.4)}"/></g>
  </svg>`;
}

let cut = 0;
/** A line with a stone set in it: under headings, between things. */
export function flourish(w = 320) {
  // every one carries its own gradient: one borrowed from a hidden screen paints nothing
  const m = w / 2, id = `lf-${cut++}`;
  return `<svg class="flourish" viewBox="0 0 ${w} 16" width="${w}" height="16" aria-hidden="true"><defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" x2="${w}" y1="0" y2="0"><stop offset="0" stop-color="#e3b864" stop-opacity="0"/><stop offset=".5" stop-color="#f3d89a"/><stop offset="1" stop-color="#e3b864" stop-opacity="0"/></linearGradient></defs>
    <path d="M0 8H${m - 14}M${m + 14} 8H${w}" stroke="url(#${id})" stroke-width="1.2" fill="none"/><path d="M${m} 1L${m + 7} 8L${m} 15L${m - 7} 8Z" fill="none" stroke="#e3b864" stroke-width="1.2"/><path d="M${m} 4.6L${m + 3.4} 8L${m} 11.4L${m - 3.4} 8Z" fill="#b592ff"/></svg>`;
}
