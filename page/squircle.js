// Corners as a superellipse |x|^3 + |y|^3 = 1, cut out with clip-path because Firefox has no corner-shape. With a higher power two
// corners would meet before a button's radius is a third of its side. Two curves per corner stay within 0.1 % of it.
// --radius is that of a circle that would come as near to the corner. So the usual rule holds: a shape inside another one has the
// other's radius minus the distance between them, and that distance is then the same around the corner, too, within 2 %.
const REACH = 1.42; // how far the bend reaches along the side, for a radius of 1
const BEND = [[0, 1], [0, 0.724], [0, 0.412], [0.206, 0.206], [0.412, 0], [0.724, 0], [1, 0]];
const BEND_BACK = [...BEND].reverse();

for (const [name, inherits] of [["--radius", true], ["--reach", false]]) CSS.registerProperty({ name, syntax: "<length>", inherits, initialValue: "0px" });

const near = (part) => (part ? `calc(min(var(--reach), 50%) * ${part})` : "0px");
const far = (part) => (part ? `calc(100% - min(var(--reach), 50%) * ${part})` : "100%");
const corner = (bend, across, down) => {
  const [start, c1, c2, middle, c3, c4, end] = bend.map(([x, y]) => `${across(x)} ${down(y)}`);
  return `line to ${start}, curve to ${middle} with ${c1} / ${c2}, curve to ${end} with ${c3} / ${c4}`;
};
const outline = [corner(BEND, near, near), corner(BEND_BACK, far, near), corner(BEND, far, far), corner(BEND_BACK, near, far)];

const sheet = new CSSStyleSheet();
sheet.replaceSync(`.squircle, .squircle::before { --reach: calc(var(--radius) * ${REACH}); clip-path: shape(from ${near(0)} ${near(1)}, ${outline.join(", ")}, close); }`);
document.adoptedStyleSheets.push(sheet);
