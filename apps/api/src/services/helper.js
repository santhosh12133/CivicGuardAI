// Talks to the helper service (apps/ai): hiding faces and number plates,
// comparing photos, repeat risk. It is optional: without HELPER_URL, or while it
// is down, everything else works and these answers are simply missing.

const url = () => (process.env.HELPER_URL || '').replace(/\/+$/, '');
const isSetUp = () => Boolean(url() && process.env.HELPER_KEY);

class HelperError extends Error {
  constructor(message, { status = null, code = null } = {}) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const post = async (path, body, { timeout, json = false }) => {
  if (!isSetUp()) throw new HelperError('The helper service is not set up', { code: 'not_set_up' });
  let reply;
  try {
    reply = await fetch(`${url()}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.HELPER_KEY}`, ...(json && { 'Content-Type': 'application/json' }) },
      body,
      signal: AbortSignal.timeout(timeout),
    });
  } catch (error) {
    throw new HelperError(`The helper service can't be reached: ${error.cause?.code || error.name}`, { code: 'unreachable' });
  }
  if (reply.ok) return reply;
  const problem = await reply.json().catch(() => ({}));
  throw new HelperError(typeof problem.detail === 'string' ? problem.detail : `The helper service answered ${reply.status}`, { status: reply.status, code: problem.code || null });
};

const photoForm = (photos) => {
  const form = new FormData();
  for (const [name, data] of Object.entries(photos)) form.append(name, new Blob([data], { type: 'image/jpeg' }), `${name}.jpg`);
  return form;
};

/** Returns { data, faces, plates }; `data` is null when there was nothing to hide. */
const hidePrivate = async (data, { timeout = 20_000 } = {}) => {
  const reply = await post('/v1/photos/hide', photoForm({ photo: data }), { timeout });
  return {
    data: reply.status === 204 ? null : Buffer.from(await reply.arrayBuffer()),
    faces: Number(reply.headers.get('x-faces')) || 0,
    plates: Number(reply.headers.get('x-plates')) || 0,
  };
};

const comparePhotos = async (older, newer) => (await post('/v1/photos/compare', photoForm({ old: older, new: newer }), { timeout: 30_000 })).json();
// Both take JSON text.
const trainRisk = async (columns) => (await post('/v1/risk/train', columns, { json: true, timeout: 15 * 60_000 })).json();
const scoreRisk = async (body) => (await post('/v1/risk/score', body, { json: true, timeout: 10 * 60_000 })).json();

module.exports = { HelperError, isSetUp, hidePrivate, comparePhotos, trainRisk, scoreRisk };
