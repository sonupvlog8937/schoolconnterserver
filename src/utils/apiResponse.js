function sendSuccess(res, { status = 200, message = 'OK', data = null, meta = null } = {}) {
  const payload = { success: true, message };
  if (data !== null) payload.data = data;
  if (meta !== null) payload.meta = meta;
  return res.status(status).json(payload);
}

function sendError(res, { status = 500, message = 'Internal server error', code = 'ERROR', details = null } = {}) {
  const payload = { success: false, message, code };
  if (details !== null) payload.details = details;
  return res.status(status).json(payload);
}

const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

module.exports = { sendSuccess, sendError, asyncHandler };
