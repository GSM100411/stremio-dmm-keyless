const LANGUAGE_PATTERNS = [
  ['MULTI', /\bMULTI(?:LINGUAL)?\b/i],
  ['FR', /\b(?:TRUEFRENCH|VFF|VFQ|VOSTFR|FRENCH|FRAN[CÇ]AIS|FRE|FRA)\b/i],
  ['EN', /\b(?:ENGLISH|ENG|INGL[EÉ]S)\b/i],
  ['ESP', /\b(?:SPANISH|ESPA[NÑ]OL|CASTELLANO|LATINO|LAT|SPA)\b/i],
  ['RUS', /\b(?:RUSSIAN|RUSO|RUS)\b/i],
  ['DE', /\b(?:GERMAN|DEUTSCH|GER)\b/i],
  ['IT', /\b(?:ITALIAN|ITALIANO|ITA)\b/i],
  ['PT', /\b(?:PORTUGUESE|PORTUGU[EÊ]S|DUBLADO|POR)\b/i],
  ['PL', /\b(?:POLISH|PLDUB|POL)\b/i],
  ['CZ', /\b(?:CZECH|CESKY|CES|CZE)\b/i],
  ['HIN', /\b(?:HINDI|HIN)\b/i],
  ['TAM', /\b(?:TAMIL|TAM)\b/i],
  ['TEL', /\b(?:TELUGU|TEL)\b/i],
  ['KOR', /\b(?:KOREAN|KOR)\b/i],
  ['JPN', /\b(?:JAPANESE|JPN|JAP)\b/i],
  ['CHI', /\b(?:CHINESE|MANDARIN|CANTONESE|CHI|ZHO)\b/i],
  ['AR', /\b(?:ARABIC|ARA)\b/i],
  ['TR', /\b(?:TURKISH|TUR)\b/i],
  ['NL', /\b(?:DUTCH|FLEMISH|NLD|DUT)\b/i],
  ['SWE', /\b(?:SWEDISH|SWE)\b/i],
  ['NOR', /\b(?:NORWEGIAN|NOR)\b/i],
  ['DAN', /\b(?:DANISH|DAN)\b/i],
  ['FIN', /\b(?:FINNISH|FIN)\b/i],
  ['UKR', /\b(?:UKRAINIAN|UKR)\b/i],
  ['HEB', /\b(?:HEBREW|HEB)\b/i],
  ['GRE', /\b(?:GREEK|GRE|ELL)\b/i],
  ['HUN', /\b(?:HUNGARIAN|HUN)\b/i],
  ['RO', /\b(?:ROMANIAN|ROU|RON)\b/i]
];

const TWO_LETTER_LANG = /(?:^|[^A-Za-z0-9])(EN|FR|ES|DE|IT|PT|RU|PL|CZ|NL|SE|NO|DK|FI|UK|HU|RO|TR|AR|HI|TA|TE|KO|JA|ZH)(?=[^A-Za-z0-9]|$)/gi;
const TWO_LETTER_MAP = {
  EN: 'EN', FR: 'FR', ES: 'ESP', DE: 'DE', IT: 'IT', PT: 'PT', RU: 'RUS', PL: 'PL', CZ: 'CZ',
  NL: 'NL', SE: 'SWE', NO: 'NOR', DK: 'DAN', FI: 'FIN', UK: 'UKR', HU: 'HUN', RO: 'RO',
  TR: 'TR', AR: 'AR', HI: 'HIN', TA: 'TAM', TE: 'TEL', KO: 'KOR', JA: 'JPN', ZH: 'CHI'
};

export function detectLanguages(text) {
  const source = text || '';
  const found = [];
  const add = (code) => {
    if (code && !found.includes(code)) found.push(code);
  };

  for (const [code, regex] of LANGUAGE_PATTERNS) {
    if (regex.test(source)) add(code);
  }

  TWO_LETTER_LANG.lastIndex = 0;
  let match;
  while ((match = TWO_LETTER_LANG.exec(source)) !== null) {
    const code = match[1].toUpperCase();
    add(TWO_LETTER_MAP[code] || code);
    if (match.index === TWO_LETTER_LANG.lastIndex) TWO_LETTER_LANG.lastIndex++;
  }

  if (found.includes('MULTI')) {
    return ['MULTI', ...found.filter((code) => code !== 'MULTI').slice(0, 4)];
  }
  return found.slice(0, 5);
}

// "subs", "sub", "subtitles", "subbed", "softsub", "hardsub", "vostfr",
// "sdh", "multi(-sub)", and uppercase "CC" all imply subtitles.
// Language prefixes are restricted to known codes so words such as "resub"
// or "presub" are not mistaken for subtitle tags.
const SUB_LANG_CODES = 'en|fr|es|de|it|pt|ru|pl|cz|nl|se|no|dk|fi|uk|hu|ro|tr|ar|hi|ta|te|ko|ja|zh|eng|fre|fra|spa|rus|ita|ger|por|pol|ces|cze|nld|dut|swe|nor|dan|fin|ukr|heb|gre|ell|hun|rou|ron|tur|ara|hin|tam|tel|kor|jpn|jap|chi|zho';
const SUB_MARKER = new RegExp(
  `(?:\\b(?:subs?|subtitles?|subbed|softsubs?|hardsubs?|vostfr|vost|mst|sdh|multi(?:subs?|subbed)?)\\b`
  + `|\\be[-_. ]?subs?\\b`
  + `|\\b(?:${SUB_LANG_CODES})[-_. ]?subs?\\b`
  + `|\\bsubs?[-_. ]?(?:${SUB_LANG_CODES})\\b)`,
  'i'
);
// Uppercase-only "CC" (closed captions); lowercase "cc" is too noisy.
const CC_MARKER = /\bCC\b/;

export function detectSubtitles(text) {
  const source = text || '';
  if (!SUB_MARKER.test(source) && !CC_MARKER.test(source)) return { present: false, languages: [] };

  const languages = [];
  const add = (code) => {
    if (code && !languages.includes(code)) languages.push(code);
  };
  const addAll = (chunk) => {
    for (const code of detectLanguages(chunk)) add(code);
  };

  // Languages listed right after a subtitle marker: "Sub (Rus Eng)", "SUBS: FR/EN".
  const afterMarker = /(?:subs?|subtitles?|softsubs?|hardsubs?|subbed|vostfr|mst|sdh)\s*[:=\-]?\s*[\(\[]?([^\)\]\n]{2,80})/gi;
  let match;
  while ((match = afterMarker.exec(source)) !== null) addAll(match[1]);

  // Bracketed/parenthesised language list right before a subtitle marker: "[Rus Eng] Subs".
  const beforeMarker = /[\(\[]([^\)\]]{2,40})[\)\]]\s*(?:subs?|subtitles?|softsubs?)/gi;
  while ((match = beforeMarker.exec(source)) !== null) addAll(match[1]);

  // Language code glued to a subtitle marker: "ENGSUBS", "FRsub", "Rus-Sub".
  const codeBefore = new RegExp(`\\b(${SUB_LANG_CODES})[-_. ]?subs?\\b`, 'gi');
  while ((match = codeBefore.exec(source)) !== null) addAll(match[1]);

  // Subtitle marker followed by a language code: "Subs FR", "sub-eng".
  const codeAfter = new RegExp(`\\bsubs?[-_. ]?(${SUB_LANG_CODES})\\b`, 'gi');
  while ((match = codeAfter.exec(source)) !== null) addAll(match[1]);

  // Bracketed/parenthesised language tags anywhere in the release name
  // ("[ENG]", "(Rus Eng)", "[ITA.ENG]") once subtitles are known to exist.
  const bracketGroup = /[\(\[]([^\)\]]{1,40})[\)\]]/g;
  while ((match = bracketGroup.exec(source)) !== null) addAll(match[1]);

  // "ESub"/"eSubs" is the common English-subtitle tag in Indian releases.
  if (/\be[-_. ]?subs?\b/i.test(source)) add('EN');

  // French VOSTFR/VOST releases always carry French subtitles.
  if (/\bvost(?:fr)?\b/i.test(source)) add('FR');

  // "MULTI" is a strong (if imperfect) indicator of multiple subtitle tracks.
  // It usually implies several audio languages too, so harvest them as well.
  if (/\bmulti\b/i.test(source)) {
    addAll(source);
    add('MULTI');
  }

  if (languages.includes('MULTI')) {
    return { present: true, languages: ['MULTI', ...languages.filter((code) => code !== 'MULTI').slice(0, 4)] };
  }
  return { present: true, languages: languages.slice(0, 5) };
}
