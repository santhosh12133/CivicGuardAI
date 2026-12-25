const { Setting } = require('../models');
const { DEFAULT_RULES, parseRules } = require('./noteReader');

const NOTE_RULES = 'note_rules';

const getSetting = async (key) => (await Setting.findByPk(key))?.value ?? null;
const setSetting = async (key, value, { userId, transaction } = {}) => {
  await Setting.upsert({ key, value, updated_by: userId || null }, { transaction });
};

let cached = { text: null, rules: null };
/** The rules in use: the city's own, or the ones that come with CivicFix. */
const noteRules = async () => {
  const stored = await getSetting(NOTE_RULES);
  const text = stored?.text || DEFAULT_RULES;
  if (cached.text !== text) cached = { text, rules: parseRules(text) };
  return { text, rules: cached.rules, own: Boolean(stored?.text) };
};

module.exports = { NOTE_RULES, getSetting, setSetting, noteRules };
