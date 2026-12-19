import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldobjects/record-page';
import { ObjectRecordSkeleton } from '@/app/weldobjects/skeletons';

/** WeldObjects record detail — generic over every custom object. */
export const Route = createFileRoute('/objects/$slug/$recordId')({
  component: PageComponent,
  pendingComponent: ObjectRecordSkeleton,
});
