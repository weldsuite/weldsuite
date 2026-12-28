import { asText } from '@weldsuite/text';
import { memberDisplayName, useTeamDirectory } from '@/hooks/queries/use-team-directory-queries';

/** The name of the person a Person field holds. */
export function MemberFieldValue({ userId }: Readonly<{ userId: unknown }>) {
  const { data, isPending } = useTeamDirectory();
  const id = asText(userId);
  // Someone who left the workspace is not listed: their id is all there is.
  return <span className="text-sm">{memberDisplayName(data?.data, id) ?? (isPending ? '…' : id)}</span>;
}
