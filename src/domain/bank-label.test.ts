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

    it.each([null, '', 'SAS'])('never matches a supplier name without meaningful words (%s)', (name) => {
      expect(new BankLabel('PRLV SEPA SAS').namesSupplier(name)).toBe(false);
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
  });
});
