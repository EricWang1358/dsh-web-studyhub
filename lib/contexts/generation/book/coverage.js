import { bareName, nameForms } from '../../../course-book-inventory.js';

/* The program's verdict on one written unit, after its independent review: an item counts as covered only when the writer claimed it, the reviewer did not
   flag it as missing, only named or undefined, and its name (or the name or gloss of a bilingual one) is in the text: spaces, hyphens, emphasis and LaTeX
   aside, a short Latin name as a whole word, a name never found only inside a longer name the course also teaches (covariance does not count for variance). A
   one-character name or a formula is written too many ways to find: the REVIEWER must confirm it (`checked`). The unit passes when every MUST item is
   covered and the review found no unsupported claim and no contradiction; the other issues (a missing transition, a hard passage) are repaired when a
   repair is made but never fail a unit. No length, template or bullet check: those are the writer's. Pure. */

const FLAGS = new Set(['missing', 'namedrop', 'undefined']);
const BLOCKING = new Set(['unsupported', 'contradiction']);
const ZERO_WIDTH = /[​-‍⁠﻿]/g;
/** A text as names are compared in it: NFKC, lower case, without cite marks, zero-width characters, Markdown emphasis and LaTeX dollars; spaces kept as one. */
const plain = text => String(text ?? '').normalize('NFKC').toLowerCase().replace(/\[\^\d{1,2}\]/g, '').replace(ZERO_WIDTH, '').replace(/[*_`$\\{}]/g, '')
  .replace(/[\s\-‐-―]+/g, ' ');
/** The same without any space (a name written "Threat-modelling", "threat modelling" or "threatmodelling" is one name). */
const squash = text => plain(text).replace(/ /g, '');
const SHORT_LATIN = /^[a-z0-9 ]{1,4}$/;
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Does `text` use the name `form`? A short Latin name as a whole word; any other name with spaces and hyphens aside. */
function found(text, form) {
  const wanted = plain(form).trim();
  if (!wanted) return false;
  if (SHORT_LATIN.test(wanted)) return new RegExp(`(?<![a-z0-9])${escape(wanted)}(?![a-z0-9])`).test(plain(text));
  return squash(text).includes(squash(wanted));
}

/** Normalized key for a single form: keeps spaces for short Latin whole-word forms, drops spaces otherwise. */
function formKey(form) {
  const wanted = plain(form).trim();
  if (!wanted) return '';
  return SHORT_LATIN.test(wanted) ? wanted : squash(wanted);
}

/**
 * Whole-term descriptor for `name`:
 * - `forms`: whole-term forms only (full name, gloss-stripped primary name, and a whole-term trailing translation gloss — never an isolated embedded gloss).
 * - `primary`: `formKey` of the gloss-stripped primary name.
 * - `gloss`: `formKey` of the whole-term trailing translation gloss, or `''` when absent (including multi-gloss compounds).
 */
function termDescriptor(name) {
  const text = String(name ?? '').normalize('NFKC').trim();
  if (!text) return { forms: [], primary: '', gloss: '' };
  const bare = bareName(text), hasTrailingGloss = bare !== text;
  const bareForms = nameForms(bare.replace(/\s+/g, ' '));
  const strippedPrimary = hasTrailingGloss
    ? (bareForms.length > 1 ? bareForms[1] : bare)
    : (() => {
      const rawForms = nameForms(text.replace(/\s+/g, ' '));
      return rawForms.length > 1 ? rawForms[1] : text;
    })();
  let trailingGloss = '';
  if (hasTrailingGloss && bareForms.length <= 1) {
    const tail = text.slice(bare.length).trim();
    if (tail.length >= 2) trailingGloss = tail.slice(1, -1).trim();
  }
  const forms = [], seen = new Set();
  for (const candidate of [text, strippedPrimary, trailingGloss]) {
    const key = formKey(candidate);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    forms.push(candidate);
  }
  return { forms, primary: formKey(strippedPrimary), gloss: formKey(trailingGloss) };
}

const sameTerm = (a, b) => Boolean(a.primary && b.primary) && (
  a.primary === b.primary
  || (!a.gloss && a.primary === b.gloss)
  || (!b.gloss && b.primary === a.gloss)
  || (Boolean(a.gloss && b.gloss) && a.primary === b.gloss && b.primary === a.gloss)
);

/** Does `otherForm` strictly contain `ownForm` under `found`'s own rules (whole-word for short Latin, squash-substring otherwise)? */
function containsForm(otherForm, ownForm) {
  const otherSquash = squash(otherForm), ownSquash = squash(ownForm);
  if (!ownSquash || otherSquash.length <= ownSquash.length) return false;
  return found(otherForm, ownForm);
}

/** Whole-term forms of `other` that strictly contain any form of `own` (never stripping same terms or substrings of `own`). */
function rivalFormsOf(own, other) {
  if (!other.forms.length || sameTerm(own, other)) return [];
  return other.forms.filter(otherForm =>
    own.forms.some(ownForm => containsForm(otherForm, ownForm))
    && !own.forms.some(ownForm => found(ownForm, otherForm)));
}

/** Remove all occurrences of `form` from `plain()` text without gluing adjacent tokens across the stripped gap. */
function stripForm(rest, form) {
  const wanted = plain(form).trim();
  if (!wanted) return rest;
  const pattern = SHORT_LATIN.test(wanted)
    ? new RegExp(`(?<![a-z0-9])${escape(wanted)}(?![a-z0-9])`, 'g')
    : new RegExp([...squash(wanted)].map(escape).join(' *'), 'g');
  return rest.replace(pattern, ' \0 ');
}

/** Distinct names in `candidates` that have a longer rival form containing `ownName` (deduplicated by `sameTerm`, upgrading slots in place, capped at `limit`). */
export function longerNames(ownName, candidates, limit = 10) {
  if (limit <= 0) return [];
  const own = termDescriptor(ownName);
  if (!own.forms.length) return [];
  const entries = [];
  for (const candidate of candidates || []) {
    if (!candidate) continue;
    const desc = termDescriptor(candidate), rivals = rivalFormsOf(own, desc);
    if (!rivals.length) continue;
    const rivalCount = new Set(rivals.map(formKey).filter(Boolean)).size;
    const matches = [];
    for (let i = 0; i < entries.length; i++) if (sameTerm(entries[i].desc, desc)) matches.push(i);
    if (matches.length) {
      const best = Math.max(...matches.map(i => entries[i].rivalCount));
      if (rivalCount > best || matches.length > 1) {
        entries[matches[0]] = { name: candidate, desc, rivalCount };
        for (let i = matches.length - 1; i >= 1; i--) entries.splice(matches[i], 1);
      }
      continue;
    }
    if (entries.length < limit) entries.push({ name: candidate, desc, rivalCount });
  }
  return entries.map(entry => entry.name);
}

/**
 * Does the text use the item's name (any of its whole-term forms: the whole name, the name without a translation gloss, or a whole-term trailing gloss)?
 * `known`: names of other items of the course; where one of them contains this name (covariance for variance), its occurrences are taken out first.
 */
export function mentions(text, item, known = []) {
  const own = termDescriptor(item?.name);
  if (!own.forms.length) return false;
  const rivals = new Map();
  for (const other of known || []) {
    if (!other) continue;
    for (const form of rivalFormsOf(own, termDescriptor(other))) {
      const key = formKey(form);
      if (key && !rivals.has(key)) rivals.set(key, form);
    }
  }
  let rest = plain(text);
  for (const form of [...rivals.values()].sort((a, b) => squash(b).length - squash(a).length || plain(b).trim().length - plain(a).trim().length)) {
    rest = stripForm(rest, form);
  }
  return own.forms.some(form => found(rest, form));
}
/** A name too short to find by its letters (one character) or a formula (written many ways) needs the reviewer's confirmation. */
const checkable = item => item.kind !== 'formula' && squash(bareName(item.name)).length > 1;

/**
 * @param review the reviewer's answer ({ issues, checked? }) or null (the review failed: nothing can be claimed as checked).
 * @returns { round, reviewed, pass, covered: [item id], missing: [checklist item], blocking: [issue], issues: [issue with `alias` for the repair prompt] }
 */
export function judge(unit, draft, review, round) {
  const flagged = new Set((review?.issues || []).filter(issue => FLAGS.has(issue.kind) && issue.item).map(issue => issue.item));
  const confirmed = new Set(review?.checked || []), known = unit.checklist.map(item => item.name);
  const covered = [], missing = [];
  for (const item of unit.checklist) {
    const seen = checkable(item) ? mentions(draft.text, item, [...known, ...(item.longer || [])]) : confirmed.has(item.id);
    if (draft.claimed.includes(item.id) && seen && !flagged.has(item.id)) covered.push(item.id);
    else if (item.priority === 'must') missing.push(item);
  }
  const alias = new Map(unit.checklist.map(item => [item.id, item.alias]));
  const issues = (review?.issues || []).map(issue => ({ ...issue, ...(issue.item ? { alias: alias.get(issue.item) } : {}) }));
  for (const item of missing) if (!issues.some(issue => issue.item === item.id)) issues.push({ kind: 'missing', item: item.id, alias: item.alias, note: '' });
  const blocking = issues.filter(issue => BLOCKING.has(issue.kind));
  // A unit with no must item (a pass whose pages teach nothing listed) is only checked for what it claims; a POINT with none is never complete (bodyOf: unchecked).
  const must = unit.checklist.some(item => item.priority === 'must');
  return { round, reviewed: !!review, pass: !!review && !missing.length && !blocking.length, unchecked: !must, covered, missing, blocking, issues };
}

/** What a unit leaves open, as stored: the missing items by name, and the issues that still stand (a missing item's own issue is said by the list). */
export function openIssues(verdict, unit) {
  const name = new Map(unit.checklist.map(item => [item.id, item.name]));
  return { missing: verdict.missing.map(item => ({ id: item.id, name: item.name })),
    issues: [...(verdict.reviewed ? [] : [{ kind: 'unreviewed', note: '' }]),
      ...verdict.issues.filter(issue => issue.kind !== 'missing').map(issue => ({ kind: issue.kind, note: issue.note, ...(issue.item ? { name: name.get(issue.item) } : {}) }))] };
}
