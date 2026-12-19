import { useEffect, useState, type KeyboardEvent } from 'react';
import { Loader2, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { Input } from '@weldsuite/ui/components/input';
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import type { FlowWorkspaceSettings, ScoringCriterionInput } from '@weldsuite/app-api-client/domains/flow-portfolio';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { useSaveIntakeSettings } from '@/hooks/queries/use-flow-portfolio-queries';
import { weightTotal } from '../_lib/intake';

/**
 * A field in a menu keeps its keys: the menu would otherwise jump to an item by
 * its first letter, move with the arrows, or close the submenu on the left
 * arrow. Escape still closes the menu.
 */
function keepKeys(event: KeyboardEvent) {
  if (event.key !== 'Escape') event.stopPropagation();
}

/** The scoring model being edited: kept by the list, so closing the menu does not lose it. */
export interface ModelDraft {
  model: ScoringCriterionInput[];
  board: string[];
  limit: string;
  setWeight: (key: string, text: string) => void;
  toggleMember: (id: string) => void;
  setLimit: (text: string) => void;
}

export function useModelDraft(settings: FlowWorkspaceSettings | undefined): ModelDraft {
  const [model, setModel] = useState<ScoringCriterionInput[]>(settings?.scoringModel ?? []);
  const [board, setBoard] = useState<string[]>(settings?.portfolioBoardIds ?? []);
  const [limit, setLimit] = useState(settings?.expenseApprovalLimit ?? '');
  useEffect(() => {
    setModel(settings?.scoringModel ?? []);
    setBoard(settings?.portfolioBoardIds ?? []);
    setLimit(settings?.expenseApprovalLimit ?? '');
  }, [settings]);

  return {
    model,
    board,
    limit,
    setWeight: (key, text) => {
      const weight = Math.max(0, Math.min(100, Math.round(Number(text) || 0)));
      setModel((current) => current.map((c) => (c.key === key ? { ...c, weight } : c)));
    },
    toggleMember: (id) => setBoard((current) => (current.includes(id) ? current.filter((b) => b !== id) : [...current, id])),
    setLimit,
  };
}

interface ModelSubmenuProps {
  settings: FlowWorkspaceSettings | undefined;
  /** The settings could not be loaded: the submenu says so and offers to try again. */
  isError: boolean;
  onRetry: () => void;
  draft: ModelDraft;
  /** `portfolio:manage`: the weights, the board and the limit are editable. */
  canEdit: boolean;
  nameOf: (id: string) => string;
  people: Array<{ value: string; label: string }>;
}

/** The workspace scoring model as a submenu of the Filter button: weights adding up to 100, the portfolio board and the expense limit. */
export function ModelSubmenu({ settings, isError, onRetry, draft, canEdit, nameOf, people }: Readonly<ModelSubmenuProps>) {
  const { t, format } = useI18n();
  const copy = t.flowPortfolio.intake.model;
  const save = useSaveIntakeSettings();
  const total = weightTotal(draft.model);
  const valid = total === 100;
  const members = [...new Set([...draft.board, ...people.map((p) => p.value)])];
  const submit = () =>
    save.mutate(
      { scoringModel: draft.model, portfolioBoardIds: draft.board, expenseApprovalLimit: draft.limit.trim() === '' ? null : Number(draft.limit) },
      { onSuccess: () => toast.success(copy.saved), onError: () => toast.error(t.flowPortfolio.common.saveFailed) },
    );

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <SlidersHorizontal aria-hidden />
        {copy.title}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-72">
        {settings ? (
          <>
            <DropdownMenuLabel className="flex items-center gap-2">
              <span className="flex-1">{copy.title}</span>
              <span
                className={cn(
                  'rounded-full px-2 py-px text-xs font-medium',
                  valid ? 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300' : 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
                )}
              >
                {format(copy.total, { total })}
              </span>
            </DropdownMenuLabel>
            {draft.model.map((criterion) => (
              <label key={criterion.key} className="flex items-center gap-2 px-2 py-1 text-sm">
                <span className="min-w-0 flex-1 truncate">
                  {criterion.label}
                  {criterion.inverse ? <span className="text-xs text-muted-foreground"> ({copy.inverse})</span> : null}
                </span>
                <Input
                  inputMode="numeric"
                  aria-label={format(copy.weight, { label: criterion.label })}
                  className="h-7 w-12 px-1.5 text-right"
                  value={criterion.weight}
                  disabled={!canEdit}
                  onKeyDown={keepKeys}
                  onChange={(event) => draft.setWeight(criterion.key, event.target.value)}
                />
                <span className="text-xs text-muted-foreground">%</span>
              </label>
            ))}
            {valid ? null : (
              <p role="alert" className="px-2 pb-1 text-xs text-destructive">
                {format(copy.invalid, { total })}
              </p>
            )}

            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <span className="flex-1">{copy.board}</span>
                <span className="text-xs tabular-nums text-muted-foreground">{draft.board.length}</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-56">
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{copy.boardHint}</DropdownMenuLabel>
                {members.map((id) => (
                  <DropdownMenuCheckboxItem
                    key={id}
                    checked={draft.board.includes(id)}
                    disabled={!canEdit}
                    onSelect={(event) => event.preventDefault()}
                    onCheckedChange={() => draft.toggleMember(id)}
                  >
                    {nameOf(id)}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <label className="flex items-center gap-2 px-2 py-1 text-sm">
              <span className="min-w-0 flex-1 truncate">{copy.limit}</span>
              <Input
                inputMode="decimal"
                aria-label={copy.limit}
                className="h-7 w-24 px-1.5 text-right"
                value={draft.limit}
                disabled={!canEdit}
                onKeyDown={keepKeys}
                onChange={(event) => draft.setLimit(event.target.value)}
              />
            </label>

            <DropdownMenuSeparator />
            {canEdit ? (
              <DropdownMenuItem disabled={!valid || save.isPending} onSelect={submit} className="justify-center font-medium">
                {copy.save}
              </DropdownMenuItem>
            ) : (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">{copy.readOnly}</p>
            )}
          </>
        ) : isError ? (
          <>
            <p role="alert" className="px-2 py-1.5 text-sm text-muted-foreground">
              {t.flowPortfolio.common.loadFailed}
            </p>
            <DropdownMenuItem
              onSelect={(event) => {
                event.preventDefault();
                onRetry();
              }}
            >
              {t.flowPortfolio.common.retry}
            </DropdownMenuItem>
          </>
        ) : (
          <div className="flex justify-center py-4">
            <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
          </div>
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
