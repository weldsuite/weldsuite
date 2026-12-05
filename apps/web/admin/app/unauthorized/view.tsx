import Link from '@/components/link';
import { ShieldAlert } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent } from '@weldsuite/ui/components/card';
import { useSignOut } from '@/lib/auth-client';
import { adminCopy } from '@/lib/i18n';
import type { UnauthorizedPageData } from './data';

export function UnauthorizedPage({ isAdmin }: Readonly<UnauthorizedPageData>) {
  const signOut = useSignOut();
  const t = adminCopy();
  return (
    <div className="flex h-full items-center justify-center p-6">
      <Card className="w-full max-w-md py-8">
        <CardContent className="space-y-4 px-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/10">
            <ShieldAlert className="h-6 w-6 text-amber-600 dark:text-amber-400" />
          </div>
          <div>
            <h1 className="text-lg font-semibold">{t.shell.unauthorized.title}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {isAdmin ? t.shell.unauthorized.superadminOnly : t.signIn.notOnRoster}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-2">
            {isAdmin ? (
              <Button asChild>
                <Link href="/">{t.shared.backToDashboard}</Link>
              </Button>
            ) : (
              <Button variant="outline" onClick={signOut}>
                {t.shared.signOut}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
