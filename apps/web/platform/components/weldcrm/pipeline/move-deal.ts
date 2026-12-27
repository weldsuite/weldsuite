interface MovableDeal {
  id: string;
  stage: string;
  value: number;
}

interface StageWithDeals<TDeal extends MovableDeal> {
  id: string;
  deals: TDeal[];
  count: number;
  value: number;
}

/**
 * Moves a deal between two stages, keeping each stage's count and value in
 * step. Leaves `stages` as it was, so a move that could not be saved can be
 * undone by moving the deal back. `toIndex` is its place in the new stage: the
 * end when left out.
 */
export function moveDealBetweenStages<TDeal extends MovableDeal, TStage extends StageWithDeals<TDeal>>(
  stages: TStage[],
  dealId: string,
  fromStageId: string,
  toStageId: string,
  toIndex?: number,
): TStage[] {
  const from = stages.find((stage) => stage.id === fromStageId);
  const to = stages.find((stage) => stage.id === toStageId);
  const deal = from?.deals.find((d) => d.id === dealId);
  if (!to || !deal || from === to) return stages;

  return stages.map((stage) => {
    if (stage.id === fromStageId) {
      return {
        ...stage,
        deals: stage.deals.filter((d) => d.id !== dealId),
        count: stage.count - 1,
        value: stage.value - deal.value,
      };
    }
    if (stage.id === toStageId) {
      const deals = [...stage.deals];
      deals.splice(toIndex ?? deals.length, 0, { ...deal, stage: toStageId });
      return { ...stage, deals, count: stage.count + 1, value: stage.value + deal.value };
    }
    return stage;
  });
}
