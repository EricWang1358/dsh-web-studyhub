import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_SUBTITLE_BYTES } from '../lib/audio-formats.js';
import { prepareSubtitles } from '../lib/subtitle-job.js';
import { clockLabel, cueParagraphs, parseSubtitles } from '../lib/subtitles.js';
import { applyCorrections, buildDocuments } from '../lib/transcript.js';

const bilibili = `[00:00:00.080] 朋友们唉
[00:00:01.900] 今天有点情绪低落
[00:00:03.700] 被OpenAI这个开发者日搞了
[00:01:09.550] 就连deep sk也涨价了
[00:01:11.770] 而这次OpenAI连演都不演了`;
const mixed = `[00:00:00.000] Hey ChatGPT, how's it going?
[00:00:01.640] Hey there, I'm doing great. Thanks for asking.
[00:00:29.280] 当然,我喜欢帮助。
[00:00:30.780] 让我认识哪个语言,我们可以试试。
[00:05:59.969] 所以,要说明,没有 robot扇子吗?
[00:06:39.864] 下文字幕。
[00:07:09.864] In the fun context of all the hex and the playful robot uprising jokes, I'm going to say a big enthusiastic yes.`;

test('timestamped lines: the next line ends a cue, Chinese AI subtitles are joined with commas', () => {
  const cues = parseSubtitles(bilibili, 'lecture.txt');
  assert.equal(cues.length, 5); assert.equal(cues[0].start, 0.08); assert.equal(cues[0].end, 1.9);
  const { paragraphs, labels, seconds } = cueParagraphs(cues, { target: 30, pause: 4 });
  assert.deepEqual(labels, ['[0:00]', '[1:09]'], 'a long pause starts a new paragraph');
  assert.equal(paragraphs[0], '朋友们唉，今天有点情绪低落，被OpenAI这个开发者日搞了');
  assert.equal(seconds, 77, 'the last cue ends by its estimated speaking time');
});

test('mixed-language lines keep their own punctuation and spacing', () => {
  const { paragraphs, labels } = cueParagraphs(parseSubtitles(mixed, 'chat.txt'), { target: 60, pause: 10 });
  assert.equal(paragraphs[0], "Hey ChatGPT, how's it going? Hey there, I'm doing great. Thanks for asking.");
  assert.equal(paragraphs[1], '当然,我喜欢帮助。让我认识哪个语言,我们可以试试。');
  assert.equal(paragraphs[2], '所以,要说明,没有 robot扇子吗?下文字幕。', 'a short fragment is not left on its own');
  assert.deepEqual(labels, ['[0:00]', '[0:29]', '[5:59]', '[7:09]']);
});

test('SRT, WebVTT and Bilibili BCC JSON give the same cues', () => {
  const srt = '1\r\n00:00:01,500 --> 00:00:03,000\r\n第一句\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\n<i>第二句</i>\r\n';
  const vtt = 'WEBVTT\n\n00:01.500 --> 00:03.000 align:start\n第一句\n\n00:03.000 --> 00:04.000\n第二句\n';
  const bcc = JSON.stringify({ font_size: 0.4, body: [{ from: 1.5, to: 3, content: '第一句' }, { from: 3, to: 4, content: '第二句' }] });
  const expected = [{ start: 1.5, end: 3, text: '第一句' }, { start: 3, end: 4, text: '第二句' }];
  assert.deepEqual(parseSubtitles(srt, 'a.srt'), expected);
  assert.deepEqual(parseSubtitles(vtt, 'a.vtt'), expected);
  assert.deepEqual(parseSubtitles('﻿' + bcc, 'a.json'), expected);
  assert.throws(() => parseSubtitles('just some notes', 'a.txt'), /没有找到带时间戳的字幕/);
  assert.throws(() => parseSubtitles('{"x":1}', 'a.json'), /缺少 body/);
  assert.equal(clockLabel(3725.2), '[1:02:05]');
});

test('a Latin word written between Chinese characters is still a whole word, but not inside a longer Latin word', () => {
  const fix = (text, wrong, right, context) => applyCorrections(text, [{ wrong, right, context, confidence: 'high' }]);
  assert.equal(fix('就连deep sk也涨价了', 'deep sk', 'DeepSeek', '就连deep sk也涨价了').text, '就连DeepSeek也涨价了');
  assert.equal(fix('GPU6pro每周', 'GPU6pro', 'GPT-5 Pro', 'GPU6pro每周').applied.length, 1);
  assert.equal(fix('the patients were', 'patient', 'partition', 'the patients were').skipped[0].skipped, 'context-mismatch');
  assert.equal(fix('naïvepatient', 'patient', 'partition', 'naïvepatient').skipped[0].skipped, 'context-mismatch');
});

test('start times lead both paragraphs of a bilingual pair', () => {
  const [text] = buildDocuments({ filename: 'x', titleEn: 'X', parts: [{ titleZh: '一', titleEn: 'One', labels: ['[0:00]', '[1:09]'],
    chinese: ['朋友们', '涨价了'], english: ['Friends', 'Prices rose'], sourceLanguage: 'zh' }] });
  assert.match(text, /【中文原文】\n\[0:00\] 朋友们\n\n\[1:09\] 涨价了\n\n【英文对照】\n\[0:00\] Friends\n\n\[1:09\] Prices rose/);
});

test('consecutive SRT and WebVTT cues without blank lines split cleanly without dropping numeric text or VTT metadata blocks', () => {
  const blanklessSrt = [
    '1',
    '00:00:01,000 --> 00:00:02,000',
    'The answer is',
    '42',
    'for everything',
    '2',
    '00:00:03,000 --> 00:00:04,000',
    '42',
    '3',
    '00:00:05,000 --> 00:00:06,000',
    'A --> B',
    '4',
    '00:00:07,000 --> 00:00:08,000',
    '42',
  ].join('\n');
  assert.deepEqual(parseSubtitles(blanklessSrt, 'blankless.srt'), [
    { start: 1, end: 2, text: 'The answer is 42 for everything' },
    { start: 3, end: 4, text: '42' },
    { start: 5, end: 6, text: 'A --> B' },
    { start: 7, end: 8, text: '42' },
  ]);

  const vtt = [
    'WEBVTT - Lecture',
    'Kind: captions',
    '',
    'NOTE ignored comment with 00:00:00.500 --> 00:00:01.000',
    '',
    'STYLE',
    '::cue { color: white; }',
    '',
    'REGION',
    'id:bottom',
    '',
    '00:00:01.000 --> 00:00:02.000 align:start',
    'First cue',
    '00:00:03.000 --> 00:00:04.000',
    '42',
    '00:00:05.000 --> 00:00:06.000',
    'Second cue',
    '',
    '00:00:07.000 --> 00:00:08.000',
    '99',
  ].join('\n');
  assert.deepEqual(parseSubtitles(vtt, 'blankless.vtt'), [
    { start: 1, end: 2, text: 'First cue' },
    { start: 3, end: 4, text: '42' },
    { start: 5, end: 6, text: 'Second cue' },
    { start: 7, end: 8, text: '99' },
  ]);
});

test('cueParagraphs handles 150,000 cues under MAX_SUBTITLE_BYTES without call stack overflow', () => {
  const lines = [];
  for (let i = 0; i < 150_000; i++) {
    const h = Math.floor(i / 3600);
    const m = Math.floor((i % 3600) / 60);
    const s = i % 60;
    const stamp = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    lines.push(`[${stamp}] a`);
  }
  const raw = lines.join('\n');
  assert.ok(raw.length < MAX_SUBTITLE_BYTES);
  const cues = parseSubtitles(raw, 'long.txt');
  assert.equal(cues.length, 150_000);
  const result = cueParagraphs(cues);
  assert.ok(result.paragraphs.length > 0);
  assert.equal(result.labels.length, result.paragraphs.length);
  assert.ok(Number.isFinite(result.seconds) && result.seconds >= 149_999);
  const prepared = prepareSubtitles({ text: raw, filename: 'long.txt' });
  assert.equal(prepared.cues, 150_000);
  assert.equal(prepared.seconds, result.seconds);
});

test('cueParagraphs and clockLabel handle non-finite and negative timestamps safely', () => {
  assert.deepEqual(cueParagraphs([]), { paragraphs: [], labels: [], seconds: 0 });
  assert.equal(clockLabel(Number.NaN), '[0:00]');
  assert.equal(clockLabel(Number.POSITIVE_INFINITY), '[0:00]');
  assert.equal(clockLabel(-5), '[0:00]');

  const nonFinite = cueParagraphs([
    { start: 1, end: Number.NaN, text: 'first' },
    { start: 2, end: Number.POSITIVE_INFINITY, text: 'second' },
    { start: 3, end: Number.NEGATIVE_INFINITY, text: 'third' },
    { start: 4, end: 12.6, text: 'fourth' },
  ]);
  assert.equal(nonFinite.seconds, 13);

  const allBad = cueParagraphs([
    { start: -5, end: -2, text: 'neg' },
    { start: Number.NaN, end: Number.NaN, text: 'nan' },
    { start: Number.POSITIVE_INFINITY, end: Number.POSITIVE_INFINITY, text: 'inf' },
  ]);
  assert.equal(allBad.seconds, 0);
  assert.deepEqual(allBad.labels, ['[0:00]']);

  const hugeHour = '9'.repeat(400);
  assert.throws(() => parseSubtitles(`${hugeHour}:00:00,000 --> 00:00:01,000\nx`, 'a.srt'), /没有找到带时间戳的字幕/);
  assert.throws(() => parseSubtitles(`[${hugeHour}:00:00] x`, 'a.txt'), /没有找到带时间戳的字幕/);
  assert.deepEqual(
    parseSubtitles(`${hugeHour}:00:00,000 --> 00:00:01,000\nskip\n\n00:00:01,000 --> 00:00:02,000\nkeep`, 'mix.srt'),
    [{ start: 1, end: 2, text: 'keep' }],
  );

  const nonFiniteGap = cueParagraphs([
    { start: 0, end: Number.NEGATIVE_INFINITY, text: 'a'.repeat(250) },
    { start: 5, end: 6, text: 'next' },
    { start: Number.POSITIVE_INFINITY, end: 7, text: 'tail' },
  ], { target: 600, pause: 4 });
  assert.equal(nonFiniteGap.paragraphs.length, 1);
  assert.equal(nonFiniteGap.seconds, 7);
});
