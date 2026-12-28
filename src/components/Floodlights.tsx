import { memo } from 'react';

/**
 * The Live page's background (ez-067): two soft floodlight beams, amber and slate, and a patch of
 * halftone dots at the warm edge. It is a picture and a gradient (styles/slash.css), so nothing in it
 * moves, is filtered or is drawn again while the page is up.
 */
export const Floodlights = memo(function Floodlights() {
  return (
    <div className="sl-bg" aria-hidden="true">
      <i />
    </div>
  );
});
