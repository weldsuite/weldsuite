/**
 * The Design tab: how the form looks and behaves (`DesignPanel`), with a live
 * preview.
 */

import { useState } from 'react';
import { Monitor, Smartphone } from 'lucide-react';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { ToggleGroup, ToggleGroupItem } from '@weldsuite/ui/components/toggle-group';
import { useI18n } from '@/lib/i18n/provider';
import { FormPreview, type PreviewDevice } from '../../components/form-preview';
import { useFormEditor } from '../editor-context';
import { TabActions } from '../tab-actions';
import { DesignPanel, useFormDesign } from './design-panel';

export default function DesignTab() {
  const { t } = useI18n();
  const { definition, canEdit } = useFormEditor();
  const design = useFormDesign();
  const [device, setDevice] = useState<PreviewDevice>('desktop');

  return (
    <div className="flex h-full min-h-0 flex-col lg:flex-row">
      <TabActions>
        <ToggleGroup type="single" size="sm" variant="outline" value={device} onValueChange={(v) => v && setDevice(v as PreviewDevice)} aria-label={t.weldforms.editor.previewDevice}>
          <ToggleGroupItem value="desktop" aria-label={t.weldforms.preview.desktop}>
            <Monitor className="size-4" />
          </ToggleGroupItem>
          <ToggleGroupItem value="phone" aria-label={t.weldforms.preview.phone}>
            <Smartphone className="size-4" />
          </ToggleGroupItem>
        </ToggleGroup>
      </TabActions>

      <div className="min-h-0 w-full shrink-0 overflow-y-auto border-b lg:w-96 lg:border-b-0 lg:border-r">
        {!canEdit && <InfoBanner variant="info" className="m-3">{t.weldforms.editor.readOnly}</InfoBanner>}
        <DesignPanel design={design} />
      </div>

      <div className="flex min-h-[28rem] min-w-0 flex-1 flex-col bg-muted/30">
        <div className="min-h-0 flex-1">
          <FormPreview flush definition={definition} theme={design.tokens} device={device} />
        </div>
      </div>
    </div>
  );
}
