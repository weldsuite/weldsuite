import { useState } from 'react';
import { TEMPLATE_CATEGORIES, type BoardTemplateCategory } from '@weldsuite/app-api-client/schemas/boards';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Label } from '@weldsuite/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { useI18n } from '@/lib/i18n/provider';
import type { BoardMeta } from './store/board-store';

/** Making a board a workspace template, which everyone can then start from: asked first, with its category. */
export function SaveTemplateDialog({ board, onClose, onSave }: Readonly<{ board: BoardMeta | null; onClose: () => void; onSave: (board: BoardMeta, category: BoardTemplateCategory) => void }>) {
  const { t } = useI18n();
  const tt = t.weldboard.templates;
  const [category, setCategory] = useState<BoardTemplateCategory>('other');
  return (
    <Dialog open={!!board} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{tt.saveTitle}</DialogTitle>
          <DialogDescription>{tt.saveDescription}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <Label htmlFor="wb-template-category">{tt.category}</Label>
          <Select value={category} onValueChange={(v) => setCategory(v as BoardTemplateCategory)}>
            <SelectTrigger id="wb-template-category" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TEMPLATE_CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>
                  {tt.categories[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button onClick={() => board && onSave(board, category)}>{tt.save}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
