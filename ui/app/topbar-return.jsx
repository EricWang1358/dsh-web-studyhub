import React, { createContext, useContext, useId, useLayoutEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';

const TopbarReturnContext = createContext(null);

export function TopbarReturnProvider({ children }) {
  const [target, setTarget] = useState(null);
  const [owner, setOwner] = useState(null);
  const value = useMemo(() => ({ target, setTarget, owner, setOwner }), [target, owner]);
  return <TopbarReturnContext.Provider value={value}>{children}</TopbarReturnContext.Provider>;
}

export function useTopbarReturnTarget() {
  return useContext(TopbarReturnContext)?.target;
}

export function useTopbarReturnClaimed() {
  return useContext(TopbarReturnContext)?.owner != null;
}

export function TopbarReturnOutlet({ fallback }) {
  const slot = useContext(TopbarReturnContext);
  if (!slot) return fallback;
  return <span ref={slot.setTarget} className="topbar-return-slot" data-topbar-return-slot="">
    {!slot.owner && fallback}
  </span>;
}

/** Embedded pages without the app topbar keep their own return in place. */
export function TopbarReturn({ children = null, suppressFallback = false }) {
  const { target, setOwner } = useContext(TopbarReturnContext) || {};
  const id = useId();
  const claimed = Boolean(target && (children || suppressFallback));
  useLayoutEffect(() => {
    if (!claimed) return;
    setOwner(id);
    return () => setOwner((owner) => owner === id ? null : owner);
  }, [id, claimed, setOwner]);
  return target ? createPortal(children, target) : children;
}
