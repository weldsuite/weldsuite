import { createFileRoute } from '@tanstack/react-router'
import { MeetingPage } from '@/components/meeting-page'

/**
 * A meeting's page, the link of its invitation: `/<workspace>/<joinCode>`.
 * Everything on it happens in the browser (the camera, the room), so the
 * server renders the loading screen and the page asks for the meeting once it
 * runs.
 */
export const Route = createFileRoute('/$workspaceId/$joinCode')({
  component: MeetingRoute,
})

function MeetingRoute() {
  const { workspaceId, joinCode } = Route.useParams()
  return <MeetingPage key={`${workspaceId}/${joinCode}`} workspaceId={workspaceId} joinCode={joinCode} />
}
