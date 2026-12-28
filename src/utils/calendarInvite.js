function escapeIcsText(val = '') {
  return String(val ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function toIcsUtc(dateVal) {
  const d = new Date(dateVal);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}` +
    `${pad(d.getUTCMonth() + 1)}` +
    `${pad(d.getUTCDate())}T` +
    `${pad(d.getUTCHours())}` +
    `${pad(d.getUTCMinutes())}` +
    `${pad(d.getUTCSeconds())}Z`
  );
}

function getRoundLabel(roundType = 'interview') {
  const map = {
    interview: 'Interview',
    demo_class: 'Demo Class',
    panel_interview: 'Panel Interview',
    hr_round: 'HR Round',
  };
  return map[roundType] || 'Interview';
}

function buildInterviewIcs({ application, job, school, teacher }) {
  const iv = application?.interviewDetails || {};
  const start = new Date(iv.scheduledAt);
  const durationMins = Math.min(240, Math.max(10, Number(iv.durationMinutes || 45)));
  const end = new Date(start.getTime() + durationMins * 60000);
  const roundLabel = getRoundLabel(iv.roundType);

  const summary = `${roundLabel}: ${job?.title || 'Teaching Position'} – ${school?.name || 'School'}`;
  const location = iv.locationOrLink || `${school?.city || ''}, ${school?.state || ''}`.trim();
  const modeLabel =
    iv.mode === 'in_person' ? 'In-Person Campus' : iv.mode === 'video' ? 'Video Call' : 'Phone Screening';

  const descParts = [
    `Round: ${roundLabel}`,
    `Mode: ${modeLabel}`,
    `School: ${school?.name || 'School'}`,
    `Position: ${job?.title || ''}`,
    teacher?.fullName ? `Candidate: ${teacher.fullName}` : '',
    iv.interviewerName ? `Interviewer: ${iv.interviewerName}` : '',
    iv.demoTopic ? `Demo Class Topic: ${iv.demoTopic}` : '',
    iv.instructions ? `Instructions: ${iv.instructions}` : '',
    'Scheduled via SchoolConnect India',
  ].filter(Boolean);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SchoolConnect India//Recruitment Scheduler//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:sci-interview-${application._id}@schoolconnectindia.com`,
    `DTSTAMP:${toIcsUtc(Date.now())}`,
    `DTSTART:${toIcsUtc(start)}`,
    `DTEND:${toIcsUtc(end)}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `LOCATION:${escapeIcsText(location)}`,
    `DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return `${lines.join('\r\n')}\r\n`;
}

function escapeHtml(val = '') {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderOfferLetterHtml({ application, job, school, teacher }) {
  const offer = application?.offerDetails || {};
  const fmtDate = (d) =>
    d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' }) : 'To be confirmed';
  const statusBadge =
    offer.status === 'accepted'
      ? { bg: '#ECFDF5', color: '#059669', label: 'ACCEPTED BY CANDIDATE' }
      : offer.status === 'declined'
        ? { bg: '#FEF2F2', color: '#DC2626', label: 'DECLINED BY CANDIDATE' }
        : { bg: '#EBF4FD', color: '#0A66C2', label: 'OFFER SENT – AWAITING RESPONSE' };

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Offer Letter – ${escapeHtml(offer.offerReference || application._id)}</title>
<style>
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 20px; background: #f1f5f9; font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; line-height: 1.6; }
  .sheet { max-width: 780px; margin: 0 auto; background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 36px 40px; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #0a66c2; padding-bottom: 16px; margin-bottom: 24px; gap: 16px; }
  .school h1 { margin: 0; font-size: 22px; color: #0a66c2; }
  .school p { margin: 3px 0 0; font-size: 12.5px; color: #475569; }
  .badge { display: inline-block; padding: 5px 10px; border-radius: 6px; font-size: 11px; font-weight: 700; background: ${statusBadge.bg}; color: ${statusBadge.color}; border: 1px solid ${statusBadge.color}33; }
  .ref { font-size: 12px; color: #475569; text-align: right; margin-top: 8px; }
  table { width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 13.5px; }
  th, td { border: 1px solid #e2e8f0; padding: 10px 12px; text-align: left; }
  th { background: #f8fafc; width: 38%; color: #334155; }
  .note { background: #f8fafc; border-left: 3px solid #0a66c2; padding: 12px 16px; margin: 18px 0; font-size: 13.5px; color: #334155; white-space: pre-line; }
  .sig { display: flex; justify-content: space-between; margin-top: 40px; font-size: 13px; color: #334155; }
  .sig div { width: 44%; border-top: 1px solid #94a3b8; padding-top: 8px; }
  .footer { margin-top: 28px; font-size: 11px; color: #64748b; text-align: center; border-top: 1px solid #e2e8f0; padding-top: 12px; }
  @media print { body { background: #fff; padding: 0; } .sheet { border: none; border-radius: 0; padding: 0; } }
</style>
</head>
<body>
  <div class="sheet">
    <div class="top">
      <div class="school">
        <h1>${escapeHtml(school?.name || 'School')}</h1>
        <p>${escapeHtml([school?.board, school?.city, school?.state].filter(Boolean).join(' · '))}</p>
        ${school?.address ? `<p>${escapeHtml(school.address)}</p>` : ''}
      </div>
      <div style="text-align:right">
        <span class="badge">${escapeHtml(statusBadge.label)}</span>
        <div class="ref">
          <strong>Ref:</strong> ${escapeHtml(offer.offerReference || '—')}<br />
          <strong>Date:</strong> ${escapeHtml(fmtDate(offer.sentAt || new Date()))}
        </div>
      </div>
    </div>

    <p>Dear <strong>${escapeHtml(teacher?.fullName || 'Educator')}</strong>,</p>
    <p>We are delighted to extend this formal digital offer of employment at <strong>${escapeHtml(school?.name || 'our school')}</strong> for the position of <strong>${escapeHtml(offer.designation || job?.title || 'Teacher')}</strong>${job?.subject ? ` (${escapeHtml(job.subject)})` : ''}.</p>

    <table>
      <tr><th>Designation / Role</th><td>${escapeHtml(offer.designation || job?.title || '—')}</td></tr>
      <tr><th>Monthly Compensation</th><td><strong>₹${escapeHtml(Number(offer.salaryOffered || 0).toLocaleString('en-IN'))}</strong> per month</td></tr>
      <tr><th>Proposed Joining Date</th><td>${escapeHtml(fmtDate(offer.joiningDate))}</td></tr>
      <tr><th>Probation Period</th><td>${escapeHtml(String(offer.probationMonths ?? 6))} month(s)</td></tr>
      ${offer.workHours ? `<tr><th>School Timings / Hours</th><td>${escapeHtml(offer.workHours)}</td></tr>` : ''}
      ${offer.benefits ? `<tr><th>Benefits &amp; Allowances</th><td>${escapeHtml(offer.benefits)}</td></tr>` : ''}
      ${offer.expiresAt ? `<tr><th>Offer Valid Until</th><td>${escapeHtml(fmtDate(offer.expiresAt))}</td></tr>` : ''}
    </table>

    ${offer.message ? `<div class="note"><strong>Message from School Leadership:</strong>\n${escapeHtml(offer.message)}</div>` : ''}
    ${offer.candidateNote ? `<div class="note"><strong>Candidate Response Note:</strong>\n${escapeHtml(offer.candidateNote)}</div>` : ''}

    <p>This offer is issued electronically through SchoolConnect India. Acceptance or decline is recorded digitally with timestamp.</p>

    <div class="sig">
      <div>
        <strong>Authorized Signatory</strong><br />
        ${escapeHtml(school?.principalName || school?.name || 'School Management')}
      </div>
      <div>
        <strong>Candidate</strong><br />
        ${escapeHtml(teacher?.fullName || 'Educator')}
        ${offer.respondedAt ? `<br /><em>${escapeHtml(offer.status?.toUpperCase())} on ${escapeHtml(fmtDate(offer.respondedAt))}</em>` : ''}
      </div>
    </div>

    <div class="footer">
      Generated digitally by SchoolConnect India · Reference ${escapeHtml(offer.offerReference || application._id)}
    </div>
  </div>
</body>
</html>`;
}

module.exports = {
  getRoundLabel,
  buildInterviewIcs,
  renderOfferLetterHtml,
};
