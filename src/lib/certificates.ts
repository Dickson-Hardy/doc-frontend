import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';

export interface NameParts {
  title: string;
  first: string;
  middle: string;
  surname: string;
}

export interface CertificateRecipient {
  /** Name in natural order (Title First Middle Surname), used in the email greeting. */
  name: string;
  email: string;
  /** Present when the sheet had separate name columns, so the certificate can reorder them. */
  parts?: NameParts;
}

export type NameOrder = 'first-last' | 'surname-first';

export interface ParsedRecipients {
  recipients: CertificateRecipient[];
  /** Rows that were skipped, with a human-readable reason. */
  skipped: { row: number; reason: string }[];
}

export type TemplateKind = 'pdf' | 'png' | 'jpg';

export interface CertificateTemplate {
  kind: TemplateKind;
  bytes: ArrayBuffer;
  fileName: string;
}

export const CERTIFICATE_FONTS = {
  'Times Bold Italic': StandardFonts.TimesRomanBoldItalic,
  'Times Bold': StandardFonts.TimesRomanBold,
  'Times Italic': StandardFonts.TimesRomanItalic,
  'Times': StandardFonts.TimesRoman,
  'Helvetica Bold': StandardFonts.HelveticaBold,
  'Helvetica': StandardFonts.Helvetica,
  'Courier Bold': StandardFonts.CourierBold,
} as const;

export type CertificateFontName = keyof typeof CERTIFICATE_FONTS;

export interface NameLayout {
  /** Where the name is anchored, as a fraction of page width (0 = left, 1 = right). */
  x: number;
  /** "left": the name starts at x. "center": the name is centred on x. */
  align: 'left' | 'center';
  /**
   * Order of the name on the certificate when the sheet has separate name columns.
   * "surname-first" gives SURNAME FIRST MIDDLE (no title), as on the MDCN CPD form.
   */
  nameOrder: NameOrder;
  /** Vertical baseline of the name, as a fraction of page height measured from the TOP (0 = top, 1 = bottom). */
  y: number;
  /** Font size in PDF points (1/72 inch). */
  fontSize: number;
  font: CertificateFontName;
  /** Hex colour, e.g. #1f2937 */
  color: string;
  /** Maximum width of the name as a fraction of page width; longer names are shrunk to fit. */
  maxWidth: number;
  uppercase: boolean;
}

/**
 * Defaults match the MDCN "CPD Activity Record" form (CME-DNC.pdf): the name goes on the
 * "NAME OF DOCTOR" line, in capitals, surname first, starting where the dotted line begins.
 */
export const DEFAULT_LAYOUT: NameLayout = {
  x: 0.317,
  y: 0.209,
  align: 'left',
  nameOrder: 'surname-first',
  fontSize: 10,
  font: 'Helvetica',
  color: '#000000',
  maxWidth: 0.55,
  uppercase: true,
};

/** The name as it should appear on the certificate. */
export function certificateName(recipient: CertificateRecipient, order: NameOrder): string {
  const p = recipient.parts;
  if (!p) return recipient.name;
  const parts = order === 'surname-first' ? [p.surname, p.first, p.middle] : [p.title, p.first, p.middle, p.surname];
  return parts.filter(Boolean).join(' ') || recipient.name;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const isValidEmail = (email: string) => EMAIL_RE.test(email);

const normaliseHeader = (h: unknown) =>
  String(h ?? '').toLowerCase().replace(/[^a-z]/g, '');

/**
 * Turns a 2D array of cells (first row = headers) into recipients.
 * Accepts a single "Name"/"Full Name" column, or First name + Surname/Last name columns,
 * plus an "Email" column. Duplicate emails are kept once.
 */
export function rowsToRecipients(rows: unknown[][]): ParsedRecipients {
  const skipped: ParsedRecipients['skipped'] = [];
  if (rows.length === 0) {
    throw new Error('The file is empty.');
  }

  const headers = rows[0].map(normaliseHeader);
  const find = (...candidates: string[]) => headers.findIndex((h) => candidates.includes(h));

  const emailCol = headers.findIndex((h) => h.includes('email'));
  const fullNameCol = find('name', 'fullname', 'names', 'attendeename', 'participantname', 'nameofattendee', 'nameofparticipant', 'nameofdoctor', 'doctorsname');
  const titleCol = find('title', 'prefix');
  const firstCol = find('firstname', 'givenname', 'forename', 'first');
  const middleCol = find('middlename', 'othername', 'othernames', 'middle');
  const lastCol = find('surname', 'lastname', 'familyname', 'last');

  if (emailCol === -1) {
    throw new Error('Could not find an "Email" column in the first row.');
  }
  if (fullNameCol === -1 && firstCol === -1 && lastCol === -1) {
    throw new Error('Could not find a "Name" column (or "First Name" and "Surname" columns) in the first row.');
  }

  const cell = (row: unknown[], col: number) =>
    col === -1 ? '' : String(row[col] ?? '').replace(/\s+/g, ' ').trim();

  const seen = new Set<string>();
  const recipients: CertificateRecipient[] = [];

  rows.slice(1).forEach((row, i) => {
    const rowNumber = i + 2; // spreadsheet row number (1-based, after header)
    if (row.every((c) => String(c ?? '').trim() === '')) return;

    const parts: NameParts | undefined =
      fullNameCol === -1
        ? { title: cell(row, titleCol), first: cell(row, firstCol), middle: cell(row, middleCol), surname: cell(row, lastCol) }
        : undefined;
    const name = parts
      ? [parts.title, parts.first, parts.middle, parts.surname].filter(Boolean).join(' ')
      : cell(row, fullNameCol);
    const email = cell(row, emailCol).toLowerCase();

    if (!name) return skipped.push({ row: rowNumber, reason: 'Missing name' });
    if (!email) return skipped.push({ row: rowNumber, reason: `Missing email for ${name}` });
    if (!isValidEmail(email)) return skipped.push({ row: rowNumber, reason: `Invalid email "${email}"` });
    if (seen.has(email)) return skipped.push({ row: rowNumber, reason: `Duplicate email ${email}` });

    seen.add(email);
    recipients.push(parts ? { name, email, parts } : { name, email });
  });

  return { recipients, skipped };
}

/** Minimal CSV parser that handles quoted fields, escaped quotes and CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',' || ch === ';') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export async function parseRecipientsFile(file: File): Promise<ParsedRecipients> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.csv')) {
    return rowsToRecipients(parseCsv(await file.text()));
  }
  if (lower.endsWith('.xlsx')) {
    const { readSheet } = await import('read-excel-file/browser');
    const rows = (await readSheet(file)) as unknown[][];
    return rowsToRecipients(rows);
  }
  if (lower.endsWith('.xls')) {
    throw new Error('Old .xls files are not supported. In Excel, use File → Save As → "Excel Workbook (.xlsx)" or CSV.');
  }
  throw new Error('Please upload an Excel (.xlsx) or CSV file.');
}

export async function readTemplateFile(file: File): Promise<CertificateTemplate> {
  const lower = file.name.toLowerCase();
  let kind: TemplateKind;
  if (file.type === 'application/pdf' || lower.endsWith('.pdf')) kind = 'pdf';
  else if (file.type === 'image/png' || lower.endsWith('.png')) kind = 'png';
  else if (file.type === 'image/jpeg' || /\.jpe?g$/.test(lower)) kind = 'jpg';
  else throw new Error('Template must be a PDF, PNG or JPG file.');

  return { kind, bytes: await file.arrayBuffer(), fileName: file.name };
}

const hexToRgb = (hex: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0;
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

/**
 * The standard PDF fonts only cover Western European characters. Replace anything
 * else with its closest plain letter (é → e) or drop it, so a name never fails to render.
 */
export function toDrawableText(text: string, font: PDFFont): string {
  let out = '';
  for (const ch of text) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      const plain = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
      try {
        if (plain) font.encodeText(plain);
        out += plain;
      } catch {
        /* drop the character */
      }
    }
  }
  return out;
}

/** Builds the base certificate document (template only), reused for every recipient. */
async function buildBaseDocument(template: CertificateTemplate): Promise<PDFDocument> {
  if (template.kind === 'pdf') {
    const doc = await PDFDocument.load(template.bytes);
    if (doc.getPageCount() === 0) throw new Error('The PDF template has no pages.');
    return doc;
  }
  const doc = await PDFDocument.create();
  const image = template.kind === 'png' ? await doc.embedPng(template.bytes) : await doc.embedJpg(template.bytes);
  // Treat the image as 96 DPI so a typical 1123×794 px A4 image becomes an A4 page.
  const width = image.width * 0.75;
  const height = image.height * 0.75;
  const page = doc.addPage([width, height]);
  page.drawImage(image, { x: 0, y: 0, width, height });
  return doc;
}

export interface CertificateGenerator {
  generate: (name: string) => Promise<Uint8Array>;
}

/**
 * Prepares a template once and returns a function that stamps a name onto a fresh copy.
 * Only the first page of a PDF template gets the name; other pages are kept as they are.
 */
export async function createCertificateGenerator(
  template: CertificateTemplate,
  layout: NameLayout,
): Promise<CertificateGenerator> {
  const baseBytes = await (await buildBaseDocument(template)).save();

  return {
    generate: async (rawName: string) => {
      const doc = await PDFDocument.load(baseBytes);
      const font = await doc.embedFont(CERTIFICATE_FONTS[layout.font]);
      const page = doc.getPage(0);
      const { width, height } = page.getSize();

      const name = toDrawableText(layout.uppercase ? rawName.toUpperCase() : rawName, font);
      const maxWidth = width * layout.maxWidth;
      let size = layout.fontSize;
      const textWidth = font.widthOfTextAtSize(name, size);
      if (textWidth > maxWidth) size = (size * maxWidth) / textWidth;
      const finalWidth = font.widthOfTextAtSize(name, size);

      page.drawText(name, {
        x: layout.align === 'left' ? width * layout.x : width * layout.x - finalWidth / 2,
        y: height * (1 - layout.y),
        size,
        font,
        color: hexToRgb(layout.color),
      });

      doc.setTitle(`CME Certificate - ${rawName}`);
      return doc.save();
    },
  };
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function certificateFileName(name: string): string {
  const safe = name.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '');
  return `CME_Certificate_${safe || 'Attendee'}.pdf`;
}
