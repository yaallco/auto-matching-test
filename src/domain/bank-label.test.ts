import { describe, expect, it } from 'vitest';
import { BankLabel } from './bank-label';

describe('BankLabel', () => {
  describe('namesSupplier', () => {
    it('matches whole words, not substrings', () => {
      const label = new BankLabel('VIR TRANSFERT SFRI SARL');

      expect(label.namesSupplier('SFRI SARL')).toBe(true);
      expect(label.namesSupplier('SFR')).toBe(false);
    });

    it('ignores legal forms and linking words', () => {
      expect(new BankLabel('PRLV SEPA SAGE').namesSupplier('Sage SAS')).toBe(true);
      expect(new BankLabel('VIR LOYER SCI DES LILAS').namesSupplier('SCI des Lilas')).toBe(true);
    });

    it('needs every meaningful word of the supplier name', () => {
      const label = new BankLabel('CB LEROY MERLIN PRO');

      expect(label.namesSupplier('Leroy Merlin')).toBe(true);
      expect(label.namesSupplier('Free Pro')).toBe(false);
    });

    it('ignores case and accents', () => {
      expect(new BankLabel('CB BUREAU VALLEE').namesSupplier('Bureau Vallée')).toBe(true);
    });

    it('recognises a name written as one word', () => {
      expect(new BankLabel('CB TOTALENERGIES STATION').namesSupplier('Total Energies')).toBe(true);
    });

    it('recognises a name written in two words', () => {
      const label = new BankLabel('PRLV SEPA OVH CLOUD');

      expect(label.namesSupplier('OVHcloud')).toBe(true);
      expect(label.namesSupplier('OVH SAS')).toBe(true);
    });

    it('does not glue short words that turn up apart', () => {
      expect(new BankLabel('CB AMAZON S FR').namesSupplier('SFR')).toBe(false);
      expect(new BankLabel('VIR LOYER EN GIE 05').namesSupplier('Engie')).toBe(false);
    });

    it.each([null, '', 'SAS'])('never matches a supplier name without meaningful words (%s)', (name) => {
      expect(new BankLabel('PRLV SEPA SAS').namesSupplier(name)).toBe(false);
    });
  });

  describe('mentionsSupplier', () => {
    it('needs a single meaningful word of the supplier name', () => {
      const label = new BankLabel('CB METRO PARIS NANTERRE');

      expect(label.mentionsSupplier('Metro Cash & Carry')).toBe(true);
      expect(label.namesSupplier('Metro Cash & Carry')).toBe(false);
    });

    it('does not count legal forms as a mention', () => {
      expect(new BankLabel('PRLV SEPA RAJA SAS').mentionsSupplier('Sage SAS')).toBe(false);
    });
  });

  describe('mightMeanSupplier', () => {
    it('also counts a word that begins a word of the supplier name', () => {
      expect(new BankLabel('PRLV SEPA OVH SAS').mightMeanSupplier('OVHcloud')).toBe(true);
      expect(new BankLabel('PRLV SEPA GOOGLE CLOUD').mightMeanSupplier('OVHcloud')).toBe(false);
    });

    it('does not count words shorter than 3 characters, nor legal forms', () => {
      expect(new BankLabel('CB OV').mightMeanSupplier('OVHcloud')).toBe(false);
      expect(new BankLabel('PRLV SEPA SAS').mightMeanSupplier('Sasha Conseil')).toBe(false);
    });
  });

  describe('citesInvoiceNumber', () => {
    it('finds the invoice number as a whole token', () => {
      const label = new BankLabel('PRLV SEPA ORANGE SA F-2026-00016');

      expect(label.citesInvoiceNumber('F-2026-00016')).toBe(true);
      expect(label.citesInvoiceNumber('F-2026-0001')).toBe(false);
    });

    it.each([null, '', '  '])('never matches an empty invoice number (%s)', (number) => {
      expect(new BankLabel('PRLV SEPA SAGE').citesInvoiceNumber(number)).toBe(false);
    });

    it.each([
      ['CB SLACK AB1234', 'AB1234'], // 6 characters, letters and digits
      ['VIR TRANSPORTS MARTIN 202600123', '202600123'], // 9 digits, more than a date
      ['VIR TRANSPORTS MARTIN 2026-001234', '2026-001234'], // no letter, 10 digits
    ])('takes "%s" as citing %s', (text, number) => {
      expect(new BankLabel(text).citesInvoiceNumber(number)).toBe(true);
    });

    it.each([
      ['PRLV SEPA ORANGE ECH 13 05', '13'], // a day
      ['CB SLACK T0123', 'T0123'], // shorter than 6 characters
      ['PRLV SEPA ORANGE ECH 120526', '120526'], // 6 digits: a date
      ['PRLV SEPA ORANGE 05082026', '05082026'], // 8 digits: a date
      ['VIR LOYER 12/05/2026', '12/05/2026'], // no letter, 8 digits: a date
      ['VIR LOYER JUILLET', 'JUILLET'], // no digit: a word
    ])('never takes "%s" as citing %s, which can turn up by chance', (text, number) => {
      expect(new BankLabel(text).citesInvoiceNumber(number)).toBe(false);
    });
  });
});
