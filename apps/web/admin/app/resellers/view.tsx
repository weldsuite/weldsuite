import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { ActionDialog, Field } from '@/components/billing/action-dialog';
import { PageBody, PageContent, PageHeading } from '@/components/shell/admin-shell';
import { addReseller, approveCollecting, setResellerShare, suspendReseller } from '@/actions/resellers';
import { adminCopy, fill, formatNumber } from '@/lib/i18n';
import { DEFAULT_SHARE_BPS, formatKeep, keepInput, parseCountry, parseOwner, shareFromKeep } from '@/lib/resellers';
import type { ResellerRow, ResellersPageData } from './data';

type Dialog = { kind: 'add' } | { kind: 'share' | 'approve' | 'suspend'; row: ResellerRow };

/** The partners who resell WeldSuite: who they are and the part of the price each keeps. */
export function ResellersPage({ resellers, canWrite }: Readonly<ResellersPageData>) {
  const t = adminCopy().resellers;
  const [dialog, setDialog] = useState<Dialog | null>(null);

  return (
    <PageContent>
      <PageBody className="space-y-6">
        <PageHeading
          title={t.title}
          description={t.description}
          actions={
            canWrite && (
              <Button size="sm" onClick={() => setDialog({ kind: 'add' })}>
                <Plus className="h-4 w-4" />
                {t.add}
              </Button>
            )
          }
        />

        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t.columns.reseller}</TableHead>
                <TableHead className="w-28">{t.columns.keeps}</TableHead>
                <TableHead className="w-28">{t.columns.customers}</TableHead>
                <TableHead className="w-44">{t.columns.collects}</TableHead>
                <TableHead className="w-28">{t.columns.status}</TableHead>
                {canWrite && <TableHead />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {resellers.length === 0 && (
                <TableRow>
                  <TableCell colSpan={canWrite ? 6 : 5} className="py-16 text-center text-sm text-muted-foreground">
                    {t.empty}
                  </TableCell>
                </TableRow>
              )}
              {resellers.map((row) => (
                <TableRow key={row.id} className="h-12">
                  <TableCell>
                    <div className="font-medium">{row.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {[row.owner, row.country].filter(Boolean).join(' · ')}
                    </div>
                  </TableCell>
                  <TableCell className="tabular-nums">{formatKeep(row.shareBps)}</TableCell>
                  <TableCell className="tabular-nums">{formatNumber(row.customers)}</TableCell>
                  <TableCell>{t.collecting[row.collecting]}</TableCell>
                  <TableCell>
                    <Badge variant={row.status === 'active' ? 'success' : 'warning'}>{t.statuses[row.status]}</Badge>
                  </TableCell>
                  {canWrite && (
                    <TableCell>
                      <div className="flex justify-end gap-1.5">
                        {row.collecting === 'asked' && (
                          <Button size="sm" variant="outline" onClick={() => setDialog({ kind: 'approve', row })}>
                            {t.approve}
                          </Button>
                        )}
                        <Button size="sm" variant="outline" onClick={() => setDialog({ kind: 'share', row })}>
                          {t.changeShare}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'suspend', row })}>
                          {row.status === 'suspended' ? t.unsuspend : t.suspend}
                        </Button>
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </PageBody>

      {dialog && <ResellerDialog dialog={dialog} onClose={() => setDialog(null)} />}
    </PageContent>
  );
}

/** The dialog that adds or changes a reseller. */
export function ResellerDialog({ dialog, onClose }: Readonly<{ dialog: Dialog; onClose: () => void }>) {
  switch (dialog.kind) {
    case 'add':
      return <AddDialog onClose={onClose} />;
    case 'share':
      return <ShareDialog row={dialog.row} onClose={onClose} />;
    case 'approve':
      return <ApproveDialog row={dialog.row} onClose={onClose} />;
    case 'suspend':
      return <SuspendDialog row={dialog.row} onClose={onClose} />;
  }
}

function KeepField({ id, value, onChange }: Readonly<{ id: string; value: string; onChange: (value: string) => void }>) {
  const t = adminCopy().resellers;
  const share = shareFromKeep(value);
  return (
    <Field
      label={t.keep}
      htmlFor={id}
      hint={share === null ? undefined : fill(t.keepHint, { share: formatKeep(10_000 - share) })}
    >
      <Input id={id} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

function AddDialog({ onClose }: Readonly<{ onClose: () => void }>) {
  const t = adminCopy().resellers;
  const [name, setName] = useState('');
  const [owner, setOwner] = useState('');
  const [country, setCountry] = useState('NL');
  const [keep, setKeep] = useState(keepInput(DEFAULT_SHARE_BPS));

  // What is still empty isn't wrong yet; the server refuses it either way.
  const invalid = () => {
    if (owner !== '' && !parseOwner(owner)) return t.errors.owner;
    if (parseCountry(country) === undefined) return t.errors.country;
    return shareFromKeep(keep) === null ? t.errors.keep : null;
  };

  return (
    <ActionDialog
      title={t.addTitle}
      description={t.addDescription}
      submitLabel={t.add}
      invalidMessage={invalid()}
      onClose={onClose}
      onSubmit={(reason) => addReseller({ name, owner, country, keep, reason })}
      successMessage={(data) => fill(t.added, { name: data.name })}
    >
      <Field label={t.name} htmlFor="reseller-name">
        <Input id="reseller-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={255} autoFocus />
      </Field>
      <Field label={t.owner} htmlFor="reseller-owner" hint={t.ownerHint}>
        <Input id="reseller-owner" value={owner} onChange={(e) => setOwner(e.target.value)} />
      </Field>
      <Field label={t.country} htmlFor="reseller-country" hint={t.countryHint}>
        <Input id="reseller-country" value={country} onChange={(e) => setCountry(e.target.value)} maxLength={2} />
      </Field>
      <KeepField id="reseller-keep" value={keep} onChange={setKeep} />
    </ActionDialog>
  );
}

function ShareDialog({ row, onClose }: Readonly<{ row: ResellerRow; onClose: () => void }>) {
  const t = adminCopy().resellers;
  const [keep, setKeep] = useState(keepInput(row.shareBps));

  return (
    <ActionDialog
      title={fill(t.shareTitle, { name: row.name })}
      description={t.shareDescription}
      submitLabel={t.changeShare}
      invalidMessage={shareFromKeep(keep) === null ? t.errors.keep : null}
      onClose={onClose}
      onSubmit={(reason) => setResellerShare({ id: row.id, keep, reason })}
      successMessage={(data) => fill(t.shareChanged, { name: data.name, keep: formatKeep(shareFromKeep(keep) ?? row.shareBps) })}
    >
      <KeepField id="reseller-new-keep" value={keep} onChange={setKeep} />
    </ActionDialog>
  );
}

function ApproveDialog({ row, onClose }: Readonly<{ row: ResellerRow; onClose: () => void }>) {
  const t = adminCopy().resellers;
  return (
    <ActionDialog
      title={fill(t.approveTitle, { name: row.name })}
      description={t.approveDescription}
      submitLabel={t.approve}
      onClose={onClose}
      onSubmit={(reason) => approveCollecting({ id: row.id, reason })}
      successMessage={(data) => fill(t.approved, { name: data.name })}
    />
  );
}

function SuspendDialog({ row, onClose }: Readonly<{ row: ResellerRow; onClose: () => void }>) {
  const t = adminCopy().resellers;
  const suspend = row.status !== 'suspended';
  return (
    <ActionDialog
      title={fill(suspend ? t.suspendTitle : t.unsuspendTitle, { name: row.name })}
      description={suspend ? t.suspendDescription : undefined}
      submitLabel={suspend ? t.suspend : t.unsuspend}
      destructive={suspend}
      onClose={onClose}
      onSubmit={(reason) => suspendReseller({ id: row.id, suspend, reason })}
      successMessage={(data) => fill(suspend ? t.suspended : t.unsuspended, { name: data.name })}
    />
  );
}
