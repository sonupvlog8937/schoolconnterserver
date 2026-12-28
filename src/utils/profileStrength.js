function calculateProfileStrength(profile = {}) {
  const checks = [
    {
      key: 'profilePicture',
      label: 'Profile photo',
      weight: 7,
      ok: Boolean(profile.profilePicture),
      sectionTab: 0,
      actionHint: 'Upload a clear educator portrait',
    },
    {
      key: 'headline',
      label: 'Professional headline',
      weight: 7,
      ok: Boolean(profile.headline && profile.headline.trim().length >= 10),
      sectionTab: 0,
      actionHint: 'Write a 1-line summary (10+ chars)',
    },
    {
      key: 'about',
      label: 'About Me bio',
      weight: 8,
      ok: Boolean(profile.about && profile.about.trim().length >= 30),
      sectionTab: 0,
      actionHint: 'Share your teaching approach (30+ chars)',
    },
    {
      key: 'location',
      label: 'City & preferred location',
      weight: 4,
      ok: Boolean(profile.city && profile.state),
      sectionTab: 0,
      actionHint: 'Add your city and state',
    },
    {
      key: 'highestQualification',
      label: 'Highest qualification',
      weight: 8,
      ok: Boolean(profile.highestQualification),
      sectionTab: 1,
      actionHint: 'Add degree like M.Sc., M.A., B.Tech',
    },
    {
      key: 'teachingQualification',
      label: 'B.Ed / D.El.Ed / teaching degree',
      weight: 10,
      ok: Boolean(profile.teachingQualification),
      sectionTab: 1,
      actionHint: 'Add B.Ed, D.El.Ed, B.El.Ed, or M.Ed',
    },
    {
      key: 'subjects',
      label: 'Subject expertise',
      weight: 10,
      ok: Array.isArray(profile.subjects) && profile.subjects.length > 0,
      sectionTab: 1,
      actionHint: 'List the subjects you teach',
    },
    {
      key: 'classes',
      label: 'Classes expertise',
      weight: 6,
      ok: Array.isArray(profile.classes) && profile.classes.length > 0,
      sectionTab: 1,
      actionHint: 'Add class groups (e.g., 6–10, 11–12)',
    },
    {
      key: 'experience',
      label: 'Teaching experience',
      weight: 10,
      ok:
        Number(profile.totalExperienceYears) > 0 ||
        (Array.isArray(profile.experience) && profile.experience.length > 0),
      sectionTab: 1,
      actionHint: 'Add years or school experience entries',
    },
    {
      key: 'skills',
      label: 'Skills',
      weight: 5,
      ok: Array.isArray(profile.skills) && profile.skills.length >= 2,
      sectionTab: 1,
      actionHint: 'Add at least 2 classroom or tech skills',
    },
    {
      key: 'languages',
      label: 'Languages known',
      weight: 4,
      ok: Array.isArray(profile.languages) && profile.languages.length > 0,
      sectionTab: 1,
      actionHint: 'List teaching languages (e.g., English, Hindi)',
    },
    {
      key: 'certifications',
      label: 'Certifications / CTET / STET',
      weight: 5,
      ok: Array.isArray(profile.certifications) && profile.certifications.length > 0,
      sectionTab: 1,
      actionHint: 'Add CTET, STET, or other certificates',
    },
    {
      key: 'resume',
      label: 'Resume / CV upload',
      weight: 10,
      ok: Boolean(profile.resume?.url),
      sectionTab: 2,
      actionHint: 'Upload PDF or DOCX resume for Quick Apply',
    },
    {
      key: 'demoVideo',
      label: 'Demo teaching video',
      weight: 6,
      ok: Boolean(profile.demoVideo?.url),
      sectionTab: 2,
      actionHint: 'Upload or link a short demo class video',
    },
  ];

  let score = 0;
  const missing = [];
  const checklist = checks.map((c) => {
    if (c.ok) score += c.weight;
    else missing.push(c.label);
    return {
      key: c.key,
      label: c.label,
      weight: c.weight,
      completed: c.ok,
      sectionTab: c.sectionTab,
      actionHint: c.actionHint,
    };
  });

  return { score: Math.min(100, score), missing, checklist };
}

module.exports = { calculateProfileStrength };
