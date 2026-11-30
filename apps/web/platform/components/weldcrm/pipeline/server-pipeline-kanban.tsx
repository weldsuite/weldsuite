
import { useMemo } from 'react';
import { PipelineKanban } from './pipeline-kanban';
import { useOpportunitiesByPipeline, useOpportunities, useUpdateOpportunityStage, useCreateOpportunity } from '@/hooks/queries/use-opportunities-queries';
import { usePipeline, usePipelineStages } from '@/hooks/queries/use-pipelines-queries';
import { useCompanies } from '@/components/objects/company/use-company-data';
import { usePeople } from '@/components/objects/person/use-person-data';
import { DEFAULT_PIPELINE_SETTINGS, type PipelineViewSettings } from '@/app/weldcrm/pipeline/pipeline-settings-types';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { useTranslations } from '@weldsuite/i18n/client';
import { toast } from 'sonner';
import { resolveDealCurrency } from '@/lib/crm/deal-format';

interface ServerPipelineKanbanProps {
  pipelineId?: string;
}

export function ServerPipelineKanban({ pipelineId }: ServerPipelineKanbanProps = {}) {
  const t = useTranslations();
  // Fetch opportunities - both hooks are always called to satisfy React rules of hooks
  // Only the relevant one is enabled based on whether pipelineId exists
  const pipelineOpportunities = useOpportunitiesByPipeline(pipelineId || '', !!pipelineId);
  const allOpportunities = useOpportunities(!pipelineId ? {} : undefined);
  const opportunitiesResult = pipelineId ? pipelineOpportunities.data : allOpportunities.data;
  const opportunitiesLoading = pipelineId ? pipelineOpportunities.isPending : allOpportunities.isPending;

  // Fetch pipeline stages
  const { data: stagesResult, isPending: stagesLoading } = usePipelineStages(pipelineId);

  // Fetch the pipeline's own persisted settings (confetti/calculations/hidden
  // stages/etc. — TASK-921) instead of always starting from the hardcoded
  // defaults, which is why those toggles reset on every reload.
  const { data: pipelineResult } = usePipeline(pipelineId || '', !!pipelineId);
  const initialSettings: PipelineViewSettings = useMemo(() => {
    const persisted = (pipelineResult?.data?.settings ?? {}) as Partial<PipelineViewSettings>;
    return { ...DEFAULT_PIPELINE_SETTINGS, ...persisted };
  }, [pipelineResult]);

  // Fetch companies and people for lookup
  const { data: companiesResult, isPending: companiesLoading } = useCompanies();
  const { data: peopleResult, isPending: peopleLoading } = usePeople();

  // Mutations
  const updateStageMutation = useUpdateOpportunityStage();
  const createOpportunityMutation = useCreateOpportunity();

  // `isPending` so an empty board never flashes while the query cache restores (TASK-1085).
  const isLoading = opportunitiesLoading || stagesLoading || companiesLoading || peopleLoading;

  if (isLoading) {
    return <PageLoader fullScreen={false} label={t('crm.pipeline.loading')} />;
  }

  const opportunities = opportunitiesResult?.data || [];

  const pipelineStages = stagesResult?.data || [];
  const customers = companiesResult?.data || [];
  const contacts = peopleResult?.data || [];

  // Create lookup maps for customer and contact names
  const customerMap = new Map(customers.map((c) => [c.id, c] as const));
  const contactMap = new Map(contacts.map((c) => [c.id, c] as const));

  // Map opportunities to the format expected by the kanban
  const deals = (Array.isArray(opportunities) ? opportunities : []).map((opp) => {
    // Look up customer data if customerId exists
    const customer = opp.customerId ? customerMap.get(opp.customerId) : null;
    const customerName = opp.customerName || customer?.name;
    // The list endpoint left-joins the company: a deal whose company was
    // deleted still shows up, labelled instead of linking to a dead record.
    const companyDeleted = opp.companyDeleted === true;

    // Look up contact data if primaryContactId exists
    const contactData = opp.primaryContactId ? contactMap.get(opp.primaryContactId) : null;

    return {
      id: opp.id,
      title: opp.name,
      value: (opp.amount ? Number(opp.amount) : undefined) || opp.value || 0,
      stage: opp.stageId || opp.stage,
      currency: resolveDealCurrency(opp.currency, initialSettings.defaultCurrency),
      company: companyDeleted
        ? { id: '', name: t('sweep.weldcrm.serverPipelineKanban.deletedCompany') }
        : (opp.customerId || customerName) ? {
        id: opp.customerId,
        name: customerName || t('sweep.weldcrm.serverPipelineKanban.unknownCompany')
      } : undefined,
      contact: opp.primaryContactId ? {
        id: opp.primaryContactId,
        name: contactData?.fullName || contactData?.displayName || '',
        email: contactData?.email || ''
      } : undefined,
      probability: opp.probability ?? undefined,
      expectedCloseDate: opp.closeDate ?? undefined,
      lastActivity: undefined,
      tags: opp.tags || [],
      status: opp.status,
      notes: opp.description,
    };
  });

  async function handleDealMove(dealId: string, fromStage: string, toStage: string) {
    try {
      // The board places a deal by `stageId`; write it alongside the legacy
      // `stage` text so a drag survives a reload.
      await updateStageMutation.mutateAsync({ id: dealId, stage: toStage, stageId: toStage });
    } catch (error) {
      console.error('Failed to update deal stage:', error);
      toast.error(t('sweep.weldcrm.serverPipelineKanban.failedToMoveDeal'));
    }
  }

  async function handleDealCreate(data: Record<string, unknown>) {
    try {
      await createOpportunityMutation.mutateAsync({
        ...data,
        pipeline: pipelineId,
      });
    } catch (error) {
      console.error('Failed to create deal:', error);
      toast.error(t('sweep.weldcrm.serverPipelineKanban.failedToCreateDeal'));
    }
  }

  return (
    <PipelineKanban
      initialDeals={deals}
      initialStages={pipelineStages}
      customers={customers}
      contacts={contacts}
      onDealMove={handleDealMove}
      onDealCreate={handleDealCreate}
      pipelineId={pipelineId}
      initialSettings={initialSettings}
    />
  );
}
