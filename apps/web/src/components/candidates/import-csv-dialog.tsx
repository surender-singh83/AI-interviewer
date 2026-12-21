'use client';

import {
  CSV_IMPORT_MAX_BYTES,
  CSV_IMPORT_MAX_ROWS,
  type ImportCandidatesResponse,
} from '@aiinterviewer/shared';
import { FileUpIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useImportCandidates } from '@/lib/hooks/use-candidates';
import { cn } from '@/lib/utils';

const OUTCOME_LABEL = { CREATE: 'New', UPDATE: 'Update', ERROR: 'Error' } as const;

/**
 * CSV import (F06-S9): pick a file, preview it (dry run, nothing saved), then import the valid
 * rows. Rows with errors are listed with the reason and skipped.
 */
export function ImportCsvDialog({ jobId, disabled }: { jobId: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportCandidatesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useImportCandidates(jobId);

  function reset() {
    setFile(null);
    setPreview(null);
    setError(null);
  }

  function pick(next: File | undefined) {
    reset();
    if (!next) return;
    if (next.size > CSV_IMPORT_MAX_BYTES) {
      setError('The file is larger than 1 MB.');
      return;
    }
    setFile(next);
    run.mutate(
      { file: next, dryRun: true },
      { onSuccess: setPreview, onError: (err) => setError(err.message) },
    );
  }

  function confirm() {
    if (!file) return;
    run.mutate(
      { file, dryRun: false },
      {
        onSuccess: (result) => {
          const { addedToJob, invalid } = result.summary;
          toast.success(
            `${addedToJob} candidate${addedToJob === 1 ? '' : 's'} added to this job` +
              (invalid > 0 ? `; ${invalid} row${invalid === 1 ? '' : 's'} skipped.` : '.'),
          );
          reset();
          setOpen(false);
        },
        onError: (err) => setError(err.message),
      },
    );
  }

  const summary = preview?.summary;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" disabled={disabled}>
          <FileUpIcon />
          Import CSV
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Import candidates from CSV</DialogTitle>
          <DialogDescription>
            Columns: <code>firstName</code>, <code>lastName</code>, <code>email</code> and optional{' '}
            <code>phone</code> (a header row is required). Up to {CSV_IMPORT_MAX_ROWS} rows.
            Existing candidates are matched by email and their details updated.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-2">
          <Label htmlFor="csv-file">CSV file</Label>
          <Input
            id="csv-file"
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => pick(e.target.files?.[0])}
          />
        </div>

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {run.isPending && !preview && <p className="text-sm text-muted-foreground">Checking…</p>}

        {summary && preview && (
          <div className="space-y-3">
            <p className="text-sm" data-testid="import-summary">
              {summary.total} rows: <strong>{summary.created}</strong> new,{' '}
              <strong>{summary.updated}</strong> existing,{' '}
              <strong className={cn(summary.invalid > 0 && 'text-destructive')}>
                {summary.invalid}
              </strong>{' '}
              with errors. {summary.addedToJob} will be added to this job.
            </p>
            <div className="max-h-80 overflow-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-14">Line</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Result</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview.rows.map((row) => (
                    <TableRow
                      key={row.line}
                      className={cn(row.outcome === 'ERROR' && 'bg-destructive/5')}
                    >
                      <TableCell>{row.line}</TableCell>
                      <TableCell className="max-w-40 truncate">
                        {[row.firstName, row.lastName].filter(Boolean).join(' ') || '—'}
                      </TableCell>
                      <TableCell className="max-w-48 truncate">{row.email || '—'}</TableCell>
                      <TableCell>
                        <Badge variant={row.outcome === 'ERROR' ? 'destructive' : 'secondary'}>
                          {OUTCOME_LABEL[row.outcome]}
                        </Badge>
                        {row.alreadyInJob && (
                          <span className="ml-2 text-xs text-muted-foreground">already in job</span>
                        )}
                        {row.errors.map((e) => (
                          <div key={`${e.field}-${e.message}`} className="text-xs text-destructive">
                            {e.field}: {e.message}
                          </div>
                        ))}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button
            onClick={confirm}
            disabled={!preview || preview.summary.valid === 0 || run.isPending}
          >
            {run.isPending && preview
              ? 'Importing…'
              : `Import ${preview?.summary.valid ?? 0} valid row${preview?.summary.valid === 1 ? '' : 's'}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
