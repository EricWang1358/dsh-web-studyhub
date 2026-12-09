import { useEffect, useRef, useState } from 'react';
import { normalizeBoardRoot } from '../../lib/contracts/board.js';

/** Keep the optional next action tied to the work session the user actually recorded. */
export function useTimerCompletion({ board, libraryRoot, onComplete, getSelfCheck }) {
  const [completedWork, setCompletedWork] = useState(null);
  const recording = useRef(null);
  const timerId = board?.timer?.id;
  useEffect(() => {
    if (timerId) {
      recording.current = null;
      setCompletedWork(null);
    }
  }, [timerId]);

  const complete = async (snap, surface = 'panel') => {
    if (!snap || snap.id !== timerId || recording.current || board?.readOnly) return false;
    recording.current = snap.id;
    let saved = false;
    try {
      const ref = board?.cards?.[snap.cardId]?.studyRef;
      // The daily plan may still be loading. Save the same-library binding and check availability when rendering.
      const binding = snap.mode === 'work' && ref?.root && normalizeBoardRoot(ref.root) === normalizeBoardRoot(libraryRoot)
        ? JSON.stringify(ref) : null;
      saved = await onComplete?.(snap);
      if (saved && recording.current === snap.id && snap.mode === 'work') {
        setCompletedWork({ cardId: snap.cardId, binding, surface });
      }
      return saved;
    } finally {
      if (!saved && recording.current === snap.id) recording.current = null;
    }
  };

  const offer = !timerId && !board?.readOnly ? completedWork : null;
  const card = offer && board?.cards?.[offer.cardId];
  const selfCheck = card && offer.binding && offer.binding === JSON.stringify(card.studyRef)
    ? getSelfCheck?.(card) : null;
  return { onComplete: complete, completedWork: offer, selfCheck, dismissCompletion: () => setCompletedWork(null) };
}
