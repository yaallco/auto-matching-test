/** Words that say nothing about who the supplier is: legal forms and linking words. */
const NOISE_WORDS = new Set([
  'sa', 'sas', 'sasu', 'sarl', 'eurl', 'sci', 'snc', 'scp', 'selarl', 'gie', 'ltd', 'inc', 'gmbh',
  'de', 'des', 'du', 'la', 'le', 'les', 'l', 'd', 'et', 'the', 'to', 'of', 'and',
]);

function wordsOf(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '');
}

function meaningfulWordsOf(supplierName: string | null): string[] {
  return wordsOf(supplierName ?? '').filter((word) => !NOISE_WORDS.has(word));
}

/** Shorter words turn up everywhere and are never read as part of a name: "AMAZON S FR" does not name SFR. */
const MIN_FRAGMENT_LENGTH = 3;

/** A name is rarely cut in more pieces than this. */
const MAX_GLUED_WORDS = 3;

/** Single words, and runs of consecutive words glued together: "ovh cloud" gives ovh, cloud, ovhcloud. */
function gluedRunsOf(words: string[]): Set<string> {
  const runs = new Set(words);
  for (let start = 0; start < words.length; start++) {
    let run = '';
    for (const word of words.slice(start, start + MAX_GLUED_WORDS)) {
      if (word.length < MIN_FRAGMENT_LENGTH) break;
      run += word;
      runs.add(run);
    }
  }
  return runs;
}

/**
 * Shorter numbers, numbers without a digit, and numbers without a letter that hold no more digits
 * than a date turn up in a label by chance: a day, a word, a date such as 12/05/2026.
 */
const MIN_CITABLE_LENGTH = 6;
const MIN_CITABLE_DIGITS_WITHOUT_LETTERS = 9;

function isCitable(invoiceNumber: string): boolean {
  const digits = invoiceNumber.replace(/[^0-9]/g, '').length;
  if (!/[a-z]/.test(invoiceNumber)) return digits >= MIN_CITABLE_DIGITS_WITHOUT_LETTERS;
  return invoiceNumber.length >= MIN_CITABLE_LENGTH && digits > 0;
}

/**
 * The free text of a bank line, compared word by word. A substring test would say that
 * "VIR TRANSFERT SFRI SARL" names SFR; comparing whole words says it does not.
 */
export class BankLabel {
  private readonly words: Set<string>;
  private readonly gluedRuns: Set<string>;
  private readonly tokens: Set<string>;

  constructor(readonly text: string) {
    const words = wordsOf(text);
    this.words = new Set(words);
    this.gluedRuns = gluedRunsOf(words);
    this.tokens = new Set(text.toLowerCase().split(/\s+/));
  }

  /**
   * True when every meaningful word of the supplier name appears in the label, or all of them
   * glued together, whether the label glues them or splits them: "CB TOTALENERGIES STATION" names
   * "Total Energies", "PRLV SEPA OVH CLOUD" names "OVHcloud".
   */
  namesSupplier(supplierName: string | null): boolean {
    const meaningful = meaningfulWordsOf(supplierName);
    return (
      meaningful.length > 0 &&
      (meaningful.every((word) => this.words.has(word)) || this.gluedRuns.has(meaningful.join('')))
    );
  }

  /** True when at least one meaningful word of the supplier name appears in the label. */
  mentionsSupplier(supplierName: string | null): boolean {
    const meaningful = meaningfulWordsOf(supplierName);
    return meaningful.some((word) => this.words.has(word)) || this.namesSupplier(supplierName);
  }

  /**
   * True when the label mentions the supplier, or when one of its words begins a word of the
   * supplier name: "PRLV SEPA OVH SAS" might mean OVHcloud.
   */
  mightMeanSupplier(supplierName: string | null): boolean {
    const meaningful = meaningfulWordsOf(supplierName);
    const beginsAWordOfTheName = (labelWord: string) =>
      labelWord.length >= MIN_FRAGMENT_LENGTH &&
      !NOISE_WORDS.has(labelWord) &&
      meaningful.some((word) => word.startsWith(labelWord));
    return this.mentionsSupplier(supplierName) || [...this.words].some(beginsAWordOfTheName);
  }

  /** True when the invoice number appears in the label as a whole token, e.g. "F-2026-00016". */
  citesInvoiceNumber(invoiceNumber: string | null): boolean {
    const number = (invoiceNumber ?? '').trim().toLowerCase();
    return isCitable(number) && this.tokens.has(number);
  }
}
