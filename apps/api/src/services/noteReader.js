const fs = require('fs');
const path = require('path');

// Reads the closing notes in the city's files. No AI model: the rules are plain
// text that staff can read and change (src/data/note-rules.txt is the first
// version), and every answer comes with the words it rests on.

const DEFAULT_RULES = fs.readFileSync(path.join(__dirname, '../data/note-rules.txt'), 'utf8');

const READINGS = {
  done: 'Work done',
  still_to_do: 'Work still to do',
  other_agency: 'Not our area',
  no_detail: 'No useful detail',
  cannot_act: 'Cannot act',
};
// Headings in the rules, in lower case. "Agencies" lists names instead of phrases.
const HEADINGS = new Map([
  ...Object.entries(READINGS).filter(([id]) => id !== 'no_detail').map(([id, label]) => [label.toLowerCase(), id]),
  ['agencies', 'agencies'],
]);

const MAX_RULES_CHARS = 60_000;
const MAX_WORDS = 400; // of a note; longer ones are pasted letters
const GAP = 5;

// Words with their place in the original text. Kannada vowel signs are marks (\p{M});
// zero-width joiners inside a word are not separators.
const WORD = /[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}\u200c\u200d]*[\p{L}\p{M}\p{N}])?/gu;
const plain = (word) => word.normalize('NFC').replace(/[\u200c\u200d]/g, '').toLowerCase();
const wordsOf = (text) => {
  const words = [];
  for (const match of String(text || '').matchAll(WORD)) {
    words.push({ word: plain(match[0]), start: match.index, end: match.index + match[0].length });
    if (words.length === MAX_WORDS) break;
  }
  return words;
};

// ---------------------------------------------------------------- the rules

class RulesError extends Error {
  constructor(line, message) {
    super(`Line ${line}: ${message}`);
    this.line = line;
  }
}

const LATIN = /^[a-z]+$/;
/** One word of a phrase: { word } or { word, before, after } where a * stood. */
const toPart = (piece) => {
  const before = piece.startsWith('*');
  const after = piece.endsWith('*');
  const word = plain(piece.replace(/\*/g, ''));
  return { word, before, after, forgiving: !before && !after && word.length >= 6 && LATIN.test(word) };
};

const toPhrase = (text, line) => {
  const parts = [];
  let gap = false;
  for (const piece of text.replace(/\.{3}|…/g, ' ... ').split(/\s+/).filter(Boolean)) {
    if (piece === '...') {
      if (parts.length) gap = true;
      continue;
    }
    // "fix-pothole" is two words in a note as well.
    const pieces = piece.split(/[^\p{L}\p{M}\p{N}*\u200c\u200d]+/u).filter(Boolean);
    for (const item of pieces) {
      if (item.replace(/\*/g, '') === '') {
        // A star on its own: any one word.
        parts.push({ any: true, gap });
      } else {
        parts.push({ ...toPart(item), gap });
      }
      gap = false;
    }
  }
  if (!parts.some((part) => !part.any)) throw new RulesError(line, `"${text.trim()}" has no word to look for.`);
  return { text: text.trim(), parts };
};

/** Turns the plain text into rules. Throws a RulesError that names the line. */
const parseRules = (text) => {
  if (text.length > MAX_RULES_CHARS) throw new RulesError(1, 'The rules are too long.');
  const order = [];
  const phrases = { done: [], still_to_do: [], other_agency: [], cannot_act: [] };
  const agencies = [];
  let section = null;
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1;
    const content = raw.trim();
    if (!content || content.startsWith('#')) return;
    const heading = content.match(/^\[(.+)\]$/);
    if (heading) {
      section = HEADINGS.get(heading[1].trim().toLowerCase());
      if (!section) throw new RulesError(line, `"${heading[1]}" is not a heading. Use: ${[...Object.values(READINGS).filter((label) => label !== READINGS.no_detail), 'Agencies'].join(', ')}.`);
      if (section !== 'agencies') {
        if (order.includes(section)) throw new RulesError(line, `The heading "${heading[1]}" appears twice.`);
        order.push(section);
      }
      return;
    }
    if (!section) throw new RulesError(line, 'Write a heading such as [Work done] first.');
    if (section === 'agencies') {
      const [name, names] = content.split('=');
      if (!names || !name.trim()) throw new RulesError(line, 'Write an agency as: BWSSB = bwssb, water board');
      agencies.push({ name: name.trim().slice(0, 120), phrases: names.split(',').filter((item) => item.trim()).map((item) => toPhrase(item, line)) });
      return;
    }
    phrases[section].push(toPhrase(content, line));
  });
  for (const id of Object.keys(phrases)) {
    if (!phrases[id].length) throw new RulesError(1, `There are no phrases under [${READINGS[id]}].`);
  }
  const all = [...Object.values(phrases).flat(), ...agencies.flatMap((agency) => agency.phrases)];
  // A word that the rules know is never taken for a misspelling of another one.
  const known = new Set(all.flatMap((phrase) => phrase.parts.filter((part) => part.word).map((part) => part.word)));
  return { order, phrases, agencies, known, seen: new Map() };
};

// ---------------------------------------------------------------- matching

/** Whether a and b differ by at most `limit` letters added, lost, changed or swapped. */
const near = (a, b, limit) => {
  if (Math.abs(a.length - b.length) > limit) return false;
  let before = [];
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
      if (row[j] < best) best = row[j];
    }
    if (best > limit) return false;
    before = previous;
    previous = row;
  }
  return previous[b.length] <= limit;
};

const fits = (part, word, known) => {
  if (part.any) return true;
  if (part.before && part.after) return word.includes(part.word);
  if (part.before) return word.endsWith(part.word);
  if (part.after) return word.startsWith(part.word);
  if (word === part.word) return true;
  return part.forgiving && word.length >= 5 && LATIN.test(word) && !known.has(word) && near(word, part.word, part.word.length >= 8 ? 2 : 1);
};

/** Where a phrase stands in the words: [first, last] or null. */
const find = ({ parts }, words, known) => {
  const from = (partIndex, wordIndex) => {
    if (partIndex === parts.length) return wordIndex - 1;
    const furthest = parts[partIndex].gap ? wordIndex + GAP : wordIndex;
    for (let i = wordIndex; i <= furthest && i < words.length; i += 1) {
      if (fits(parts[partIndex], words[i].word, known)) {
        const last = from(partIndex + 1, i + 1);
        if (last !== null) return last;
      }
    }
    return null;
  };
  for (let i = 0; i < words.length; i += 1) {
    if (fits(parts[0], words[i].word, known)) {
      const last = from(1, i + 1);
      if (last !== null) return [i, last];
    }
  }
  return null;
};

/**
 * @returns {{ reading, agency: string|null, marks: [number, number][] }}
 *   `marks` are the places in the note that decided, as [start, end).
 */
const readNote = (note, rules) => {
  const words = wordsOf(note);
  const key = words.map((item) => item.word).join(' ');
  const mark = (spans) => spans.map(([first, last]) => [words[first].start, words[last].end]);
  const cached = rules.seen.get(key);
  if (cached) return { reading: cached.reading, agency: cached.agency, marks: mark(cached.spans) };

  let agency = null;
  let agencySpan = null;
  for (const item of rules.agencies) {
    const span = item.phrases.map((phrase) => find(phrase, words, rules.known)).filter(Boolean).sort((a, b) => a[0] - b[0])[0];
    // The one named first in the note.
    if (span && (!agencySpan || span[0] < agencySpan[0])) {
      agency = item.name;
      agencySpan = span;
    }
  }
  let reading = null;
  let spans = [];
  for (const section of rules.order) {
    for (const phrase of rules.phrases[section]) {
      const span = find(phrase, words, rules.known);
      if (span) {
        reading = section;
        spans = [span];
        break;
      }
    }
    if (reading) break;
  }
  if (!reading) reading = agency ? 'other_agency' : 'no_detail';
  // Who finished the work doesn't matter; who still has to do it does.
  if (reading === 'done') agency = null;
  if (agency) spans.push(agencySpan);

  const result = { reading, agency, spans };
  // The same few thousand notes are used again and again.
  if (rules.seen.size < 50_000) rules.seen.set(key, result);
  return { reading, agency, marks: mark(spans) };
};

/**
 * For people: every place that speaks for the reading, not only the first one
 * found. Slower, so not used while a file is read.
 */
const marksOf = (note, rules) => {
  const words = wordsOf(note);
  const { reading, marks } = readNote(note, rules);
  const all = [...marks];
  for (const phrase of rules.phrases[reading] || []) {
    const span = find(phrase, words, rules.known);
    if (span) all.push([words[span[0]].start, words[span[1]].end]);
  }
  const joined = [];
  for (const [start, end] of all.sort((a, b) => a[0] - b[0] || b[1] - a[1])) {
    const last = joined[joined.length - 1];
    if (last && start < last[1]) last[1] = Math.max(last[1], end);
    else joined.push([start, end]);
  }
  return joined;
};

module.exports = { marksOf, DEFAULT_RULES, READINGS, MAX_RULES_CHARS, RulesError, parseRules, readNote };
