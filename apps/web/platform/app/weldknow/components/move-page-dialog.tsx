import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Label } from '@weldsuite/ui/components/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { getTranslations } from '@/lib/i18n';
import {
  useKnowledgePageTree,
  useKnowledgeSpaces,
  useMoveKnowledgePage,
} from '@/hooks/queries/use-knowledge-queries';
import { buildKnowledgeTree, type KnowledgeTreeNode } from './knowledge-space-tree';

interface MovePageDialogProps {
  pageId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** IDs of `rootId` and all of its descendants — these can't be a valid move target. */
function subtreeIds(nodes: { id: string; parentId: string | null }[], rootId: string): Set<string> {
  const ids = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const n of nodes) {
      if (n.parentId && ids.has(n.parentId) && !ids.has(n.id)) {
        ids.add(n.id);
        changed = true;
      }
    }
  }
  return ids;
}

/** The pages of a tree from top to bottom, each with how deep it lies. */
function withDepth(nodes: KnowledgeTreeNode[], depth = 0): { node: KnowledgeTreeNode; depth: number }[] {
  return nodes.flatMap((node) => [{ node, depth }, ...withDepth(node.children, depth + 1)]);
}

export function MovePageDialog({ pageId, open, onOpenChange }: Readonly<MovePageDialogProps>) {
  const t = getTranslations('weldknow');
  const { data: spacesData } = useKnowledgeSpaces();
  const { data: treeData } = useKnowledgePageTree();
  const movePage = useMoveKnowledgePage();

  // Only spaces the caller can write pages in are valid destinations.
  const spaces = useMemo(() => (spacesData?.data ?? []).filter((s) => s.canWrite), [spacesData]);
  const allNodes = useMemo(() => treeData?.data ?? [], [treeData]);
  const currentNode = allNodes.find((n) => n.id === pageId);

  const [spaceId, setSpaceId] = useState(currentNode?.spaceId ?? '');
  const [parentId, setParentId] = useState<string>(currentNode?.parentId ?? '__root__');

  useEffect(() => {
    if (open && currentNode) {
      setSpaceId(currentNode.spaceId);
      setParentId(currentNode.parentId ?? '__root__');
    }
  }, [open, currentNode]);

  const excluded = useMemo(() => subtreeIds(allNodes, pageId), [allNodes, pageId]);

  // In the order and with the indents of the tree in the menu, so pages with the
  // same name can be told apart.
  const parentOptions = useMemo(
    () => withDepth(buildKnowledgeTree(allNodes.filter((n) => n.spaceId === spaceId && !excluded.has(n.id)))),
    [allNodes, spaceId, excluded],
  );

  const handleSubmit = async () => {
    try {
      await movePage.mutateAsync({
        id: pageId,
        data: {
          parentId: parentId === '__root__' ? null : parentId,
          spaceId,
        },
      });
      toast.success(t.page.moveSuccess);
      onOpenChange(false);
    } catch {
      toast.error(t.page.moveError);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.move.title}</DialogTitle>
          <DialogDescription>{t.move.description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>{t.move.spaceLabel}</Label>
            <Select
              value={spaceId}
              onValueChange={(v) => {
                setSpaceId(v);
                setParentId('__root__');
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {spaces.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.kind === 'personal' ? t.space.privateSpaceName : s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>{t.move.parentLabel}</Label>
            <Select value={parentId} onValueChange={setParentId}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__root__">{t.move.noParent}</SelectItem>
                {parentOptions.map(({ node, depth }) => (
                  <SelectItem key={node.id} value={node.id} style={{ paddingLeft: `${0.5 + depth}rem` }}>
                    {node.title || t.sidebar.untitled}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={movePage.isPending}>
            {t.common.cancel}
          </Button>
          <Button type="button" onClick={handleSubmit} disabled={movePage.isPending || !spaceId}>
            {t.move.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
