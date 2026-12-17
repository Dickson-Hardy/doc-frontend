import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  DEFAULT_LAYOUT,
  bytesToBase64,
  certificateFileName,
  certificateName,
  createCertificateGenerator,
  parseCsv,
  rowsToRecipients,
} from '@/lib/certificates';

describe('rowsToRecipients', () => {
  it('reads a Name + Email sheet and skips bad rows', () => {
    const { recipients, skipped } = rowsToRecipients([
      ['S/N', 'Full Name', 'Email Address'],
      [1, 'Dr. Ada Obi', ' Ada@Example.com '],
      [2, 'John Musa', 'not-an-email'],
      [3, '', 'x@example.com'],
      [4, 'Ada Again', 'ada@example.com'],
      [null, null, null],
      [5, 'Ngozi   Eze', 'ngozi@example.org'],
    ]);
    expect(recipients).toEqual([
      { name: 'Dr. Ada Obi', email: 'ada@example.com' },
      { name: 'Ngozi Eze', email: 'ngozi@example.org' },
    ]);
    expect(skipped.map((s) => s.row)).toEqual([3, 4, 5]);
  });

  it('joins title, first name and surname columns', () => {
    const { recipients } = rowsToRecipients([
      ['Title', 'First Name', 'Surname', 'E-mail'],
      ['Dr', 'Tunde', 'Bakare', 'tunde@example.com'],
    ]);
    expect(recipients[0].name).toBe('Dr Tunde Bakare');
  });

  it('explains a missing email column', () => {
    expect(() => rowsToRecipients([['Name'], ['Ada']])).toThrow(/Email/);
  });
});

describe('certificateName', () => {
  it('puts the surname first for the MDCN form, without the title', () => {
    const { recipients } = rowsToRecipients([
      ['Title', 'Surname', 'First Name', 'Middle Name', 'Email'],
      ['Dr', 'Etubi', 'Alexander', 'Ibrahim', 'etubi@example.com'],
    ]);
    expect(recipients[0].name).toBe('Dr Alexander Ibrahim Etubi');
    expect(certificateName(recipients[0], 'surname-first')).toBe('Etubi Alexander Ibrahim');
    expect(certificateName(recipients[0], 'first-last')).toBe('Dr Alexander Ibrahim Etubi');
  });

  it('uses a single Name column exactly as written', () => {
    const { recipients } = rowsToRecipients([['Name', 'Email'], ['ETUBI Alexander', 'e@example.com']]);
    expect(certificateName(recipients[0], 'surname-first')).toBe('ETUBI Alexander');
  });
});

describe('parseCsv', () => {
  it('handles quotes, commas and CRLF', () => {
    expect(parseCsv('Name,Email\r\n"Obi, Ada",ada@x.com\r\n"He said ""hi""",b@x.com\r\n')).toEqual([
      ['Name', 'Email'],
      ['Obi, Ada', 'ada@x.com'],
      ['He said "hi"', 'b@x.com'],
    ]);
  });
});

describe('createCertificateGenerator', () => {
  it('stamps a name onto a PDF template, keeping its size', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([842, 595]);
    const bytes = await doc.save();
    const template = { kind: 'pdf' as const, bytes: bytes.buffer.slice(0) as ArrayBuffer, fileName: 't.pdf' };

    const gen = await createCertificateGenerator(template, DEFAULT_LAYOUT);
    const out = await gen.generate('Dr. Chukwuemeka Ọlálékan Àdébáyọ̀ with a very very very long name');
    const result = await PDFDocument.load(out);
    expect(result.getPageCount()).toBe(1);
    expect(result.getPage(0).getSize()).toEqual({ width: 842, height: 595 });
    expect(result.getTitle()).toContain('Chukwuemeka');
    expect(bytesToBase64(out).length).toBeGreaterThan(100);
  });
});

describe('certificateFileName', () => {
  it('makes a safe file name', () => {
    expect(certificateFileName('Dr. Ada O. Obi')).toBe('CME_Certificate_Dr_Ada_O_Obi.pdf');
  });
});
