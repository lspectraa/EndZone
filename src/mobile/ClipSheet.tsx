import type { ComponentProps } from 'react';
import { ClipPlayer } from '../components/clips/ClipPlayer';
import { CLIP_TEXT } from '../lib/clips';
import { Sheet } from './parts';

/** The clip player as a bottom sheet. Back, the scrim and the close button all stop the clip. */
export function ClipSheet(props: Omit<ComponentProps<typeof ClipPlayer>, 'embedded'>) {
  return (
    <Sheet
      id="m-clip-sheet"
      title={CLIP_TEXT.sheetTitle}
      kicker={CLIP_TEXT.sheetKicker}
      onClose={props.onClose}
      className="m-csheet"
    >
      <ClipPlayer {...props} embedded />
    </Sheet>
  );
}
