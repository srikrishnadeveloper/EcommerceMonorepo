/**
 * CSV cell escaping for admin exports.
 *
 * Cells beginning with =, +, -, @, tab or CR are interpreted as FORMULAS when
 * the export is opened in Excel/LibreOffice — the classic CSV injection
 * attack. Customer-controlled data (names, emails, addresses) flows into
 * these exports, so an unsanitized export is a code-execution vector aimed
 * at staff. The standard mitigation is a leading single quote, which
 * spreadsheet apps render as a text marker rather than part of the value.
 * Embedded double quotes are doubled per RFC 4180.
 */
export function escapeCsvCell(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return /[",\n]/.test(text) || text.startsWith("'") ? `"${text.replace(/"/g, '""')}"` : text;
}
