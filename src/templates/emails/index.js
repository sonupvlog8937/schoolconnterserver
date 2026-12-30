const env = require('../../config/env');

const SITE_URL = (env.emailBaseUrl || 'https://teacherbazaar.in').replace(/\/+$/, '');
const LOCAL_OR_LEGACY_ORIGIN_RE =
  /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/.*)?$|^https?:\/\/(?:www\.)?schoolconnectindia\.com(?:\/.*)?$/i;

function resolveSiteUrl(rawUrl, fallbackPath = '/') {
  const base = (env.emailBaseUrl || SITE_URL).replace(/\/+$/, '');
  if (!rawUrl || typeof rawUrl !== 'string') return `${base}${fallbackPath}`;
  const trimmed = rawUrl.trim();
  if (!trimmed) return `${base}${fallbackPath}`;
  if (trimmed.startsWith('/')) return `${base}${trimmed}`;
  if (LOCAL_OR_LEGACY_ORIGIN_RE.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return `${base}${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
      return `${base}${fallbackPath}`;
    }
  }
  return trimmed;
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function wrapEmail({ title, preview = '', bodyHtml, ctaLabel, ctaUrl }) {
  const siteUrl = (env.emailBaseUrl || SITE_URL).replace(/\/+$/, '');
  const finalCtaUrl = ctaUrl ? resolveSiteUrl(ctaUrl) : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:#f3f6fa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a;">
  <div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(preview)}</div>
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6fa;padding:24px 12px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
          <tr>
            <td style="background:#0a66c2;padding:20px 28px;color:#ffffff;">
              <h1 style="margin:0;font-size:20px;font-weight:700;letter-spacing:-0.2px;"><a href="${escapeHtml(siteUrl)}" style="color:#ffffff;text-decoration:none;">TeacherBazaar</a></h1>
              <p style="margin:4px 0 0;font-size:12px;opacity:0.9;">India's Dedicated School &amp; Teacher Recruitment Network</p>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h2 style="margin:0 0 12px;font-size:18px;color:#0f172a;">${escapeHtml(title)}</h2>
              <div style="font-size:14px;line-height:1.65;color:#334155;">${bodyHtml}</div>
              ${
                ctaLabel && finalCtaUrl
                  ? `<div style="margin-top:24px;"><a href="${escapeHtml(finalCtaUrl)}" style="display:inline-block;background:#0a66c2;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:8px;">${escapeHtml(ctaLabel)}</a></div><p style="margin:12px 0 0;font-size:12px;color:#64748b;word-break:break-all;">Or open: <a href="${escapeHtml(finalCtaUrl)}" style="color:#0a66c2;text-decoration:none;">${escapeHtml(finalCtaUrl)}</a></p>`
                  : ''
              }
            </td>
          </tr>
          <tr>
            <td style="background:#f8fafc;padding:16px 28px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
              © ${new Date().getFullYear()} TeacherBazaar · <a href="${escapeHtml(siteUrl)}" style="color:#0a66c2;text-decoration:none;">teacherbazaar.in</a> · <a href="mailto:support@teacherbazaar.in" style="color:#64748b;text-decoration:none;">support@teacherbazaar.in</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

const templates = {
  teacherWelcome: ({ name, teacherId, dashboardUrl }) => ({
    subject: `Welcome to TeacherBazaar, ${name}! (ID: ${teacherId})`,
    html: wrapEmail({
      title: `Welcome aboard, ${name}!`,
      preview: `Your teacher account is active with ID ${teacherId}`,
      bodyHtml: `<p>Your educator account on <strong>TeacherBazaar</strong> is now active.</p>
        <p><strong>Unique Teacher ID:</strong> ${escapeHtml(teacherId)}</p>
        <p>Complete your professional profile, upload your resume, and start discovering verified schools and teaching vacancies across India.</p>`,
      ctaLabel: 'Open Teacher Dashboard',
      ctaUrl: dashboardUrl,
    }),
  }),

  schoolWelcome: ({ schoolName, dashboardUrl }) => ({
    subject: `Welcome ${schoolName} to TeacherBazaar`,
    html: wrapEmail({
      title: `Welcome, ${schoolName}!`,
      preview: 'Your school portal is active and submitted for Admin verification',
      bodyHtml: `<p>Thank you for registering <strong>${escapeHtml(schoolName)}</strong> on TeacherBazaar.</p>
        <p>Your registration payment is confirmed and your institution has been submitted for <strong>authenticity verification</strong>. Note that the Verified School badge is awarded after our Admin team reviews your recognition/UDISE details.</p>
        <p>In the meantime, you can finish setting up your school profile, gallery, and team members.</p>`,
      ctaLabel: 'Manage School Profile',
      ctaUrl: dashboardUrl,
    }),
  }),

  emailVerification: ({ name, verifyUrl }) => ({
    subject: 'Verify your email – TeacherBazaar',
    html: wrapEmail({
      title: 'Verify your email address',
      preview: 'Confirm your email to secure your TeacherBazaar account',
      bodyHtml: `<p>Hi ${escapeHtml(name)},</p><p>Please click the button below to verify your email address. This link expires in 24 hours.</p>`,
      ctaLabel: 'Verify Email',
      ctaUrl: verifyUrl,
    }),
  }),

  passwordReset: ({ name, resetUrl }) => ({
    subject: 'Reset your password – TeacherBazaar',
    html: wrapEmail({
      title: 'Password reset request',
      preview: 'Reset your TeacherBazaar password',
      bodyHtml: `<p>Hi ${escapeHtml(name)},</p><p>We received a request to reset your password. If you didn't request this, you can safely ignore this email. This link expires in 1 hour.</p>`,
      ctaLabel: 'Reset Password',
      ctaUrl: resetUrl,
    }),
  }),

  paymentConfirmation: ({ name, receiptNumber, amount, purposeLabel, orderId, dashboardUrl }) => ({
    subject: `Payment Receipt ${receiptNumber} – ₹${amount} Confirmed`,
    html: wrapEmail({
      title: 'Registration payment confirmed',
      preview: `Receipt ${receiptNumber} for ₹${amount}`,
      bodyHtml: `<p>Hi ${escapeHtml(name)},</p>
        <p>We received your payment successfully. Here is your receipt summary:</p>
        <table width="100%" cellpadding="8" style="border:1px solid #e2e8f0;border-radius:8px;border-collapse:collapse;margin:12px 0;font-size:13px;">
          <tr style="background:#f8fafc;"><td><strong>Receipt #</strong></td><td>${escapeHtml(receiptNumber)}</td></tr>
          <tr><td><strong>Purpose</strong></td><td>${escapeHtml(purposeLabel)}</td></tr>
          <tr style="background:#f8fafc;"><td><strong>Amount Paid</strong></td><td>₹${escapeHtml(amount)} INR</td></tr>
          <tr><td><strong>Order ID</strong></td><td>${escapeHtml(orderId)}</td></tr>
        </table>`,
      ctaLabel: 'View Receipt in Dashboard',
      ctaUrl: dashboardUrl,
    }),
  }),

  newApplicationReceived: ({ schoolName, jobTitle, teacherName, matchScore, atsUrl }) => ({
    subject: `New Application: ${teacherName} applied for ${jobTitle}`,
    html: wrapEmail({
      title: 'New candidate application received',
      preview: `${teacherName} applied for ${jobTitle}`,
      bodyHtml: `<p>Hello ${escapeHtml(schoolName)} Hiring Team,</p>
        <p><strong>${escapeHtml(teacherName)}</strong> has applied for <strong>${escapeHtml(jobTitle)}</strong>.</p>
        <p>Profile Match Score: <strong>${escapeHtml(matchScore)}%</strong></p>`,
      ctaLabel: 'Review Candidate in ATS',
      ctaUrl: atsUrl,
    }),
  }),

  applicationStatusUpdate: ({ teacherName, schoolName, jobTitle, statusLabel, note, applicationsUrl }) => ({
    subject: `Application Update: ${jobTitle} at ${schoolName} – ${statusLabel}`,
    html: wrapEmail({
      title: `Your application status: ${statusLabel}`,
      preview: `${schoolName} updated your application for ${jobTitle}`,
      bodyHtml: `<p>Hi ${escapeHtml(teacherName)},</p>
        <p><strong>${escapeHtml(schoolName)}</strong> updated your application for <strong>${escapeHtml(jobTitle)}</strong> to <strong>${escapeHtml(statusLabel)}</strong>.</p>
        ${note ? `<p><em>Note from recruiter:</em> ${escapeHtml(note)}</p>` : ''}`,
      ctaLabel: 'Track Application',
      ctaUrl: applicationsUrl,
    }),
  }),

  interviewInvitation: ({ teacherName, schoolName, jobTitle, roundLabel = 'Interview', demoTopic = '', scheduledAt, mode, locationOrLink, instructions, applicationsUrl }) => ({
    subject: `${roundLabel} Invitation: ${jobTitle} at ${schoolName}`,
    html: wrapEmail({
      title: `You are invited for a ${roundLabel}!`,
      preview: `${schoolName} scheduled a ${roundLabel} for ${jobTitle}`,
      bodyHtml: `<p>Congratulations ${escapeHtml(teacherName)}!</p>
        <p><strong>${escapeHtml(schoolName)}</strong> has scheduled your <strong>${escapeHtml(roundLabel)}</strong> for <strong>${escapeHtml(jobTitle)}</strong>.</p>
        <ul>
          <li><strong>Date &amp; Time:</strong> ${escapeHtml(scheduledAt)}</li>
          <li><strong>Mode:</strong> ${escapeHtml(mode)}</li>
          <li><strong>Location / Link:</strong> ${escapeHtml(locationOrLink || 'Shared in dashboard')}</li>
          ${demoTopic ? `<li><strong>Demo Class Topic:</strong> ${escapeHtml(demoTopic)}</li>` : ''}
        </ul>
        ${instructions ? `<p><strong>Instructions:</strong> ${escapeHtml(instructions)}</p>` : ''}
        <p style="font-size:12px;color:#64748b;">Tip: Open your Applications dashboard to download the calendar invite (.ics).</p>`,
      ctaLabel: 'View Interview Details',
      ctaUrl: applicationsUrl,
    }),
  }),

  jobInvite: ({ teacherName, schoolName, jobTitle, location, message, jobUrl }) => ({
    subject: `Invitation to Apply: ${jobTitle} at ${schoolName}`,
    html: wrapEmail({
      title: `${schoolName} invited you to apply!`,
      preview: `${schoolName} wants you to apply for ${jobTitle}`,
      bodyHtml: `<p>Hi ${escapeHtml(teacherName)},</p>
        <p><strong>${escapeHtml(schoolName)}</strong> (${escapeHtml(location)}) reviewed your educator profile and invited you to apply for <strong>${escapeHtml(jobTitle)}</strong>.</p>
        ${message ? `<blockquote style="border-left:3px solid #0a66c2;padding-left:12px;color:#475569;">${escapeHtml(message)}</blockquote>` : ''}`,
      ctaLabel: 'View Invitation & Quick Apply',
      ctaUrl: jobUrl,
    }),
  }),

  offerLetterSent: ({ teacherName, schoolName, jobTitle, salaryOffered, joiningDate, offerReference, applicationsUrl }) => ({
    subject: `Digital Offer Letter (${offerReference}) from ${schoolName}`,
    html: wrapEmail({
      title: 'Congratulations! You have received a Digital Offer Letter',
      preview: `${schoolName} sent an offer for ${jobTitle}`,
      bodyHtml: `<p>Dear ${escapeHtml(teacherName)},</p>
        <p><strong>${escapeHtml(schoolName)}</strong> has issued a digital offer letter for <strong>${escapeHtml(jobTitle)}</strong>.</p>
        <ul>
          <li><strong>Offer Reference:</strong> ${escapeHtml(offerReference)}</li>
          <li><strong>Monthly Salary:</strong> ₹${escapeHtml(Number(salaryOffered || 0).toLocaleString('en-IN'))}</li>
          <li><strong>Proposed Joining Date:</strong> ${escapeHtml(joiningDate)}</li>
        </ul>
        <p>Review the complete offer letter and accept or decline directly from your dashboard.</p>`,
      ctaLabel: 'Review Offer Letter',
      ctaUrl: applicationsUrl,
    }),
  }),

  jobRecommendation: ({ teacherName, jobTitle, schoolName, location, jobUrl }) => ({
    subject: `Recommended Job: ${jobTitle} at ${schoolName}`,
    html: wrapEmail({
      title: 'A new teaching vacancy matches your profile',
      preview: `${jobTitle} at ${schoolName} in ${location}`,
      bodyHtml: `<p>Hi ${escapeHtml(teacherName)},</p>
        <p><strong>${escapeHtml(schoolName)}</strong> in ${escapeHtml(location)} is hiring for <strong>${escapeHtml(jobTitle)}</strong>.</p>`,
      ctaLabel: 'View Vacancy & Apply',
      ctaUrl: jobUrl,
    }),
  }),

  newFollower: ({ targetName, followerName, profileUrl }) => ({
    subject: `${followerName} started following you on TeacherBazaar`,
    html: wrapEmail({
      title: 'You have a new follower!',
      preview: `${followerName} followed ${targetName}`,
      bodyHtml: `<p><strong>${escapeHtml(followerName)}</strong> is now following <strong>${escapeHtml(targetName)}</strong> on TeacherBazaar.</p>`,
      ctaLabel: 'View Profile',
      ctaUrl: profileUrl,
    }),
  }),

  newMessage: ({ recipientName, senderName, snippet, messagesUrl }) => ({
    subject: `New message from ${senderName} – TeacherBazaar`,
    html: wrapEmail({
      title: `New message from ${senderName}`,
      preview: snippet,
      bodyHtml: `<p>Hi ${escapeHtml(recipientName)},</p>
        <p><strong>${escapeHtml(senderName)}</strong> sent you a message:</p>
        <blockquote style="border-left:3px solid #0a66c2;padding-left:12px;color:#475569;">${escapeHtml(snippet)}</blockquote>`,
      ctaLabel: 'Reply in Messages',
      ctaUrl: messagesUrl,
    }),
  }),

  schoolVerificationUpdate: ({ schoolName, status, remarks, dashboardUrl }) => ({
    subject: `School Verification ${status === 'verified' ? 'Approved' : 'Update'}: ${schoolName}`,
    html: wrapEmail({
      title: `Verification Status: ${status.toUpperCase()}`,
      preview: `${schoolName} verification status updated`,
      bodyHtml: `<p>Hello ${escapeHtml(schoolName)},</p>
        <p>Your institution verification request has been marked as <strong>${escapeHtml(status)}</strong>.</p>
        ${
          status === 'verified'
            ? '<p>Congratulations! Your school now displays the official Verified School Badge across India.</p>'
            : `<p><strong>Admin Remarks:</strong> ${escapeHtml(remarks || 'Please update your recognition/UDISE details and resubmit.')}</p>`
        }`,
      ctaLabel: 'Open School Dashboard',
      ctaUrl: dashboardUrl,
    }),
  }),

  jobDeadlineReminder: ({ teacherName, jobTitle, schoolName, deadline, jobUrl }) => ({
    subject: `Reminder: ${jobTitle} at ${schoolName} closes soon`,
    html: wrapEmail({
      title: 'Application deadline approaching',
      preview: `Apply before ${deadline}`,
      bodyHtml: `<p>Hi ${escapeHtml(teacherName)},</p>
        <p>The vacancy <strong>${escapeHtml(jobTitle)}</strong> at <strong>${escapeHtml(schoolName)}</strong> closes on <strong>${escapeHtml(deadline)}</strong>.</p>`,
      ctaLabel: 'Apply Now',
      ctaUrl: jobUrl,
    }),
  }),
};

module.exports = templates;
