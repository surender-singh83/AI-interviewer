import {
  candidateInputSchema,
  CSV_IMPORT_MAX_ROWS,
  type ImportRowResult,
} from '@aiinterviewer/shared';

import { CsvParseError, parseCsv } from '../../lib/csv';
import { BadRequestError } from '../../lib/errors';
import type { CandidateFields } from '../candidates/candidates.repository';

type Column = 'firstName' | 'lastName' | 'email' | 'phone';

/** Accepted header spellings, compared after lowercasing and removing spaces, _ and -. */
const HEADER_ALIASES: Record<string, Column> = {
  firstname: 'firstName',
  first: 'firstName',
  givenname: 'firstName',
  lastname: 'lastName',
  last: 'lastName',
  surname: 'lastName',
  familyname: 'lastName',
  email: 'email',
  emailaddress: 'email',
  phone: 'phone',
  phonenumber: 'phone',
  mobile: 'phone',
};
const REQUIRED: Column[] = ['firstName', 'lastName', 'email'];
const LABELS: Record<Column, string> = {
  firstName: 'first name',
  lastName: 'last name',
  email: 'email',
  phone: 'phone',
};

export interface ParsedImportRow {
  line: number;
  raw: Partial<Record<Column, string>>;
  /** Set when the row is valid. */
  fields?: CandidateFields;
  errors: { field: string; message: string }[];
}

/**
 * Turns CSV text into validated candidate rows (shared Zod rules), flagging per-row errors and
 * emails repeated within the file. File-level problems (bad CSV, missing columns, too many rows)
 * throw a 400.
 */
export function parseCandidateCsv(text: string): ParsedImportRow[] {
  let rows;
  try {
    rows = parseCsv(text);
  } catch (err) {
    if (err instanceof CsvParseError) {
      throw new BadRequestError(`The CSV file is malformed (line ${err.line}): ${err.message}.`);
    }
    throw err;
  }
  const [header, ...body] = rows;
  if (!header) throw new BadRequestError('The CSV file is empty.');

  const columns = header.cells.map(
    (h) => HEADER_ALIASES[h.toLowerCase().replace(/[\s_-]/g, '')] ?? null,
  );
  const missing = REQUIRED.filter((c) => !columns.includes(c));
  if (missing.length > 0) {
    throw new BadRequestError(
      `The CSV file needs these columns: ${missing.map((c) => LABELS[c]).join(', ')}.`,
      { missingColumns: missing },
    );
  }
  if (body.length === 0) throw new BadRequestError('The CSV file has no candidate rows.');
  if (body.length > CSV_IMPORT_MAX_ROWS) {
    throw new BadRequestError(`Import at most ${CSV_IMPORT_MAX_ROWS} candidates at a time.`);
  }

  const seen = new Map<string, number>();
  return body.map(({ line, cells }) => {
    const raw: Partial<Record<Column, string>> = {};
    columns.forEach((column, i) => {
      if (column && raw[column] === undefined) raw[column] = (cells[i] ?? '').trim();
    });

    const result = candidateInputSchema.safeParse({
      firstName: raw.firstName ?? '',
      lastName: raw.lastName ?? '',
      email: raw.email ?? '',
      phone: raw.phone ?? null,
    });
    if (!result.success) {
      return {
        line,
        raw,
        errors: result.error.issues.map((i) => ({
          field: String(i.path[0] ?? 'row'),
          message: i.message,
        })),
      };
    }
    const firstLine = seen.get(result.data.email);
    if (firstLine !== undefined) {
      return {
        line,
        raw,
        errors: [{ field: 'email', message: `Same email as line ${firstLine}` }],
      };
    }
    seen.set(result.data.email, line);
    return { line, raw, fields: result.data, errors: [] };
  });
}

/** Per-row report for the response. */
export function toImportRowResult(
  row: ParsedImportRow,
  existing: { exists: boolean; inJob: boolean },
): ImportRowResult {
  return {
    line: row.line,
    firstName: row.fields?.firstName ?? row.raw.firstName ?? null,
    lastName: row.fields?.lastName ?? row.raw.lastName ?? null,
    email: row.fields?.email ?? row.raw.email ?? null,
    outcome: !row.fields ? 'ERROR' : existing.exists ? 'UPDATE' : 'CREATE',
    alreadyInJob: row.fields ? existing.inJob : false,
    errors: row.errors,
  };
}
