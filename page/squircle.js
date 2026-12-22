// Corners as a superellipse |x|^4 + |y|^4 = 1, cut out with clip-path because Firefox has no corner-shape.
// --corner says how far the bend reaches along the side. A shape inside another one has the other's --corner and, as
// --gap, its distance to it: its bend is the other's moved inwards by that much, everywhere. A negative gap leads outwards.
// Where only some corners lie in the outer shape's (class "partly"), --tl, --tr, --br, --bl: 1 give them --outer and --away instead.
//
// Two curves per corner. Each point: across and down for a corner of 1, then what a gap of 1 adds, measured from the
// inner shape's own corner. Within 0.3 % of the corner for gaps up to 0.4 of it; beyond that a parallel curve has no bend left.
const BEND = [[0, 1, 0, -1], [0, 0.556, 0, -1.1], [0, 0.318, 0.057, -0.643], [0.159, 0.159, -0.293, -0.293],
  [0.318, 0, -0.643, 0.057], [0.556, 0, -1.1, 0], [1, 0, -1, 0]];
const BEND_BACK = [...BEND].reverse();
const CORNERS = ["tl", "tr", "br", "bl"];

const register = (name, syntax, initialValue, inherits = false) => CSS.registerProperty({ name, syntax, inherits, initialValue });
for (const name of ["--corner", "--outer"]) register(name, "<length>", "0px", true);
for (const name of ["--gap", "--away", ...CORNERS.flatMap((corner) => [`--${corner}-bend`, `--${corner}-gap`])]) register(name, "<length>", "0px");
for (const corner of CORNERS) register(`--${corner}`, "<number>", "0");

// bend and gap: the names of a corner's two lengths. Every shape is read anew for every element, so nothing in it is for nothing.
const reach = (bend, gap, part, moved) => [part && ` var(${bend}) * ${part}`, moved && ` var(${gap}) * ${moved}`].filter(Boolean);
const near = (bend, gap) => (part, moved) => (part || moved ? `calc(${reach(bend, gap, part, moved).join(" +")})` : "0px");
const far = (bend, gap) => (part, moved) => (part || moved ? `calc(100% -${reach(bend, gap, part, moved).join(" -")})` : "100%");
const bent = (points, across, down) => {
  const [start, c1, c2, middle, c3, c4, end] = points.map(([x, y, dx, dy]) => `${across(x, dx)} ${down(y, dy)}`);
  return `line to ${start}, curve to ${middle} with ${c1} / ${c2}, curve to ${end} with ${c3} / ${c4}`;
};
const outline = ([tl, tr, br, bl]) => `clip-path: shape(from ${near(...tl)(0, 0)} ${near(...tl)(1, -1)}, ${[
  bent(BEND, near(...tl), near(...tl)), bent(BEND_BACK, far(...tr), near(...tr)), bent(BEND, far(...br), far(...br)), bent(BEND_BACK, near(...bl), far(...bl)),
].join(", ")}, close);`;

const chosen = (corner, own, outer) => `calc(var(${own}) * (1 - var(--${corner})) + var(${outer}) * var(--${corner}))`;
const choices = CORNERS.map((corner) => `--${corner}-bend: ${chosen(corner, "--corner", "--outer")}; --${corner}-gap: ${chosen(corner, "--gap", "--away")};`);

const sheet = new CSSStyleSheet();
sheet.replaceSync(`.squircle, .squircle::before { ${outline(CORNERS.map(() => ["--corner", "--gap"]))} }
.squircle.partly, .squircle.partly::before { ${choices.join(" ")} ${outline(CORNERS.map((corner) => [`--${corner}-bend`, `--${corner}-gap`]))} }`);
document.adoptedStyleSheets.push(sheet);
