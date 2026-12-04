/* OMML -> LaTeX correctness & KaTeX throwOnError regression suite (#2042).
   Every test verifies real ommlToLatex / formatOmml / extractOffice output and
   renders the resulting LaTeX through real KaTeX with { throwOnError: true }. */

import test from 'node:test';
import assert from 'node:assert/strict';
import katex from 'katex';
import { parseXml } from '../lib/office/xml.js';
import { formatOmml, ommlToLatex } from '../lib/office/omml.js';
import { extractOffice } from '../lib/office/index.js';
import { docxFile } from './helpers/office.mjs';

const M_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const STRICT_M_NS = 'http://purl.oclc.org/ooxml/officeDocument/math';
const STRICT_W_NS = 'http://purl.oclc.org/ooxml/wordprocessingml/main';

const mRun = text => `<m:r><m:t>${text}</m:t></m:r>`;
const mNor = text => `<m:r><m:rPr><m:nor/></m:rPr><m:t xml:space="preserve">${text}</m:t></m:r>`;
const convert = xml => ommlToLatex(parseXml(`<m:oMath xmlns:m="${M_NS}" xmlns:w="${W_NS}">${xml}</m:oMath>`));

function assertValidKatex(latex, { displayMode = false } = {}) {
  assert.equal(typeof latex, 'string');
  assert.ok(latex.length > 0, 'expected non-empty LaTeX');
  const html = katex.renderToString(latex, { displayMode, throwOnError: true, strict: 'ignore' });
  assert.ok(html.includes('katex'), 'expected KaTeX markup');
  return html;
}

test('1. Math text escapes %, #, &, $, \\ while keeping MATH_SYMBOLS and matrix/delimiter structure intact', () => {
  const pct = convert(mRun('50% + x'));
  assert.equal(pct, '50\\% + x');
  const pctHtml = assertValidKatex(pct);
  assert.match(pctHtml, /\+/);
  assert.match(pctHtml, /x/);

  const hash = convert(mRun('a # b'));
  assert.equal(hash, 'a \\# b');
  assertValidKatex(hash);

  const amp = convert(mRun('a &amp; b'));
  assert.equal(amp, 'a \\& b');
  assertValidKatex(amp);

  const dollar = convert(mRun('$5 + x'));
  assert.equal(dollar, '\\$5 + x');
  assertValidKatex(dollar);

  const setDiffSpaced = convert(mRun('A \\ B'));
  assert.equal(setDiffSpaced, 'A \\backslash B');
  assertValidKatex(setDiffSpaced);

  const setDiffTight = convert(mRun('A\\B'));
  assert.equal(setDiffTight, 'A\\backslash B');
  assertValidKatex(setDiffTight);

  // Bare/repeated ^, _, and ~ in literal math text must also escape safely rather than triggering KaTeX ParseError.
  const allTenSpecials = convert(mRun('a % # &amp; $ \\ ^ ~ _ { } b'));
  assert.equal(allTenSpecials, 'a \\% \\# \\& \\$ \\backslash \\text{\\textasciicircum{}} \\text{\\textasciitilde{}} \\_ \\{ \\} b');
  assertValidKatex(allTenSpecials);
  assertValidKatex(convert(mRun('^')));
  assertValidKatex(convert(mRun('a_b_c')));

  const mixed = convert(mRun('α + {50%} ≤ $10'));
  assert.equal(mixed, '\\alpha + \\{50\\%\\} \\le \\$10');
  assertValidKatex(mixed);

  // Literal & inside a matrix cell must escape as \& rather than splitting into an extra column.
  const matrixWithAmp = convert(
    `<m:m><m:mr><m:e>${mRun('a &amp; b')}</m:e><m:e>${mRun('c')}</m:e></m:mr><m:mr><m:e>${mRun('d')}</m:e><m:e>${mRun('e')}</m:e></m:mr></m:m>`,
  );
  assert.equal(matrixWithAmp, '\\begin{matrix} a \\& b & c \\\\ d & e \\end{matrix}');
  assertValidKatex(matrixWithAmp);

  // Delimiter sepChr containing & or % must escape safely.
  const delimSep = convert(
    `<m:d><m:dPr><m:sepChr m:val="&amp;"/></m:dPr><m:e>${mRun('x')}</m:e><m:e>${mRun('y')}</m:e></m:d>`,
  );
  assert.equal(delimSep, '\\left( x \\& y \\right)');
  assertValidKatex(delimSep);
});

test('2. Normal text (<m:nor/>) escapes \\, ^, ~, {, }, #, $, %, &, _ safely for KaTeX', () => {
  const fullSpecials = convert(mNor('a^b ~ 100% \\ c'));
  assert.equal(fullSpecials, '\\text{a\\textasciicircum{}b \\textasciitilde{} 100\\% \\textbackslash{} c}');
  assertValidKatex(fullSpecials);

  const bracesAndMore = convert(mNor('{d} # $ &amp; _'));
  assert.equal(bracesAndMore, '\\text{\\{d\\} \\# \\$ \\& \\_}');
  assertValidKatex(bracesAndMore);

  const percentNum = convert(mNor('100%'));
  assert.equal(percentNum, '\\text{100\\%}');
  assertValidKatex(percentNum);

  const hyphenated = convert(mNor('case-1'));
  assert.equal(hyphenated, '\\text{case-1}');
  assertValidKatex(hyphenated);

  const chinesePhrase = convert(mNor('当 x > 0'));
  assert.equal(chinesePhrase, '\\text{当 x > 0}');
  assertValidKatex(chinesePhrase);

  const singleHan = convert(mNor('总'));
  assert.equal(singleHan, '\\text{总}');
  assertValidKatex(singleHan);

  // Single dangerous LaTeX characters under <m:nor/> must not emit bare ^ or _ that crash KaTeX.
  for (const ch of ['^', '_', '~', '\\', '%']) {
    const out = convert(mNor(ch));
    assertValidKatex(out);
  }

  // Single pure math symbol or single variable remains clean math output.
  assert.equal(convert(mNor('α')), '\\alpha');
  assert.equal(convert(mNor('x')), 'x');
});

test('3. Delimiters map valid/full-width TeX delimiters, degrade non-TeX delimiters safely, and handle Word m:d+m:eqArr cases', () => {
  // Full-width & arrow TeX equivalents.
  assert.equal(convert(`<m:d><m:dPr><m:begChr m:val="（"/><m:endChr m:val="）"/></m:dPr><m:e>${mRun('x')}</m:e></m:d>`), '\\left( x \\right)');
  assert.equal(convert(`<m:d><m:dPr><m:begChr m:val="［"/><m:endChr m:val="］"/></m:dPr><m:e>${mRun('x')}</m:e></m:d>`), '\\left[ x \\right]');
  assert.equal(convert(`<m:d><m:dPr><m:begChr m:val="｛"/><m:endChr m:val="｝"/></m:dPr><m:e>${mRun('x')}</m:e></m:d>`), '\\left\\{ x \\right\\}');
  assert.equal(convert(`<m:d><m:dPr><m:begChr m:val="｜"/><m:endChr m:val="｜"/></m:dPr><m:e>${mRun('x')}</m:e></m:d>`), '\\left| x \\right|');
  assert.equal(convert(`<m:d><m:dPr><m:begChr m:val="∥"/><m:endChr m:val="∥"/></m:dPr><m:e>${mRun('x')}</m:e></m:d>`), '\\left\\| x \\right\\|');
  assert.equal(convert(`<m:d><m:dPr><m:begChr m:val="〈"/><m:endChr m:val="〉"/></m:dPr><m:e>${mRun('x')}</m:e></m:d>`), '\\left\\langle x \\right\\rangle');
  assert.equal(convert(`<m:d><m:dPr><m:begChr m:val="《"/><m:endChr m:val="》"/></m:dPr><m:e>${mRun('x')}</m:e></m:d>`), '\\left\\langle x \\right\\rangle');
  assert.equal(convert(`<m:d><m:dPr><m:begChr m:val="/"/><m:endChr m:val="\\"/></m:dPr><m:e>${mRun('x')}</m:e></m:d>`), '\\left/ x \\right\\backslash');
  assert.equal(convert(`<m:d><m:dPr><m:begChr m:val="↑"/><m:endChr m:val="↓"/></m:dPr><m:e>${mRun('x')}</m:e></m:d>`), '\\left\\uparrow x \\right\\downarrow');
  assert.equal(convert(`<m:d><m:dPr><m:begChr m:val="⇑"/><m:endChr m:val="⇓"/></m:dPr><m:e>${mRun('x')}</m:e></m:d>`), '\\left\\Uparrow x \\right\\Downarrow');
  assert.equal(convert(`<m:d><m:dPr><m:begChr m:val="↕"/><m:endChr m:val="⇕"/></m:dPr><m:e>${mRun('x')}</m:e></m:d>`), '\\left\\updownarrow x \\right\\Updownarrow');

  for (const [beg, end] of [['（', '）'], ['［', '］'], ['｛', '｝'], ['｜', '｜'], ['∥', '∥'], ['〈', '〉'], ['/', '\\'], ['↑', '↓'], ['⇑', '⇓'], ['↕', '⇕']]) {
    assertValidKatex(convert(`<m:d><m:dPr><m:begChr m:val="${beg}"/><m:endChr m:val="${end}"/></m:dPr><m:e>${mRun('x')}</m:e></m:d>`));
  }

  // Non-TeX delimiters must never emit invalid \left【 ... \right】.
  const lenticular = convert(`<m:d><m:dPr><m:begChr m:val="【"/><m:endChr m:val="】"/></m:dPr><m:e>${mRun('x+1')}</m:e></m:d>`);
  assert.equal(lenticular, '\\text{【} x+1 \\text{】}');
  assertValidKatex(lenticular);

  const guillemet = convert(`<m:d><m:dPr><m:begChr m:val="«"/><m:endChr m:val="»"/></m:dPr><m:e>${mRun('x')}</m:e></m:d>`);
  assert.equal(guillemet, '\\text{«} x \\text{»}');
  assertValidKatex(guillemet);

  const ratioDelim = convert(`<m:d><m:dPr><m:begChr m:val="∶"/><m:endChr m:val="∶"/></m:dPr><m:e>${mRun('a')}</m:e></m:d>`);
  assert.equal(ratioDelim, '\\text{∶} a \\text{∶}');
  assertValidKatex(ratioDelim);

  const multiChar = convert(`<m:d><m:dPr><m:begChr m:val="[["/><m:endChr m:val="]]"/></m:dPr><m:e>${mRun('x')}</m:e></m:d>`);
  assert.equal(multiChar, '\\text{[[} x \\text{]]}');
  assertValidKatex(multiChar);

  // Asymmetric mixed delimiters (one TeX, one non-TeX or empty) must not leave dangling \left or \right.
  for (const [beg, end] of [['【', ')'], ['{', '】'], ['↑', '】'], ['【', ''], ['', '】']]) {
    const out = convert(`<m:d><m:dPr><m:begChr m:val="${beg}"/><m:endChr m:val="${end}"/></m:dPr><m:e>${mRun('x+1')}</m:e></m:d>`);
    assert.doesNotMatch(out, /\\left|\\right/);
    assertValidKatex(out);
  }

  // Word piecewise function: m:d with begChr="{", endChr="" wrapping single m:eqArr (with optional m:argPr).
  const piecewise = convert(
    `<m:d>
      <m:dPr><m:begChr m:val="{"/><m:endChr m:val=""/></m:dPr>
      <m:e>
        <m:argPr><m:argSz m:val="0"/></m:argPr>
        <m:eqArr>
          <m:e>${mRun('x')}${mNor(', if ')}${mRun('x≥0')}</m:e>
          <m:e>${mRun('-x')}${mNor(', if ')}${mRun('x&lt;0')}</m:e>
        </m:eqArr>
      </m:e>
    </m:d>`,
  );
  assert.equal(piecewise, '\\begin{cases} x\\text{, if }x\\ge0 \\\\ -x\\text{, if }x<0 \\end{cases}');
  assertValidKatex(piecewise, { displayMode: true });
});

test('4. Standard <m:nor/> function names (sin, cos, lim, max, log, etc.) render as LaTeX operators', () => {
  const sinNor = convert(`<m:func><m:fName>${mNor('sin')}</m:fName><m:e>${mRun('x')}</m:e></m:func>`);
  assert.equal(sinNor, '\\sin x');
  assertValidKatex(sinNor);

  const limNor = convert(`<m:limLow><m:e>${mNor('lim')}</m:e><m:lim>${mRun('n→∞')}</m:lim></m:limLow>`);
  assert.equal(limNor, '\\lim_{n\\to\\infty}');
  assertValidKatex(limNor);

  // Full Word encoding of \lim_{n \to \infty} \sin x with <m:nor/> on both lim and sin.
  const limSin = convert(
    `<m:func>
      <m:fName>
        <m:limLow>
          <m:e>${mNor('lim')}</m:e>
          <m:lim>${mRun('n→∞')}</m:lim>
        </m:limLow>
      </m:fName>
      <m:e>
        <m:func>
          <m:fName>${mNor('sin')}</m:fName>
          <m:e>${mRun('x')}</m:e>
        </m:func>
      </m:e>
    </m:func>`,
  );
  assert.equal(limSin, '\\lim_{n\\to\\infty}\\sin x');
  assertValidKatex(limSin);

  // Trailing whitespace inside <m:nor/> function name & split runs.
  const cosSpaced = convert(`<m:func><m:fName>${mNor('cos ')}</m:fName><m:e>${mRun('θ')}</m:e></m:func>`);
  assert.equal(cosSpaced, '\\cos\\theta');
  assertValidKatex(cosSpaced);

  const splitLim = convert(`<m:limLow><m:e>${mNor('l')}${mNor('im')}</m:e><m:lim>${mRun('x→0')}</m:lim></m:limLow>`);
  assert.equal(splitLim, '\\lim_{x\\to0}');
  assertValidKatex(splitLim);

  // max, log_2 x, lcm, mod all render cleanly in KaTeX.
  const maxLim = convert(`<m:limLow><m:e>${mNor('max')}</m:e><m:lim>${mRun('i')}</m:lim></m:limLow>`);
  assert.equal(maxLim, '\\max_{i}');
  assertValidKatex(maxLim);

  const logBase2 = convert(
    `<m:func><m:fName><m:sSub><m:e>${mNor('log')}</m:e><m:sub>${mRun('2')}</m:sub></m:sSub></m:fName><m:e>${mRun('x')}</m:e></m:func>`,
  );
  assert.equal(logBase2, '\\log_{2}x');
  assertValidKatex(logBase2);

  const lcmFunc = convert(`<m:func><m:fName>${mNor('lcm')}</m:fName><m:e><m:d><m:e>${mRun('a,b')}</m:e></m:d></m:e></m:func>`);
  assertValidKatex(lcmFunc);

  const modStandalone = convert(mNor('mod'));
  assertValidKatex(modStandalone);

  // Non-standard <m:nor/> operator names stay in \text{...} / \underset{...}{\text{...}}.
  const customLim = convert(`<m:limLow><m:e>${mNor('argmin')}</m:e><m:lim>${mRun('x')}</m:lim></m:limLow>`);
  assert.equal(customLim, '\\underset{x}{\\text{argmin}}');
  assertValidKatex(customLim);
});

test('5. Transparent Word wrappers (w:ins, w:sdt, w:smartTag, w:hyperlink, w:moveTo, w:customXml) unwrap while w:del/w:moveFrom/meta stay ignored', () => {
  const tracked = convert(
    `<w:ins w:id="1">${mRun('a+')}</w:ins>`
    + `<w:del w:id="2">${mRun('DELETED')}</w:del>`
    + `<w:sdt><w:sdtPr><w:alias w:val="ShouldNotAppear"/></w:sdtPr><w:sdtContent>${mRun('b+')}</w:sdtContent></w:sdt>`
    + `<w:smartTag>${mRun('c+')}</w:smartTag>`
    + `<w:hyperlink>${mRun('d+')}</w:hyperlink>`
    + `<w:moveFrom w:id="3">${mRun('OLD')}</w:moveFrom>`
    + `<w:moveTo w:id="4">${mRun('e+')}</w:moveTo>`
    + `<w:customXml>${mRun('f')}</w:customXml>`
    + `<m:ctrlPr><w:rPr/></m:ctrlPr>`,
  );
  assert.equal(tracked, 'a+b+c+d+e+f');
  assert.doesNotMatch(tracked, /DELETED|OLD|ShouldNotAppear/);
  assertValidKatex(tracked);

  // Tracked insertion inside fraction numerator and function name replacement.
  const trackedFrac = convert(
    `<m:f><m:num><w:ins>${mRun('1')}</w:ins><w:del>${mRun('9')}</w:del></m:num><m:den><w:sdt><w:sdtContent>${mRun('2')}</w:sdtContent></w:sdt></m:den></m:f>`,
  );
  assert.equal(trackedFrac, '\\frac{1}{2}');
  assertValidKatex(trackedFrac);

  const trackedFn = convert(
    `<m:func><m:fName><w:del>${mNor('cos')}</w:del><w:ins>${mNor('sin')}</w:ins></m:fName><m:e>${mRun('x')}</m:e></m:func>`,
  );
  assert.equal(trackedFn, '\\sin x');
  assertValidKatex(trackedFn);

  // m:oMathPara containing a direct m:oMath and a w:ins-wrapped m:oMath.
  const para = formatOmml(parseXml(
    `<m:oMathPara xmlns:m="${M_NS}" xmlns:w="${W_NS}">`
    + `<m:oMath>${mRun('x=1')}</m:oMath>`
    + `<w:ins><m:oMath>${mRun('y=2')}</m:oMath></w:ins>`
    + `<w:del><m:oMath>${mRun('z=9')}</m:oMath></w:del>`
    + '</m:oMathPara>',
  ));
  assert.equal(para, '$$x=1 \\\\ y=2$$');
  assertValidKatex(para.slice(2, -2), { displayMode: true });

  // Strict OOXML namespace equivalents unwrap identically.
  const strictTracked = ommlToLatex(parseXml(
    `<math:oMath xmlns:math="${STRICT_M_NS}" xmlns:wml="${STRICT_W_NS}">`
    + '<wml:ins><math:r><math:t>x+1</math:t></math:r></wml:ins>'
    + '<wml:del><math:r><math:t>NO</math:t></math:r></wml:del>'
    + '</math:oMath>',
  ));
  assert.equal(strictTracked, 'x+1');
  assertValidKatex(strictTracked);
});

test('6. m:groupChr renders arrow group characters as over/under arrows and keeps overbrace/underbrace for braces', () => {
  const cases = [
    ['→', 'top', '\\overrightarrow{AB}'],
    ['→', 'bot', '\\underrightarrow{AB}'],
    ['\u20d7', 'top', '\\overrightarrow{AB}'],
    ['\u20d7', 'bot', '\\underrightarrow{AB}'],
    ['←', 'top', '\\overleftarrow{AB}'],
    ['←', 'bot', '\\underleftarrow{AB}'],
    ['\u20d6', 'top', '\\overleftarrow{AB}'],
    ['\u20d6', 'bot', '\\underleftarrow{AB}'],
    ['↔', 'top', '\\overleftrightarrow{AB}'],
    ['↔', 'bot', '\\underleftrightarrow{AB}'],
    ['\u20e1', 'top', '\\overleftrightarrow{AB}'],
    ['\u20e1', 'bot', '\\underleftrightarrow{AB}'],
    ['⏞', 'top', '\\overbrace{AB}'],
    ['⏟', 'bot', '\\underbrace{AB}'],
  ];
  for (const [chr, pos, expected] of cases) {
    const out = convert(
      `<m:groupChr><m:groupChrPr><m:chr m:val="${chr}"/><m:pos m:val="${pos}"/></m:groupChrPr><m:e>${mRun('AB')}</m:e></m:groupChr>`,
    );
    assert.equal(out, expected, `groupChr chr=${JSON.stringify(chr)} pos=${pos}`);
    assertValidKatex(out);
  }

  // Omitted m:pos defaults to bot per ECMA-376 §22.1.2.83; omitted m:chr defaults to underbrace.
  assert.equal(
    convert(`<m:groupChr><m:groupChrPr><m:chr m:val="→"/></m:groupChrPr><m:e>${mRun('v')}</m:e></m:groupChr>`),
    '\\underrightarrow{v}',
  );
  assert.equal(
    convert(`<m:groupChr><m:e>${mRun('a+b')}</m:e></m:groupChr>`),
    '\\underbrace{a+b}',
  );
});

test('7. End-to-end DOCX extraction produces KaTeX-valid formulas across all 6 hardened OMML constructs', async () => {
  const docxBody = `
    <w:p xmlns:m="${M_NS}">
      <w:r><w:t xml:space="preserve">Formula: </w:t></w:r>
      <m:oMath>
        <w:ins>${mRun('50% + ')}</w:ins>
        <m:func><m:fName>${mNor('sin')}</m:fName><m:e>${mRun('x')}</m:e></m:func>
        <m:d><m:dPr><m:begChr m:val="【"/><m:endChr m:val="】"/></m:dPr><m:e>${mNor('a^b ~ \\ c')}</m:e></m:d>
        <m:groupChr><m:groupChrPr><m:chr m:val="→"/><m:pos m:val="top"/></m:groupChrPr><m:e>${mRun('AB')}</m:e></m:groupChr>
      </m:oMath>
    </w:p>
  `;
  const res = await extractOffice(docxFile(docxBody), { format: 'docx', filename: 'hardened-omml.docx' });
  const text = res.sources[0].text;
  const match = text.match(/Formula: \$(.+)\$/);
  assert.ok(match, `expected inline math in extracted DOCX text: ${text}`);
  assertValidKatex(match[1]);
});
