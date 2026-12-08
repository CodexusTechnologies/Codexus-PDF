/**
 * Page geometry that matches what the reader actually sees.
 * Handles page rotation and crop boxes that do not start at zero, so stamps,
 * numbers and headers land in the right place on every page.
 */

/** The visible area of a page in PDF user space. */
export function visibleBox(page) {
  const m = page.getMediaBox();
  let c;
  try { c = page.getCropBox(); } catch { c = m; }
  const x0 = Math.max(m.x, c.x);
  const y0 = Math.max(m.y, c.y);
  const x1 = Math.min(m.x + m.width, c.x + c.width);
  const y1 = Math.min(m.y + m.height, c.y + c.height);
  if (x1 <= x0 || y1 <= y0) return { x0: m.x, y0: m.y, x1: m.x + m.width, y1: m.y + m.height };
  return { x0, y0, x1, y1 };
}

/**
 * A frame in "visual" coordinates: origin at the bottom left of the page as displayed,
 * x to the right, y upwards, width and height as displayed.
 * toPdf converts a visual point to PDF user space, and angle is the extra text rotation
 * needed so text reads upright on screen.
 */
export function visualFrame(page) {
  const { x0, y0, x1, y1 } = visibleBox(page);
  const rot = (((page.getRotation().angle || 0) % 360) + 360) % 360;
  const w = x1 - x0;
  const h = y1 - y0;
  switch (rot) {
    case 90:
      return { width: h, height: w, angle: 90, toPdf: (vx, vy) => [x1 - vy, y0 + vx] };
    case 180:
      return { width: w, height: h, angle: 180, toPdf: (vx, vy) => [x1 - vx, y1 - vy] };
    case 270:
      return { width: h, height: w, angle: 270, toPdf: (vx, vy) => [x0 + vy, y1 - vx] };
    default:
      return { width: w, height: h, angle: 0, toPdf: (vx, vy) => [x0 + vx, y0 + vy] };
  }
}

/** Position of a text box of size tw by th in one of nine anchor positions, in visual space. */
export function anchorVisual(position, frame, tw, th, margin) {
  const [v, hpos] = position.split('-');
  const x = hpos === 'left' ? margin : hpos === 'right' ? frame.width - margin - tw : (frame.width - tw) / 2;
  const y = v === 'top' ? frame.height - margin - th : v === 'bottom' ? margin : (frame.height - th) / 2;
  return { x, y };
}
