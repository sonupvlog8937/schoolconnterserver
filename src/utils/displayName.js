function isUnsafeDisplayName(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return true;
  if (trimmed.includes('@')) return true;
  if (
    !/\s/.test(trimmed) &&
    trimmed.length >= 6 &&
    /\d/.test(trimmed) &&
    /[!@#$%^&*+=~`|\\/:;<>?]/.test(trimmed)
  ) {
    return true;
  }
  return false;
}

function pickSafeDisplayName(candidates = [], fallback = 'Member') {
  for (const c of candidates) {
    const trimmed = String(c || '').trim();
    if (trimmed && !isUnsafeDisplayName(trimmed)) {
      return trimmed;
    }
  }
  return fallback;
}

module.exports = {
  isUnsafeDisplayName,
  pickSafeDisplayName,
};
