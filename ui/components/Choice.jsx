import React, { forwardRef, useId } from 'react';
import css from './fields.css';
import { useComponentCss, cx } from './css.js';
import { Hint } from './Hint.jsx';

/* Checkbox, Switch and RadioCard: the choice rows of every settings page. A bold title, one small hint, the control beside them;
   the whole row is the click target and the input is described by its hint. */

const join = (...ids) => ids.filter(Boolean).join(' ') || undefined;

/**
 * A labelled checkbox row. onChange(checked, event). `hint` is the one note under the label. Everything else (name, data-usage,
 * aria-*) lands on the input.
 */
export function Checkbox({ label, hint, checked, onChange, disabled, role, className, 'aria-describedby': describedBy, ...rest }) {
  useComponentCss(css, 'study-fields');
  const uid = useId(), hintId = hint ? `${uid}-hint` : undefined;
  const isSwitch = role === 'switch';
  return (
    <label className={cx('sh-check', isSwitch && 'sh-switch', disabled && 'is-disabled', className)}>
      <input type="checkbox" role={role} className="sh-check__input" checked={!!checked} disabled={disabled}
        aria-describedby={join(describedBy, hintId)} onChange={event => onChange?.(event.target.checked, event)} {...rest} />
      {isSwitch && <span className="sh-switch__track" aria-hidden="true"><span className="sh-switch__thumb" /></span>}
      <span className="sh-check__text">
        <span className="sh-check__label">{label}</span>
        {hint && <Hint as="span" id={hintId}>{hint}</Hint>}
      </span>
    </label>
  );
}

/**
 * The shared check on its own (#566), for a row that lays out its own label: a picker row, a tree row, a pill. The same box as
 * `Checkbox`, drawn from the tokens, so it never falls back to the browser's white square on a dark page. `indeterminate` is the
 * mixed state (some of what the box stands for is picked); it is a property of the input, not an attribute, so it is set on every
 * render, and the browser then also says "mixed" to a screen reader. Everything else, onChange (the plain event) included, lands
 * on the input. A visible checkbox in ui/ is this or `Checkbox` (tests/shared-checkbox.test.mjs).
 */
export const CheckboxInput = forwardRef(function CheckboxInput({ indeterminate = false, className, ...rest }, ref) {
  useComponentCss(css, 'study-fields');
  const attach = element => {
    if (element) element.indeterminate = !!indeterminate;
    if (typeof ref === 'function') ref(element); else if (ref) ref.current = element;
  };
  return <input ref={attach} type="checkbox" className={cx('sh-check__input', className)} {...rest} />;
});

/** The same row as a switch (role="switch"): for a setting that turns something on or off at once. */
export function Switch(props) {
  return <Checkbox {...props} role="switch" />;
}

/** A native radio for a labeled choice, including compact groups that lay out their own labels. */
export function RadioInput({ value, checked, onSelect, ...rest }) {
  return <input type="radio" value={value} checked={!!checked} onChange={() => onSelect?.(value)} {...rest} />;
}

/**
 * One choice among a few that deserve a sentence each (a route, a tier, a mode). Put them in a RadioCardGroup. `badges` sit beside
 * the title; onSelect(value) fires when the card is chosen.
 */
export function RadioCard({ name, value, checked, title, hint, badges, onSelect, disabled, className, children, 'aria-describedby': describedBy, ...rest }) {
  useComponentCss(css, 'study-fields');
  const uid = useId(), hintId = hint ? `${uid}-hint` : undefined;
  return (
    <label className={cx('sh-radio-card', checked && 'is-selected', disabled && 'is-disabled', className)}>
      <RadioInput className="sh-radio-card__input" name={name} value={value} checked={checked} disabled={disabled}
        aria-describedby={join(describedBy, hintId)} onSelect={onSelect} {...rest} />
      <span className="sh-radio-card__body">
        <span className="sh-radio-card__title">{title}{badges && <span className="sh-radio-card__badges">{badges}</span>}</span>
        {hint && <Hint as="span" id={hintId}>{hint}</Hint>}
        {children}
      </span>
    </label>
  );
}

/** The fieldset that names a set of RadioCards. */
export function RadioCardGroup({ legend, className, children, ...rest }) {
  useComponentCss(css, 'study-fields');
  return <fieldset className={cx('sh-radio-group', className)} {...rest}>{legend && <legend>{legend}</legend>}{children}</fieldset>;
}
