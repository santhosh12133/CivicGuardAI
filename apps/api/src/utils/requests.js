const { validationResult } = require('express-validator');

/** Whether a text is a day that exists, as YYYY-MM-DD: 2026-02-31 is not. */
const isDay = (text) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const time = Date.parse(`${text}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === text;
};

/** Answers the request itself and returns true when something in it is wrong. */
const invalid = (req, res) => {
  const errors = validationResult(req);
  if (errors.isEmpty()) return false;
  res.status(400).json({ errors: errors.array() });
  return true;
};

/** Wraps a handler so that a thrown error, or one with { status }, gets an answer. */
class Refusal extends Error {
  constructor(status, message) {
    super(message);
    this.refusal = status;
  }
}
const handle = (work) => async (req, res, next) => {
  try {
    if (invalid(req, res)) return undefined;
    return await work(req, res);
  } catch (error) {
    if (error instanceof Refusal) return res.status(error.refusal).json({ message: error.message });
    return next(error);
  }
};

module.exports = { Refusal, handle, invalid, isDay };
