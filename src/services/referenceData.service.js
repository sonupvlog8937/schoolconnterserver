const {
  INDIAN_STATES,
  SCHOOL_BOARDS,
  SCHOOL_CATEGORIES,
  SCHOOL_MANAGEMENT_TYPES,
  JOB_CATEGORIES,
  TEACHING_SUBJECTS,
  QUALIFICATION_TYPES,
  CLASSES_LIST,
  JOB_TYPES,
  LANGUAGES_LIST,
  FACILITIES_LIST,
} = require('../constants/indiaMasterData');
const { MasterData, JobTemplate, SystemSettings } = require('../models');
const env = require('../config/env');
const { PRICING_DEFAULTS } = require('../constants/pricing');

const INITIAL_JOB_TEMPLATES = [
  {
    slug: 'builtin-pgt-math-cbse',
    isBuiltIn: true,
    isActive: true,
    sortOrder: 1,
    name: 'PGT Mathematics / Physics (CBSE)',
    position: 'PGT Teacher',
    subject: 'Mathematics',
    requiredQualification: 'M.Sc. Mathematics / Physics + B.Ed',
    experienceMin: 3,
    experienceMax: 8,
    salaryMin: 35000,
    salaryMax: 55000,
    salaryPeriod: 'monthly',
    jobType: 'Full Time',
    description:
      'Teach Senior Secondary (Classes XI–XII) following the CBSE curriculum, prepare students for board and competitive exams, design structured lesson plans, conduct regular assessments, and mentor learners.',
    requiredSkills: ['CBSE Curriculum', 'Board Exam Prep', 'Smart Classroom', 'Assessment Planning'],
    interviewProcess: 'Written Subject Test + Demo Class + Principal Interview',
    screeningQuestions: [
      { question: 'Have you taught Classes XI–XII CBSE board batches?', type: 'yes_no', required: true },
      { question: 'How many years of senior secondary teaching experience do you have?', type: 'number', required: true },
    ],
  },
  {
    slug: 'builtin-tgt-english',
    isBuiltIn: true,
    isActive: true,
    sortOrder: 2,
    name: 'TGT English Educator',
    position: 'TGT Teacher',
    subject: 'English',
    requiredQualification: 'M.A. / B.A. (Hons) English + B.Ed',
    experienceMin: 2,
    experienceMax: 6,
    salaryMin: 22000,
    salaryMax: 35000,
    salaryPeriod: 'monthly',
    jobType: 'Full Time',
    description:
      'Deliver engaging English literature, grammar, and spoken communication lessons for Classes VI–X. Lead debate clubs, reading initiatives, and parent-teacher academic updates.',
    requiredSkills: ['Communication Skills', 'Lesson Planning', 'Grammar Pedagogy', 'Activity-Based Learning'],
    interviewProcess: 'Demo Class (20 mins) + Academic Coordinator Interview',
    screeningQuestions: [
      { question: 'Are you CTET Paper II or State TET qualified?', type: 'yes_no', required: true },
      { question: 'Briefly share how you build spoken English confidence in students.', type: 'text', required: false },
    ],
  },
  {
    slug: 'builtin-prt-all-subjects',
    isBuiltIn: true,
    isActive: true,
    sortOrder: 3,
    name: 'PRT Primary All-Subjects Teacher',
    position: 'PRT Teacher',
    subject: 'All Subjects',
    requiredQualification: 'Graduate + D.El.Ed / B.El.Ed / B.Ed',
    experienceMin: 1,
    experienceMax: 5,
    salaryMin: 15000,
    salaryMax: 26000,
    salaryPeriod: 'monthly',
    jobType: 'Full Time',
    description:
      'Nurture foundational literacy, numeracy, and classroom habits for Classes I–V using warm, interactive, and NEP-aligned teaching methods.',
    requiredSkills: ['Foundational Literacy', 'Classroom Management', 'Parent Communication', 'NEP 2020'],
    interviewProcess: 'Activity Demo + HR & Principal Interaction',
    screeningQuestions: [
      { question: 'Are you CTET Paper I qualified?', type: 'yes_no', required: true },
      { question: 'Which primary class group are you most comfortable teaching?', type: 'text', required: true },
    ],
  },
  {
    slug: 'builtin-cs-coding',
    isBuiltIn: true,
    isActive: true,
    sortOrder: 4,
    name: 'Computer Science & Coding Teacher',
    position: 'Computer Teacher',
    subject: 'Computer Science',
    requiredQualification: 'MCA / B.Tech (CS/IT) / BCA + B.Ed preferred',
    experienceMin: 1,
    experienceMax: 6,
    salaryMin: 24000,
    salaryMax: 42000,
    salaryPeriod: 'monthly',
    jobType: 'Full Time',
    description:
      'Teach Computer Science, Python, Informatics Practices, and digital safety. Manage the school computer lab and guide student coding/robotics projects.',
    requiredSkills: ['Python', 'Computer Lab Management', 'MS Office & Google Workspace', 'Digital Literacy'],
    interviewProcess: 'Practical Task + Demo Class + Technical Interview',
    screeningQuestions: [
      { question: 'Can you teach Python & SQL for Classes XI–XII?', type: 'yes_no', required: true },
      { question: 'Mention any coding or robotics projects you have mentored.', type: 'text', required: false },
    ],
  },
  {
    slug: 'builtin-nursery-preprimary',
    isBuiltIn: true,
    isActive: true,
    sortOrder: 5,
    name: 'Nursery / Pre-Primary Educator',
    position: 'Nursery Teacher',
    subject: 'Pre-Primary',
    requiredQualification: 'Graduate + NTT / ECCE / D.El.Ed',
    experienceMin: 0,
    experienceMax: 4,
    salaryMin: 12000,
    salaryMax: 22000,
    salaryPeriod: 'monthly',
    jobType: 'Full Time',
    description:
      'Create a joyful, safe, play-based learning environment for Nursery, LKG, and UKG learners using phonics, storytelling, art, and motor-skill activities.',
    requiredSkills: ['Phonics', 'Early Childhood Care', 'Storytelling', 'Art & Craft'],
    interviewProcess: 'Interactive Activity Round + Principal Meeting',
    screeningQuestions: [
      { question: 'Do you hold an NTT, Montessori, or ECCE certification?', type: 'yes_no', required: true },
    ],
  },
  {
    slug: 'builtin-principal-head',
    isBuiltIn: true,
    isActive: true,
    sortOrder: 6,
    name: 'School Principal / Academic Head',
    position: 'Principal',
    subject: 'Academic Leadership',
    requiredQualification: 'Post Graduate + B.Ed / M.Ed (CBSE Norms)',
    experienceMin: 8,
    experienceMax: 25,
    salaryMin: 60000,
    salaryMax: 120000,
    salaryPeriod: 'monthly',
    jobType: 'Permanent',
    description:
      'Lead academic excellence, faculty mentoring, CBSE/ICSE compliance, student discipline, parent engagement, and institutional growth.',
    requiredSkills: ['Academic Leadership', 'Faculty Mentoring', 'Board Compliance', 'NEP Implementation'],
    interviewProcess: 'Management Panel Interview + School Vision Presentation',
    screeningQuestions: [
      { question: 'How many years of school leadership (Principal/Vice Principal) experience do you have?', type: 'number', required: true },
      { question: 'Have you led a school through CBSE/ICSE affiliation or renewal?', type: 'yes_no', required: true },
    ],
  },
];

let cachedMasterData = null;
let cachedAt = 0;
const MASTER_CACHE_TTL_MS = 5 * 60 * 1000;

function invalidateReferenceCache() {
  cachedMasterData = null;
  cachedAt = 0;
}

/**
 * Idempotently initializes ONLY schema reference collections in MongoDB
 * (MasterData, SystemSettings, standard JobTemplate entries).
 * NEVER inserts fake schools, fake teachers, fake jobs, or fake posts.
 */
async function ensureReferenceData() {
  await Promise.all([
    MasterData.findOneAndUpdate(
      { key: 'india_master' },
      {
        $setOnInsert: {
          key: 'india_master',
          states: INDIAN_STATES,
          boards: SCHOOL_BOARDS,
          schoolCategories: SCHOOL_CATEGORIES,
          managementTypes: SCHOOL_MANAGEMENT_TYPES,
          jobCategories: JOB_CATEGORIES,
          subjects: TEACHING_SUBJECTS,
          qualifications: QUALIFICATION_TYPES,
          classes: CLASSES_LIST,
          jobTypes: JOB_TYPES,
          languages: LANGUAGES_LIST,
          facilities: FACILITIES_LIST,
        },
      },
      { upsert: true, new: true }
    ),
    SystemSettings.findOneAndUpdate(
      { key: 'global' },
      {
        $setOnInsert: {
          key: 'global',
          pricing: {
            teacherRegistrationFee: env.teacherRegistrationFee ?? PRICING_DEFAULTS.teacherRegistrationFee,
            schoolRegistrationFee: env.schoolRegistrationFee ?? PRICING_DEFAULTS.schoolRegistrationFee,
            gstPercentage: env.gstPercentage ?? PRICING_DEFAULTS.gstPercentage,
            taxInclusive: true,
            currency: 'INR',
            pricingTerms: PRICING_DEFAULTS.termsSummary,
          },
        },
      },
      { upsert: true, new: true }
    ),
  ]);

  const builtInCount = await JobTemplate.countDocuments({ isBuiltIn: true });
  if (builtInCount === 0) {
    await Promise.all(
      INITIAL_JOB_TEMPLATES.map((tpl) =>
        JobTemplate.findOneAndUpdate(
          { slug: tpl.slug },
          { $setOnInsert: tpl },
          { upsert: true, new: true }
        )
      )
    );
  }
}

async function getMasterDataFromDb() {
  if (cachedMasterData && Date.now() - cachedAt < MASTER_CACHE_TTL_MS) {
    return cachedMasterData;
  }

  let doc = await MasterData.findOne({ key: 'india_master' }).lean();
  if (!doc) {
    await ensureReferenceData();
    doc = await MasterData.findOne({ key: 'india_master' }).lean();
  }

  cachedMasterData = doc;
  cachedAt = Date.now();
  return doc;
}

async function findCityCoordsFromDb(stateName, cityName) {
  const md = await getMasterDataFromDb();
  const states = md?.states || [];
  const norm = (s = '') => String(s || '').trim().toLowerCase();
  const targetState = norm(stateName);
  const targetCity = norm(cityName);

  for (const st of states) {
    if (targetState && norm(st.state) !== targetState) continue;
    for (const dist of st.districts || []) {
      for (const c of dist.cities || []) {
        if (norm(c.name) === targetCity && Number.isFinite(c.lng) && Number.isFinite(c.lat)) {
          return [c.lng, c.lat];
        }
      }
    }
  }

  // Fallback scan across all states if state label differed slightly
  if (targetCity) {
    for (const st of states) {
      for (const dist of st.districts || []) {
        for (const c of dist.cities || []) {
          if (norm(c.name) === targetCity && Number.isFinite(c.lng) && Number.isFinite(c.lat)) {
            return [c.lng, c.lat];
          }
        }
      }
    }
  }

  return null;
}

module.exports = {
  ensureReferenceData,
  getMasterDataFromDb,
  findCityCoordsFromDb,
  invalidateReferenceCache,
};
