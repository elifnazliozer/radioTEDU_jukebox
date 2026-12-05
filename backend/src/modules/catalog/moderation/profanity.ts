// Turkish and English profanity detection shared by the lyrics filter and the moderation test endpoint.

export function normalizeProfanityText(text: string): string {
  if (!text) return '';
  let normalized = text
    .replace(/İ/g, 'i').replace(/I/g, 'i').replace(/ı/g, 'i')
    .replace(/Ç/g, 'c').replace(/ç/g, 'c')
    .replace(/Ğ/g, 'g').replace(/ğ/g, 'g')
    .replace(/Ö/g, 'o').replace(/ö/g, 'o')
    .replace(/Ş/g, 's').replace(/ş/g, 's')
    .replace(/Ü/g, 'u').replace(/ü/g, 'u')
    .replace(/Â|â/g, 'a').replace(/Î|î/g, 'i').replace(/Û|û/g, 'u')
    .toLowerCase();
  normalized = normalized.normalize('NFD').replace(/[̀-ͯ]/g, '');
  // Leetspeak digits and symbols map back to letters before matching.
  normalized = normalized
    .replace(/0/g, 'o').replace(/1/g, 'i').replace(/3/g, 'e').replace(/4/g, 'a')
    .replace(/5/g, 's').replace(/7/g, 't').replace(/8/g, 'b')
    .replace(/@/g, 'a').replace(/\$/g, 's').replace(/!/g, 'i');
  normalized = normalized.replace(/[^a-z0-9\s]/g, ' ');
  // Three or more repeated letters collapse to one (siiiik -> sik).
  normalized = normalized.replace(/(.)\1{2,}/g, '$1');
  return normalized.replace(/\s+/g, ' ').trim();
}

const BUILTIN_PROFANITY_PATTERNS: Array<{ regex: RegExp; label: string }> = [
  { regex: /\b(amk|amq|aq)\b/i, label: 'amk' },
  { regex: /\b(oc|o\.c|o\s*c)\b/i, label: 'oc' },
  { regex: /\borospu\w*/i, label: 'orospu' },
  { regex: /\bamc[ıi]k\w*/i, label: 'amcik' },
  { regex: /\bamcuk\w*/i, label: 'amcuk' },
  { regex: /\bamin[a|e]\w*/i, label: 'amina' },
  { regex: /\banan[ıi]s\w*/i, label: 'ananis' },
  { regex: /\b(yarr?ak|yarr?agi|yarr?aga)\w*/i, label: 'yarrak' },
  { regex: /\bdalyarr?ak\w*/i, label: 'dalyarrak' },
  { regex: /\btas+ak\w*/i, label: 'tasak' },
  { regex: /\bsiktir\w*/i, label: 'siktir' },
  { regex: /\bsikeyim\w*/i, label: 'sikeyim' },
  { regex: /\bsiktim\w*/i, label: 'siktim' },
  { regex: /\bsik[ie]ce[kğ]\w*/i, label: 'sikecek' },
  { regex: /\bsiki[sş]\w*/i, label: 'sikis' },
  { regex: /\bsikik\w*/i, label: 'sikik' },
  { regex: /\bsokuk\w*/i, label: 'sokuk' },
  { regex: /\byav[sş]ak\w*/i, label: 'yavsak' },
  // Turkish "piç" written without the cedilla. A bare `pic\w*` also hit "picture", "pick" and "pickup",
  // so only the Turkish inflections are listed; the cedilla spelling is checked on the raw text below.
  { regex: /\bpic(?:ler\w*|lik\w*|lig\w*| kurusu)\b/i, label: 'pic' },
  { regex: /\bpez?even[kg]\w*/i, label: 'pezevenk' },
  { regex: /\b[kg]avat\w*/i, label: 'gavat' },
  { regex: /\bibne\w*/i, label: 'ibne' },
  { regex: /\bpu[sş]t\w*/i, label: 'pust' },
  { regex: /\bkahpe\w*/i, label: 'kahpe' },
  { regex: /\bfahi[sş]e\w*/i, label: 'fahise' },
  { regex: /\bgotveren\w*/i, label: 'gotveren' },
  { regex: /\bgotlek\w*/i, label: 'gotlek' },
  { regex: /\bf+u+c+k\w*/i, label: 'fuck' },
  { regex: /\bmotherfuck\w*/i, label: 'motherfucker' },
  { regex: /\bsh+i+t\w*/i, label: 'shit' },
  { regex: /\bb+i+t+c+h\w*/i, label: 'bitch' },
  { regex: /\bc+u+n+t\w*/i, label: 'cunt' },
  { regex: /\bwhore\w*/i, label: 'whore' },
  { regex: /\bslut\w*/i, label: 'slut' },
  { regex: /\basshole\w*/i, label: 'asshole' },
  { regex: /\bdick(?!ens|inson)\b/i, label: 'dick' },
  { regex: /\bpussy\b/i, label: 'pussy' },
  { regex: /\bnigg(a|er)\w*/i, label: 'nigger' },
  { regex: /\bfaggot\w*/i, label: 'faggot' },
];

export interface ProfanityCheckResult {
  isProfane: boolean;
  matchedWord?: string;
}

export function checkProfanityText(rawText: string, customBlacklist: string[] = []): ProfanityCheckResult {
  if (!rawText?.trim()) return { isProfane: false };
  const normalized = normalizeProfanityText(rawText);
  for (const customWord of customBlacklist) {
    const cleanCustom = normalizeProfanityText(customWord);
    if (!cleanCustom) continue;
    const escaped = cleanCustom.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(normalized)) return { isProfane: true, matchedWord: customWord };
  }
  for (const pattern of BUILTIN_PROFANITY_PATTERNS) {
    if (pattern.regex.test(normalized)) return { isProfane: true, matchedWord: pattern.label };
  }
  // "piç" with its cedilla can only be the Turkish insult; once normalized it is indistinguishable from "pic".
  if (/(?<![\p{L}\p{N}])piç/u.test(rawText.toLocaleLowerCase('tr-TR'))) return { isProfane: true, matchedWord: 'piç' };
  // A standalone vulgar "sik" spelled with a dotted i in the original text (not "sık"/"sıkı").
  if (/\b(sik|siki|sike|sikler|sikecem|sikerim)\b/i.test(rawText.toLowerCase())) return { isProfane: true, matchedWord: 'sik' };
  return { isProfane: false };
}
