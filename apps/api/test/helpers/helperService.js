const http = require('http');

/**
 * Stands in for the helper service (apps/ai) in tests. `answers` maps a path to
 * (body) => { status, json, data, headers }; every request is kept in `asked`.
 */
const startHelper = async (answers) => {
  const asked = [];
  const server = http.createServer((req, res) => {
    const parts = [];
    req.on('data', (part) => parts.push(part));
    req.on('end', () => {
      const body = Buffer.concat(parts);
      asked.push({ path: req.url, key: req.headers.authorization, size: body.length, body });
      const answer = answers[req.url];
      if (!answer) return res.writeHead(404).end();
      const { status = 200, json, data, headers = {} } = answer(body);
      res.writeHead(status, { ...(json && { 'Content-Type': 'application/json' }), ...headers });
      return res.end(json ? JSON.stringify(json) : data);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  process.env.HELPER_URL = `http://127.0.0.1:${server.address().port}`;
  process.env.HELPER_KEY = 'helper-key-for-the-tests-only';
  return {
    asked,
    close: () => {
      delete process.env.HELPER_URL;
      delete process.env.HELPER_KEY;
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
};

module.exports = { startHelper };
