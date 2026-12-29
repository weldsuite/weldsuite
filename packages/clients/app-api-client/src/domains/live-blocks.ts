/**
 * Live block sources: the rows a CRM list or a sheet's connected table holds
 * for the person asking (`schemas/live-blocks.ts`). Each route belongs to the
 * module that owns the data and applies its permissions. Reports and custom
 * objects are read through their own domains.
 */

import type { ClientApi, DataResponse } from '../types';
import { buildQueryString } from '../types';
import { LIVE_BLOCK_ROWS, type LiveTable } from '../schemas/live-blocks';

export function createLiveBlocksApi(api: ClientApi) {
  return {
    /** `companies:read`, and `people:read` for a list of people; only the records the caller may see. */
    crmList(listId: string, limit = LIVE_BLOCK_ROWS): Promise<DataResponse<LiveTable>> {
      return api.get(`/lists/${encodeURIComponent(listId)}/records${buildQueryString({ limit })}`);
    },
    /** `sheets:read`, the spreadsheet shared with the caller, and the read permission of what the table lists. */
    sheetTable(sheetId: string, sourceId: string, limit = LIVE_BLOCK_ROWS): Promise<DataResponse<LiveTable>> {
      return api.get(
        `/sheets/${encodeURIComponent(sheetId)}/data-sources/${encodeURIComponent(sourceId)}/records${buildQueryString({ limit })}`,
      );
    },
  };
}
