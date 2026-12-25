const errorHandler = (err, req, res, next) => {
  const statusCode = err.statusCode || err.status || 500;
  const id = req.id ? ` id=${req.id}` : '';

  // Mistakes by the client (bad JSON, too large, wrong origin) need no stack.
  if (statusCode >= 500) console.error(`Unhandled error:${id}`, err);
  else console.warn(`Rejected request:${id} ${statusCode} ${err.message}`);

  if (res.headersSent) return next(err);

  // Do not expose internal exception details in production. Validation and
  // explicitly created application errors may still provide their message.
  const isProduction = process.env.NODE_ENV === 'production';
  const message =
    statusCode >= 500 && isProduction ? 'Internal server error' : err.message || 'Internal server error';

  return res.status(statusCode).json({ message, ...(req.id && { requestId: req.id }) });
};

module.exports = errorHandler;
