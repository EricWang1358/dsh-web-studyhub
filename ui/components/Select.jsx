import React, { forwardRef, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import css from './select.css';
import fieldCss from './fields.css';
import { useComponentCss, cx } from './css.js';
import Icon from './Icon.jsx';
import { flattenOptions } from './option-list.js';
import { TriggerTip, TriggerValue, chosenOption } from './option-parts.jsx';
import { isImeComposing } from './use-dismiss.js';

/* The single-choice dropdown for a short list (no search; Combobox is the one that searches). The popup code (Base UI) is a lazily loaded
   chunk: the trigger below is drawn at once, in the same look, and stays mounted and focused without fetching Base UI until the first user
   activation. Base UI appears only in select-impl.jsx and combobox-impl.jsx; pages import from ui/components. */

/** Cached dynamic-import loader shared by Select and Combobox; clears failed in-flight promises so a retry works without crashing the tree. */
export function createLazyLoader(factory) {
  let resolved = null;
  let pending = null;
  const load = () => {
    if (resolved) return Promise.resolve(resolved);
    if (!pending) {
      pending = factory().then(
        (mod) => { resolved = mod.default; pending = null; return resolved; },
        (error) => { pending = null; throw error; },
      );
    }
    return pending;
  };
  // Keep the React.lazy boundary registered for host chunk graph verification (tests/client-boundaries.test.mjs)
  // while runtime activation uses load() directly so TriggerShell never unmounts or crashes on fetch failure.
  const Lazy = lazy(() => load().then((Component) => ({ default: Component })));
  return {
    Lazy,
    get current() { return resolved; },
    load,
  };
}

/** Keeps TriggerShell focus/interaction consistent during chunk load, handles Escape/blur cancellation, and recovers cleanly on chunk load failure. */
export function useLazyPopup(loader, { disabled, onClick, onKeyDown, onBlur, onPointerDown }) {
  const [Impl, setImpl] = useState(() => loader.current);
  const [openOnLoad, setOpenOnLoad] = useState(false);
  const openRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const updateOpenOnLoad = useCallback((next) => {
    const flag = Boolean(next);
    openRef.current = flag;
    setOpenOnLoad(flag);
  }, []);

  const activate = () => {
    if (disabled) return;
    if (loader.current) {
      openRef.current = true;
      setOpenOnLoad(true);
      setImpl(() => loader.current);
      return;
    }
    openRef.current = true;
    setOpenOnLoad(true);
    loader.load().then(
      (Component) => {
        if (!mountedRef.current || !openRef.current) return;
        setImpl(() => Component);
      },
      () => {
        if (!mountedRef.current) return;
        openRef.current = false;
        setOpenOnLoad(false);
      },
    );
  };

  const handleClick = (event) => {
    onClick?.(event);
    if (!event.defaultPrevented && !disabled) activate();
  };

  const handleKeyDown = (event) => {
    onKeyDown?.(event);
    if (event.defaultPrevented || disabled || isImeComposing(event)) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      activate();
    } else if (event.key === 'Escape' && openRef.current) {
      event.preventDefault();
      event.stopPropagation();
      openRef.current = false;
      setOpenOnLoad(false);
    }
  };

  const handleBlur = (event) => {
    onBlur?.(event);
    if (openRef.current) {
      openRef.current = false;
      setOpenOnLoad(false);
    }
  };

  const handlePointerDown = (event) => {
    onPointerDown?.(event);
    if (!event.defaultPrevented && !disabled && !loader.current) {
      loader.load().catch(() => {});
    }
  };

  return { Impl, openOnLoad, setOpenOnLoad: updateOpenOnLoad, handleClick, handleKeyDown, handleBlur, handlePointerDown };
}

const loadSelectImpl = createLazyLoader(() => import('./select-impl.jsx'));

/** A closed trigger without Base UI: what shows until the popup code loads, and what a server render draws. It carries the same id and
    label wiring, so a Field's label already points at it. */
export const TriggerShell = forwardRef(function TriggerShell({ options, value, placeholder, valueLabel, disabled, invalid, required, className, variant, children, ...rest }, ref) {
  const flat = useMemo(() => flattenOptions(options), [options]);
  const chosen = chosenOption(flat, value, valueLabel);
  return (
    <TriggerTip flat={flat} chosen={chosen}>
      <button ref={ref} type="button" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-required={required || undefined} disabled={disabled}
        aria-invalid={invalid || rest['aria-invalid'] || undefined} {...rest}
        className={cx(variant === 'heading' ? 'sh-combobox__heading' : 'sh-input sh-select__trigger', className)}>
        {variant === 'heading' ? children : <TriggerValue option={chosen} placeholder={placeholder} />}
        <span className="sh-select__caret" aria-hidden="true"><Icon name="chevron-down" size={variant === 'heading' ? 18 : 16} /></span>
      </button>
    </TriggerTip>
  );
});

/**
 * options: [{ value, label, hint?, disabled?, triggerLabel?, tip?, wrap? } | { group: 'Heading', options: [...] }], `label` a string. value: the chosen option's value
 * (strings, numbers, '' all work; an unknown value shows `valueLabel` when given, else the placeholder; an option's `triggerLabel` is what the
 * closed trigger says for it, the full course path for a chapter, or the short words when the label is long). `tip` (a string, '' for none) is the
 * sentence the trigger carries in a hover and focus tooltip while that option is chosen; `wrap` lets the label run over lines in the popup, which is then
 * as wide as the label needs (up to a limit) instead of cutting it. onChange(value, { option }). placeholder: what an empty trigger says. Everything else goes to the trigger: id, name (a hidden input carries the value), required, disabled, invalid
 * (aria-invalid), aria-label, aria-describedby, data-*. As a Field child it takes id / aria-describedby / aria-invalid / required from Field.
 * `sticky` keeps an open list within the viewport if the trigger moves out of view.
 * Keyboard: Enter/Space/ArrowDown opens, arrows and Home/End move, typing jumps to a match, Enter chooses, Escape closes and
 * returns focus to the trigger. The popup is as wide as the trigger and as tall as the room below (or above) allows.
 */
export const Select = forwardRef(function Select(props, ref) {
  useComponentCss(css, 'study-select');
  useComponentCss(fieldCss, 'study-fields');
  const { options = [], value, placeholder, valueLabel, disabled, invalid, required, className, name, onChange, sticky, ...rest } = props;
  const { Impl, openOnLoad, setOpenOnLoad, handleClick, handleKeyDown, handleBlur, handlePointerDown } = useLazyPopup(loadSelectImpl, {
    disabled,
    onClick: rest.onClick,
    onKeyDown: rest.onKeyDown,
    onBlur: rest.onBlur,
    onPointerDown: rest.onPointerDown,
  });
  return (
    <>
      {Impl ? (
        <Impl ref={ref} {...props} name={undefined} openOnLoad={openOnLoad} setOpenOnLoad={setOpenOnLoad} />
      ) : (
        <TriggerShell ref={ref} options={options} value={value} placeholder={placeholder} valueLabel={valueLabel} disabled={disabled} invalid={invalid}
          required={required} className={className} {...rest} onClick={handleClick} onKeyDown={handleKeyDown} onBlur={handleBlur}
          onPointerDown={handlePointerDown} aria-busy={openOnLoad || rest['aria-busy']} />
      )}
      {name !== undefined && <input type="hidden" name={name} value={value ?? ''} />}
    </>
  );
});
