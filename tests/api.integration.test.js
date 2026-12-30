process.env.NODE_ENV = 'test';
process.env.USE_IN_MEMORY_DB = 'true';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../src/app');
const { connectDB, disconnectDB, ensureAllIndexes } = require('../src/config/db');
const { seedDatabase } = require('../src/seed/seedData');
const { rowsToCsvBuffer } = require('../src/utils/csvExport');

let adminToken = '';
let teacherToken = '';
let schoolToken = '';
let createdJobId = '';
let createdAppId = '';
let createdPostId = '';
let unclaimedSchoolId = '';

test.before(async () => {
  await connectDB();
  await ensureAllIndexes();
  await seedDatabase({ silent: true });
});

test.after(async () => {
  await disconnectDB();
});

test('1. Health check, master data & dynamic sitemap', async () => {
  const health = await request(app).get('/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.status, 'ok');

  const md = await request(app).get('/api/v1/master-data');
  assert.equal(md.status, 200);
  assert.ok(md.body.data.states.length >= 28);
  assert.ok(md.body.data.boards.length >= 1);
  assert.ok(md.body.data.subjects.length >= 1);
  assert.equal(md.body.data.jobCategories.length, 18);
  assert.equal(md.body.data.pricing.teacherRegistrationFee, 0);
  assert.equal(md.body.data.pricing.schoolRegistrationFee, 0);

  const seoDir = await request(app).get('/api/v1/jobs/seo-directory');
  assert.equal(seoDir.status, 200);
  assert.ok(Array.isArray(seoDir.body.data.quickSearches));

  const sitemap = await request(app).get('/sitemap.xml');
  assert.equal(sitemap.status, 200);
  assert.ok(sitemap.text.includes('<urlset'));
  assert.ok(sitemap.text.includes('/school/abc-public-school-patna'));
});

test('2. Super Admin login & overview metrics', async () => {
  const login = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'admin@schoolconnectindia.com', password: 'Admin@12345' });
  assert.equal(login.status, 200);
  assert.equal(login.body.data.user.role, 'super_admin');
  adminToken = login.body.data.accessToken;

  const ov = await request(app)
    .get('/api/v1/admin/overview')
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(ov.status, 200);
  assert.ok(ov.body.data.stats.totalSchools >= 5);
  assert.ok(ov.body.data.stats.totalRevenue > 0);
});

test('3. Teacher registration is FREE (₹0) -> instant activation + Teacher ID -> privacy check', async () => {
  const reg = await request(app).post('/api/v1/auth/register/teacher').send({
    fullName: 'Amit Raj',
    email: 'amit.raj.test@example.com',
    mobile: '9876500011',
    password: 'Password@123',
    confirmPassword: 'Password@123',
    state: 'Bihar',
    district: 'Patna',
    city: 'Patna',
    completeAddress: 'House 42 Secret Street, Kankarbagh',
    highestQualification: 'M.Sc.',
    teachingQualification: 'B.Ed',
    teachingExperience: 3,
    subjects: ['Mathematics'],
    classesInterestedIn: ['Class 9-10 (Secondary)'],
    languagesKnown: ['English', 'Hindi'],
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.body.data.user.accountStatus, 'active');
  assert.equal(reg.body.data.user.registrationPaid, true);
  assert.ok(reg.body.data.teacherProfile.teacherId.startsWith('SCI-T-'));
  teacherToken = reg.body.data.accessToken;
  const slug = reg.body.data.teacherProfile.slug;

  // Privacy check: exact street address & GPS coordinates must NOT leak publicly
  const pub = await request(app).get(`/api/v1/teachers/slug/${slug}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.body.data.profile.completeAddress, undefined);
  assert.equal(pub.body.data.profile.location, undefined);
  assert.equal(pub.body.data.profile.city, 'Patna');
});

test('4. School registration is FREE (₹0) -> instant active portal, does NOT auto-verify -> Admin approves verification', async () => {
  const reg = await request(app).post('/api/v1/auth/register/school').send({
    schoolName: 'Nalanda Modern School',
    email: 'principal@nalandamodern.edu.in',
    mobile: '9876500022',
    password: 'Password@123',
    board: 'CBSE',
    schoolCategory: 'Senior Secondary School (1-12)',
    state: 'Bihar',
    district: 'Patna',
    city: 'Patna',
    completeAddress: 'Bailey Road, Patna',
    udiseCode: '10280199988',
    lat: 25.609,
    lng: 85.115,
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.body.data.user.accountStatus, 'active');
  assert.equal(reg.body.data.user.registrationPaid, true);
  // Critical rule: free registration does NOT auto-verify school
  assert.equal(reg.body.data.school.isVerified, false);
  assert.equal(reg.body.data.school.verificationStatus, 'pending');
  schoolToken = reg.body.data.accessToken;
  const schoolId = reg.body.data.school._id;

  // Admin approves verification
  const approve = await request(app)
    .patch(`/api/v1/admin/schools/${schoolId}/verify`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ decision: 'approve', remarks: 'UDISE verified' });
  assert.equal(approve.status, 200);
  assert.equal(approve.body.data.isVerified, true);
});

test('5. Geospatial 2dsphere school & job discovery (Patna nearby radius vs All India)', async () => {
  const nearby = await request(app).get('/api/v1/schools/discover?lat=25.5941&lng=85.1376&radiusKm=25');
  assert.equal(nearby.status, 200);
  assert.ok(nearby.body.data.length >= 2);
  assert.ok(nearby.body.data.every((s) => s.city === 'Patna'));
  assert.ok(nearby.body.data[0].distanceKm !== null);

  const allIndia = await request(app).get('/api/v1/schools/discover?state=All%20India');
  assert.equal(allIndia.status, 200);
  assert.ok(allIndia.body.data.some((s) => s.state === 'Karnataka'));
});

test('6. Job creation, duplicate job detection, application, duplicate app block & ATS workflow + CSV export', async () => {
  const jobPayload = {
    title: 'Senior Chemistry PGT',
    position: 'PGT Teacher',
    subject: 'Chemistry',
    vacancies: 3,
    requiredQualification: 'M.Sc Chemistry + B.Ed',
    experienceMin: 2,
    experienceMax: 8,
    salaryMin: 30000,
    salaryMax: 45000,
    jobType: 'Full Time',
    description: 'Looking for an experienced Chemistry teacher for CBSE Class 11 and 12 lab and board exam preparation.',
    deadline: new Date(Date.now() + 30 * 86400000).toISOString(),
  };

  const created = await request(app)
    .post('/api/v1/jobs')
    .set('Authorization', `Bearer ${schoolToken}`)
    .send(jobPayload);
  assert.equal(created.status, 201);
  createdJobId = created.body.data._id;

  // Duplicate job detection
  const dupJob = await request(app)
    .post('/api/v1/jobs')
    .set('Authorization', `Bearer ${schoolToken}`)
    .send(jobPayload);
  assert.equal(dupJob.status, 409);

  // Teacher applies
  const apply = await request(app)
    .post(`/api/v1/applications/jobs/${createdJobId}/apply`)
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({ coverLetter: 'Excited to join Nalanda Modern School.', expectedSalary: 32000 });
  assert.equal(apply.status, 201);
  createdAppId = apply.body.data._id;

  // Duplicate application blocked
  const dupApp = await request(app)
    .post(`/api/v1/applications/jobs/${createdJobId}/apply`)
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({ coverLetter: 'Applying again' });
  assert.equal(dupApp.status, 409);

  // ATS stage progression & interview invite
  const shortlist = await request(app)
    .patch(`/api/v1/applications/${createdAppId}/status`)
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({ status: 'shortlisted', note: 'Great profile' });
  assert.equal(shortlist.status, 200);
  assert.equal(shortlist.body.data.status, 'shortlisted');

  const interview = await request(app)
    .post(`/api/v1/applications/${createdAppId}/interview`)
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({ mode: 'video', scheduledAt: new Date(Date.now() + 86400000).toISOString(), locationOrLink: 'https://meet.google.com/abc-xyz' });
  assert.equal(interview.status, 200);
  assert.equal(interview.body.data.status, 'interview_scheduled');

  // Bulk export CSV
  const csv = await request(app)
    .get('/api/v1/applications/school/export?format=csv')
    .set('Authorization', `Bearer ${schoolToken}`);
  assert.equal(csv.status, 200);
  assert.ok(csv.text.includes('Amit Raj'));
});

test('7. Social feed, post creation, likes, nested comments, and global search', async () => {
  const postRes = await request(app)
    .post('/api/v1/posts')
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({ postType: 'achievement', title: 'My Class Scored 96%!', content: 'Proud of my Patna board batch!', tags: ['cbse', 'math'] });
  assert.equal(postRes.status, 201);
  createdPostId = postRes.body.data._id;

  const likeRes = await request(app)
    .post(`/api/v1/posts/${createdPostId}/like`)
    .set('Authorization', `Bearer ${schoolToken}`);
  assert.equal(likeRes.status, 200);
  assert.equal(likeRes.body.data.liked, true);

  const c1 = await request(app)
    .post(`/api/v1/posts/${createdPostId}/comments`)
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({ content: 'Well done Amit!' });
  assert.equal(c1.status, 201);

  const c2 = await request(app)
    .post(`/api/v1/posts/${createdPostId}/comments`)
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({ content: 'Thank you so much!', parentCommentId: c1.body.data._id });
  assert.equal(c2.status, 201);

  const feed = await request(app).get('/api/v1/posts/feed?tab=for_you&lat=25.5941&lng=85.1376');
  assert.equal(feed.status, 200);
  assert.ok(feed.body.data.length >= 3);

  const search = await request(app).get('/api/v1/search?q=Patna');
  assert.equal(search.status, 200);
  assert.ok(search.body.data.schools.length >= 1);
});

test('8. Bulk CSV School Directory Import (unclaimed + UDISE dedup)', async () => {
  const rows = [
    { 'School Name': 'Bihar Heritage Vidyalaya', 'UDISE Code': '10280155501', Board: 'CBSE', State: 'Bihar', District: 'Patna', City: 'Patna' },
    { 'School Name': 'Bihar Heritage Vidyalaya Dup', 'UDISE Code': '10280155501', Board: 'CBSE', State: 'Bihar', District: 'Patna', City: 'Patna' },
  ];
  const buffer = rowsToCsvBuffer(rows, 'Schools');

  const res = await request(app)
    .post('/api/v1/directory/import')
    .set('Authorization', `Bearer ${adminToken}`)
    .attach('file', buffer, 'schools.csv');
  assert.equal(res.status, 201);
  assert.equal(res.body.data.imported, 1);
  assert.equal(res.body.data.updated, 1);

  const dir = await request(app).get('/api/v1/directory/schools?claimed=false');
  const found = dir.body.data.find((s) => s.udiseCode === '10280155501');
  assert.ok(found);
  assert.equal(found.isClaimed, false);
  assert.equal(found.isVerified, false);
  assert.equal(found.verificationStatus, 'unclaimed');
  unclaimedSchoolId = found._id;

  // Claim school
  const claim = await request(app)
    .post(`/api/v1/schools/${unclaimedSchoolId}/claim`)
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({ officialEmail: 'admin@biharheritage.edu.in', officialPhone: '9876543219', designation: 'Principal' });
  assert.equal(claim.status, 201);
});

test('9. Production startup env validator fails fast on unsafe config', () => {
  const { validateProductionEnv } = require('../src/config/env');

  // Missing Razorpay keys, in-memory DB, seeding on, weak secret, default admin password
  assert.throws(
    () =>
      validateProductionEnv({
        NODE_ENV: 'production',
        USE_IN_MEMORY_DB: 'true',
        SEED_ON_BOOT: 'true',
        MONGODB_URI: 'mongodb://example.com/db',
        RAZORPAY_KEY_ID: '',
        RAZORPAY_KEY_SECRET: '',
        RAZORPAY_WEBHOOK_SECRET: 'dev_webhook_secret_schoolconnect_india',
        JWT_ACCESS_SECRET: 'short',
        JWT_REFRESH_SECRET: 'sci_fallback_refresh_secret_change_in_prod_2026',
        FILE_SIGNING_SECRET: 'short',
        ADMIN_PASSWORD: 'Admin@12345',
        CLIENT_URL: 'http://localhost:5173',
      }),
    /Production environment validation failed/
  );

  // Valid production env passes cleanly
  const ok = validateProductionEnv({
    NODE_ENV: 'production',
    USE_IN_MEMORY_DB: 'false',
    SEED_ON_BOOT: 'false',
    MONGODB_URI: 'mongodb+srv://prod.example.com/schoolconnect',
    RAZORPAY_KEY_ID: 'rzp_live_1234567890',
    RAZORPAY_KEY_SECRET: 'super_secret_razorpay_key_live_987654',
    RAZORPAY_WEBHOOK_SECRET: 'whsec_strong_prod_webhook_secret_123456',
    JWT_ACCESS_SECRET: 'a'.repeat(48),
    JWT_REFRESH_SECRET: 'b'.repeat(48),
    FILE_SIGNING_SECRET: 'c'.repeat(48),
    CLIENT_URL: 'https://schoolconnectindia.com',
  });
  assert.equal(ok.valid, true);
});

test('10. Verified idempotent Razorpay webhooks, refunds & GST-ready invoices', async () => {
  const crypto = require('node:crypto');
  const env = require('../src/config/env');
  const { SystemSettings } = require('../src/models');

  // Temporarily enable ₹9 fee + 18% GST to verify Razorpay order/webhook/CGST/SGST flow
  await SystemSettings.updateOne(
    { key: 'global' },
    { $set: { 'pricing.teacherRegistrationFee': 9, 'pricing.gstPercentage': 18, 'pricing.taxInclusive': true } }
  );

  try {
  // Register unpaid teacher in Bihar (same state as seller -> intra_state CGST+SGST)
  const reg = await request(app).post('/api/v1/auth/register/teacher').send({
    fullName: 'Webhook Test Teacher',
    email: 'webhook.teacher@example.com',
    mobile: '9876500088',
    password: 'Password@123',
    confirmPassword: 'Password@123',
    state: 'Bihar',
    district: 'Patna',
    city: 'Patna',
    highestQualification: 'M.Sc.',
    teachingQualification: 'B.Ed',
  });
  assert.equal(reg.status, 201);
  const wToken = reg.body.data.accessToken;

  const order = await request(app)
    .post('/api/v1/payments/create-registration-order')
    .set('Authorization', `Bearer ${wToken}`);
  assert.equal(order.status, 201);
  const orderId = order.body.data.orderId;
  const paymentDbId = order.body.data.paymentId;

  // Reject invalid webhook signature
  const payload = {
    event: 'payment.captured',
    payload: { payment: { entity: { id: 'pay_wh_test_001', order_id: orderId } } },
  };
  const rawBody = JSON.stringify(payload);
  const badWh = await request(app)
    .post('/api/v1/payments/webhook')
    .set('x-razorpay-signature', 'invalid_sig')
    .set('x-razorpay-event-id', 'evt_bad_1')
    .send(payload);
  assert.equal(badWh.status, 400);

  // Valid signed webhook activates payment and generates GST invoice
  const validSig = crypto
    .createHmac('sha256', env.razorpayWebhookSecret)
    .update(rawBody)
    .digest('hex');
  const goodWh = await request(app)
    .post('/api/v1/payments/webhook')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', validSig)
    .set('x-razorpay-event-id', 'evt_cap_001')
    .send(rawBody);
  assert.equal(goodWh.status, 200);
  assert.equal(goodWh.body.data.duplicate, false);

  // Replay same webhook event -> idempotently ignored
  const replayWh = await request(app)
    .post('/api/v1/payments/webhook')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', validSig)
    .set('x-razorpay-event-id', 'evt_cap_001')
    .send(rawBody);
  assert.equal(replayWh.status, 200);
  assert.equal(replayWh.body.data.duplicate, true);

  // Fetch GST invoice JSON & HTML
  const inv = await request(app)
    .get(`/api/v1/payments/invoice/${paymentDbId}`)
    .set('Authorization', `Bearer ${wToken}`);
  assert.equal(inv.status, 200);
  assert.ok(inv.body.data.invoiceNumber.startsWith('SCI/'));
  assert.equal(inv.body.data.taxType, 'intra_state');
  assert.ok(inv.body.data.cgstAmount > 0);
  assert.ok(inv.body.data.sgstAmount > 0);

  const invHtml = await request(app)
    .get(`/api/v1/payments/invoice/${paymentDbId}?format=html`)
    .set('Authorization', `Bearer ${wToken}`);
  assert.equal(invHtml.status, 200);
  assert.ok(invHtml.text.includes('TAX INVOICE'));
  assert.ok(invHtml.text.includes('CGST'));

  // Non-owner blocked from viewing another user's invoice
  const stolen = await request(app)
    .get(`/api/v1/payments/invoice/${paymentDbId}`)
    .set('Authorization', `Bearer ${teacherToken}`);
  assert.equal(stolen.status, 403);

  // Refund processed webhook
  const refPayload = {
    event: 'refund.processed',
    payload: { refund: { entity: { id: 'rfnd_wh_001', payment_id: 'pay_wh_test_001', amount: 900 } } },
  };
  const refRaw = JSON.stringify(refPayload);
  const refSig = crypto.createHmac('sha256', env.razorpayWebhookSecret).update(refRaw).digest('hex');
  const refWh = await request(app)
    .post('/api/v1/payments/webhook')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', refSig)
    .set('x-razorpay-event-id', 'evt_ref_001')
    .send(refPayload);
  assert.equal(refWh.status, 200);

  const afterRef = await request(app)
    .get(`/api/v1/payments/invoice/${paymentDbId}`)
    .set('Authorization', `Bearer ${wToken}`);
  assert.equal(afterRef.body.data.status, 'refunded');

  } finally {
    // Restore free default (₹0) & GST 0 for clean state
    await SystemSettings.updateOne(
      { key: 'global' },
      { $set: { 'pricing.teacherRegistrationFee': 0, 'pricing.gstPercentage': 0 } }
    );
  }
});

test('11. Server-side RBAC, privacy masking, status transitions & logout token revocation', async () => {
  const { SystemSettings } = require('../src/models');
  // Temporarily set fee > 0 to verify unpaid user 402 guard
  await SystemSettings.updateOne(
    { key: 'global' },
    { $set: { 'pricing.teacherRegistrationFee': 9 } }
  );

  let unpaidReg;
  try {
    // Unpaid user blocked from creating posts
    unpaidReg = await request(app).post('/api/v1/auth/register/teacher').send({
      fullName: 'Unpaid Teacher',
      email: 'unpaid.rbac@example.com',
      mobile: '9876500077',
      password: 'Password@123',
      confirmPassword: 'Password@123',
      state: 'Bihar',
      city: 'Patna',
      highestQualification: 'B.Sc.',
    });
    assert.equal(unpaidReg.status, 201);
    const unpaidToken = unpaidReg.body.data.accessToken;

    const blockedPost = await request(app)
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${unpaidToken}`)
      .send({ content: 'Trying to post before paying' });
    assert.equal(blockedPost.status, 402);
  } finally {
    await SystemSettings.updateOne(
      { key: 'global' },
      { $set: { 'pricing.teacherRegistrationFee': 0 } }
    );
  }

  // ATS hides candidate mobile & email by default (visibilitySettings defaults to false)
  const ats = await request(app)
    .get('/api/v1/applications/school')
    .set('Authorization', `Bearer ${schoolToken}`);
  assert.equal(ats.status, 200);
  const amitApp = ats.body.data.find((a) => a.teacherProfileId?.fullName === 'Amit Raj');
  assert.ok(amitApp);
  assert.equal(amitApp.userId.mobile, 'Hidden by candidate');
  assert.equal(amitApp.userId.email, 'Hidden by candidate');

  // Public school endpoints strip verificationDocuments & provenance
  const pubSchools = await request(app).get('/api/v1/schools/discover');
  assert.equal(pubSchools.status, 200);
  assert.equal(pubSchools.body.data[0].verificationDocuments, undefined);
  assert.equal(pubSchools.body.data[0].provenance, undefined);

  // School followers endpoint does not expose emails
  const followers = await request(app)
    .get('/api/v1/schools/followers')
    .set('Authorization', `Bearer ${schoolToken}`);
  assert.equal(followers.status, 200);
  followers.body.data.forEach((f) => {
    assert.equal(f.followerUserId?.email, undefined);
  });

  // Invalid status transition blocked (school cannot set withdrawn)
  const badTrans = await request(app)
    .patch(`/api/v1/applications/${createdAppId}/status`)
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({ status: 'withdrawn' });
  assert.equal(badTrans.status, 400);

  // Logout revokes refresh token in DB
  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'amit.raj.test@example.com', password: 'Password@123' });
  const cookies = loginRes.headers['set-cookie'];
  const at = loginRes.body.data.accessToken;
  const logoutRes = await request(app)
    .post('/api/v1/auth/logout')
    .set('Authorization', `Bearer ${at}`)
    .set('Cookie', cookies);
  assert.equal(logoutRes.status, 200);

  const refreshAfterLogout = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Cookie', cookies);
  assert.equal(refreshAfterLogout.status, 401);
});

test('12. Secure uploads (magic-byte check) & private signed document URLs', async () => {
  // Spoofed PDF (text bytes claiming to be application/pdf) rejected with 400
  const fakePdf = Buffer.from('not really a pdf file at all!');
  const spoofed = await request(app)
    .post('/api/v1/uploads/document')
    .set('Authorization', `Bearer ${teacherToken}`)
    .field('folder', 'resumes')
    .attach('file', fakePdf, { filename: 'resume.pdf', contentType: 'application/pdf' });
  assert.equal(spoofed.status, 400);
  assert.equal(spoofed.body.code, 'INVALID_FILE_SIGNATURE');

  // Invalid folder traversal rejected
  const validPdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
  const badFolder = await request(app)
    .post('/api/v1/uploads/document')
    .set('Authorization', `Bearer ${teacherToken}`)
    .field('folder', '../secrets')
    .attach('file', validPdf, { filename: 'resume.pdf', contentType: 'application/pdf' });
  assert.equal(badFolder.status, 400);

  // Valid PDF upload stored privately & returns signed URL
  const up = await request(app)
    .post('/api/v1/uploads/document')
    .set('Authorization', `Bearer ${teacherToken}`)
    .field('folder', 'resumes')
    .attach('file', validPdf, { filename: 'amit-resume.pdf', contentType: 'application/pdf' });
  assert.equal(up.status, 201);
  assert.equal(up.body.data.isPrivate, true);
  const docId = up.body.data.documentId;
  const signedRel = up.body.data.relativeUrl;

  // Signed URL streams file with nosniff + attachment
  const dl = await request(app).get(signedRel);
  assert.equal(dl.status, 200);
  assert.equal(dl.headers['x-content-type-options'], 'nosniff');
  assert.ok(String(dl.headers['content-disposition']).includes('attachment'));

  // Tampered signature rejected with 403
  const tampered = await request(app).get(`${signedRel.slice(0, -2)}00`);
  assert.equal(tampered.status, 403);

  // School where Amit applied IS allowed to get a fresh signed URL
  const schoolSigned = await request(app)
    .get(`/api/v1/uploads/documents/${docId}/signed-url`)
    .set('Authorization', `Bearer ${schoolToken}`);
  assert.equal(schoolSigned.status, 200);

  // Unrelated teacher is DENIED access to Amit's private resume
  const otherLogin = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'priya.sharma@example.com', password: 'Teacher@123' });
  const strangerDenied = await request(app)
    .get(`/api/v1/uploads/documents/${docId}/signed-url`)
    .set('Authorization', `Bearer ${otherLogin.body.data.accessToken}`);
  assert.equal(strangerDenied.status, 403);
});

test('13. DPDP Act compliance: notice, consents, data export & account deletion', async () => {
  const notice = await request(app).get('/api/v1/privacy/notice');
  assert.equal(notice.status, 200);
  assert.ok(notice.body.data.grievanceEmail);

  // Register a disposable teacher for DPDP lifecycle
  const reg = await request(app).post('/api/v1/auth/register/teacher').send({
    fullName: 'DPDP Test User',
    email: 'dpdp.user@example.com',
    mobile: '9876500099',
    password: 'Password@123',
    confirmPassword: 'Password@123',
    state: 'Bihar',
    city: 'Patna',
    highestQualification: 'M.A.',
  });
  assert.equal(reg.status, 201);
  const dToken = reg.body.data.accessToken;
  const dSlug = reg.body.data.teacherProfile.slug;

  // Update & withdraw consent
  const consentRes = await request(app)
    .put('/api/v1/privacy/consents')
    .set('Authorization', `Bearer ${dToken}`)
    .send({ purposeConsents: { emailNotifications: false, analytics: true } });
  assert.equal(consentRes.status, 200);
  assert.equal(consentRes.body.data.purposeConsents.emailNotifications, false);
  assert.equal(consentRes.body.data.purposeConsents.analytics, true);

  // Export data bundle (JSON)
  const exp = await request(app)
    .get('/api/v1/privacy/export')
    .set('Authorization', `Bearer ${dToken}`);
  assert.equal(exp.status, 200);
  assert.ok(String(exp.headers['content-disposition']).includes('attachment'));
  const bundle = JSON.parse(exp.text);
  assert.equal(bundle.account.email, 'dpdp.user@example.com');
  assert.ok(bundle.consentHistory.length >= 2);

  // Delete requires exact confirmation & password
  const badDel = await request(app)
    .post('/api/v1/privacy/delete-account')
    .set('Authorization', `Bearer ${dToken}`)
    .send({ password: 'WrongPassword', confirmation: 'DELETE' });
  assert.equal(badDel.status, 401);

  const del = await request(app)
    .post('/api/v1/privacy/delete-account')
    .set('Authorization', `Bearer ${dToken}`)
    .send({ password: 'Password@123', confirmation: 'DELETE', reason: 'Testing DPDP erasure' });
  assert.equal(del.status, 200);

  // Deleted user cannot login or view profile publicly
  const loginAfter = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'dpdp.user@example.com', password: 'Password@123' });
  assert.equal(loginAfter.status, 401);

  const pubAfter = await request(app).get(`/api/v1/teachers/slug/${dSlug}`);
  assert.equal(pubAfter.status, 404);
});

test('14. Enhanced match score: reasons, missingSkills, breakdown, preferred locations & annual salary', async () => {
  const { calculateMatchScore } = require('../src/services/matching.service');

  const teacher = {
    subjects: ['Physics'],
    highestQualification: 'M.Sc.',
    teachingQualification: 'B.Ed',
    totalExperienceYears: 1,
    city: 'Jaipur',
    district: 'Jaipur',
    state: 'Rajasthan',
    preferredJobLocations: ['Patna, Bihar'],
    location: { type: 'Point', coordinates: [75.7873, 26.9124] },
    skills: ['Lesson Planning', 'Smart Board'],
    certifications: [],
    preferredSalaryMin: 30000,
  };

  const job = {
    title: 'Senior Mathematics PGT',
    subject: 'Mathematics',
    requiredQualification: 'M.Sc. Mathematics + B.Ed',
    experienceMin: 3,
    experienceMax: 8,
    city: 'Patna',
    district: 'Patna',
    state: 'Bihar',
    location: { type: 'Point', coordinates: [85.1376, 25.5941] },
    salaryMin: 480000,
    salaryMax: 600000,
    salaryPeriod: 'annual',
    requiredSkills: ['Smart Board', 'Lab Management', 'CBSE Board Prep'],
  };

  const result = calculateMatchScore(teacher, job);
  assert.equal(typeof result.score, 'number');
  assert.ok(Array.isArray(result.reasons));
  assert.ok(Array.isArray(result.missingSkills));
  assert.ok(result.breakdown && typeof result.breakdown === 'object');

  // Even though both coordinates exist far apart (~950 km), preferredJobLocations still awards 17 pts
  assert.equal(result.breakdown.location, 17);
  assert.ok(result.reasons.some((r) => r.includes('preferred job location')));

  // Annual salary 600,000 / 12 = 50,000 >= 30,000 -> 10 pts
  assert.equal(result.breakdown.salary, 10);

  // Missing skills include subject, experience, and unmatched requiredSkills (NOT Smart Board)
  assert.ok(result.missingSkills.includes('Subject: Mathematics'));
  assert.ok(result.missingSkills.includes('3+ yrs teaching experience'));
  assert.ok(result.missingSkills.includes('Lab Management'));
  assert.ok(result.missingSkills.includes('CBSE Board Prep'));
  assert.ok(!result.missingSkills.includes('Smart Board'));

  // API endpoints expose matchMissingSkills / match.missingSkills
  const listRes = await request(app)
    .get('/api/v1/jobs')
    .set('Authorization', `Bearer ${teacherToken}`);
  assert.equal(listRes.status, 200);
  assert.ok(listRes.body.data.length > 0);
  assert.ok(Array.isArray(listRes.body.data[0].matchMissingSkills));

  const firstSlug = listRes.body.data[0].slug;
  const detailRes = await request(app)
    .get(`/api/v1/jobs/slug/${firstSlug}`)
    .set('Authorization', `Bearer ${teacherToken}`);
  assert.equal(detailRes.status, 200);
  assert.ok(Array.isArray(detailRes.body.data.match.missingSkills));
  assert.ok(detailRes.body.data.match.breakdown);
});

test('15. Saved searches CRUD, job alerts toggle & live job alert notification trigger', async () => {
  const { Notification } = require('../src/models');

  // Saved searches CRUD
  const addSearch = await request(app)
    .post('/api/v1/teachers/saved-searches')
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({ label: 'Patna Chemistry CBSE', filters: { subject: 'Chemistry', city: 'Patna', board: 'CBSE' } });
  assert.equal(addSearch.status, 201);
  const searchId = addSearch.body.data[addSearch.body.data.length - 1]._id;

  const getSearches = await request(app)
    .get('/api/v1/teachers/saved-searches')
    .set('Authorization', `Bearer ${teacherToken}`);
  assert.equal(getSearches.status, 200);
  assert.ok(getSearches.body.data.some((s) => String(s._id) === String(searchId)));

  const delSearch = await request(app)
    .delete(`/api/v1/teachers/saved-searches/${searchId}`)
    .set('Authorization', `Bearer ${teacherToken}`);
  assert.equal(delSearch.status, 200);
  assert.ok(!delSearch.body.data.some((s) => String(s._id) === String(searchId)));

  // Job Alert create & live trigger on matching job post
  const addAlert = await request(app)
    .post('/api/v1/teachers/job-alerts')
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({
      label: 'Phase3 Chemistry Alert',
      subject: 'Chemistry',
      minSalary: 20000,
      frequency: 'instant',
    });
  assert.equal(addAlert.status, 201);
  const alertId = addAlert.body.data[addAlert.body.data.length - 1]._id;

  const getAlerts = await request(app)
    .get('/api/v1/teachers/job-alerts')
    .set('Authorization', `Bearer ${teacherToken}`);
  assert.equal(getAlerts.status, 200);
  assert.ok(getAlerts.body.data.some((a) => String(a._id) === String(alertId)));

  const meRes = await request(app)
    .get('/api/v1/auth/me')
    .set('Authorization', `Bearer ${teacherToken}`);
  const teacherUserId = meRes.body.data.user._id;

  const beforeCount = await Notification.countDocuments({ userId: teacherUserId, type: 'job_match' });

  // Post matching Chemistry job -> should trigger job_match notification
  const postJob1 = await request(app)
    .post('/api/v1/jobs')
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({
      title: 'PGT Chemistry Faculty Phase3',
      position: 'PGT Teacher',
      subject: 'Chemistry',
      vacancies: 1,
      requiredQualification: 'M.Sc. Chemistry + B.Ed',
      experienceMin: 2,
      experienceMax: 6,
      salaryMin: 35000,
      salaryMax: 48000,
      salaryPeriod: 'monthly',
      jobType: 'Full Time',
      description: 'Teach senior secondary Chemistry with lab practical guidance and board exam mentoring.',
      deadline: new Date(Date.now() + 25 * 86400000).toISOString(),
      publishAsPost: false,
    });
  assert.equal(postJob1.status, 201);

  const afterMatchCount = await Notification.countDocuments({ userId: teacherUserId, type: 'job_match' });
  assert.equal(afterMatchCount, beforeCount + 1);

  // Pause alert -> posting another matching job should NOT trigger notification
  const pauseRes = await request(app)
    .patch(`/api/v1/teachers/job-alerts/${alertId}`)
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({ isActive: false });
  assert.equal(pauseRes.status, 200);
  const pausedAlert = pauseRes.body.data.find((a) => String(a._id) === String(alertId));
  assert.equal(pausedAlert.isActive, false);

  const postJob2 = await request(app)
    .post('/api/v1/jobs')
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({
      title: 'TGT Chemistry Lab Coordinator Phase3',
      position: 'TGT Teacher',
      subject: 'Chemistry',
      vacancies: 1,
      requiredQualification: 'B.Sc. Chemistry + B.Ed',
      experienceMin: 1,
      experienceMax: 4,
      salaryMin: 28000,
      salaryMax: 36000,
      salaryPeriod: 'monthly',
      jobType: 'Full Time',
      description: 'Coordinate school chemistry lab and assist classes 8 to 10 with experiments.',
      deadline: new Date(Date.now() + 25 * 86400000).toISOString(),
      publishAsPost: false,
    });
  assert.equal(postJob2.status, 201);

  const afterPauseCount = await Notification.countDocuments({ userId: teacherUserId, type: 'job_match' });
  assert.equal(afterPauseCount, afterMatchCount);

  // Cleanup alert
  const delAlert = await request(app)
    .delete(`/api/v1/teachers/job-alerts/${alertId}`)
    .set('Authorization', `Bearer ${teacherToken}`);
  assert.equal(delAlert.status, 200);
});

test('16. Real salary insights aggregation, demoVideo validation & profile strength checklist', async () => {
  // Real data aggregation across DB jobs
  const insights = await request(app).get('/api/v1/jobs/salary-insights?subject=Chemistry');
  assert.equal(insights.status, 200);
  assert.ok(insights.body.data.sampleSize >= 2);
  assert.ok(insights.body.data.minMonthly <= insights.body.data.medianMonthly);
  assert.ok(insights.body.data.medianMonthly <= insights.body.data.maxMonthly);
  assert.ok(Array.isArray(insights.body.data.byBoard) && insights.body.data.byBoard.length > 0);
  assert.ok(Array.isArray(insights.body.data.byPosition) && insights.body.data.byPosition.length > 0);

  // Unmatched filter returns honest empty sampleSize: 0 with null metrics (never fake numbers)
  const emptyInsights = await request(app).get('/api/v1/jobs/salary-insights?subject=NoSuchSubjectXYZ999');
  assert.equal(emptyInsights.status, 200);
  assert.equal(emptyInsights.body.data.sampleSize, 0);
  assert.equal(emptyInsights.body.data.medianMonthly, null);
  assert.equal(emptyInsights.body.data.avgMinMonthly, null);

  // Reject unsafe javascript: demoVideo URL
  const badVideo = await request(app)
    .put('/api/v1/teachers/my-profile')
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({ demoVideo: { url: 'javascript:alert(1)', title: 'Bad Video' } });
  assert.equal(badVideo.status, 400);
  assert.equal(badVideo.body.code, 'INVALID_VIDEO_URL');

  // Accept valid demoVideo & resumeTemplate, return structured strength.checklist
  const goodVideo = await request(app)
    .put('/api/v1/teachers/my-profile')
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({
      resumeTemplate: 'modern',
      demoVideo: {
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Quadratic Equations Demo Class',
        subject: 'Mathematics',
        durationLabel: '6 min',
      },
    });
  assert.equal(goodVideo.status, 200);
  assert.equal(goodVideo.body.data.profile.resumeTemplate, 'modern');
  assert.ok(Array.isArray(goodVideo.body.data.strength.checklist));
  const totalWeight = goodVideo.body.data.strength.checklist.reduce((sum, c) => sum + c.weight, 0);
  assert.equal(totalWeight, 100);
  const demoItem = goodVideo.body.data.strength.checklist.find((c) => c.key === 'demoVideo');
  assert.equal(demoItem.completed, true);

  // Public profile exposes sanitized demoVideo
  const slug = goodVideo.body.data.profile.slug;
  const pubRes = await request(app).get(`/api/v1/teachers/slug/${slug}`);
  assert.equal(pubRes.status, 200);
  assert.equal(pubRes.body.data.profile.demoVideo.title, 'Quadratic Equations Demo Class');
  assert.equal(pubRes.body.data.profile.demoVideo.subject, 'Mathematics');
});

test('17. Job templates CRUD, duplicate with screening questions & required screening validation', async () => {
  // Fetch built-in & custom templates directly from MongoDB JobTemplate collection
  const { JobTemplate } = require('../src/models');
  const dbTplCount = await JobTemplate.countDocuments({ isBuiltIn: true });
  assert.ok(dbTplCount >= 5);
  const tpls = await request(app)
    .get('/api/v1/jobs/templates')
    .set('Authorization', `Bearer ${schoolToken}`);
  assert.equal(tpls.status, 200);
  assert.ok(tpls.body.data.builtIn.length >= 5);

  // Admin master-data DB read & update
  const adminMd = await request(app)
    .get('/api/v1/admin/master-data')
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(adminMd.status, 200);
  assert.ok(adminMd.body.data.boards.length >= 1);
  const updMd = await request(app)
    .put('/api/v1/admin/master-data')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ boards: [...adminMd.body.data.boards, 'NIOS Test'] });
  assert.equal(updMd.status, 200);
  assert.ok(updMd.body.data.boards.includes('NIOS Test'));
  // Restore boards
  await request(app)
    .put('/api/v1/admin/master-data')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ boards: adminMd.body.data.boards });

  // Create custom template
  const addTpl = await request(app)
    .post('/api/v1/jobs/templates')
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({
      name: 'Phase4 Physics Template',
      position: 'PGT Teacher',
      subject: 'Physics',
      requiredQualification: 'M.Sc. Physics + B.Ed',
      experienceMin: 2,
      experienceMax: 6,
      salaryMin: 36000,
      salaryMax: 52000,
      description: 'Teach Class 11–12 Physics with practical lab supervision and board prep.',
      screeningQuestions: [
        { question: 'Are you comfortable teaching JEE basics?', type: 'yes_no', required: true },
      ],
    });
  assert.equal(addTpl.status, 201);
  const tplId = addTpl.body.data[addTpl.body.data.length - 1]._id;

  // Delete custom template
  const delTpl = await request(app)
    .delete(`/api/v1/jobs/templates/${tplId}`)
    .set('Authorization', `Bearer ${schoolToken}`);
  assert.equal(delTpl.status, 200);

  // Create job with required screening question
  const jobRes = await request(app)
    .post('/api/v1/jobs')
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({
      title: 'PGT Physics Screening Role Phase4',
      position: 'PGT Teacher',
      subject: 'Physics',
      vacancies: 1,
      requiredQualification: 'M.Sc. Physics + B.Ed',
      experienceMin: 2,
      experienceMax: 7,
      salaryMin: 38000,
      salaryMax: 54000,
      jobType: 'Full Time',
      description: 'Teach senior secondary Physics and mentor Olympiad students across the session.',
      screeningQuestions: [
        { question: 'Are you CTET/STET qualified?', type: 'yes_no', required: true },
        { question: 'Preferred shift note', type: 'text', required: false },
      ],
      deadline: new Date(Date.now() + 20 * 86400000).toISOString(),
      publishAsPost: false,
    });
  assert.equal(jobRes.status, 201);
  const screenedJobId = jobRes.body.data._id;

  // Duplicate preserves screeningQuestions
  const dupRes = await request(app)
    .post(`/api/v1/jobs/${screenedJobId}/duplicate`)
    .set('Authorization', `Bearer ${schoolToken}`);
  assert.equal(dupRes.status, 201);
  assert.equal(dupRes.body.data.screeningQuestions.length, 2);

  // Apply WITHOUT required screening answer -> 400 SCREENING_REQUIRED
  const missingAns = await request(app)
    .post(`/api/v1/applications/jobs/${screenedJobId}/apply`)
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({ coverLetter: 'Trying to skip screening' });
  assert.equal(missingAns.status, 400);
  assert.equal(missingAns.body.code, 'SCREENING_REQUIRED');

  // Apply WITH required screening answer -> 201 & saved
  const goodApp = await request(app)
    .post(`/api/v1/applications/jobs/${screenedJobId}/apply`)
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({
      screeningAnswers: [
        { question: 'Are you CTET/STET qualified?', answer: 'Yes' },
        { question: 'Preferred shift note', answer: 'Morning shift works best' },
      ],
    });
  assert.equal(goodApp.status, 201);
  assert.equal(goodApp.body.data.screeningAnswers[0].answer, 'Yes');
});

test('18. Team accounts (Principal & HR roles, edit permissions, remove) & shared ratings', async () => {
  // Add Principal
  const addPrincipal = await request(app)
    .post('/api/v1/schools/team')
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({
      fullName: 'Dr. Meera Principal',
      email: 'principal.phase4@example.com',
      memberRole: 'principal',
      password: 'Password@123',
    });
  assert.equal(addPrincipal.status, 201);
  assert.equal(addPrincipal.body.data.memberRole, 'principal');
  assert.equal(addPrincipal.body.data.permissions.canManageProfile, true);
  assert.equal(addPrincipal.body.data.permissions.canManageTeam, false);
  const principalMemberId = addPrincipal.body.data._id;

  // Add HR
  const addHr = await request(app)
    .post('/api/v1/schools/team')
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({
      fullName: 'Rohan HR',
      email: 'hr.phase4@example.com',
      memberRole: 'hr',
      password: 'Password@123',
    });
  assert.equal(addHr.status, 201);
  assert.equal(addHr.body.data.memberRole, 'hr');
  assert.equal(addHr.body.data.permissions.canManageProfile, false);
  assert.equal(addHr.body.data.permissions.canManageApplicants, true);
  const hrMemberId = addHr.body.data._id;

  // Login as Principal and rate candidate 5 stars
  const pLogin = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'principal.phase4@example.com', password: 'Password@123' });
  assert.equal(pLogin.status, 200);
  const pToken = pLogin.body.data.accessToken;

  const rate1 = await request(app)
    .post(`/api/v1/applications/${createdAppId}/rating`)
    .set('Authorization', `Bearer ${pToken}`)
    .send({ score: 5, comment: 'Strong pedagogy and board results' });
  assert.equal(rate1.status, 200);
  assert.equal(rate1.body.data.averageRating, 5);

  // School Owner rates same candidate 3 stars -> average = 4.0
  const rate2 = await request(app)
    .post(`/api/v1/applications/${createdAppId}/rating`)
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({ score: 3, comment: 'Needs slightly more lab experience' });
  assert.equal(rate2.status, 200);
  assert.equal(rate2.body.data.averageRating, 4);
  assert.equal(rate2.body.data.ratings.length, 2);

  // Edit HR role & permissions
  const patchHr = await request(app)
    .patch(`/api/v1/schools/team/${hrMemberId}`)
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({ designation: 'Senior HR Lead', permissions: { canViewPayments: true } });
  assert.equal(patchHr.status, 200);
  assert.equal(patchHr.body.data.designation, 'Senior HR Lead');
  assert.equal(patchHr.body.data.permissions.canViewPayments, true);

  // Owner cannot be deleted
  const teamList = await request(app)
    .get('/api/v1/schools/team')
    .set('Authorization', `Bearer ${schoolToken}`);
  const ownerMember = teamList.body.data.find((m) => m.memberRole === 'owner');
  const badOwnerDel = await request(app)
    .delete(`/api/v1/schools/team/${ownerMember._id}`)
    .set('Authorization', `Bearer ${schoolToken}`);
  assert.equal(badOwnerDel.status, 400);

  // Remove added HR member cleanly
  const rmHr = await request(app)
    .delete(`/api/v1/schools/team/${hrMemberId}`)
    .set('Authorization', `Bearer ${schoolToken}`);
  assert.equal(rmHr.status, 200);
  assert.ok(principalMemberId);
});

test('19. Demo class scheduling & RFC 5545 .ics calendar invite download with RBAC', async () => {
  const scheduled = new Date(Date.now() + 3 * 86400000).toISOString();
  const demoRes = await request(app)
    .post(`/api/v1/applications/${createdAppId}/interview`)
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({
      roundType: 'demo_class',
      durationMinutes: 40,
      demoTopic: 'Trigonometry Identities (Class 10)',
      mode: 'in_person',
      scheduledAt: scheduled,
      locationOrLink: 'Room 204, Academic Block',
      interviewerName: 'Dr. Meera Principal',
      instructions: 'Bring printed lesson plan',
    });
  assert.equal(demoRes.status, 200);
  assert.equal(demoRes.body.data.interviewDetails.roundType, 'demo_class');
  assert.equal(demoRes.body.data.interviewDetails.durationMinutes, 40);

  // Teacher downloads .ics
  const icsTeacher = await request(app)
    .get(`/api/v1/applications/${createdAppId}/interview.ics`)
    .set('Authorization', `Bearer ${teacherToken}`);
  assert.equal(icsTeacher.status, 200);
  assert.ok(String(icsTeacher.headers['content-type']).includes('text/calendar'));
  assert.ok(icsTeacher.text.includes('BEGIN:VCALENDAR'));
  assert.ok(icsTeacher.text.includes('Demo Class'));
  assert.ok(icsTeacher.text.includes('Trigonometry Identities'));

  // School downloads .ics
  const icsSchool = await request(app)
    .get(`/api/v1/applications/${createdAppId}/interview.ics`)
    .set('Authorization', `Bearer ${schoolToken}`);
  assert.equal(icsSchool.status, 200);

  // Unrelated teacher denied
  const strangerLogin = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'priya.sharma@example.com', password: 'Teacher@123' });
  const strangerIcs = await request(app)
    .get(`/api/v1/applications/${createdAppId}/interview.ics`)
    .set('Authorization', `Bearer ${strangerLogin.body.data.accessToken}`);
  assert.equal(strangerIcs.status, 403);
});

test('20. Invite to Apply & Digital Offer Letter lifecycle (send, HTML view, accept, double-respond blocked)', async () => {
  // Create a fresh open job for invite testing
  const invJob = await request(app)
    .post('/api/v1/jobs')
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({
      title: 'Biology Educator Invited Role Phase4',
      position: 'TGT Teacher',
      subject: 'Biology',
      vacancies: 1,
      requiredQualification: 'M.Sc. Biology + B.Ed',
      experienceMin: 1,
      experienceMax: 6,
      salaryMin: 30000,
      salaryMax: 44000,
      jobType: 'Full Time',
      description: 'Teach Biology for middle and secondary classes with lab activities.',
      deadline: new Date(Date.now() + 20 * 86400000).toISOString(),
      publishAsPost: false,
    });
  assert.equal(invJob.status, 201);

  const meRes = await request(app)
    .get('/api/v1/auth/me')
    .set('Authorization', `Bearer ${teacherToken}`);
  const tProfileId = meRes.body.data.teacherProfile._id;

  // School sends Invite to Apply
  const inviteRes = await request(app)
    .post('/api/v1/applications/invites')
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({
      teacherProfileId: tProfileId,
      jobId: invJob.body.data._id,
      message: 'We were impressed by your profile and invite you to apply.',
    });
  assert.equal(inviteRes.status, 201);
  const inviteId = inviteRes.body.data._id;

  // Duplicate invite blocked
  const dupInv = await request(app)
    .post('/api/v1/applications/invites')
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({ teacherProfileId: tProfileId, jobId: invJob.body.data._id });
  assert.equal(dupInv.status, 409);

  // School & Teacher list invites
  const schInv = await request(app)
    .get('/api/v1/applications/invites/school')
    .set('Authorization', `Bearer ${schoolToken}`);
  assert.equal(schInv.status, 200);
  assert.ok(schInv.body.data.some((i) => String(i._id) === String(inviteId)));

  const myInv = await request(app)
    .get('/api/v1/applications/invites/my')
    .set('Authorization', `Bearer ${teacherToken}`);
  assert.equal(myInv.status, 200);
  assert.ok(myInv.body.data.some((i) => String(i._id) === String(inviteId)));

  // Teacher declines invite
  const declineInv = await request(app)
    .patch(`/api/v1/applications/invites/${inviteId}/respond`)
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({ status: 'declined' });
  assert.equal(declineInv.status, 200);
  assert.equal(declineInv.body.data.status, 'declined');

  // Digital Offer Letter lifecycle on createdAppId
  const offerRes = await request(app)
    .post(`/api/v1/applications/${createdAppId}/offer`)
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({
      designation: 'Senior Mathematics Teacher',
      salaryOffered: 42000,
      joiningDate: new Date(Date.now() + 14 * 86400000).toISOString(),
      probationMonths: 6,
      workHours: '8:00 AM – 2:30 PM',
      benefits: 'PF + Staff Medical Cover',
      message: 'Welcome to our faculty!',
    });
  assert.equal(offerRes.status, 201);
  assert.equal(offerRes.body.data.status, 'selected');
  assert.equal(offerRes.body.data.offerDetails.status, 'sent');
  assert.ok(offerRes.body.data.offerDetails.offerReference.startsWith('SCI-OFF-'));

  // Printable HTML offer letter accessible to teacher
  const htmlOffer = await request(app)
    .get(`/api/v1/applications/${createdAppId}/offer-letter?format=html`)
    .set('Authorization', `Bearer ${teacherToken}`);
  assert.equal(htmlOffer.status, 200);
  assert.ok(htmlOffer.text.includes('Senior Mathematics Teacher'));
  assert.ok(htmlOffer.text.includes('42,000'));

  // Teacher accepts offer
  const acceptRes = await request(app)
    .patch(`/api/v1/applications/${createdAppId}/offer/respond`)
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({ decision: 'accepted', note: 'Excited to join!' });
  assert.equal(acceptRes.status, 200);
  assert.equal(acceptRes.body.data.offerDetails.status, 'accepted');

  // Second response blocked (offer no longer pending)
  const doubleResp = await request(app)
    .patch(`/api/v1/applications/${createdAppId}/offer/respond`)
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({ decision: 'declined' });
  assert.equal(doubleResp.status, 400);
  assert.equal(doubleResp.body.code, 'OFFER_NOT_PENDING');
});

test('21. Teacher ID/CTET/B.Ed & School verification documents with Admin review badges', async () => {
  const validPdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

  // Teacher uploads private CTET PDF
  const upDoc = await request(app)
    .post('/api/v1/uploads/document')
    .set('Authorization', `Bearer ${teacherToken}`)
    .field('folder', 'certificates')
    .attach('file', validPdf, { filename: 'ctet-cert.pdf', contentType: 'application/pdf' });
  assert.equal(upDoc.status, 201);

  const attachRes = await request(app)
    .post('/api/v1/teachers/verification-documents')
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({
      docType: 'ctet',
      title: 'CTET Paper II 2025',
      documentId: upDoc.body.data.documentId,
      url: upDoc.body.data.url,
    });
  assert.equal(attachRes.status, 201);
  const docSubId = attachRes.body.data[attachRes.body.data.length - 1]._id;

  const meRes = await request(app)
    .get('/api/v1/auth/me')
    .set('Authorization', `Bearer ${teacherToken}`);
  const tProfileId = meRes.body.data.teacherProfile._id;
  const tSlug = meRes.body.data.teacherProfile.slug;

  // Admin approves CTET document -> awards "CTET Verified" badge
  const reviewRes = await request(app)
    .patch(`/api/v1/admin/teachers/${tProfileId}/documents/${docSubId}/review`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ decision: 'approve', remarks: 'Verified with roll number' });
  assert.equal(reviewRes.status, 200);
  assert.equal(reviewRes.body.data.isCredentialsVerified, true);
  assert.ok(reviewRes.body.data.verifiedBadges.includes('CTET Verified'));

  // Public profile exposes verifiedBadges, NEVER private verificationDocuments
  const pubRes = await request(app).get(`/api/v1/teachers/slug/${tSlug}`);
  assert.equal(pubRes.status, 200);
  assert.ok(pubRes.body.data.profile.verifiedBadges.includes('CTET Verified'));
  assert.equal(pubRes.body.data.profile.verificationDocuments, undefined);

  // School uploads private recognition document
  const sUp = await request(app)
    .post('/api/v1/uploads/document')
    .set('Authorization', `Bearer ${schoolToken}`)
    .field('folder', 'verification_docs')
    .attach('file', validPdf, { filename: 'cbse-aff.pdf', contentType: 'application/pdf' });
  assert.equal(sUp.status, 201);

  const sAttach = await request(app)
    .post('/api/v1/schools/verification-documents')
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({
      title: 'CBSE Affiliation Letter',
      docType: 'affiliation',
      documentId: sUp.body.data.documentId,
      url: sUp.body.data.url,
    });
  assert.equal(sAttach.status, 201);
  assert.ok(sAttach.body.data.some((d) => d.title === 'CBSE Affiliation Letter'));
});

test('22. Scam job detection auto-hold, Admin moderation & user blocking', async () => {
  const { Report } = require('../src/models');

  // Post a clearly fraudulent job demanding UPI registration fee & WhatsApp only
  const scamJobRes = await request(app)
    .post('/api/v1/jobs')
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({
      title: 'Urgent Teacher Hiring Guaranteed Placement',
      position: 'TGT Teacher',
      subject: 'English',
      vacancies: 5,
      requiredQualification: 'Any Graduate',
      experienceMin: 0,
      experienceMax: 10,
      salaryMin: 40000,
      salaryMax: 500000,
      jobType: 'Full Time',
      description: 'Pay registration fee Rs 999 via UPI for 100% job guarantee! Contact WhatsApp only at bit.ly/fakejob',
      deadline: new Date(Date.now() + 20 * 86400000).toISOString(),
    });
  assert.equal(scamJobRes.status, 201);
  assert.equal(scamJobRes.body.data.scamRiskLevel, 'high');
  assert.equal(scamJobRes.body.data.status, 'paused');
  assert.equal(scamJobRes.body.data.isFlagged, true);
  const scamJobId = scamJobRes.body.data._id;

  // Auto-report created in moderation queue
  const autoReport = await Report.findOne({ targetType: 'job', targetId: scamJobId, status: 'pending' });
  assert.ok(autoReport);

  // Admin resolves report & removes job
  const resolveRes = await request(app)
    .patch(`/api/v1/admin/reports/${autoReport._id}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ status: 'resolved', moderationAction: 'remove_job', actionTaken: 'Confirmed advance-fee scam' });
  assert.equal(resolveRes.status, 200);
  assert.equal(resolveRes.body.data.status, 'resolved');

  // User blocking enforcement across connections & messaging
  const otherLogin = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'priya.sharma@example.com', password: 'Teacher@123' });
  const priyaToken = otherLogin.body.data.accessToken;
  const priyaId = otherLogin.body.data.user._id;

  const blockRes = await request(app)
    .post(`/api/v1/social/block/${priyaId}`)
    .set('Authorization', `Bearer ${teacherToken}`);
  assert.equal(blockRes.status, 200);

  const blockedConn = await request(app)
    .post('/api/v1/social/connections/request')
    .set('Authorization', `Bearer ${priyaToken}`)
    .send({ recipientId: (await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${teacherToken}`)).body.data.user._id });
  assert.equal(blockedConn.status, 403);
  assert.equal(blockedConn.body.code, 'USER_BLOCKED');

  const blockedList = await request(app)
    .get('/api/v1/social/blocked')
    .set('Authorization', `Bearer ${teacherToken}`);
  assert.equal(blockedList.status, 200);
  assert.ok(blockedList.body.data.some((u) => String(u._id) === String(priyaId)));

  // Unblock restores cleanly
  const unblockRes = await request(app)
    .delete(`/api/v1/social/block/${priyaId}`)
    .set('Authorization', `Bearer ${teacherToken}`);
  assert.equal(unblockRes.status, 200);
});

test('23. Notification channels: Push subscription & Opt-In WhatsApp dispatch', async () => {
  const { Notification } = require('../src/models');
  const { getDevWhatsappOutbox } = require('../src/services/whatsapp.service');

  const prefRes = await request(app)
    .put('/api/v1/notifications/preferences')
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({ whatsappOptIn: true, whatsappNumber: '9876543210' });
  assert.equal(prefRes.status, 200);
  assert.equal(prefRes.body.data.whatsappOptIn, true);

  const pushRes = await request(app)
    .post('/api/v1/notifications/push-subscription')
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({ endpoint: 'https://push.example.com/sub/test-phase5', keys: { p256dh: 'abc', auth: 'xyz' } });
  assert.equal(pushRes.status, 201);
  assert.ok(pushRes.body.data.pushSubscriptionsCount >= 1);

  const meRes = await request(app)
    .get('/api/v1/auth/me')
    .set('Authorization', `Bearer ${teacherToken}`);
  const tProfileId = meRes.body.data.teacherProfile._id;
  const teacherUserId = meRes.body.data.user._id;

  // Trigger a high-priority teacher_verification_update notification via Admin verify
  const beforeWa = getDevWhatsappOutbox().length;
  const vRes = await request(app)
    .patch(`/api/v1/admin/teachers/${tProfileId}/documents/${meRes.body.data.teacherProfile.verificationDocuments[0]._id}/review`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ decision: 'approve', remarks: 'Channel test' });
  assert.equal(vRes.status, 200);

  assert.ok(getDevWhatsappOutbox().length >= beforeWa + 1);
  const latestNotif = await Notification.findOne({ userId: teacherUserId, type: 'teacher_verification_update' }).sort({ createdAt: -1 });
  assert.equal(latestNotif.channels.whatsapp, true);
  assert.equal(latestNotif.channels.push, true);
});

test('24. Verified-interaction-only school reviews & Referrals endpoint', async () => {
  const schoolMe = await request(app)
    .get('/api/v1/schools/my-school')
    .set('Authorization', `Bearer ${schoolToken}`);
  const schoolId = schoolMe.body.data.school._id;
  const schoolSlug = schoolMe.body.data.school.slug;

  // Unrelated teacher (priya) has NOT applied/interviewed/worked at this school -> blocked 403
  const priyaLogin = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'priya.sharma@example.com', password: 'Teacher@123' });
  const priyaToken = priyaLogin.body.data.accessToken;

  const blockedReview = await request(app)
    .post(`/api/v1/schools/${schoolId}/reviews`)
    .set('Authorization', `Bearer ${priyaToken}`)
    .send({ rating: 1, title: 'Unverified', comment: 'Should be rejected' });
  assert.equal(blockedReview.status, 403);
  assert.equal(blockedReview.body.code, 'VERIFIED_INTERACTION_REQUIRED');

  const priyaView = await request(app)
    .get(`/api/v1/schools/slug/${schoolSlug}`)
    .set('Authorization', `Bearer ${priyaToken}`);
  assert.equal(priyaView.body.data.canReview, false);

  // Teacher who applied & received an offer CAN submit a verified review
  const teacherView = await request(app)
    .get(`/api/v1/schools/slug/${schoolSlug}`)
    .set('Authorization', `Bearer ${teacherToken}`);
  assert.equal(teacherView.body.data.canReview, true);

  const okReview = await request(app)
    .post(`/api/v1/schools/${schoolId}/reviews`)
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({ rating: 5, title: 'Transparent hiring', comment: 'Smooth demo class and offer process.' });
  assert.equal(okReview.status, 201);
  assert.equal(okReview.body.data.verifiedInteractionType, 'offer');

  // Referrals endpoint returns referralCode & URL cleanly
  const refRes = await request(app)
    .get('/api/v1/social/referrals')
    .set('Authorization', `Bearer ${teacherToken}`);
  assert.equal(refRes.status, 200);
  assert.ok(refRes.body.data.referralCode);
  assert.ok(refRes.body.data.referralUrl.includes('ref='));
  assert.ok(Array.isArray(refRes.body.data.referrals));
});

test('25. Caching (HIT/MISS), cache invalidation, X-Request-Id & Admin pagination', async () => {
  const cache = require('../src/utils/cache');
  cache.clear();

  // First call -> X-Cache: MISS + X-Request-Id
  const miss = await request(app).get('/api/v1/master-data');
  assert.equal(miss.status, 200);
  assert.equal(miss.headers['x-cache'], 'MISS');
  assert.ok(miss.headers['x-request-id']);

  // Second call -> X-Cache: HIT
  const hit = await request(app).get('/api/v1/master-data');
  assert.equal(hit.status, 200);
  assert.equal(hit.headers['x-cache'], 'HIT');

  // Updating settings invalidates master-data cache
  const upd = await request(app)
    .put('/api/v1/admin/settings')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ tagline: 'India Teaching Network' });
  assert.equal(upd.status, 200);

  const afterInv = await request(app).get('/api/v1/master-data');
  assert.equal(afterInv.status, 200);
  assert.equal(afterInv.headers['x-cache'], 'MISS');

  // Admin pagination meta check
  const pagedJobs = await request(app)
    .get('/api/v1/admin/jobs?page=1&limit=2')
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(pagedJobs.status, 200);
  assert.ok(pagedJobs.body.meta);
  assert.equal(pagedJobs.body.meta.page, 1);
  assert.equal(pagedJobs.body.meta.limit, 2);
  assert.ok(pagedJobs.body.meta.total >= 1);
});

test('26. SEO directory aggregation, robots.txt & enhanced sitemap.xml', async () => {
  const seoRes = await request(app).get('/api/v1/jobs/seo-directory');
  assert.equal(seoRes.status, 200);
  assert.ok(Array.isArray(seoRes.body.data.cities) && seoRes.body.data.cities.length > 0);
  assert.ok(Array.isArray(seoRes.body.data.subjects) && seoRes.body.data.subjects.length > 0);
  assert.ok(Array.isArray(seoRes.body.data.combinations));

  const robots = await request(app).get('/robots.txt');
  assert.equal(robots.status, 200);
  assert.ok(robots.text.includes('Disallow: /admin'));
  assert.ok(robots.text.includes('Sitemap:'));

  const sitemap = await request(app).get('/sitemap.xml');
  assert.equal(sitemap.status, 200);
  assert.ok(sitemap.text.includes('/teaching-jobs/city/'));
  assert.ok(sitemap.text.includes('/teaching-jobs/subject/'));
});

test('27. Error monitoring client telemetry & Admin system-health endpoint', async () => {
  const tel = await request(app)
    .post('/api/v1/monitoring/client-error')
    .send({
      message: 'Synthetic Phase6 test error',
      path: '/jobs',
      stack: 'Error: Synthetic\n  at TestRunner',
    });
  assert.equal(tel.status, 202);
  assert.ok(tel.body.data.errorId);

  // Non-admin blocked from system-health
  const denied = await request(app)
    .get('/api/v1/admin/system-health')
    .set('Authorization', `Bearer ${teacherToken}`);
  assert.equal(denied.status, 403);

  // Admin sees DB health, uptime, cache stats & recorded client error
  const health = await request(app)
    .get('/api/v1/admin/system-health')
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(health.status, 200);
  assert.equal(health.body.data.status, 'healthy');
  assert.equal(health.body.data.dbStatus, 'connected');
  assert.ok(health.body.data.cache && typeof health.body.data.cache.hits === 'number');
  assert.ok(health.body.data.memory && health.body.data.memory.rssMb > 0);
  assert.ok(health.body.data.errors.totalClientErrors >= 1);
  assert.ok(health.body.data.errors.recent.some((e) => e.message === 'Synthetic Phase6 test error'));
});

test('28. Typo-tolerant fuzzy & related search across all endpoints', async () => {
  // Misspelled city in global search ("Patana" -> Patna)
  const gSearch = await request(app).get('/api/v1/search?q=Patana');
  assert.equal(gSearch.status, 200);
  const gTotal =
    gSearch.body.data.schools.length +
    gSearch.body.data.teachers.length +
    gSearch.body.data.jobs.length +
    gSearch.body.data.posts.length;
  assert.ok(gTotal > 0);
  assert.ok(gSearch.body.data.schools.some((s) => s.city === 'Patna'));

  // Misspelled subject in suggestions ("Chemstry" -> Chemistry)
  const sug = await request(app).get('/api/v1/search/suggestions?q=Chemstry');
  assert.equal(sug.status, 200);
  assert.ok(sug.body.data.length > 0);
  assert.ok(sug.body.data.some((s) => /chemistry/i.test(s.label) || /chemistry/i.test(s.sublabel)));

  // Misspelled subject in jobs discover ("Chemstry" -> Chemistry)
  const jobsFuzzy = await request(app).get('/api/v1/jobs?q=Chemstry');
  assert.equal(jobsFuzzy.status, 200);
  assert.ok(jobsFuzzy.body.data.length > 0);
  assert.ok(jobsFuzzy.body.data.some((j) => /chemistry/i.test(j.subject) || /chemistry/i.test(j.title)));

  // Misspelled school name ("Nalandaa" -> Nalanda Modern School)
  const schFuzzy = await request(app).get('/api/v1/schools/discover?q=Nalandaa');
  assert.equal(schFuzzy.status, 200);
  assert.ok(schFuzzy.body.data.length > 0);
  assert.ok(schFuzzy.body.data.some((s) => /nalanda/i.test(s.name)));

  // Misspelled subject in teacher directory ("Mathmatics" -> Amit Raj) with privacy preserved
  const tFuzzy = await request(app).get('/api/v1/teachers/discover?q=Mathmatics');
  assert.equal(tFuzzy.status, 200);
  assert.ok(tFuzzy.body.data.length > 0);
  assert.ok(tFuzzy.body.data.some((t) => (t.subjects || []).includes('Mathematics')));
  assert.equal(tFuzzy.body.data[0].completeAddress, undefined);
  assert.equal(tFuzzy.body.data[0].location, undefined);

  // Strict multi-keyword AND matching: "Nalanda Patna" returns ONLY Nalanda Modern School
  const exactMulti = await request(app).get('/api/v1/schools/discover?q=Nalanda%20Patna');
  assert.equal(exactMulti.status, 200);
  assert.equal(exactMulti.body.data.length, 1);
  assert.ok(/nalanda/i.test(exactMulti.body.data[0].name));

  // Double-typo Tier 2A full-token fuzzy: "Nalandaa Patana" -> Nalanda Modern School
  const dblTypo = await request(app).get('/api/v1/schools/discover?q=Nalandaa%20Patana');
  assert.equal(dblTypo.status, 200);
  assert.ok(dblTypo.body.data.some((s) => /nalanda/i.test(s.name)));

  // Multi-keyword Job & Teacher search with typos
  const jobMulti = await request(app).get('/api/v1/jobs?q=Chemstry%20Patana');
  assert.equal(jobMulti.status, 200);
  assert.ok(jobMulti.body.data.some((j) => /chemistry/i.test(j.subject)));

  const tMulti = await request(app).get('/api/v1/teachers/discover?q=Mathmatics%20Patana');
  assert.equal(tMulti.status, 200);
  assert.ok(tMulti.body.data.some((t) => (t.subjects || []).includes('Mathematics') && t.city === 'Patna'));

  // Filler word "in" & "Teacher" + typo regression tests
  const withIn = await request(app).get('/api/v1/search?q=Nalanda%20in%20Patna');
  assert.equal(withIn.status, 200);
  assert.ok(withIn.body.data.schools.some((s) => /nalanda/i.test(s.name)));

  const withTeacherTypo = await request(app).get('/api/v1/search?q=Mathematics%20Teacher%20Patana');
  assert.equal(withTeacherTypo.status, 200);
  assert.ok(withTeacherTypo.body.data.teachers.some((t) => (t.subjects || []).includes('Mathematics') && t.city === 'Patna'));
  assert.ok(/patna/i.test(withTeacherTypo.body.data.didYouMean || ''));

  // Combined multi-term Subject + Location search & relatedSuggestions
  const combo = await request(app).get('/api/v1/search?q=Math%20Patana');
  assert.equal(combo.status, 200);
  assert.ok(combo.body.data.teachers.some((t) => t.city === 'Patna' && (t.subjects || []).includes('Mathematics')));
  assert.ok(Array.isArray(combo.body.data.relatedSuggestions) && combo.body.data.relatedSuggestions.length > 0);

  // Filtered search on /api/v1/search (subject + state + verified)
  const filtered = await request(app).get('/api/v1/search?q=Patna&subject=Mathematics&state=Bihar&verified=true');
  assert.equal(filtered.status, 200);
  assert.equal(filtered.body.data.appliedFilters.subject, 'Mathematics');
  assert.equal(filtered.body.data.appliedFilters.state, 'Bihar');
  assert.equal(filtered.body.data.appliedFilters.verified, true);

  // Completely misspelled query still returns closest related results (never a dead end)
  const related = await request(app).get('/api/v1/search?q=xzqvwk');
  assert.equal(related.status, 200);
  assert.equal(related.body.data.isApproximateMatch, true);
  assert.ok(
    related.body.data.schools.length +
      related.body.data.teachers.length +
      related.body.data.jobs.length > 0
  );
});

test('29. Synonym-aware matching, graduated salary scoring, executive template & enriched global search', async () => {
  const { calculateMatchScore } = require('../src/services/matching.service');

  // "Maths" alias aligns with "Mathematics" job + graduated salary score (within 15%)
  const res = calculateMatchScore(
    {
      subjects: ['Maths', 'CS'],
      highestQualification: 'M.Sc.',
      teachingQualification: 'B.Ed',
      totalExperienceYears: 4,
      city: 'Patna',
      state: 'Bihar',
      preferredSalaryMin: 40000,
    },
    {
      title: 'PGT Mathematics Teacher',
      subject: 'Mathematics',
      requiredQualification: 'M.Sc. + B.Ed',
      experienceMin: 2,
      experienceMax: 6,
      city: 'Patna',
      state: 'Bihar',
      salaryMin: 32000,
      salaryMax: 36000, // 90% of 40000 -> graduated 6 pts
      salaryPeriod: 'monthly',
    }
  );
  assert.equal(res.breakdown.subject, 35);
  assert.equal(res.breakdown.salary, 6);
  assert.ok(res.reasons.some((r) => /salary close/i.test(r)));

  // Executive resume template accepted on TeacherProfile
  const tplRes = await request(app)
    .put('/api/v1/teachers/my-profile')
    .set('Authorization', `Bearer ${teacherToken}`)
    .send({ resumeTemplate: 'executive' });
  assert.equal(tplRes.status, 200);
  assert.equal(tplRes.body.data.profile.resumeTemplate, 'executive');

  // Authenticated /search enriches jobs with matchScore & isSaved
  const authSearch = await request(app)
    .get('/api/v1/search?q=Patna')
    .set('Authorization', `Bearer ${teacherToken}`);
  assert.equal(authSearch.status, 200);
  if (authSearch.body.data.jobs.length > 0) {
    assert.equal(typeof authSearch.body.data.jobs[0].matchScore, 'number');
    assert.equal(typeof authSearch.body.data.jobs[0].isSaved, 'boolean');
  }
});

test('30. Mobile client auth returns refreshToken & rotates it while web keeps refreshToken cookie-only', async () => {
  const webLogin = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'amit.raj.test@example.com', password: 'Password@123' });
  assert.equal(webLogin.status, 200);
  assert.ok(webLogin.body.data.accessToken);
  assert.equal(webLogin.body.data.refreshToken, undefined);

  const mobileLogin = await request(app)
    .post('/api/v1/auth/login')
    .set('x-client-platform', 'mobile')
    .send({ email: 'amit.raj.test@example.com', password: 'Password@123' });
  assert.equal(mobileLogin.status, 200);
  assert.ok(mobileLogin.body.data.accessToken);
  assert.ok(mobileLogin.body.data.refreshToken);

  const mobileRefresh = await request(app)
    .post('/api/v1/auth/refresh')
    .set('x-client-platform', 'mobile')
    .send({ refreshToken: mobileLogin.body.data.refreshToken });
  assert.equal(mobileRefresh.status, 200);
  assert.ok(mobileRefresh.body.data.accessToken);
  assert.ok(mobileRefresh.body.data.refreshToken);
});

test('31. Admin Homepage Slider CRUD (upload/link, public fetch, toggle, delete)', async () => {
  // Non-admin blocked from creating sliders
  const forbidden = await request(app)
    .post('/api/v1/admin/sliders')
    .set('Authorization', `Bearer ${schoolToken}`)
    .send({ imageUrl: '/images/join-teacher.jpg', targetLink: '/jobs' });
  assert.equal(forbidden.status, 403);

  // Unsafe javascript: targetLink rejected
  const unsafeRes = await request(app)
    .post('/api/v1/admin/sliders')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ imageUrl: '/images/join-teacher.jpg', targetLink: 'javascript:alert(1)' });
  assert.equal(unsafeRes.status, 400);

  // Verify uploading an image into the 'sliders' folder succeeds
  const validPng = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex'
  );
  const uploadRes = await request(app)
    .post('/api/v1/uploads/image')
    .set('Authorization', `Bearer ${adminToken}`)
    .field('folder', 'sliders')
    .attach('file', validPng, { filename: 'slider-test.png', contentType: 'image/png' });
  assert.equal(uploadRes.status, 201);
  assert.ok(uploadRes.body.data.url);

  // Admin creates slider banner with uploaded image & navigation targetLink
  const createRes = await request(app)
    .post('/api/v1/admin/sliders')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      title: 'Hiring Teachers Across India',
      subtitle: 'Apply directly to verified schools',
      imageUrl: uploadRes.body.data.url,
      imagePublicId: uploadRes.body.data.publicId || '',
      targetLink: '/jobs',
      order: 1,
      isActive: true,
    });
  assert.equal(createRes.status, 201);
  const sliderId = createRes.body.data._id;

  // Public GET /api/v1/sliders returns the active slider
  const publicRes = await request(app).get('/api/v1/sliders');
  assert.equal(publicRes.status, 200);
  const found = publicRes.body.data.find((s) => String(s._id) === String(sliderId));
  assert.ok(found);
  assert.equal(found.imageUrl, uploadRes.body.data.url);
  assert.equal(found.targetLink, '/jobs');

  // Admin toggles slider inactive -> hidden from public endpoint
  const hideRes = await request(app)
    .patch(`/api/v1/admin/sliders/${sliderId}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ isActive: false });
  assert.equal(hideRes.status, 200);
  assert.equal(hideRes.body.data.isActive, false);

  const publicAfterHide = await request(app).get('/api/v1/sliders');
  assert.equal(publicAfterHide.status, 200);
  assert.equal(
    publicAfterHide.body.data.some((s) => String(s._id) === String(sliderId)),
    false
  );

  // Admin deletes slider
  const delRes = await request(app)
    .delete(`/api/v1/admin/sliders/${sliderId}`)
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(delRes.status, 200);

  // Verify AVIF upload into 'sliders' folder & bare-domain targetLink normalization
  const validAvif = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x1c]),
    Buffer.from('ftypavif\x00\x00\x00\x00avifmif1', 'ascii'),
  ]);
  const avifUpload = await request(app)
    .post('/api/v1/uploads/image')
    .set('Authorization', `Bearer ${adminToken}`)
    .field('folder', 'sliders')
    .attach('file', validAvif, { filename: 'banner.avif', contentType: 'image/avif' });
  assert.equal(avifUpload.status, 201);

  const bareDomainRes = await request(app)
    .post('/api/v1/admin/sliders')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      title: 'Zeedaddy Partner Banner',
      imageUrl: avifUpload.body.data.url,
      targetLink: 'zeedaddy.in',
      order: 2,
      isActive: true,
    });
  assert.equal(bareDomainRes.status, 201);
  assert.equal(bareDomainRes.body.data.targetLink, 'https://zeedaddy.in');

  await request(app)
    .delete(`/api/v1/admin/sliders/${bareDomainRes.body.data._id}`)
    .set('Authorization', `Bearer ${adminToken}`);
});
