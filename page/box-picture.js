import { element, pictureOf } from "/box.js";
import { pictureView } from "/picture.js";
import { openTile, removeTile } from "/tiles.js";

const open = new Map(); // session's id: {tile, view}

// The session has a newer picture: it takes the place of the last one in the tile.
export function followPicture(session) {
  const { id, away, show: { picture } } = session;
  if (picture && !away) open.get(id)?.view.show({ url: pictureOf(session, picture.address), version: picture.address });
}

// The newest picture of a session in a tile beside the chats, to be looked at closely.
export function openBoxPicture(session) {
  const { id, name } = session;
  const known = open.get(id);
  if (known) return known.tile.node.animate({ opacity: [0.3, 1] }, 600);
  const view = pictureView(`Newest picture of ${name}`);
  const tile = openTile({ name, focus: () => view.node.focus(), close: () => {
    open.delete(id);
    removeTile(tile);
  } });
  tile.about.textContent = tile.about.title = "Its newest picture";
  tile.body.replaceChildren(view.node, element("footer", {}, ...view.below));
  open.set(id, { tile, view });
  followPicture(session);
  view.node.focus();
}
