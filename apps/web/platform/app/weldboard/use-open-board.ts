import { useCallback } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { filePath } from '@/components/office-home/paths';
import { useRouter } from '@/lib/router';
import type { BoardMeta } from './store/board-store';

/** Opens a board: a project's in its project, otherwise in WeldBoard (or the preview). */
export function useOpenBoard() {
  const navigate = useNavigate();
  const { push } = useRouter();
  return useCallback(
    ({ id, projectId }: Pick<BoardMeta, 'id' | 'projectId'>) => {
      if (projectId) void navigate({ to: '/weldflow/project/$projectId/whiteboard/$whiteboardId', params: { projectId, whiteboardId: id } });
      else push(filePath('weldboard', id));
    },
    [navigate, push],
  );
}
