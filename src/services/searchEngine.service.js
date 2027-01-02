function escapeRegex(str = '') {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeText(str = '') {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ALIAS_MAP = {
  math: ['mathematics', 'maths'],
  maths: ['mathematics', 'math'],
  mathmatics: ['mathematics'],
  mathematic: ['mathematics'],
  ganit: ['mathematics'],
  phy: ['physics'],
  fisics: ['physics'],
  physis: ['physics'],
  chem: ['chemistry'],
  chemstry: ['chemistry'],
  chemitry: ['chemistry'],
  bio: ['biology'],
  biologi: ['biology'],
  eng: ['english'],
  inglish: ['english'],
  sci: ['science'],
  scince: ['science'],
  cs: ['computer science', 'computer'],
  comp: ['computer science', 'computer'],
  compter: ['computer science', 'computer'],
  coding: ['computer science', 'computer'],
  it: ['computer science', 'computer'],
  sst: ['social science', 'social studies'],
  geo: ['geography'],
  hist: ['history'],
  eco: ['economics'],
  acc: ['accountancy', 'accounts'],
  accounts: ['accountancy'],
  sanskrit: ['sanskrit'],
  cbsc: ['cbse'],
  cbs: ['cbse'],
  icsc: ['icse'],
  bseb: ['bihar board', 'bseb'],
  blr: ['bengaluru', 'bangalore'],
  bangalore: ['bengaluru'],
  banglore: ['bengaluru'],
  bengalor: ['bengaluru'],
  patana: ['patna'],
  ptna: ['patna'],
  dilli: ['delhi', 'new delhi'],
  dehli: ['delhi', 'new delhi'],
  bombay: ['mumbai'],
  calcutta: ['kolkata'],
  gurgaon: ['gurugram'],
  lucknw: ['lucknow'],
  jaipr: ['jaipur'],
  hyderabd: ['hyderabad'],
  bed: ['b.ed', 'bed'],
  med: ['m.ed', 'med'],
  deled: ['d.el.ed', 'deled'],
  btc: ['d.el.ed', 'btc'],
  ctet: ['ctet'],
  stet: ['stet'],
  teacher: ['teacher', 'educator', 'faculty', 'pgt', 'tgt', 'prt'],
  ticher: ['teacher', 'educator'],
  master: ['teacher', 'pgt', 'tgt', 'prt'],
  sir: ['teacher'],
  mam: ['teacher'],
  school: ['school', 'academy', 'vidyalaya', 'public school'],
  skool: ['school', 'vidyalaya'],
  vidyalay: ['vidyalaya', 'school'],
  principal: ['principal', 'headmaster', 'academic head'],
  princpal: ['principal'],
};

const STOP_WORDS = new Set(['in', 'at', 'of', 'for', 'the', 'and', 'or', 'to', 'a', 'an', 'me', 'by', 'with', 'on']);
const SOFT_FILLER_WORDS = new Set([
  'teacher', 'teachers', 'educator', 'educators', 'faculty',
  'school', 'schools', 'job', 'jobs', 'vacancy', 'vacancies',
  'opening', 'openings', 'hiring', 'near', 'nearby',
]);

function tokenize(query = '') {
  const norm = normalizeText(query);
  if (!norm) return [];
  const raw = norm.split(' ').filter((w) => w.length >= 1);
  const meaningful = raw.filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
  if (meaningful.length === 0) return raw.filter((w) => w.length >= 1);
  // Strip generic filler words (like "teacher", "school", "job") when specific keywords exist
  // e.g. "Computer Teacher makhdumpur" -> ['computer', 'makhdumpur']
  const core = meaningful.filter((w) => !SOFT_FILLER_WORDS.has(w));
  return core.length > 0 ? core : meaningful;
}

function getTokenSynonyms(tok = '') {
  const out = new Set([tok]);
  const compact = tok.replace(/\./g, '');
  if (ALIAS_MAP[tok]) ALIAS_MAP[tok].forEach((s) => out.add(s));
  if (compact !== tok && ALIAS_MAP[compact]) ALIAS_MAP[compact].forEach((s) => out.add(s));
  if (tok.length >= 4) {
    for (const [k, syns] of Object.entries(ALIAS_MAP)) {
      if (k.startsWith(tok) || (k.length >= 4 && tok.startsWith(k))) {
        syns.forEach((s) => out.add(s));
      }
    }
  }
  const res = Array.from(out).filter((t) => t.length >= 2).slice(0, 8);
  if (res.length === 0 && tok.length >= 1) {
    return [tok];
  }
  return res;
}

/**
 * Builds a MongoDB AND-of-ORs filter requiring EVERY core keyword
 * (or one of its aliases) to match somewhere in the document's searchable fields.
 * e.g. "computer science makhdumpur" -> doc MUST match "computer" AND "science" AND "makhdumpur".
 */
function buildMultiTokenAndFilter(query = '', fieldNames = []) {
  const tokens = tokenize(query);
  if (tokens.length === 0 || fieldNames.length === 0) return null;

  const clauses = tokens
    .map((tok) => {
      const terms = getTokenSynonyms(tok);
      const orConds = [];
      for (const term of terms) {
        const rx =
          term.length === 1
            ? new RegExp(`(^|\\s)${escapeRegex(term)}`, 'i')
            : new RegExp(escapeRegex(term), 'i');
        for (const field of fieldNames) {
          orConds.push({ [field]: rx });
        }
      }
      return orConds.length > 0 ? { $or: orConds } : null;
    })
    .filter(Boolean);

  if (clauses.length === 0) return null;
  return clauses.length === 1 ? clauses[0] : { $and: clauses };
}

function expandQueryTokens(query = '') {
  const tokens = tokenize(query);
  const expanded = new Set(tokens);

  for (const t of tokens) {
    const compact = t.replace(/\./g, '');
    if (ALIAS_MAP[t]) {
      ALIAS_MAP[t].forEach((syn) => expanded.add(syn));
    }
    if (compact !== t && ALIAS_MAP[compact]) {
      ALIAS_MAP[compact].forEach((syn) => expanded.add(syn));
    }
    // Check substring keys for common short prefixes (e.g. 'mathm')
    if (t.length >= 4) {
      for (const [k, syns] of Object.entries(ALIAS_MAP)) {
        if (k.startsWith(t) || (k.length >= 4 && t.startsWith(k))) {
          syns.forEach((syn) => expanded.add(syn));
        }
      }
    }
  }

  return {
    normalized: normalizeText(query),
    tokens,
    expandedTerms: Array.from(expanded).slice(0, 12),
  };
}

function damerauLevenshtein(a = '', b = '') {
  const s = a;
  const t = b;
  const m = s.length;
  const n = t.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (Math.abs(m - n) > 4 && Math.min(m, n) <= 6) return Math.max(m, n);

  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      let best = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        best = Math.min(best, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = best;
    }
  }
  return dp[m][n];
}

function consonantSkeleton(word = '') {
  return String(word || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/ee|ea/g, 'i')
    .replace(/[aeiou]/g, '')
    .replace(/(.)\1+/g, '$1');
}

function bigramDice(a = '', b = '') {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const bigramsA = new Map();
  for (let i = 0; i < a.length - 1; i += 1) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) || 0) + 1);
  }
  let hits = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const bg = b.slice(i, i + 2);
    const c = bigramsA.get(bg) || 0;
    if (c > 0) {
      hits += 1;
      bigramsA.set(bg, c - 1);
    }
  }
  return (2 * hits) / (a.length + b.length - 2);
}

function scoreWordMatch(queryWord, candWord) {
  const q = queryWord.replace(/\./g, '');
  const c = candWord.replace(/\./g, '');
  if (!q || !c) return 0;
  if (q === c) return 100;
  if (c.startsWith(q) && q.length >= 2) return Math.round(86 + Math.min(12, (q.length / c.length) * 12));
  if (q.startsWith(c) && c.length >= 3) return 76;
  if (c.includes(q) && q.length >= 3) return 72;

  const maxLen = Math.max(q.length, c.length);
  const dist = damerauLevenshtein(q, c);
  const editRatio = 1 - dist / maxLen;
  const dice = bigramDice(q, c);

  // Phonetic skeleton match (e.g., patana -> patna, fisics -> physics, nalanda -> nalandaa)
  const skQ = consonantSkeleton(q);
  const skC = consonantSkeleton(c);
  const skMatch =
    skQ.length >= 2 && skC.length >= 2
      ? skQ === skC
        ? 84
        : damerauLevenshtein(skQ, skC) <= 1 && Math.abs(skQ.length - skC.length) <= 1
          ? 70
          : 0
      : 0;

  let score = skMatch;
  if (dist <= 1 && maxLen >= 3) score = Math.max(score, 85);
  else if (dist <= 2 && maxLen >= 5) score = Math.max(score, Math.round(68 + editRatio * 14));
  else if (dist <= 3 && maxLen >= 7 && editRatio >= 0.58) score = Math.max(score, Math.round(editRatio * 74));

  if (dice >= 0.45) {
    score = Math.max(score, Math.round(dice * 88));
  }
  return score;
}

function buildExpandedOrRegexConditions(query, fieldNames = []) {
  const { normalized, expandedTerms } = expandQueryTokens(query);
  if (!normalized || fieldNames.length === 0) return [];

  const termSet = new Set([normalized, ...expandedTerms.filter((t) => t.length >= 2)]);
  const conditions = [];
  for (const term of termSet) {
    const rx = new RegExp(escapeRegex(term), 'i');
    for (const field of fieldNames) {
      conditions.push({ [field]: rx });
    }
  }
  return conditions;
}

function scoreDocument(query, weightedFields = []) {
  const { normalized, tokens, expandedTerms } = expandQueryTokens(query);
  if (!normalized || tokens.length === 0) return { score: 0, bestTerm: '', exactHit: false };

  let totalScore = 0;
  let exactHit = false;
  let bestWordScore = 0;
  let bestTerm = '';

  const allQueryTerms = [...new Set([...tokens, ...expandedTerms])];

  // Collect candidate words and full field texts
  const entries = [];
  for (const wf of weightedFields) {
    const weight = wf.weight || 1;
    const vals = Array.isArray(wf.value) ? wf.value : [wf.value];
    for (const raw of vals) {
      const txt = String(raw || '').trim();
      if (!txt) continue;
      entries.push({ raw: txt, norm: normalizeText(txt), weight });
    }
  }

  // Exact full phrase boost
  for (const e of entries) {
    if (e.norm === normalized) {
      exactHit = true;
      totalScore += 120 * e.weight;
      if (120 > bestWordScore) {
        bestWordScore = 120;
        bestTerm = e.raw;
      }
    } else if (e.norm.includes(normalized) && normalized.length >= 3) {
      exactHit = true;
      totalScore += 80 * e.weight;
      if (80 > bestWordScore) {
        bestWordScore = 80;
        bestTerm = e.raw;
      }
    }
  }

  // Per-token fuzzy scoring (take best field hit per token)
  let matchedTokens = 0;
  const correctedTokens = [];
  for (const token of tokens) {
    let tokenBest = 0;
    let tokenBestWord = '';
    const candidateTerms = [...new Set([token, ...(ALIAS_MAP[token] || [])])];

    for (const e of entries) {
      const words = e.norm.split(' ').filter((w) => w.length >= 2);
      const rawWords = e.raw.split(/[\s,;/()]+/).filter((w) => w.length >= 2);
      for (const ct of candidateTerms) {
        // Multi-word alias check against field phrase
        if (ct.includes(' ') && e.norm.includes(ct)) {
          const aliasScore = 92 * e.weight;
          if (aliasScore > tokenBest) {
            tokenBest = aliasScore;
            tokenBestWord = e.raw;
          }
          continue;
        }
        for (let i = 0; i < words.length; i += 1) {
          const ws = scoreWordMatch(ct, words[i]);
          if (ws >= 44) {
            const weighted = ws * e.weight;
            if (weighted > tokenBest) {
              tokenBest = weighted;
              tokenBestWord = rawWords[i] || words[i];
            }
          }
        }
      }
    }

    if (tokenBest > 0) {
      matchedTokens += 1;
      totalScore += tokenBest;
      const cleanBest = String(tokenBestWord || token).replace(/[.,;:]+$/, '').trim();
      correctedTokens.push(cleanBest || token);
      if (tokenBest > bestWordScore) {
        bestWordScore = tokenBest;
        bestTerm = cleanBest;
      }
    } else {
      correctedTokens.push(token);
    }
  }

  // Multi-token coverage synergy bonus (e.g., matching BOTH "mathematics" AND "makhdumpur" ranks #1)
  if (tokens.length >= 2 && matchedTokens >= 2) {
    const coverageRatio = matchedTokens / tokens.length;
    totalScore += Math.round(75 * coverageRatio);
    if (matchedTokens === tokens.length) {
      totalScore += 45;
    }
  }

  // Small extra credit for secondary expanded terms
  if (totalScore === 0) {
    for (const term of allQueryTerms) {
      for (const e of entries) {
        if (term.length >= 3 && e.norm.includes(term)) {
          totalScore = Math.max(totalScore, 55 * e.weight);
          bestTerm = e.raw;
        }
      }
    }
  }

  // Avoid unfairly diluting valid multi-word queries
  const avgScore = totalScore / Math.max(1, tokens.length);
  const coverageFloor =
    matchedTokens > 0
      ? Math.min(85, Math.round((bestWordScore / 1.4) * (0.65 + 0.35 * (matchedTokens / tokens.length))))
      : 0;
  const normalizedScore = Math.min(100, Math.round(Math.max(avgScore, coverageFloor)));
  const correctedQuery =
    tokens.length >= 2
      ? [...new Set(correctedTokens.map((w) => w.trim()).filter(Boolean))].join(' ')
      : String(bestTerm || '').replace(/[.,;:]+$/, '').trim();

  return {
    score: normalizedScore,
    rawScore: Math.round(totalScore),
    matchedTokens,
    totalTokens: tokens.length,
    bestTerm: String(bestTerm || '').replace(/[.,;:]+$/, '').trim(),
    correctedQuery: correctedQuery.slice(0, 64),
    exactHit,
  };
}

function generateRelatedSuggestions({
  query = '',
  schools = [],
  teachers = [],
  jobs = [],
  limit = 6,
}) {
  const qNorm = normalizeText(query);
  const seen = new Set([qNorm]);
  const out = [];

  const push = (label, nextQuery) => {
    const cleanQ = String(nextQuery || label || '').trim();
    const key = normalizeText(cleanQ);
    if (!cleanQ || !key || seen.has(key) || out.length >= limit) return;
    seen.add(key);
    out.push({ label: String(label || cleanQ).trim(), query: cleanQ });
  };

  const subjectSet = new Set();
  const locationSet = new Set();
  const boardSet = new Set();

  for (const j of jobs || []) {
    if (j.subject) subjectSet.add(j.subject);
    if (j.city) locationSet.add(j.city);
    if (j.district) locationSet.add(j.district);
    if (j.board) boardSet.add(j.board);
  }
  for (const t of teachers || []) {
    (t.subjects || []).slice(0, 2).forEach((s) => s && subjectSet.add(s));
    if (t.city) locationSet.add(t.city);
    if (t.district) locationSet.add(t.district);
  }
  for (const s of schools || []) {
    if (s.city) locationSet.add(s.city);
    if (s.district) locationSet.add(s.district);
    if (s.board) boardSet.add(s.board);
  }

  const subjects = [...subjectSet].filter(Boolean);
  const locations = [...locationSet].filter(Boolean);
  const boards = [...boardSet].filter(Boolean);

  // Pair top subject + location combinations directly from live DB hits
  if (subjects.length && locations.length) {
    push(`${subjects[0]} in ${locations[0]}`, `${subjects[0]} ${locations[0]}`);
  }
  if (boards.length && subjects.length) {
    push(`${boards[0]} ${subjects[0]}`, `${boards[0]} ${subjects[0]}`);
  }
  if (subjects.length) push(subjects[0], subjects[0]);
  if (locations.length) push(`Schools & Teachers in ${locations[0]}`, locations[0]);
  if (subjects[1]) push(subjects[1], subjects[1]);
  if (locations[1]) push(locations[1], locations[1]);

  // Also include individual clean expanded tokens if multi-word query
  const { tokens } = expandQueryTokens(query);
  if (tokens.length >= 2) {
    for (const tok of tokens) {
      if (tok.length >= 3) {
        const cap = tok.charAt(0).toUpperCase() + tok.slice(1);
        const mapped = ALIAS_MAP[tok]?.[0];
        const clean = mapped ? mapped.replace(/\b\w/g, (c) => c.toUpperCase()) : cap;
        push(clean, clean);
      }
    }
  }

  return out.slice(0, limit);
}

function rankFuzzyDocuments({
  docs = [],
  query = '',
  getWeightedFields,
  minScore = 36,
  fallbackLimit = 6,
  allowUnmatchedFallback = true,
}) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery || docs.length === 0) {
    return { items: [], isApproximateMatch: false, didYouMean: '', matchedAllTokens: false };
  }

  const scored = docs
    .map((doc) => {
      const result = scoreDocument(cleanQuery, getWeightedFields(doc));
      return { doc, ...result };
    })
    .sort((a, b) => {
      // Strictly prefer documents matching MORE core keywords first!
      if ((b.matchedTokens || 0) !== (a.matchedTokens || 0)) {
        return (b.matchedTokens || 0) - (a.matchedTokens || 0);
      }
      return b.rawScore - a.rawScore;
    });

  const qNorm = normalizeText(cleanQuery);
  const pickDidYouMean = (candidate) => {
    if (!candidate) return '';
    const phrase = candidate.correctedQuery || candidate.bestTerm || '';
    const norm = normalizeText(phrase);
    if (norm && norm !== qNorm && phrase.length <= 64 && candidate.score >= minScore) {
      return phrase;
    }
    return '';
  };

  const fullMatches = scored.filter(
    (x) => x.totalTokens >= 2 && x.matchedTokens === x.totalTokens && x.score >= minScore
  );

  // Tier 2A: Documents that fuzzy-match ALL core keywords (e.g. "computer sceince makdhupru")
  if (fullMatches.length > 0) {
    const top = fullMatches[0];
    return {
      items: fullMatches.map((m) => m.doc),
      isApproximateMatch: fullMatches.some((m) => !m.exactHit),
      matchedAllTokens: true,
      didYouMean: pickDidYouMean(top),
      bestScore: top.score,
    };
  }

  const matched = scored.filter((x) => x.score >= minScore);
  if (matched.length > 0) {
    return {
      items: matched.map((m) => m.doc),
      isApproximateMatch: matched.some((m) => !m.exactHit),
      matchedAllTokens: false,
      didYouMean: pickDidYouMean(matched[0]),
      bestScore: matched[0].score,
    };
  }

  if (!allowUnmatchedFallback) {
    return {
      items: [],
      isApproximateMatch: false,
      matchedAllTokens: false,
      didYouMean: '',
      bestScore: 0,
    };
  }

  // Tier 2B: No fuzzy hit met threshold: return top live related DB entries so user never hits a dead end
  return {
    items: scored.slice(0, fallbackLimit).map((s) => s.doc),
    isApproximateMatch: true,
    matchedAllTokens: false,
    didYouMean: '',
    bestScore: 0,
  };
}

module.exports = {
  escapeRegex,
  normalizeText,
  tokenize,
  expandQueryTokens,
  damerauLevenshtein,
  scoreWordMatch,
  scoreDocument,
  buildExpandedOrRegexConditions,
  buildMultiTokenAndFilter,
  rankFuzzyDocuments,
  generateRelatedSuggestions,
};
