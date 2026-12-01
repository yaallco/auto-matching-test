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

/**
 * The free text of a bank line, compared word by word. A substring test would say that
 * "VIR TRANSFERT SFRI SARL" names SFR; comparing whole words says it does not.
 */
export class BankLabel {
  private readonly words: Set<string>;
  private readonly tokens: Set<string>;

  constructor(readonly text: string) {
    this.words = new Set(wordsOf(text));
    this.tokens = new Set(text.toLowerCase().split(/\s+/));
  }

  /**
   * True when every meaningful word of the supplier name appears in the label, or all of them
   * glued together: "CB TOTALENERGIES STATION" names "Total Energies".
   */
  namesSupplier(supplierName: string | null): boolean {
    const meaningful = meaningfulWordsOf(supplierName);
    return (
      meaningful.length > 0 && (meaningful.every((word) => this.words.has(word)) || this.words.has(meaningful.join('')))
    );
  }

  /** True when at least one meaningful word of the supplier name appears in the label. */
  mentionsSupplier(supplierName: string | null): boolean {
    const meaningful = meaningfulWordsOf(supplierName);
    return meaningful.some((word) => this.words.has(word)) || this.namesSupplier(supplierName);
  }

  /** True when the invoice number appears in the label as a whole token, e.g. "F-2026-00016". */
  citesInvoiceNumber(invoiceNumber: string | null): boolean {
    const number = (invoiceNumber ?? '').trim().toLowerCase();
    return number !== '' && this.tokens.has(number);
  }
}
