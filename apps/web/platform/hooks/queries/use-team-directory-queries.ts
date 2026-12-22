import { useQuery } from '@tanstack/react-query';
import { useAppApiClient } from '@/lib/api/use-app-api';

export interface TeamDirectoryMember {
  userId: string;
  name: string | null;
  email?: string | null;
  picture?: string | null;
  status?: string | null;
}

/** The workspace's members as `/team-members` lists them, for member pickers (`MemberSelect`). */
export function useTeamDirectory() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: ['team-members', 'list'],
    queryFn: async () => {
      const client = await getClient();
      return client.get<{ data: TeamDirectoryMember[] }>('/team-members');
    },
  });
}

/** A member's display name, to store next to their id; undefined when they aren't listed. */
export function memberDisplayName(members: TeamDirectoryMember[] | undefined, userId: string): string | undefined {
  const member = members?.find((m) => m.userId === userId);
  return member?.name?.trim() || member?.email || undefined;
}
