'use client';

import { CopyButton } from '@weldsuite/ui/components/copy-button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { externalApiOrigin } from '@/app/weldapps/manage/git-workflow';
import { getTranslations } from '@/lib/i18n';

/** The server `weld login` goes to when it is told nothing, by either address. */
const CLI_DEFAULTS = { api: 'https://api.weldsuite.eu', platform: 'https://app.weldsuite.eu' };

export const CONNECT_COMMAND = 'weld agent connect';

/** `weld login`, naming this server when it is not the one the CLI knows. */
export function loginCommand(apiOrigin: string, platformOrigin: string): string {
  return apiOrigin === CLI_DEFAULTS.api || platformOrigin === CLI_DEFAULTS.platform
    ? 'weld login'
    : `weld login --api-url ${apiOrigin} --login-url ${platformOrigin}`;
}

/** One command to run in a terminal, with a button that copies it. */
export function CommandLine({ command }: Readonly<{ command: string }>) {
  const t = getTranslations('common').agents.connected;
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border bg-muted/50 py-1.5 pl-3 pr-1.5">
      <code className="min-w-0 flex-1 wrap-anywhere font-mono text-[13px]">{command}</code>
      <CopyButton
        value={command}
        label={t.copy.replace('{command}', command)}
        copiedLabel={t.copied}
        failedLabel={t.copyFailed}
      />
    </div>
  );
}

/**
 * How to connect Claude Code on one's own computer. The agent itself is made
 * by the last command, so there is nothing to submit here.
 */
export function ConnectClaudeCodeDialog({
  open,
  onOpenChange,
}: Readonly<{ open: boolean; onOpenChange: (open: boolean) => void }>) {
  const t = getTranslations('common').agents.connected;
  const steps = [
    { title: t.install, command: 'npm install -g @weldsuite/cli' },
    { title: t.login, command: loginCommand(externalApiOrigin(), window.location.origin) },
    { title: t.connect, command: CONNECT_COMMAND },
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.intro}</DialogDescription>
        </DialogHeader>
        <ol className="min-w-0 space-y-4">
          {steps.map((step, index) => (
            <li key={step.command} className="space-y-1.5">
              <p className="text-sm font-medium">
                {index + 1}. {step.title}
              </p>
              <CommandLine command={step.command} />
            </li>
          ))}
        </ol>
        <p className="text-xs leading-relaxed text-muted-foreground">{t.keep}</p>
      </DialogContent>
    </Dialog>
  );
}
