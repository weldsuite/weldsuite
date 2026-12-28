import { Fragment, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { TableRow } from '@weldsuite/ui/components/table';
import { Plus, Trash2, ArrowLeft } from 'lucide-react';
import {
  useCreateJournalEntry,
  useAccountingAccounts,
} from '@/hooks/queries/use-accounting-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import {
  LineCell,
  LineRemoveCell,
  LineRow,
  LineTable,
  LineTableBody,
  LineTableHead,
  LineTableHeader,
} from '@/app/weldbooks/components/line-table';
import { useLeaveGuard } from '@/app/weldbooks/components/use-leave-guard';
import { DimensionSelects } from '@/app/weldbooks/invoices/components/dimension-selects';
import { ProjectSelect } from '@/components/weldflow/project-select';
import { useDescribeError } from '@/app/weldbooks/invoices/components/sales-tax-error-notice';
import { AccountCombobox } from '../components/account-combobox';

interface JournalLine {
  /** Client-only stable React key; never sent to the API. */
  key: number;
  accountId: string;
  description: string;
  debit: string;
  credit: string;
  /** Reporting dimensions (accounting_dimension_values ids); empty = none. */
  classId: string;
  locationId: string;
  /** The WeldFlow project the line's cost belongs to (FLOW-019); empty = none. */
  projectId: string;
}

let nextLineKey = 0;

const emptyLine = (): JournalLine => ({
  key: nextLineKey++,
  accountId: '',
  description: '',
  debit: '',
  credit: '',
  classId: '',
  locationId: '',
  projectId: '',
});

export default function AddJournalEntryPage() {
  const navigate = useNavigate();
  const createEntry = useCreateJournalEntry();
  const { data: accountsData } = useAccountingAccounts();
  const accounts = accountsData?.data ?? [];
  const { t } = useI18n();
  const tj = t.accounting.journalEntry;
  const { formatMoney: fmt, today } = useWeldbooksFormat();
  const describeError = useDescribeError();
  const lineLabel = (field: string, idx: number) =>
    tj.lineField.replace('{field}', field).replace('{n}', String(idx + 1));

  const [date, setDate] = useState(() => today());
  const [description, setDescription] = useState('');
  const [reference, setReference] = useState('');
  const [lines, setLines] = useState<JournalLine[]>([emptyLine(), emptyLine()]);
  /** Why the lines can not be submitted yet, after a submit. */
  const [linesProblem, setLinesProblem] = useState<string | null>(null);

  const { allowLeave, leaveDialog } = useLeaveGuard(() => ({ date, description, reference, lines }));

  const totalDebit = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const totalCredit = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const isBalanced = Math.abs(totalDebit - totalCredit) < 0.01;

  const updateLine = (idx: number, field: Exclude<keyof JournalLine, 'key'>, value: string) => {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, [field]: value } : l)));
  };

  const addLine = () => setLines((prev) => [...prev, emptyLine()]);

  const removeLine = (idx: number) => {
    if (lines.length <= 2) return;
    setLines((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isBalanced) return;
    const hasAmount = (l: JournalLine) => Boolean(Number(l.debit) || Number(l.credit));
    // A line with an amount and no account would be left out, and the rest no longer balance.
    if (lines.some((l) => hasAmount(l) && !l.accountId)) {
      setLinesProblem(tj.lineNeedsAccount);
      return;
    }
    const validLines = lines.filter((l) => l.accountId && hasAmount(l));
    if (validLines.length < 2) {
      setLinesProblem(tj.needTwoLines);
      return;
    }
    setLinesProblem(null);
    try {
      await createEntry.mutateAsync({
        date,
        description,
        reference,
        lines: validLines.map((l) => ({
          accountId: l.accountId,
          description: l.description,
          debit: l.debit || '0',
          credit: l.credit || '0',
          classId: l.classId || null,
          locationId: l.locationId || null,
          projectId: l.projectId || null,
        })),
      });
    } catch (err) {
      toast.error(tj.createFailed, { description: describeError(err) });
      return;
    }
    allowLeave();
    toast.success(tj.created);
    navigate({ to: '/weldbooks/journal' });
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-3">
        <Button asChild variant="ghost" size="icon">
          <Link to="/weldbooks/journal" aria-label={tj.backToJournal}>
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <h1 className="text-2xl font-semibold">{tj.newEntry}</h1>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{tj.entryDetails}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label htmlFor="journal-date">{tj.date}</Label>
                <Input id="journal-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="journal-reference">{tj.reference}</Label>
                <Input
                  id="journal-reference"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder={tj.referencePlaceholder}
                />
              </div>
              <div className="space-y-2 md:col-span-1">
                <Label htmlFor="journal-description">{tj.description}</Label>
                <Textarea
                  id="journal-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={tj.descriptionPlaceholder}
                  rows={1}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base">{tj.journalLines}</CardTitle>
            <Button type="button" variant="outline" size="sm" onClick={addLine}>
              <Plus className="h-4 w-4 mr-1" />
              {tj.addLine}
            </Button>
          </CardHeader>
          <CardContent>
            <LineTable>
              <LineTableHeader>
                <TableRow>
                  <LineTableHead className="w-[30%]">{tj.account}</LineTableHead>
                  <LineTableHead>{tj.description}</LineTableHead>
                  <LineTableHead className="w-[140px]">{tj.debit}</LineTableHead>
                  <LineTableHead className="w-[140px]">{tj.credit}</LineTableHead>
                  <LineTableHead className="w-[60px]" />
                </TableRow>
              </LineTableHeader>
              <LineTableBody>
                {lines.map((line, idx) => (
                  <Fragment key={line.key}>
                  <LineRow className="border-b-0 @4xl:border-b">
                    <LineCell label={tj.account} className="@md:col-span-3">
                      <AccountCombobox
                        accounts={accounts}
                        aria-label={lineLabel(tj.account, idx)}
                        value={line.accountId}
                        onChange={(v) => updateLine(idx, 'accountId', v)}
                        placeholder={tj.selectAccount}
                        searchPlaceholder={tj.searchAccount}
                        emptyText={tj.noAccountFound}
                      />
                    </LineCell>
                    <LineCell label={tj.description} className="@md:col-span-3">
                      <Input
                        aria-label={lineLabel(tj.description, idx)}
                        value={line.description}
                        onChange={(e) => updateLine(idx, 'description', e.target.value)}
                        placeholder={tj.linePlaceholder}
                      />
                    </LineCell>
                    <LineCell label={tj.debit} className="col-span-3">
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        aria-label={lineLabel(tj.debit, idx)}
                        value={line.debit}
                        onChange={(e) => updateLine(idx, 'debit', e.target.value)}
                        placeholder="0"
                      />
                    </LineCell>
                    <LineCell label={tj.credit} className="col-span-3">
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        aria-label={lineLabel(tj.credit, idx)}
                        value={line.credit}
                        onChange={(e) => updateLine(idx, 'credit', e.target.value)}
                        placeholder="0"
                      />
                    </LineCell>
                    <LineRemoveCell>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => removeLine(idx)}
                        aria-label={`${tj.removeLine} ${idx + 1}`}
                        disabled={lines.length <= 2}
                      >
                        <Trash2 className="h-4 w-4 text-muted-foreground" />
                      </Button>
                    </LineRemoveCell>
                  </LineRow>
                  <LineRow className="@4xl:bg-muted/30 @4xl:hover:bg-muted/30">
                    <LineCell colSpan={5}>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-3xl">
                        <DimensionSelects
                          idPrefix={`journal-${idx}`}
                          classId={line.classId}
                          locationId={line.locationId}
                          onClassChange={(value) => updateLine(idx, 'classId', value)}
                          onLocationChange={(value) => updateLine(idx, 'locationId', value)}
                          className="contents"
                        />
                        <div className="space-y-1.5">
                          <Label htmlFor={`journal-${idx}-project`} className="text-xs">
                            {t.flowFinance.projectTag.label}
                          </Label>
                          <ProjectSelect
                            id={`journal-${idx}-project`}
                            value={line.projectId || null}
                            onChange={(value) => updateLine(idx, 'projectId', value ?? '')}
                          />
                        </div>
                      </div>
                    </LineCell>
                  </LineRow>
                  </Fragment>
                ))}
                <LineRow>
                  <LineCell colSpan={2} className="font-medium @4xl:text-right">
                    {tj.totals}
                  </LineCell>
                  <LineCell label={tj.debit} className="col-span-3 font-semibold tabular-nums">{fmt(totalDebit)}</LineCell>
                  <LineCell label={tj.credit} className="col-span-3 font-semibold tabular-nums">{fmt(totalCredit)}</LineCell>
                  <LineCell className="hidden" />
                </LineRow>
              </LineTableBody>
            </LineTable>

            {!isBalanced && totalDebit + totalCredit > 0 && (
              <p className="text-destructive text-sm mt-2">
                {tj.notBalanced.replace('{amount}', fmt(Math.abs(totalDebit - totalCredit)))}
              </p>
            )}
            {linesProblem && isBalanced ? (
              <p className="text-destructive text-sm mt-2" role="alert">
                {linesProblem}
              </p>
            ) : null}
          </CardContent>
        </Card>

        <div className="flex justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => navigate({ to: '/weldbooks/journal' })}
          >
            {tj.cancel}
          </Button>
          <Button type="submit" disabled={!isBalanced || createEntry.isPending}>
            {createEntry.isPending ? tj.creating : tj.createEntry}
          </Button>
        </div>
      </form>
      {leaveDialog}
    </div>
  );
}
