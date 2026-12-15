'use client';

import { useLayoutEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { MailSignatureRow } from '@weldsuite/app-api-client/domains/mail-signatures';
import type { MemberPublic } from '@weldsuite/core-api-client/schemas/members';
import { teamKeys } from '@/hooks/queries/use-team-queries';
import { SignatureEditorDialog } from '@/app/settings/apps/weldmail/signatures/signature-editor-dialog';
import logoUrl from './northwind-logo.svg?url';

const now = '2026-12-01T09:00:00.000Z';

const member = (userId: string, name: string): MemberPublic => ({
  id: `mem_${userId}`,
  userId,
  name,
  picture: null,
  role: 'MEMBER',
  status: 'ACTIVE',
  memberType: 'INTERNAL',
});

const MEMBERS = [member('user_sam', 'Sam Jansen'), member('user_alex', 'Alex de Vries'), member('user_robin', 'Robin Bakker')];

const ACCOUNTS = [
  { id: 'macc_sales', email: 'sales@northwind.example' },
  { id: 'macc_support', email: 'support@northwind.example' },
];

const SIGNATURE: MailSignatureRow = {
  id: 'msig_sales',
  name: 'Sales team',
  content: [
    `<p><img src="${logoUrl}" alt="Northwind" width="180" height="40"></p>`,
    '<p><b>Northwind Sales</b><br>Keizersgracht 100, Amsterdam<br>',
    '<a href="https://northwind.example">northwind.example</a> · +31 20 123 4567</p>',
  ].join(''),
  isDefault: true,
  accountIds: ['macc_sales'],
  userIds: ['user_sam', 'user_alex'],
  type: 'department',
  includeInReplies: true,
  includeInForwards: false,
  position: 'above',
  tags: ['sales', 'Dutch'],
  metadata: null,
  createdAt: now,
  updatedAt: now,
  deletedAt: null,
};

/**
 * The WeldMail signature dialog with a shared signature open, for the
 * signatures help guide. The member list comes from the query cache, so the
 * scene makes no API calls.
 */
export function WeldMailSignatureScene({ ready }: Readonly<{ ready: boolean }>) {
  const queryClient = useQueryClient();
  const [seeded, setSeeded] = useState(false);

  useLayoutEffect(() => {
    const key = [...teamKeys.members(), 'all', { status: 'ACTIVE' }] as const;
    queryClient.setQueryDefaults(key, { staleTime: Infinity, gcTime: Infinity });
    queryClient.setQueryData(key, MEMBERS);
    setSeeded(true);
  }, [queryClient]);

  return (
    <div data-screenshot-ready={ready && seeded ? 'true' : 'false'} className="h-[900px] w-[1440px] max-w-full">
      {seeded && (
        <SignatureEditorDialog open onOpenChange={() => {}} signature={SIGNATURE} accounts={ACCOUNTS} canManageShared />
      )}
    </div>
  );
}
