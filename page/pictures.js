import { element } from "/box.js";

// A picture may have thousands of pixels a side, a box has a few hundred: each is drawn once into small canvases, and the large
// one is let go. One after the other, so that never more than one large picture is in memory, and only for boxes in view.
const SIDE = 400;
const MOST_PIXELS = 64e6;
// Whoever doesn't answer for so long, a sleeping drive for instance, doesn't keep the others waiting.
const LONGEST_WAIT = 15_000;
// The card covers the upper part of a box, dark with words on it the lower one; the middle of the picture is to stand between them.
const TOP = 0.28;
const BOTTOM = 0.68;
// Down to here the whole picture may reach.
const BUTTONS = 0.77;
// A picture of such a width for its height is one of a page or a screen: it says most in its upper left. Of others, renders and
// plots, the middle counts, and what is cut off goes rather below than above.
const PAGES = { narrower: 0.8, wider: 2.2 };
const ABOVE = 0.35;

const waiting = new WeakMap(); // place: what begins once it is in view
let inView = null;
function begin(entries) {
  for (const { target, isIntersecting } of entries) if (isIntersecting) {
    inView.unobserve(target);
    waiting.get(target)();
  }
}
const seen = (place) => new Promise((resolve) => {
  inView ??= new IntersectionObserver(begin);
  waiting.get(place)?.();
  waiting.set(place, resolve);
  inView.observe(place);
});

async function draw(address) {
  const image = element("img", { src: address });
  const works = await new Promise((resolve) => {
    image.onload = () => resolve(true);
    image.onerror = () => resolve(false);
    setTimeout(resolve, LONGEST_WAIT, false);
  });
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!works || !width || width * height > MOST_PIXELS) {
    image.src = "";
    return [];
  }
  const [top, bottom, buttons] = [TOP, BOTTOM, BUTTONS].map((part) => Math.round(SIDE * part));
  const room = bottom - top;
  const scale = Math.max(SIDE / width, room / height);
  const [wide, high] = [Math.max(1, SIDE / scale), Math.max(1, room / scale)];
  const isPage = width / height < PAGES.narrower || width / height > PAGES.wider;
  const [left, up] = isPage ? [0, 0] : [(width - wide) / 2, (height - high) * ABOVE];
  const fit = Math.min(SIDE / width, buttons / height);
  const [fitWide, fitHigh] = [width, height].map((length) => Math.max(1, Math.round(length * fit)));
  const small = (...of) => createImageBitmap(image, ...of).then((done) => done, () => null);
  const cut = await small(left, up, wide, high, { resizeWidth: SIDE, resizeHeight: room, resizeQuality: "high" });
  const all = await small({ resizeWidth: fitWide, resizeHeight: fitHigh, resizeQuality: "high" });
  image.src = "";
  if (!cut || !all) return [];
  const drawn = (name, paint) => {
    const canvas = element("canvas", { class: name, width: SIDE, height: SIDE });
    paint(canvas.getContext("2d"));
    return canvas;
  };
  const part = drawn("part", (context) => {
    // Its first and last row go on behind card and buttons, so that no edge shows beside them.
    context.drawImage(cut, 0, 0, SIDE, 1, 0, 0, SIDE, top);
    context.drawImage(cut, 0, room - 1, SIDE, 1, 0, bottom, SIDE, SIDE - bottom);
    context.drawImage(cut, 0, top);
  });
  const whole = drawn("whole", (context) => context.drawImage(all, (SIDE - fitWide) / 2, (buttons - fitHigh) / 2));
  cut.close();
  all.close();
  return [part, whole];
}

let last = Promise.resolve();
// The picture for this place as two canvases: the part that is seen behind the words, and the whole of it. None if it can't be
// shown. `isWanted` is asked when its turn comes.
export async function smallPicture(place, address, isWanted) {
  await seen(place);
  const turn = last.then(() => (isWanted() ? draw(address) : []));
  last = turn;
  return turn;
}
