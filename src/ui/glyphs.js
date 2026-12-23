// The signs the book is written in. The configs name an icon the short way, by
// an emoji - and an emoji belongs to whichever operating system is drawing it,
// not to a cathedral. So every one the game uses has an engraving of its own
// here, drawn in code like everything else, and this is the only place that
// knows the two are related. One that has no engraving is shown as it came.

const T = Math.PI * 2;
const f = (v) => +v.toFixed(2);
const at = (r, a, x = 32, y = 32) => `${f(x + Math.sin(a) * r)} ${f(y - Math.cos(a) * r)}`;   // clock bearings: 0 is up
const list = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));

// ------------------------------------------------------------------ strokes
const fill = (d, more = '') => `<path d="${d}" ${more}/>`;
const pale = (d, k = 0.55) => `<path d="${d}" fill="#fff" fill-opacity="${k}"/>`;               // where the light catches
const dark = (d, k = 0.62) => `<path d="${d}" fill="#0a0612" fill-opacity="${k}"/>`;
const line = (d, w = 3, more = '') => `<path d="${d}" fill="none" stroke="url(#gl-HUE)" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${more}/>`;
const cut = (d, w = 2) => `<path d="${d}" fill="none" stroke="#0a0612" stroke-opacity=".72" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const put = (inner, x, y, k, turn = 0) => `<g transform="translate(${x} ${y}) rotate(${turn} ${32 * k} ${32 * k}) scale(${k})">${inner}</g>`;

const disc = (r, x = 32, y = 32) => `M${f(x - r)} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const star = (n, out, inn, turn = 0, x = 32, y = 32) => `M${list(n * 2, (i) => at(i % 2 ? inn : typeof out === 'function' ? out(i / 2) : out, turn + (i / (n * 2)) * T, x, y)).join('L')}Z`;
const rays = (n, r0, r1, half, turn = 0) => list(n, (i) => { const a = turn + (i / n) * T; return `M${at(r0, a - half)}L${at(r1, a)}L${at(r0, a + half)}Z`; }).join('');
const arc = (r, a0, a1, x = 32, y = 32) => `M${at(r, a0, x, y)}A${r} ${r} 0 ${Math.abs(a1 - a0) > Math.PI ? 1 : 0} ${a1 > a0 ? 1 : 0} ${at(r, a1, x, y)}`;
// a ribbon that swells and thins along a curve: p(t) for its middle, w(t) for half its width
const ribbon = (n, p, w) => {
  const L = [], R = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, [x, y] = p(t), [u, v] = p(Math.min(1, t + 0.01)), [a, b] = p(Math.max(0, t - 0.01));
    const l = Math.hypot(u - a, v - b) || 1, k = w(t);
    L.push(`${f(x - (v - b) / l * k)} ${f(y + (u - a) / l * k)}`); R.push(`${f(x + (v - b) / l * k)} ${f(y - (u - a) / l * k)}`);
  }
  return `M${L.join('L')}L${R.reverse().join('L')}Z`;
};

// ------------------------------------------------------------------- shapes
const FLAME = 'M33 3C36 15 51 22 51 41C51 53 43 61 32 61C21 61 13 53 13 41C13 32 18 27 21 18C24 25 26 27 28 27C27 19 28 10 33 3Z';
const FLAME_IN = 'M32 57C25 57 21 52 21 46C21 38 28 36 31 27C34 36 43 38 43 47C43 53 39 57 32 57Z';
const flame = fill(FLAME) + pale(FLAME_IN, 0.62);
const BOLT = 'M39 2L13 36H28L22 62L51 25H35Z';
const bolt = fill(BOLT) + pale('M39 2L13 36H28L35 25Z', 0.42);
const DROP = 'M32 5C40 18 50 28 50 41A18 18 0 0 1 14 41C14 28 24 18 32 5Z';
const flake = (r = 27, w = 3.4) => list(6, (i) => {
  const a = (i / 6) * T, b = [0.52, 0.76].map((k, j) => { const [x, y] = at(r * k, a).split(' ').map(Number), l = r * (0.30 - j * 0.09); return `M${at(l, a - 0.86, x, y)}L${x} ${y}L${at(l, a + 0.86, x, y)}`; }).join('');
  return line(`M32 32L${at(r, a)}${b}`, w);
}).join('') + fill(star(6, 6.5, 3.6, T / 12));
const shard = (x, y, h, w, lean) => {
  const c = Math.cos(lean), n = Math.sin(lean);
  const face = (...p) => `M${p.map(([u, v]) => `${f(x + u * w * c + v * h * n)} ${f(y + u * w * n - v * h * c)}`).join('L')}Z`;
  return fill(face([0, 1], [1, 0.62], [0.72, 0], [-0.72, 0], [-1, 0.62]))
    + pale(face([0, 1], [-1, 0.62], [-0.72, 0], [-0.2, 0], [-0.25, 0.6]), 0.5) + dark(face([0, 1], [1, 0.62], [0.72, 0], [0.3, 0], [0.35, 0.6]), 0.28);
};
const ROCK = 'M20 12L38 8L54 20L57 38L46 54L26 57L10 46L7 27Z';
const HEART = 'M32 58C16 45 6 35 6 22C6 13 13 7 20 7C26 7 30 10 32 15C34 10 38 7 44 7C51 7 58 13 58 22C58 35 48 45 32 58Z';
const MASK = 'M14 4C10 15 13 24 20 27C15 32 14 39 17 46C21 54 27 60 32 62C37 60 43 54 47 46C50 39 49 32 44 27C51 24 54 15 50 4C48 13 44 18 38 20C34 18 30 18 26 20C20 18 16 13 14 4Z';
const MASK_CUT = 'M20 35L29 39L28 42.5C24 43 21 40 20 35ZM44 35L35 39L36 42.5C40 43 43 40 44 35ZM24 50L28 48L30 51L32 48.5L34 51L36 48L40 50L36 54L32 56L28 54Z';
const GEM = 'M18 9H46L60 25L32 59L4 25Z';
const comet = fill('M10 36C20 23 40 17 61 3C50 22 45 43 31 54C23 60 11 57 7 48C5 44 7 40 10 36Z') + pale('M25 33C34 25 45 19 56 9C47 21 42 33 33 43Z', 0.35)
  + dark(disc(12.5, 21, 43), 0.9) + line(disc(12.5, 21, 43), 2.2) + line('M13 40L20 43L18 50M20 43L28 38', 1.8);
const glass = fill('M13 4H51V11H13ZM13 53H51V60H13Z') + line('M18 11C18 24 29 27 29 32C29 37 18 40 18 53M46 11C46 24 35 27 35 32C35 37 46 40 46 53', 3);
const serpent = (x0, y0, x1, y1, sway, turn) => {
  const c = Math.cos(turn), n = Math.sin(turn), P = (u, v) => `${f(x1 + u * c - v * n)} ${f(y1 + u * n + v * c)}`;
  return fill(ribbon(36, (t) => [x0 + (x1 - x0) * t + Math.sin(t * 7.2) * sway * (1 - t * 0.6), y0 + (y1 - y0) * t], (t) => 1.2 + 3 * Math.min(1, t * 2.4)))
    + fill(`M${P(0, -11)}L${P(4.6, -6)}L${P(7, 1)}L${P(4, 6)}H${f(+P(-4, 6).split(' ')[0])}L${P(-4, 6)}L${P(-7, 1)}L${P(-4.6, -6)}Z`)
    + `<path d="M${P(-5, -1.5)}L${P(-1.6, 0)}L${P(-4, 2.6)}ZM${P(5, -1.5)}L${P(1.6, 0)}L${P(4, 2.6)}Z" fill="#0a0612"/>`;
};
const COMET = 'M10 36C20 23 40 17 61 3C50 22 45 43 31 54C23 60 11 57 7 48C5 44 7 40 10 36Z';
// a black thing with a cold edge: what the claws throw, and what throws it
const black = (d, w) => `<path d="${d}" fill="#0b0918"/>` + line(d, w);
const wraith = black(COMET, 3) + pale('M30 28C38 22 47 17 54 11C47 21 43 30 36 38Z', 0.18) + '<path d="M11 39L21 43L13 47ZM24 46L33 42L29 51Z" fill="#e4eaff"/>';
const helix = (() => {
  const s = (o) => ribbon(44, (t) => [32 + Math.sin(t * 8.4 + o) * 13, 3 + t * 58], (t) => 2.1 + 1.5 * Math.cos(t * 8.4 + o));
  return list(8, (i) => { const t = (i + 0.6) / 8.2, x = Math.sin(t * 8.4) * 11.5, y = f(3 + t * 58); return line(`M${f(32 - x)} ${y}H${f(32 + x)}`, 1.5, 'stroke-opacity=".6"'); }).join('') + fill(s(0)) + fill(s(Math.PI));
})();
const sun = fill(rays(12, 19, 30, 0.10)) + fill(disc(14)) + pale(disc(6.5, 28, 27), 0.6) + line('M8 44C18 52 50 34 57 18', 2.2);

// emoji → [what it is inlaid with, the engraving]
const BOOK = {
  // ---- the spells themselves
  '🔥': ['fire', flame],
  '⚡': ['storm', bolt],
  '❄': ['frost', flake()],
  '☄': ['fire', comet],
  '🔵': ['storm', sun],
  '🧬': ['venom', put(helix, 0, 0, 1, 32)],
  '👹': ['soul', black(MASK, 2.6) + pale('M20 27C15 32 14 39 17 46C19 50 22 54 25 57C20 48 19 38 24 30Z', 0.14) + `<path d="${MASK_CUT}" fill="#ff6a3a"/>`],
  '🪄': ['arcane', line('M10 60L38 21', 4) + line('M37 22C30 13 36 5 44 4M37 22C48 27 57 21 58 12', 3) + fill('M48 6L55 14L46 24L40 15Z') + pale('M48 6L55 14L46 16Z', 0.7)],
  '🗡': ['steel', fill('M60 3C54 21 38 38 22 47L19 43C34 33 50 18 60 3Z') + pale('M60 3C50 18 34 33 19 43L20.6 45C36 35 52 20 60 3Z', 0.6) + line('M12 41L25 53', 3.4) + line('M18 48L6 60', 4.6) + cut('M14.5 48.5L17.5 51.5M10.5 52.5L13.5 55.5', 1.6)],
  // ---- fire
  '💥': ['fire', fill(star(11, (i) => 30 - (i % 3) * 5, 14, 0.1)) + pale(star(9, 14, 7.5, 0.3), 0.7)],
  '🔮': ['arcane', fill('M17 53L22 46H42L47 53L51 60H13Z') + fill(disc(21, 32, 27)) + pale('M18 26A14 14 0 0 1 31 12A18 18 0 0 0 18 26Z', 0.75) + cut(arc(12, 1.0, 5.2, 33, 28), 2.2)],
  '🎇': ['fire', put(flame, -1, 13, 0.72, -10) + put(flame, 21, 2, 0.72, 10)],
  '♨': ['fire', put(flame, 0, 22, 0.5, -8) + put(flame, 32, 22, 0.5, 8) + put(flame, 11, 1, 0.66) + line('M8 60H56', 3)],
  '🧨': ['fire', fill(star(12, (i) => 31 - (i % 2) * 5, 20)) + `<g transform="translate(14.5 13.5) scale(.55)">${dark(MASK, 0.92)}<path d="${MASK_CUT}" fill="#ffb84a"/></g>`],
  // ---- lightning
  '🌀': ['storm', fill(ribbon(70, (t) => { const a = t * T * 2.35, r = 3 + t * 25; return [32 + Math.sin(a) * r, 32 - Math.cos(a) * r]; }, (t) => 0.8 + 3.4 * Math.sin(Math.min(1, t * 1.05) * Math.PI) ** 0.7))],
  '🔗': ['storm', (() => {
    const link = (x) => `M${x} 21H${x + 10}A11 11 0 0 1 ${x + 10} 43H${x}A11 11 0 0 1 ${x} 21Z`, gap = (d) => `<path d="${d}" fill="none" stroke="#0a0612" stroke-width="11"/>`, back = 'M35.7 34.5A11 11 0 0 1 25 43';
    return `<g transform="rotate(-42 32 32)">${line(link(15), 6)}${gap(link(39))}${line(link(39), 6)}${gap(back)}${line(back, 6)}</g>`;
  })()],
  '💧': ['storm', fill(DROP) + pale('M22 40C22 34 26 29 29 24C27 33 25 38 27 46C24 46 22 43 22 40Z', 0.7)],
  '🌩': ['storm', line(arc(27, 0.5, T - 0.5), 3.4) + fill(rays(1, 24, 34, 0.12, 0)) + put(bolt, 13, 12, 0.6)],
  // ---- frost
  '🧊': ['frost', shard(20, 58, 36, 8, -0.36) + shard(45, 58, 31, 7.5, 0.4) + shard(32, 60, 57, 11, 0.02)],
  '🌨': ['frost', put(flake(27, 4.4), 12.8, 12.8, 0.6) + list(12, (i) => line(arc(29, (i / 12) * T + 0.06, ((i + 1) / 12) * T - 0.12), i % 2 ? 2 : 3.6)).join('')],
  '🥶': ['frost', fill('M4 6H60V15C57 15 56 20 55 27C53 20 52 17 49 17C46 17 45 30 43 43C40 30 40 18 36 18C33 18 33 40 30 61C27 40 27 18 23 18C20 18 19 26 17 36C15 26 14 17 11 17C8 17 8 21 7 24C5 20 4 15 4 15Z') + pale('M4 6H60V9H4Z', 0.6)],
  '🔷': ['frost', fill('M30 3L30 29L8 31Z') + fill('M35 5L57 30L37 28Z') + fill('M6 36L29 35L26 56Z') + fill('M34 34L58 37L33 61L30 47Z') + pale('M30 3L30 29L22 25Z', 0.6) + pale('M34 34L58 37L42 41Z', 0.5)],
  // ---- meteors
  '🌋': ['fire', `<path d="${ROCK}" fill="#3b2019"/>` + pale('M20 12L38 8L54 20L42 25L27 27Z', 0.1) + dark('M46 40L57 38L46 54L26 57L34 46Z', 0.35) + line(ROCK, 2.4) + line('M20 12L27 27L16 38L10 46M27 27L42 25L54 20M42 25L46 40L57 38M46 40L34 46L26 57M34 46L27 27', 2.4)],
  '🌌': ['arcane', line(arc(28, -1.9, 1.9), 2.6) + line(arc(22, -1.5, 1.5), 1.4) + fill(star(4, 13, 3.2, 0, 32, 31)) + fill(star(4, 7, 1.9, 0, 16, 42)) + fill(star(4, 7, 1.9, 0, 48, 42)) + fill(star(4, 5, 1.4, 0, 32, 54))],
  '🌠': ['fire', put(comet, 24, -2, 0.62) + put(comet, -3, 11, 0.62) + put(comet, 17, 27, 0.62)],
  '🌑': ['void', fill(rays(16, 21, 31, 0.10)) + dark(disc(20), 1) + line(disc(19), 2.4) + pale('M32 13A19 19 0 0 1 51 32A24 24 0 0 0 32 13Z', 0.5)],
  // ---- the blue sun
  '💠': ['storm', `<path fill-rule="evenodd" d="M32 2L62 32L32 62L2 32ZM32 9L9 32L32 55L55 32Z"/><path fill-rule="evenodd" d="M32 15L49 32L32 49L15 32ZM32 21L21 32L32 43L43 32Z"/>` + pale('M32 26L38 32L32 38L26 32Z', 0.9)],
  '🌊': ['storm', fill(disc(9)) + pale(disc(4, 29, 29), 0.6) + line(disc(16.5), 2.6) + list(8, (i) => { const a = (i / 8) * T, r = i % 2 ? 25 : 30; return line(`M${at(r - 6, a - 0.26)}L${at(r, a)}L${at(r - 6, a + 0.26)}`, i % 2 ? 2 : 3.2); }).join('')],
  '⏱': ['storm', line(disc(26), 3) + list(12, (i) => line(`M${at(22, (i / 12) * T)}L${at(i % 3 ? 19.5 : 16, (i / 12) * T)}`, i % 3 ? 1.6 : 2.8)).join('') + fill(`M${at(13, -0.4)}L${at(3, 1.2)}L${at(4, 2.7)}L${at(3, 4.2)}Z`) + fill(`M${at(17, 1.0)}L${at(2.6, 2.6)}L${at(4, 4.1)}L${at(2.6, 5.7)}Z`)],
  // ---- the serpents
  '🦷': ['venom', [0, 1].map((m) => { const X = (x) => (m ? 64 - x : x); return `<path d="M${X(8)} 9C${X(14)} 6 ${X(24)} 7 ${X(28)} 13C${X(28)} 27 ${X(24)} 38 ${X(15)} 49C${X(17)} 36 ${X(15)} 22 ${X(8)} 9Z" fill="url(#gl-steel)"/>` + pale(`M${X(12)} 11C${X(18)} 21 ${X(20)} 30 ${X(18)} 41C${X(17)} 29 ${X(16)} 20 ${X(12)} 11Z`, 0.8) + fill(`M${X(15)} 50C${X(18)} 55 ${X(19)} 57 ${X(19)} 59A4 4 0 0 1 ${X(11)} 59C${X(11)} 57 ${X(12)} 55 ${X(15)} 50Z`.replace('0 0 1', m ? '0 0 0' : '0 0 1')); }).join('') + fill('M2 13C14 1 50 1 62 13C53 10 44 12 39 18C36 13 28 13 25 18C20 12 11 10 2 13Z')],
  '🏹': ['venom', (() => {
    const P = (t, n) => `${f(9 + (t + n) * 0.707)} ${f(55 + (n - t) * 0.707)}`, vane = (n) => fill(`M${P(1, 0)}L${P(-5, n)}L${P(9, n)}L${P(16, 0)}Z`);
    return line(`M${P(0, 0)}L${P(56, 0)}`, 3.4) + fill(`M${P(75, 0)}L${P(50, 11)}L${P(55, 0)}L${P(50, -11)}Z`) + vane(8) + vane(-8) + [22, 33].map((t) => line(`M${P(t, -10)}C${P(t + 9, -9)} ${P(t + 2, 9)} ${P(t + 11, 10)}`, 2.6)).join('');
  })()],
  '💎': ['venom', fill(GEM) + pale('M18 9L22 25H4ZM32 9L22 25H42ZM46 9L42 25H60Z', 0.32) + cut('M4 25H60M22 25L32 59L42 25M18 9L22 25L32 9L42 25L46 9', 1.6)],
  '🐍': ['venom', serpent(29, 62, 11, 24, -5, -0.5) + serpent(35, 62, 53, 24, 5, 0.5) + serpent(32, 62, 32, 13, 6, 0)],
  // ---- the form, and the souls
  '👻': ['soul', put(wraith, 24, -2, 0.62) + put(wraith, -3, 11, 0.62) + put(wraith, 17, 27, 0.62)],
  '⏳': ['steel', glass + pale('M22 16H42C41 22 35 26 32 29C29 26 23 22 22 16ZM32 37C37 41 42 45 43 52H21C22 45 27 41 32 37Z', 0.85)],
  '⌛': ['steel', put(glass + pale('M21 13H43C42 22 35 26 32 29C29 26 22 22 21 13Z', 0.85), 0, 0, 1, 28)],
  // ---- the mage
  '💨': ['steel', line('M4 24H38C48 24 48 9 38 9C33 9 30 13 31 17', 4) + line('M10 34H52C62 34 62 49 52 49C47 49 45 46 45 43', 4) + line('M4 44H28C36 44 36 56 28 56C25 56 23 54 23 52', 4)],
  '🌪': ['storm', [[8, 52, 7], [13, 45, 16], [20, 34, 25], [25, 25, 34], [29, 15, 43], [31, 7, 52]].map(([x, w, y], i) => line(`M${x} ${y}C${x + w * 0.3} ${y + 5} ${x + w * 0.7} ${y + 5} ${x + w} ${y}`, 5 - i * 0.5)).join('')],
  '❤': ['blood', fill(HEART) + pale('M13 22C13 16 17 13 21 13C16 18 16 24 18 30C15 28 13 25 13 22Z', 0.6)],
  '💖': ['blood', fill(rays(14, 22, 32, 0.07)) + put(fill(HEART) + pale('M13 22C13 16 17 13 21 13C16 18 16 24 18 30C15 28 13 25 13 22Z', 0.7), 11.5, 12.5, 0.64)],
  '🔒': ['void', fill('M32 3L56 13V33C56 47 45 57 32 62C19 57 8 47 8 33V13Z') + dark(disc(7, 32, 27), 0.95) + dark('M29 30H35L38 47H26Z', 0.95)],
  // ---- what the messages speak of
  '🛡': ['arcane', fill('M32 2L57 11V31C57 46 46 57 32 62C18 57 7 46 7 31V11Z') + pale('M32 2L57 11V31C57 46 46 57 32 62Z', 0.16) + cut(star(6, 14, 8, T / 12), 2.2)],
  '👁': ['sense', fill('M2 32C12 16 22 11 32 11C42 11 52 16 62 32C52 48 42 53 32 53C22 53 12 48 2 32Z') + dark(disc(14), 0.9) + line(disc(13), 2.4) + fill('M32 20L36 32L32 44L28 32Z')],
  '⟳': ['gold', line(arc(23, 0.5, 2.75) + arc(23, 3.64, 5.9), 4.4) + fill(`M${at(23, 3.3)}L${at(31, 2.62)}L${at(15.5, 2.55)}ZM${at(23, 6.45)}L${at(31, 5.76)}L${at(15.5, 5.69)}Z`)],
  '♪': ['gold', line('M23 49V13L51 7V43', 4) + fill('M23 13L51 7V16L23 22Z') + `<ellipse cx="16" cy="50" rx="8" ry="6.4"/><ellipse cx="44" cy="44" rx="8" ry="6.4"/>`],
  '🔊': ['gold', fill('M4 23H16L32 9V55L16 41H4Z') + line(arc(12, 0.7, 2.44, 34, 32) + arc(22, 0.7, 2.44, 34, 32), 3.6)],
  '🔇': ['gold', fill('M4 23H16L32 9V55L16 41H4Z') + line('M42 24L58 40M58 24L42 40', 3.8)],
  '⚜': ['gold', fill('M32 2C40 12 41 20 37 30C42 14 60 18 56 31C54 38 46 38 45 33C40 34 38 38 38 42H46V47H38C38 53 41 57 45 60C38 61 34 58 32 53C30 58 26 61 19 60C23 57 26 53 26 47H18V42H26C26 38 24 34 19 33C18 38 10 38 8 31C4 18 22 14 27 30C23 20 24 12 32 2Z')],
};

// top, middle and bottom of what each is inlaid with
const INLAY = {
  fire: ['#fff3bd', '#ff9d33', '#c43408'], storm: ['#f6feff', '#86d8ff', '#2a78d6'], frost: ['#ffffff', '#b4e4ff', '#4a94cc'],
  arcane: ['#f5ecff', '#b592ff', '#5c37bd'], blood: ['#ffd2c4', '#ec4a3c', '#7e1212'], venom: ['#e9ffdc', '#43e2a0', '#0e7c50'],
  soul: ['#e9edff', '#8c9ef5', '#232755'], gold: ['#fff4cf', '#e3b864', '#8c5c20'], steel: ['#ffffff', '#c3cad8', '#5d6580'],
  sense: ['#e6fffd', '#40d8d0', '#14706e'], void: ['#b9adcf', '#6d6187', '#2a2140'],
};

// Two upgrades may share an emoji and have nothing else in common. Those are cut
// from the same drawing and inlaid with what they are really about.
const RECUT = {
  fireball_cost: ['fire', '🔮'], lance_girth: ['venom', '🌀'], demon_duration: ['soul', '⏳'], essence_overflow: ['arcane', '💎'], frost_radius: ['frost', '🌨'],
};

const bare = (icon) => icon.replace(/\uFE0F/g, '');
const find = (icon, id) => (RECUT[id] ? [RECUT[id][0], BOOK[RECUT[id][1]][1]] : BOOK[bare(icon ?? '')]);
const DRAWN = new RegExp(`(${Object.keys(BOOK).join('|')})\\uFE0F?`, 'gu');
const drawn = new Map();

/** The engraving for an emoji, as inline SVG; or the emoji, if there is none. */
export function glyph(icon, id = '') {
  const key = bare(icon ?? '') + id;
  if (drawn.has(key)) return drawn.get(key);
  const g = find(icon, id), svg = !g ? icon ?? ''
    : `<svg class="glyph g-${g[0]}" viewBox="-1 -1 66 66" fill="url(#gl-${g[0]})" aria-hidden="true">${g[1].replaceAll('HUE', g[0])}</svg>`;
  drawn.set(key, svg);
  return svg;
}

/** The colour an emoji's engraving is inlaid with. */
export const inlay = (icon, id = '') => INLAY[find(icon, id)?.[0] ?? 'gold'][1];

/** A line of text as HTML, with every emoji in it engraved. Safe for any text. */
export function engrave(text) {
  const safe = String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return safe.replace(DRAWN, (_, e) => glyph(e));
}

/** The inlays every engraving shares. Once per page. */
export function installGlyphs() {
  if (document.getElementById('glyph-inlays')) return;
  const defs = Object.entries(INLAY).map(([id, [a, b, c]]) => `<linearGradient id="gl-${id}" gradientUnits="userSpaceOnUse" x1="26" y1="0" x2="36" y2="64"><stop offset="0" stop-color="${a}"/><stop offset=".45" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient>`).join('');
  document.body.insertAdjacentHTML('beforeend', `<svg id="glyph-inlays" width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${defs}</defs></svg>`);
}

