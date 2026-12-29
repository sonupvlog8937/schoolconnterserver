const { Job, School } = require('../models');
const { haversineDistanceKm } = require('../utils/geo');

function normalizeToken(s = '') {
  return String(s).toLowerCase().trim();
}

const SUBJECT_CANONICAL_MAP = {
  math: 'mathematics',
  maths: 'mathematics',
  ganit: 'mathematics',
  phy: 'physics',
  chem: 'chemistry',
  bio: 'biology',
  eng: 'english',
  sci: 'science',
  cs: 'computer science',
  comp: 'computer science',
  computer: 'computer science',
  it: 'computer science',
  sst: 'social science',
  'social studies': 'social science',
  geo: 'geography',
  hist: 'history',
  eco: 'economics',
  acc: 'accountancy',
  accounts: 'accountancy',
  pe: 'physical education',
  'phys ed': 'physical education',
};

function canonicalSubject(raw = '') {
  const tok = normalizeToken(raw);
  return SUBJECT_CANONICAL_MAP[tok] || tok;
}

function subjectsAlign(teacherSub, jobSub, jobTitle = '') {
  const tCanon = canonicalSubject(teacherSub);
  const jCanon = canonicalSubject(jobSub);
  const tRaw = normalizeToken(teacherSub);
  const jRaw = normalizeToken(jobSub);
  if (!tCanon || (!jCanon && !jobTitle)) return false;
  if (jCanon && (tCanon === jCanon || jCanon.includes(tCanon) || tCanon.includes(jCanon))) return true;
  if (jRaw && (jRaw.includes(tRaw) || tRaw.includes(jRaw))) return true;
  if (jobTitle && (jobTitle.includes(tCanon) || jobTitle.includes(tRaw))) return true;
  return false;
}

function toMonthlySalary(amount, period = 'monthly') {
  const n = Number(amount || 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return period === 'annual' ? n / 12 : n;
}

/**
 * Deterministic, zero-dependency AI-style matching score (0–100) between a teacher profile and a job.
 */
function calculateMatchScore(teacher, job) {
  if (!teacher || !job) {
    return {
      score: 0,
      reasons: [],
      missingSkills: [],
      breakdown: { subject: 0, qualification: 0, experience: 0, location: 0, salary: 0 },
    };
  }
  const reasons = [];
  const missingSkills = [];

  // 1. Subject alignment (35 pts) — synonym-aware (e.g. Maths <-> Mathematics, CS <-> Computer Science)
  let subjectScore = 0;
  const teacherSubjects = (teacher.subjects || []).map(normalizeToken).filter(Boolean);
  const jobSubject = normalizeToken(job.subject);
  const jobTitle = normalizeToken(job.title);
  if (
    jobSubject &&
    teacherSubjects.some((s) => subjectsAlign(s, jobSubject, jobTitle))
  ) {
    subjectScore = 35;
    reasons.push(`Strong subject match (${job.subject})`);
  } else if (!jobSubject && teacherSubjects.length > 0) {
    subjectScore = 20;
  } else if (teacherSubjects.length > 0) {
    subjectScore = 5;
    if (job.subject) missingSkills.push(`Subject: ${job.subject}`);
  } else if (job.subject) {
    missingSkills.push(`Subject: ${job.subject}`);
  }

  // 2. Qualification match (20 pts)
  let qualificationScore = 0;
  const qualBag = [
    teacher.highestQualification,
    teacher.teachingQualification,
    teacher.graduationDetails,
    ...(teacher.certifications || []).map((c) => c.title),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const reqQual = normalizeToken(job.requiredQualification);
  if (reqQual) {
    const tokens = reqQual.split(/[\s/,+]+/).filter((t) => t.length >= 2);
    const hits = tokens.filter((t) => qualBag.includes(t));
    if (hits.length > 0) {
      qualificationScore = Math.min(20, Math.round((hits.length / Math.max(1, tokens.length)) * 24));
      reasons.push('Qualification matches requirement');
    } else {
      missingSkills.push(`Qualification: ${job.requiredQualification}`);
    }
  } else {
    qualificationScore = 12;
  }

  // 3. Experience match (15 pts)
  let experienceScore = 0;
  const exp = Number(teacher.totalExperienceYears || 0);
  const minExp = Number(job.experienceMin || 0);
  const maxExp = Number(job.experienceMax || 20);
  if (exp >= minExp && exp <= maxExp + 3) {
    experienceScore = 15;
    reasons.push('Experience fits required range');
  } else if (exp >= Math.max(0, minExp - 1)) {
    experienceScore = 9;
    if (exp < minExp) missingSkills.push(`${minExp}+ yrs teaching experience`);
  } else if (exp < minExp) {
    missingSkills.push(`${minExp}+ yrs teaching experience`);
  }

  // 4. Location proximity / preference (20 pts) — evaluate both coordinates & preferred locations
  const tCity = normalizeToken(teacher.city);
  const tDistrict = normalizeToken(teacher.district);
  const tState = normalizeToken(teacher.state);
  const prefLocs = (teacher.preferredJobLocations || []).map(normalizeToken).filter(Boolean);
  const jCity = normalizeToken(job.city);
  const jDistrict = normalizeToken(job.district);
  const jState = normalizeToken(job.state);

  let coordScore = 0;
  let coordReason = '';
  if (teacher.location?.coordinates && job.location?.coordinates) {
    const km = haversineDistanceKm(teacher.location.coordinates, job.location.coordinates);
    if (km !== null) {
      if (km <= 15) {
        coordScore = 20;
        coordReason = 'Very close to your location';
      } else if (km <= 50) {
        coordScore = 16;
        coordReason = 'Nearby district/city';
      } else if (km <= 150) {
        coordScore = 11;
      }
    }
  }

  let textScore = 0;
  let textReason = '';
  if (tCity && jCity && tCity === jCity) {
    textScore = 20;
    textReason = `In your city (${job.city})`;
  } else if (
    prefLocs.some((p) => (jCity && p.includes(jCity)) || (jState && p.includes(jState)))
  ) {
    textScore = 17;
    textReason = 'Matches preferred job location';
  } else if (tDistrict && jDistrict && tDistrict === jDistrict) {
    textScore = 14;
    textReason = `In your district (${job.district})`;
  } else if (tState && jState && tState === jState) {
    textScore = 10;
    textReason = `In your state (${job.state})`;
  }

  const locationScore = Math.max(coordScore, textScore);
  if (locationScore === coordScore && coordReason) {
    reasons.push(coordReason);
  } else if (textReason) {
    reasons.push(textReason);
  }

  // 5. Salary compatibility (10 pts) — normalize annual salary to monthly with graduated credit
  let salaryScore = 0;
  const jobMonthlyMax = toMonthlySalary(job.salaryMax || job.salaryMin, job.salaryPeriod);
  const teacherMin = Number(teacher.preferredSalaryMin || 0);
  if (!teacherMin || !jobMonthlyMax || jobMonthlyMax >= teacherMin) {
    salaryScore = 10;
    if (jobMonthlyMax && teacherMin) reasons.push('Salary meets expectation');
  } else {
    const ratio = jobMonthlyMax / teacherMin;
    if (ratio >= 0.85) {
      salaryScore = 6;
      reasons.push('Salary close to expectation');
    } else if (ratio >= 0.72) {
      salaryScore = 3;
    }
  }

  // 6. Required skills gap analysis
  const skillBag = [
    ...(teacher.skills || []),
    ...(teacher.subjects || []),
    ...(teacher.certifications || []).map((c) => c.title),
    teacher.headline || '',
    teacher.about || '',
  ]
    .filter(Boolean)
    .join(' | ')
    .toLowerCase();

  for (const rawSkill of job.requiredSkills || []) {
    const cleanSkill = String(rawSkill || '').trim();
    const token = normalizeToken(cleanSkill);
    if (!token) continue;
    if (!skillBag.includes(token)) {
      missingSkills.push(cleanSkill);
    }
  }

  // Deduplicate missingSkills case-insensitively and cap at 8
  const seenMissing = new Set();
  const uniqueMissing = [];
  for (const item of missingSkills) {
    const k = normalizeToken(item);
    if (!k || seenMissing.has(k)) continue;
    seenMissing.add(k);
    uniqueMissing.push(item);
    if (uniqueMissing.length >= 8) break;
  }

  const totalScore = subjectScore + qualificationScore + experienceScore + locationScore + salaryScore;
  return {
    score: Math.min(100, Math.max(0, Math.round(totalScore))),
    reasons,
    missingSkills: uniqueMissing,
    breakdown: {
      subject: subjectScore,
      qualification: qualificationScore,
      experience: experienceScore,
      location: locationScore,
      salary: salaryScore,
    },
  };
}

async function getRecommendedJobsForTeacher(teacher, limit = 8) {
  const jobs = await Job.find({ isDeleted: false, status: 'open', deadline: { $gte: new Date() } })
    .populate('schoolId', 'name slug logo board isVerified city state')
    .sort({ isFeatured: -1, createdAt: -1 })
    .limit(60);

  return jobs
    .map((job) => {
      const { score, reasons, missingSkills } = calculateMatchScore(teacher, job);
      const distanceKm =
        teacher?.location?.coordinates && job.location?.coordinates
          ? haversineDistanceKm(teacher.location.coordinates, job.location.coordinates)
          : null;
      return {
        ...job.toObject(),
        matchScore: score,
        matchReasons: reasons,
        matchMissingSkills: missingSkills,
        distanceKm,
      };
    })
    .sort((a, b) => b.matchScore - a.matchScore)
    .slice(0, limit);
}

async function getRecommendedSchoolsForTeacher(teacher, limit = 8) {
  const schools = await School.find({ isDeleted: false, isSuspended: false })
    .sort({ isVerified: -1, activeVacanciesCount: -1, followersCount: -1 })
    .limit(40);

  return schools
    .map((s) => {
      let score = 0;
      if (s.isVerified) score += 20;
      if (s.activeVacanciesCount > 0) score += 25;
      if (teacher?.city && normalizeToken(s.city) === normalizeToken(teacher.city)) score += 30;
      else if (teacher?.state && normalizeToken(s.state) === normalizeToken(teacher.state)) score += 18;
      if ((teacher?.preferredJobLocations || []).some((l) => normalizeToken(l).includes(normalizeToken(s.city)))) {
        score += 20;
      }
      const distanceKm =
        teacher?.location?.coordinates && s.location?.coordinates
          ? haversineDistanceKm(teacher.location.coordinates, s.location.coordinates)
          : null;
      return { ...s.toObject(), recommendationScore: score, distanceKm };
    })
    .sort((a, b) => b.recommendationScore - a.recommendationScore)
    .slice(0, limit);
}

function analyzeTeacherResume(teacher, rawText = '') {
  const combinedText = [
    teacher.headline,
    teacher.about,
    teacher.highestQualification,
    teacher.teachingQualification,
    teacher.graduationDetails,
    (teacher.subjects || []).join(' '),
    (teacher.skills || []).join(' '),
    (teacher.certifications || []).map((c) => c.title).join(' '),
    (teacher.experience || []).map((e) => `${e.roleTitle} ${e.schoolName} ${e.description || ''}`).join(' '),
    rawText,
  ]
    .filter(Boolean)
    .join(' ');

  const lower = combinedText.toLowerCase();
  const knownSubjects = [
    'Mathematics', 'Physics', 'Chemistry', 'Biology', 'Science', 'English', 'Hindi',
    'Computer Science', 'History', 'Geography', 'Economics', 'Accountancy', 'Physical Education',
  ];
  const detectedSubjects = knownSubjects.filter((s) => lower.includes(s.toLowerCase()));

  const strengths = [];
  const suggestions = [];
  let score = 30;

  if (teacher.resume?.url) {
    score += 20;
    strengths.push('Resume/CV document uploaded and ready for instant applications.');
  } else {
    suggestions.push('Upload your latest PDF resume to increase recruiter shortlist rates by 3x.');
  }
  if (/b\.ed|d\.el\.ed|b\.el\.ed|m\.ed|ntt/.test(lower)) {
    score += 15;
    strengths.push('Core teaching qualification (B.Ed / D.El.Ed / M.Ed) clearly highlighted.');
  } else {
    suggestions.push('Highlight your teaching qualification (B.Ed, D.El.Ed, B.El.Ed, or NTT).');
  }
  if (/ctet|stet|tet|net/.test(lower)) {
    score += 10;
    strengths.push('Eligibility test qualification (CTET/STET/TET) detected.');
  } else {
    suggestions.push('Add CTET, STET, or State TET credentials if qualified.');
  }
  if ((teacher.experience || []).length > 0 || Number(teacher.totalExperienceYears) > 0) {
    score += 12;
    strengths.push('Classroom teaching experience is documented.');
  } else {
    suggestions.push('Add internship, tutoring, or practice-teaching experience if you are a fresher.');
  }
  if ((teacher.skills || []).length >= 3) {
    score += 8;
    strengths.push('Strong teaching & classroom skills list.');
  } else {
    suggestions.push('Add at least 3–5 skills (e.g., Lesson Planning, Smart Board, CBSE Assessment).');
  }
  if ((teacher.achievements || []).length > 0 || (teacher.awards || []).length > 0) {
    score += 5;
    strengths.push('Achievements/awards strengthen recruiter confidence.');
  } else {
    suggestions.push('Include student pass percentages, Olympiad mentoring, or awards.');
  }

  return {
    score: Math.min(100, score),
    strengths,
    suggestions,
    detectedSubjects,
    analyzedAt: new Date(),
  };
}

module.exports = {
  calculateMatchScore,
  getRecommendedJobsForTeacher,
  getRecommendedSchoolsForTeacher,
  analyzeTeacherResume,
};
