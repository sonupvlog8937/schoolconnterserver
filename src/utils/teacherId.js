const crypto = require('crypto');

function generateTeacherId(sequenceHint) {
  const year = new Date().getFullYear();
  const suffix =
    typeof sequenceHint === 'number'
      ? String(sequenceHint).padStart(5, '0')
      : String(crypto.randomInt(10000, 99999));
  return `SCI-T-${year}-${suffix}`;
}

function generateReceiptNumber() {
  const year = new Date().getFullYear();
  const token = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `SCI-RCP-${year}-${token}`;
}

function generateInvoiceNumber(seq, date = new Date()) {
  const year = date.getFullYear();
  const month = date.getMonth(); // 0 = Jan, 3 = Apr
  const fyStart = month >= 3 ? year : year - 1;
  const fyEndShort = String((fyStart + 1) % 100).padStart(2, '0');
  const padded = String(seq).padStart(5, '0');
  return `SCI/${fyStart}-${fyEndShort}/${padded}`;
}

function generateReferralCode(name = 'SCI') {
  const prefix = String(name)
    .replace(/[^a-zA-Z]/g, '')
    .toUpperCase()
    .slice(0, 4)
    .padEnd(3, 'X');
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${prefix}${suffix}`;
}

module.exports = {
  generateTeacherId,
  generateReceiptNumber,
  generateInvoiceNumber,
  generateReferralCode,
};
