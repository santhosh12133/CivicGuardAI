const { test } = require('node:test');
const assert = require('node:assert/strict');
const fixtures = require('../fixtures/closing-notes.json');
const { DEFAULT_RULES, RulesError, marksOf, parseRules, readNote } = require('../../src/services/noteReader');

// Closing notes are read by plain rules, and every answer shows the words it rests on.

const rules = parseRules(DEFAULT_RULES);
const read = (note) => readNote(note, rules);
const marked = (note) => read(note).marks.map(([start, end]) => note.slice(start, end));

test('the five answers', () => {
  assert.equal(read('Pothole filled with wet mix').reading, 'done');
  assert.equal(read('Will be attended soon').reading, 'still_to_do');
  assert.equal(read('This complaint comes under BWSSB').reading, 'other_agency');
  assert.equal(read('Please upload image').reading, 'cannot_act');
  assert.equal(read('closed').reading, 'no_detail');
  for (const empty of [null, undefined, '', '  ', '.', '!!!']) assert.deepEqual(read(empty), { reading: 'no_detail', agency: null, marks: [] });
});

test('the words that decided are marked, and the agency is named', () => {
  assert.deepEqual(marked('This complaint comes under BWSSB'), ['comes under', 'BWSSB']);
  assert.equal(read('This complaint comes under BWSSB').agency, 'BWSSB');
  assert.equal(read('complaint belongs to bda layout').agency, 'BDA');
  assert.equal(read('this road comes under Major Roads department').agency, 'Major roads wing');
  assert.equal(read('BWSSB work under progress, road work after that').agency, 'BWSSB');
  assert.equal(read('BWSSB work under progress, road work after that').reading, 'still_to_do');
  // Who finished the work does not matter.
  assert.deepEqual(read('resolved by bwssb').agency, null);
});

test('small spelling mistakes are forgiven, other words are not', () => {
  for (const note of ['resloved', 'atteneded', 'resaloved', 'rectfied', 'complited']) assert.equal(read(note).reading, 'done', note);
  assert.equal(read('attending').reading, 'still_to_do');
  assert.equal(read('involved').reading, 'no_detail');
});

test('"not resolved" is not "resolved"', () => {
  assert.equal(read('complaint has not been resolved').reading, 'still_to_do');
  assert.equal(read('problem not solved').reading, 'still_to_do');
});

test('Kannada notes', () => {
  assert.equal(read('ದೂರನ್ನು ನಿರ್ವಹಿಸಲಾಗಿದೆ').reading, 'done');
  assert.equal(read('ನಿಯಮಾನುಸಾರ ಕ್ರಮ ಕೈಗೊಳ್ಳಲಾಗುವುದು').reading, 'still_to_do');
  assert.equal(read('ಸದರಿ ದೂರು ನಮ್ಮ ವ್ಯಾಪ್ತಿಗೆ ಒಳಪಡುವುದಿಲ್ಲ').reading, 'other_agency');
  assert.equal(read('ಫೋನ್ ರಿಸೀವ್ ಮಾಡುತ್ತಿಲ್ಲ').reading, 'cannot_act');
  assert.deepEqual(marked('ದೂರನ್ನು ನಿರ್ವಹಿಸಲಾಗಿದೆ'), ['ನಿರ್ವಹಿಸಲಾಗಿದೆ']);
});

const accuracy = (sample) => sample.filter(([note, label]) => read(note).reading === label).length / sample.length;
test('real notes that the rules were not made from', () => {
  assert.ok(fixtures.english.length > 200 && fixtures.kannada.length > 60);
  assert.ok(accuracy(fixtures.english) >= 0.93, `English: ${accuracy(fixtures.english)}`);
  assert.ok(accuracy(fixtures.kannada) >= 0.8, `Kannada: ${accuracy(fixtures.kannada)}`);
  // What matters most: a doubtful closure is not taken for finished work.
  const doubtful = [...fixtures.english, ...fixtures.kannada].filter(([, label]) => label !== 'done');
  const missed = doubtful.filter(([note]) => read(note).reading === 'done');
  assert.ok(missed.length / doubtful.length <= 0.02, JSON.stringify(missed));
});

const refuses = (text, line, pattern) =>
  assert.throws(() => parseRules(text), (error) => error instanceof RulesError && error.line === line && pattern.test(error.message));
const FULL = '[Not our area]\nbelongs to\n[Cannot act]\nno photo\n[Work still to do]\nwill\n[Work done]\nresolved\n';
test('rules with a mistake are refused with the line', () => {
  parseRules(FULL);
  refuses('belongs to', 1, /heading/);
  refuses('[Wrok done]\nresolved', 1, /not a heading/);
  refuses(`${FULL}[Work done]\nfixed`, 9, /twice/);
  refuses(`${FULL}[Agencies]\nBWSSB`, 10, /BWSSB = /);
  refuses(`${FULL}...`, 9, /no word/);
  refuses('[Work done]\nresolved', 1, /no phrases under/);
  refuses('x'.repeat(70_000), 1, /too long/);
});

test('the order of the headings decides, stars and gaps work', () => {
  const swapped = parseRules('[Work done]\nresolved\n[Work still to do]\nwill\n[Cannot act]\nupload* ... photo*\n[Not our area]\nbelongs to\n');
  assert.equal(readNote('will be resolved', swapped).reading, 'done');
  assert.equal(readNote('uploaded no good photograph', swapped).reading, 'cannot_act');
  assert.equal(readNote('upload one two three four five six photo', swapped).reading, 'no_detail');
});

test('a very long note is read quickly', () => {
  const started = Date.now();
  read('upload not '.repeat(20_000));
  read('a'.repeat(60_000));
  assert.ok(Date.now() - started < 1000);
});

test('people see every place that speaks for the reading', () => {
  const shown = (note) => marksOf(note, rules).map(([start, end]) => note.slice(start, end));
  const note = 'Tender in process, work will start soon';
  assert.equal(marked(note).length, 1); // enough to decide
  assert.ok(shown(note).join(' ').includes('Tender') && shown(note).join(' ').includes('will'), shown(note).join('|'));
  assert.deepEqual(shown('Work comes under BWSSB'), ['comes under', 'BWSSB']);
  assert.deepEqual(shown('.'), []);
  for (const text of [note, 'not our ward, belongs to BDA, forwarded to BDA', 'ಕೆಲಸ ಪ್ರಗತಿಯಲ್ಲಿದೆ']) {
    const spans = marksOf(text, rules);
    spans.forEach(([start, end], i) => assert.ok(start < end && (!i || start >= spans[i - 1][1])));
  }
});
