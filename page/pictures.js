import { element } from "/box.js";

// A picture may have thousands of pixels a side, a box has a few hundred: each is drawn once into a small canvas, and the large
// one is let go. One after the other, so that never more than one large picture is in memory, and only for boxes in view.
const SIDE = 400;
const MOST_PIXELS = 64e6;
// Whoever doesn't answer for so long, a sleeping drive for instance, doesn't keep the others waiting.
const LONGEST_WAIT = 15_000;
// The card covers the upper part of a box, dark with words on it the lower one; the middle of the picture is to stand between them.
const TOP = 0.28;
const BOTTOM = 0.68;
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
    return null;
  }
  const [top, bottom] = [Math.round(SIDE * TOP), Math.round(SIDE * BOTTOM)];
  const room = bottom - top;
  const scale = Math.max(SIDE / width, room / height);
  const [wide, high] = [Math.max(1, SIDE / scale), Math.max(1, room / scale)];
  const isPage = width / height < PAGES.narrower || width / height > PAGES.wider;
  const [left, up] = isPage ? [0, 0] : [(width - wide) / 2, (height - high) * ABOVE];
  const small = await createImageBitmap(image, left, up, wide, high, { resizeWidth: SIDE, resizeHeight: room, resizeQuality: "high" }).then((done) => done, () => null);
  image.src = "";
  if (!small) return null;
  const canvas = element("canvas", { width: SIDE, height: SIDE });
  const context = canvas.getContext("2d");
  // Its first and last row go on behind card and buttons, so that no edge shows beside them.
  context.drawImage(small, 0, 0, SIDE, 1, 0, 0, SIDE, top);
  context.drawImage(small, 0, room - 1, SIDE, 1, 0, bottom, SIDE, SIDE - bottom);
  context.drawImage(small, 0, top);
  small.close();
  return canvas;
}

let last = Promise.resolve();
// The picture for this place as a canvas, or null. `isWanted` is asked when its turn comes.
export async function smallPicture(place, address, isWanted) {
  await seen(place);
  const turn = last.then(() => (isWanted() ? draw(address) : null));
  last = turn;
  return turn;
}
