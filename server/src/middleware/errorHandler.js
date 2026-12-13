function notFoundHandler(req, res) {
  res.status(404).json({ error: 'API route not found' });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  console.error('[Server Error]', err);
  if (res.headersSent) {
    return next(err);
  }
  if (err.name === 'MulterError') {
    return res.status(400).json({ error: `Upload error: ${err.message}` });
  }
  if (err.code === 11000) {
    return res.status(409).json({ error: 'Duplicate record already exists' });
  }
  if (err.code === 16755) {
    return res.status(400).json({ error: 'Invalid or self-intersecting polygon geometry' });
  }
  if (err.name === 'ValidationError') {
    return res.status(400).json({ error: 'Invalid request payload' });
  }
  if (err.name === 'CastError') {
    return res.status(400).json({ error: 'Invalid identifier format' });
  }

  const rawStatus = Number(err.statusCode || err.status || err.http_code);
  const status = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;
  const isProd = process.env.NODE_ENV === 'production';
  const safeMessage =
    isProd && status >= 500
      ? 'Internal server error'
      : err.message || 'Internal server error';

  return res.status(status).json({
    error: safeMessage,
  });
}

module.exports = {
  notFoundHandler,
  errorHandler,
};
