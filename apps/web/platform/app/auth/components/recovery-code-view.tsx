/**
 * The recovery code of an account whose login is one of our own addresses,
 * shown once: after sign-up, and after it was used to set a new password.
 */

import { useId, useState } from 'react';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { CopyButton } from '@weldsuite/ui/components/copy-button';
import { Label } from '@weldsuite/ui/components/label';
import { Download } from 'lucide-react';
import { getTranslations } from '@/lib/i18n';

export interface RecoveryCodeViewProps {
  email: string;
  code: string;
  /** This code takes the place of the one just used. */
  replaced?: boolean;
  onContinue: () => void;
}

function downloadText(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  URL.revokeObjectURL(url);
}

/** "Save your recovery code": goes on once the person says they did. */
export function RecoveryCodeView({ email, code, replaced = false, onContinue }: Readonly<RecoveryCodeViewProps>) {
  const t = getTranslations('common').auth.recoveryCode;
  const [saved, setSaved] = useState(false);
  const savedId = useId();
  const [beforeEmail, afterEmail] = t.newAddress.split('{email}');

  return (
    <main className="min-h-screen bg-white flex items-center justify-center">
      <div className="w-full max-w-[448px] px-8 py-12">
        <h1 className="text-[26px] leading-tight font-semibold text-gray-900 mb-2">{t.title}</h1>
        <p className="text-gray-600">
          {replaced ? (
            t.replaced
          ) : (
            <>
              {beforeEmail}
              <span className="font-medium text-gray-900 break-all">{email}</span>
              {afterEmail}
            </>
          )}
        </p>
        <p className="text-gray-600 mt-2">{t.description}</p>

        <section aria-label={t.codeLabel} className="mt-6 rounded-xl border border-gray-200 bg-gray-50 p-4">
          <p className="font-mono text-[15px] font-semibold text-gray-900 text-center" data-testid="recovery-code">
            {code}
          </p>
          <div className="mt-4 flex justify-center gap-2">
            <CopyButton value={code} label={t.copy} showLabel copiedLabel={t.copied} failedLabel={t.copyFailed} />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => downloadText('weldsuite-recovery-code.txt', `${t.fileText.replace('{email}', email)}\n\n${code}\n`)}
            >
              <Download aria-hidden="true" />
              {t.download}
            </Button>
          </div>
        </section>

        <div className="mt-6 flex items-center gap-2">
          <Checkbox id={savedId} checked={saved} onCheckedChange={(checked) => setSaved(checked === true)} />
          <Label htmlFor={savedId} className="text-gray-900">
            {t.saved}
          </Label>
        </div>

        <Button
          type="button"
          onClick={onContinue}
          disabled={!saved}
          className="mt-6 w-full h-[42px] shadow-none rounded-[calc(var(--radius)+1px)] bg-black hover:bg-black/90 text-white text-[14px]"
          size="lg"
        >
          {t.continue}
        </Button>
      </div>
    </main>
  );
}
