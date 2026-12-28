const { School } = require('../models');
const { SCHOOL_VERIFICATION_STATUS } = require('../constants/roles');
const { findCityCoords } = require('../constants/indiaMasterData');
const { toGeoPoint } = require('../utils/geo');
const { generateUniqueSlug } = require('../utils/slugify');
const { parseSpreadsheetBuffer } = require('../utils/csvExport');

/**
 * Bulk import schools from CSV/Excel as UNCLAIMED / UNVERIFIED listings with deduplication & provenance.
 */
async function importSchoolsFromBuffer({ buffer, importedByUserId, sourceLabel = 'admin_csv_import' }) {
  const rows = parseSpreadsheetBuffer(buffer);
  const summary = {
    totalRows: rows.length,
    imported: 0,
    updated: 0,
    skippedDuplicates: 0,
    errors: [],
  };

  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    const name = String(r['School Name'] || r.name || r.schoolName || '').trim();
    const state = String(r.State || r.state || '').trim();
    const city = String(r.City || r.city || r.District || r.district || '').trim();
    const udiseCode = String(r['UDISE Code'] || r.udiseCode || r.udise || '').trim();

    if (!name || !state || !city) {
      summary.errors.push({ row: i + 2, reason: 'Missing required School Name, State, or City' });
      continue;
    }

    try {
      let existing = null;
      if (udiseCode) {
        existing = await School.findOne({ udiseCode });
      }
      if (!existing) {
        const normalizedName = name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        existing = await School.findOne({
          normalizedName,
          city: new RegExp(`^${city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
          state: new RegExp(`^${state.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
        });
      }

      const lat = Number(r.Latitude || r.lat || 0);
      const lng = Number(r.Longitude || r.lng || 0);
      const coords = lat && lng ? [lng, lat] : findCityCoords(state, city);
      const location = coords ? toGeoPoint(coords[0], coords[1]) : undefined;

      if (existing) {
        if (!existing.isClaimed) {
          existing.board = String(r.Board || r.board || existing.board || '').trim();
          existing.schoolCategory = String(r['School Category'] || r.schoolCategory || existing.schoolCategory || '').trim();
          existing.district = String(r.District || r.district || existing.district || '').trim();
          existing.pinCode = String(r['PIN Code'] || r.pinCode || existing.pinCode || '').trim();
          existing.address = String(r.Address || r.address || existing.address || '').trim();
          existing.mobile = String(r['Official Contact'] || r.mobile || existing.mobile || '').trim();
          existing.website = String(r.Website || r.website || existing.website || '').trim();
          if (location) existing.location = location;
          existing.provenance = {
            ...existing.provenance,
            lastUpdatedSource: sourceLabel,
            importedAt: new Date(),
            importedBy: importedByUserId,
          };
          await existing.save();
          summary.updated += 1;
        } else {
          summary.skippedDuplicates += 1;
        }
        continue;
      }

      const slug = await generateUniqueSlug(School, `${name}-${city}`);
      await School.create({
        name,
        slug,
        udiseCode: udiseCode || undefined,
        schoolCategory: String(r['School Category'] || r.schoolCategory || 'Secondary School (1-10)').trim(),
        board: String(r.Board || r.board || 'State Board').trim(),
        state,
        district: String(r.District || r.district || city).trim(),
        city,
        pinCode: String(r['PIN Code'] || r.pinCode || '').trim(),
        address: String(r.Address || r.address || '').trim(),
        location,
        mobile: String(r['Official Contact'] || r.mobile || '').trim(),
        website: String(r.Website || r.website || '').trim(),
        // Directory imports are ALWAYS unclaimed and unverified until claimed & verified!
        isClaimed: false,
        isVerified: false,
        verificationStatus: SCHOOL_VERIFICATION_STATUS.UNCLAIMED,
        provenance: {
          source: sourceLabel,
          importedAt: new Date(),
          importedBy: importedByUserId,
          notes: 'Imported via India-Wide School Directory CSV/Excel tool',
        },
      });
      summary.imported += 1;
    } catch (err) {
      summary.errors.push({ row: i + 2, reason: err.message });
    }
  }

  return summary;
}

module.exports = { importSchoolsFromBuffer };
