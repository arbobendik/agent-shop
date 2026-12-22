// Corners as a superellipse |x|^4 + |y|^4 = 1, cut out with clip-path because Firefox has no corner-shape.
// Two curves per corner stay within 0.1 % of it. --corner says how far the bend reaches along the side.
const BEND = [[0, 1], [0, 0.556], [0, 0.318], [0.159, 0.159], [0.318, 0], [0.556, 0], [1, 0]];
const BEND_BACK = [...BEND].reverse();

const near = (part) => `calc(var(--corner) * ${part})`;
const far = (part) => `calc(100% - var(--corner) * ${part})`;
const corner = (bend, across, down) => {
  const [start, c1, c2, middle, c3, c4, end] = bend.map(([x, y]) => `${across(x)} ${down(y)}`);
  return `line to ${start}, curve to ${middle} with ${c1} / ${c2}, curve to ${end} with ${c3} / ${c4}`;
};
const outline = [corner(BEND, near, near), corner(BEND_BACK, far, near), corner(BEND, far, far), corner(BEND_BACK, near, far)];

const sheet = new CSSStyleSheet();
sheet.replaceSync(`.squircle { clip-path: shape(from ${near(0)} ${near(1)}, ${outline.join(", ")}, close); }`);
document.adoptedStyleSheets.push(sheet);
