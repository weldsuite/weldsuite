import { useId, useState, type FormEvent } from 'react';
import { CalendarDays, CircleDot, Info, Pencil, StickyNote, Trash2, User } from 'lucide-react';
import { useWeldApp } from '@weldsuite/app-sdk/react';
import {
  Avatar,
  Button,
  DetailPanel,
  DetailPanelBody,
  DetailPanelHeader,
  EmptyState,
  Form,
  FormActions,
  FormField,
  Input,
  PanelButton,
  PropertyList,
  PropertyRow,
  Select,
  StatusPill,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Textarea,
} from '@weldsuite/app-sdk/ui';
import {
  formatDate,
  ITEM_STATUSES,
  statusStyles,
  type ItemFields,
  type ItemRecord,
  type ItemStatus,
} from './items';
import { panelLabels, useStrings } from './strings';

type TabKey = 'details' | 'notes';

export interface ItemPanelProps {
  item: ItemRecord;
  /** Saves the edited fields; resolves to false when saving failed. */
  onSave: (fields: ItemFields) => Promise<boolean>;
  onDelete: () => void;
  onClose: () => void;
}

/** An item beside the grid, as WeldCRM shows a person: header, tabs, fields. */
export function ItemPanel({ item, onSave, onDelete, onClose }: Readonly<ItemPanelProps>) {
  const t = useStrings();
  const { locale } = useWeldApp();
  const [tab, setTab] = useState<TabKey>('details');
  const [editing, setEditing] = useState(false);
  const { name, status, owner, notes } = item.data;

  const actions = editing ? null : (
    <>
      <PanelButton label={t.panel.edit} onClick={() => setEditing(true)}>
        <Pencil className="wui-panel__icon" aria-hidden />
      </PanelButton>
      <PanelButton label={t.panel.delete} onClick={onDelete}>
        <Trash2 className="wui-panel__icon" aria-hidden />
      </PanelButton>
    </>
  );

  return (
    <DetailPanel aria-label={name} onClose={onClose}>
      <DetailPanelHeader
        title={name}
        avatar={<Avatar name={name} />}
        actions={actions}
        onClose={onClose}
        labels={panelLabels(t)}
      />
      {editing ? (
        <DetailPanelBody>
          <ItemForm
            initial={{ name, status, notes }}
            onCancel={() => setEditing(false)}
            onSubmit={async (fields) => {
              if (await onSave(fields)) setEditing(false);
            }}
          />
        </DetailPanelBody>
      ) : (
        <Tabs value={tab} onValueChange={(value) => setTab(value as TabKey)}>
          <TabList aria-label={name}>
            <Tab value="details" icon={Info}>
              {t.panel.details}
            </Tab>
            <Tab value="notes" icon={StickyNote}>
              {t.panel.notes}
            </Tab>
          </TabList>
          <TabPanel value="details">
            <DetailPanelBody>
              <PropertyList>
                <PropertyRow label={t.fields.status} icon={CircleDot}>
                  <StatusPill value={status} style={statusStyles(t)[status]} />
                </PropertyRow>
                <PropertyRow label={t.fields.owner} icon={User} placeholder={t.none}>
                  {owner}
                </PropertyRow>
                <PropertyRow label={t.fields.created} icon={CalendarDays} placeholder={t.none}>
                  {formatDate(item.createdAt, locale)}
                </PropertyRow>
              </PropertyList>
            </DetailPanelBody>
          </TabPanel>
          <TabPanel value="notes">
            <DetailPanelBody>
              {notes ? (
                <p className="app-notes">{notes}</p>
              ) : (
                <EmptyState title={t.panel.noNotes} icon={<StickyNote aria-hidden />} />
              )}
            </DetailPanelBody>
          </TabPanel>
        </Tabs>
      )}
    </DetailPanel>
  );
}

/** The panel for a new item: the item form under a "New item" header. */
export function NewItemPanel({
  onCreate,
  onClose,
}: Readonly<{ onCreate: (fields: ItemFields) => Promise<unknown>; onClose: () => void }>) {
  const t = useStrings();
  return (
    <DetailPanel aria-label={t.items.new} onClose={onClose}>
      <DetailPanelHeader title={t.items.new} onClose={onClose} labels={panelLabels(t)} />
      <DetailPanelBody>
        <ItemForm initial={{ name: '', status: 'open', notes: '' }} onSubmit={onCreate} onCancel={onClose} />
      </DetailPanelBody>
    </DetailPanel>
  );
}

function ItemForm({
  initial,
  onSubmit,
  onCancel,
}: Readonly<{
  initial: ItemFields;
  onSubmit: (fields: ItemFields) => Promise<unknown>;
  onCancel: () => void;
}>) {
  const t = useStrings();
  const id = useId();
  const [fields, setFields] = useState(initial);
  const [saving, setSaving] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await onSubmit({ ...fields, name: fields.name.trim() });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Form onSubmit={(event) => void submit(event)}>
      <FormField label={t.fields.name} htmlFor={`${id}-name`}>
        <Input
          id={`${id}-name`}
          value={fields.name}
          onChange={(event) => setFields({ ...fields, name: event.target.value })}
          required
        />
      </FormField>
      <FormField label={t.fields.status} htmlFor={`${id}-status`}>
        <Select
          id={`${id}-status`}
          value={fields.status}
          onChange={(event) => setFields({ ...fields, status: event.target.value as ItemStatus })}
        >
          {ITEM_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t.status[status]}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField label={t.fields.notes} htmlFor={`${id}-notes`}>
        <Textarea
          id={`${id}-notes`}
          rows={4}
          value={fields.notes}
          onChange={(event) => setFields({ ...fields, notes: event.target.value })}
        />
      </FormField>
      <FormActions>
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          {t.form.cancel}
        </Button>
        <Button type="submit" size="sm" disabled={saving}>
          {t.form.save}
        </Button>
      </FormActions>
    </Form>
  );
}
