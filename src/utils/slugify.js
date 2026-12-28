const crypto = require('crypto');

function slugify(input) {
  return String(input || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70) || 'profile';
}

async function generateUniqueSlug(Model, text, field = 'slug') {
  const base = slugify(text);
  let candidate = base;
  let exists = await Model.exists({ [field]: candidate });
  let attempt = 0;
  while (exists && attempt < 15) {
    attempt += 1;
    const suffix =
      attempt < 5 ? String(attempt + 1) : crypto.randomBytes(2).toString('hex');
    candidate = `${base}-${suffix}`;
    exists = await Model.exists({ [field]: candidate });
  }
  return candidate;
}

module.exports = { slugify, generateUniqueSlug };
