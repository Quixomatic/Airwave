/**
 * Language codes as media files and Plex spell them, made comparable.
 *
 * The same language reaches us under several spellings: Plex reports ISO 639-2 codes (`eng`, `por`, `deu`), a
 * container's own tags may be ISO 639-1 (`en`), 639-2/B (`ger`, `fre`, `dut`), or BCP-47 with a region (`pt-BR`,
 * `es-419`), and a sidecar may carry no language at all. {@link languageBase} folds them all onto one key per
 * language (the 639-1 code when the language has one), so `fre`, `fra`, `fr` and `fr-FR` all read `fr`.
 */

// "639-1 639-2/T [639-2/B] English-name": every ISO 639-1 language a subtitle realistically carries, with the
// bibliographic code where it differs from the terminology code.
const TABLE = `
aa aar Afar|ab abk Abkhazian|af afr Afrikaans|ak aka Akan|am amh Amharic|ar ara Arabic|an arg Aragonese
as asm Assamese|av ava Avaric|ay aym Aymara|az aze Azerbaijani|ba bak Bashkir|be bel Belarusian|bg bul Bulgarian
bi bis Bislama|bm bam Bambara|bn ben Bengali|bo bod tib Tibetan|br bre Breton|bs bos Bosnian|ca cat Catalan
ce che Chechen|ch cha Chamorro|co cos Corsican|cr cre Cree|cs ces cze Czech|cu chu Church Slavic|cv chv Chuvash
cy cym wel Welsh|da dan Danish|de deu ger German|dv div Divehi|dz dzo Dzongkha|ee ewe Ewe|el ell gre Greek
en eng English|eo epo Esperanto|es spa Spanish|et est Estonian|eu eus baq Basque|fa fas per Persian|ff ful Fulah
fi fin Finnish|fj fij Fijian|fo fao Faroese|fr fra fre French|fy fry Western Frisian|ga gle Irish|gd gla Gaelic
gl glg Galician|gn grn Guarani|gu guj Gujarati|gv glv Manx|ha hau Hausa|he heb Hebrew|hi hin Hindi|ho hmo Hiri Motu
hr hrv Croatian|ht hat Haitian|hu hun Hungarian|hy hye arm Armenian|hz her Herero|ia ina Interlingua
id ind Indonesian|ie ile Interlingue|ig ibo Igbo|ii iii Sichuan Yi|ik ipk Inupiaq|io ido Ido|is isl ice Icelandic
it ita Italian|iu iku Inuktitut|ja jpn Japanese|jv jav Javanese|ka kat geo Georgian|kg kon Kongo|ki kik Kikuyu
kj kua Kuanyama|kk kaz Kazakh|kl kal Kalaallisut|km khm Khmer|kn kan Kannada|ko kor Korean|kr kau Kanuri
ks kas Kashmiri|ku kur Kurdish|kv kom Komi|kw cor Cornish|ky kir Kirghiz|la lat Latin|lb ltz Luxembourgish
lg lug Ganda|li lim Limburgan|ln lin Lingala|lo lao Lao|lt lit Lithuanian|lu lub Luba-Katanga|lv lav Latvian
mg mlg Malagasy|mh mah Marshallese|mi mri mao Maori|mk mkd mac Macedonian|ml mal Malayalam|mn mon Mongolian
mr mar Marathi|ms msa may Malay|mt mlt Maltese|my mya bur Burmese|na nau Nauru|nb nob Norwegian Bokmal
nd nde North Ndebele|ne nep Nepali|ng ndo Ndonga|nl nld dut Dutch|nn nno Norwegian Nynorsk|no nor Norwegian
nr nbl South Ndebele|nv nav Navajo|ny nya Chichewa|oc oci Occitan|oj oji Ojibwa|om orm Oromo|or ori Oriya
os oss Ossetian|pa pan Punjabi|pi pli Pali|pl pol Polish|ps pus Pashto|pt por Portuguese|qu que Quechua
rm roh Romansh|rn run Rundi|ro ron rum Romanian|ru rus Russian|rw kin Kinyarwanda|sa san Sanskrit|sc srd Sardinian
sd snd Sindhi|se sme Northern Sami|sg sag Sango|si sin Sinhala|sk slk slo Slovak|sl slv Slovenian|sm smo Samoan
sn sna Shona|so som Somali|sq sqi alb Albanian|sr srp Serbian|ss ssw Swati|st sot Southern Sotho|su sun Sundanese
sv swe Swedish|sw swa Swahili|ta tam Tamil|te tel Telugu|tg tgk Tajik|th tha Thai|ti tir Tigrinya|tk tuk Turkmen
tl tgl Tagalog|tn tsn Tswana|to ton Tonga|tr tur Turkish|ts tso Tsonga|tt tat Tatar|tw twi Twi|ty tah Tahitian
ug uig Uighur|uk ukr Ukrainian|ur urd Urdu|uz uzb Uzbek|ve ven Venda|vi vie Vietnamese|vo vol Volapuk
wa wln Walloon|wo wol Wolof|xh xho Xhosa|yi yid Yiddish|yo yor Yoruba|za zha Zhuang|zh zho chi Chinese|zu zul Zulu
`;

const BASE = new Map<string, string>();
for (const entry of TABLE.split(/[|\n]/)) {
  const parts = entry.trim().split(" ");
  if (parts.length < 3) continue;
  const [one, ...rest] = parts;
  const codes = [one!, ...rest.filter((p) => /^[a-z]{3}$/.test(p))];
  const name = rest.filter((p) => !/^[a-z]{3}$/.test(p)).join(" ").toLowerCase();
  for (const code of codes) BASE.set(code, one!);
  BASE.set(name, one!);
}
// Spellings outside the table that files and Plex use for a tabled language.
for (const [alias, base] of [
  ["iw", "he"],
  ["in", "id"],
  ["ji", "yi"],
  ["jw", "jv"],
  ["fil", "tl"],
  ["mo", "ro"],
  ["sh", "sr"],
  ["scc", "sr"],
  ["scr", "hr"],
  ["cmn", "zh"],
  ["norwegian bokmål", "nb"],
  ["español", "es"],
  ["français", "fr"],
  ["deutsch", "de"],
  ["português", "pt"],
  ["brazilian portuguese", "pt"],
  ["castilian", "es"],
  ["flemish", "nl"],
  ["farsi", "fa"],
] as const)
  BASE.set(alias, base);

/** Codes that name no language: undetermined, no linguistic content, uncoded, multiple. */
const NO_LANGUAGE = new Set(["", "und", "zxx", "mis", "mul", "xx", "unk", "unknown", "none"]);

const clean = (raw: string | null | undefined) => (raw ?? "").trim().toLowerCase().replace(/_/g, "-");

/**
 * One key per language (the ISO 639-1 code when it has one, else the code as given), or null when the value names
 * no language. Accepts 639-1, 639-2/T, 639-2/B, BCP-47 tags with script/region subtags, and English names.
 */
export function languageBase(raw: string | null | undefined): string | null {
  const v = clean(raw);
  if (NO_LANGUAGE.has(v)) return null;
  const named = BASE.get(v);
  if (named) return named;
  const [primary, extlang] = v.split("-") as [string, string | undefined];
  // An extended-language subtag names the language itself: zh-yue is Cantonese, distinct from zh (Mandarin).
  if (extlang && /^[a-z]{3}$/.test(extlang)) return languageBase(extlang);
  if (NO_LANGUAGE.has(primary)) return null;
  if (!/^[a-z]{2,3}$/.test(primary)) return null;
  return BASE.get(primary) ?? primary;
}

/** The region subtag of a BCP-47 tag (`BR` of `pt-BR`, `419` of `es-419`), upper-cased, or null. */
export function languageRegion(raw: string | null | undefined): string | null {
  for (const sub of clean(raw).split("-").slice(1)) {
    if (/^([a-z]{2}|\d{3})$/.test(sub)) return sub.toUpperCase();
  }
  return null;
}

/**
 * The most specific value that names a language, for a client to echo back: a BCP-47 tag keeps its region
 * (`pt-BR`), then a code, then a name. "und" when none of them names a language.
 */
export function languageValue(values: ReadonlyArray<string | null | undefined>): string {
  for (const v of values) if (languageBase(v) != null) return v!.trim();
  return "und";
}

/** Whether two codes name the same language, whatever their spelling. Unknown or missing codes never match. */
export function sameLanguage(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = languageBase(a);
  return x != null && x === languageBase(b);
}

/** A track to choose among. `langs` lists every language value the source gives (code, tag, name). */
export type LanguageCandidate = {
  langs: ReadonlyArray<string | null | undefined>;
  forced?: boolean;
  label?: string;
  /** The client renders this track itself (no burn-in transcode). */
  native?: boolean;
};

const CAPTION_WORDS = new Set(["sdh", "cc", "hi", "hoh", "hearing", "impaired", "deaf", "captions"]);
const NOISE_WORDS = new Set([
  "srt", "subrip", "ass", "ssa", "pgs", "vobsub", "mov", "text", "tx3g", "webvtt", "vtt", "dvd", "dvb", "subtitle",
  "subtitles", "eia", "608", "708", "forced", "default", "external", "embedded", "and", "for", "the",
]);

function labelWords(label: string | undefined): { captions: boolean; words: Set<string> } {
  const words = new Set<string>();
  let captions = false;
  for (const w of (label ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (!w) continue;
    if (CAPTION_WORDS.has(w)) captions = true;
    else if (!NOISE_WORDS.has(w) && !BASE.has(w)) words.add(w);
  }
  return { captions, words };
}

/** Whether a track title marks it as SDH / closed captions for the deaf and hard of hearing. */
export const isCaptionLabel = (label: string | undefined) => labelWords(label).captions;

const isForcedLabel = (label: string | undefined) => /\bforced\b/i.test(label ?? "");

/** How alike two track labels are, 0..2: the same SDH/CC-ness counts 1, the overlap of their other words up to 1. */
export function labelSimilarity(a: string | undefined, b: string | undefined): number {
  const x = labelWords(a);
  const y = labelWords(b);
  const same = x.captions === y.captions ? 1 : 0;
  const union = new Set([...x.words, ...y.words]);
  if (union.size === 0) return same + 1;
  let shared = 0;
  for (const w of x.words) if (y.words.has(w)) shared++;
  return same + shared / union.size;
}

/**
 * The best track in language `want.lang`, or null when no track is in it. Among same-language tracks it prefers,
 * in order: the forced-ness of the previous choice (a full track when the previous one was full, which is the
 * usual case), the label most like the previous one (SDH stays SDH, "Signs & Songs" stays that), the same region
 * (`pt-BR` over `pt-PT`), a track the client renders itself over one that burns, then source order.
 */
export function pickTrackByLanguage<T extends LanguageCandidate>(
  tracks: readonly T[],
  want: { lang: string | null | undefined; label?: string; forced?: boolean },
): T | null {
  const base = languageBase(want.lang);
  if (!base) return null;
  const region = languageRegion(want.lang);
  const wantForced = want.forced ?? isForcedLabel(want.label);
  let best: { track: T; key: number[] } | null = null;
  for (const track of tracks) {
    if (!track.langs.some((l) => languageBase(l) === base)) continue;
    const key = [
      (track.forced ?? false) === wantForced ? 1 : 0,
      want.label != null ? labelSimilarity(want.label, track.label) : 0,
      region != null && track.langs.some((l) => languageRegion(l) === region) ? 1 : 0,
      track.native ? 1 : 0,
    ];
    if (!best || compareKeys(key, best.key) > 0) best = { track, key };
  }
  return best?.track ?? null;
}

function compareKeys(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
}
