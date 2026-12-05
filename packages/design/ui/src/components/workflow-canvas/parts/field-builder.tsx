"use client"

import * as React from 'react';
import { useState } from 'react';
import { Button } from '../../button';
import { Input } from '../../input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../select';
import { Plus, X, GripVertical } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { useUiLabels, type UiLabels } from '../../../providers/ui-labels-provider';
import { WORKFLOW_CANVAS_LABELS } from '../../../providers/ui-labels-defaults';
import { VariableInput } from './variable-input';
import { asText } from '@weldsuite/text';

export interface FieldDefinition {
  name: string;
  label: string;
  type: 'string' | 'number' | 'boolean' | 'date' | 'json' | 'array';
  required?: boolean;
  description?: string;
}

type FieldBuilderText = UiLabels['workflowCanvas']['fieldBuilder'];
type FieldLabelKey = keyof FieldBuilderText['fields'];
/** A suggested field, its label by key in `FieldBuilderText.fields`. */
type FieldSpec = Omit<FieldDefinition, 'label'> & { labelKey: FieldLabelKey };

const COMMON_ENTITY_FIELDS: Record<string, FieldSpec[]> = {
  lead: [
    { name: 'name', labelKey: 'name', type: 'string', required: true },
    { name: 'email', labelKey: 'email', type: 'string' },
    { name: 'phone', labelKey: 'phone', type: 'string' },
    { name: 'company', labelKey: 'company', type: 'string' },
    { name: 'source', labelKey: 'leadSource', type: 'string' },
    { name: 'status', labelKey: 'status', type: 'string' },
    { name: 'notes', labelKey: 'notes', type: 'string' },
  ],
  customer: [
    { name: 'name', labelKey: 'name', type: 'string', required: true },
    { name: 'email', labelKey: 'email', type: 'string' },
    { name: 'phone', labelKey: 'phone', type: 'string' },
    { name: 'company', labelKey: 'company', type: 'string' },
    { name: 'address', labelKey: 'address', type: 'string' },
    { name: 'city', labelKey: 'city', type: 'string' },
    { name: 'country', labelKey: 'country', type: 'string' },
    { name: 'notes', labelKey: 'notes', type: 'string' },
  ],
  contact: [
    { name: 'firstName', labelKey: 'firstName', type: 'string', required: true },
    { name: 'lastName', labelKey: 'lastName', type: 'string' },
    { name: 'email', labelKey: 'email', type: 'string' },
    { name: 'phone', labelKey: 'phone', type: 'string' },
    { name: 'title', labelKey: 'jobTitle', type: 'string' },
    { name: 'department', labelKey: 'department', type: 'string' },
  ],
  opportunity: [
    { name: 'name', labelKey: 'name', type: 'string', required: true },
    { name: 'value', labelKey: 'value', type: 'number' },
    { name: 'probability', labelKey: 'probability', type: 'number' },
    { name: 'expectedCloseDate', labelKey: 'expectedCloseDate', type: 'date' },
    { name: 'stageId', labelKey: 'stage', type: 'string' },
    { name: 'notes', labelKey: 'notes', type: 'string' },
  ],
  ticket: [
    { name: 'subject', labelKey: 'subject', type: 'string', required: true },
    { name: 'description', labelKey: 'description', type: 'string' },
    { name: 'priority', labelKey: 'priority', type: 'string' },
    { name: 'status', labelKey: 'status', type: 'string' },
    { name: 'departmentId', labelKey: 'department', type: 'string' },
    { name: 'assigneeId', labelKey: 'assignee', type: 'string' },
  ],
  order: [
    { name: 'customerId', labelKey: 'customer', type: 'string', required: true },
    { name: 'status', labelKey: 'status', type: 'string' },
    { name: 'total', labelKey: 'total', type: 'number' },
    { name: 'currency', labelKey: 'currency', type: 'string' },
    { name: 'notes', labelKey: 'notes', type: 'string' },
  ],
  product: [
    { name: 'name', labelKey: 'name', type: 'string', required: true },
    { name: 'sku', labelKey: 'sku', type: 'string' },
    { name: 'price', labelKey: 'price', type: 'number' },
    { name: 'description', labelKey: 'description', type: 'string' },
    { name: 'stock', labelKey: 'stock', type: 'number' },
    { name: 'categoryId', labelKey: 'category', type: 'string' },
  ],
  project: [
    { name: 'name', labelKey: 'name', type: 'string', required: true },
    { name: 'description', labelKey: 'description', type: 'string' },
    { name: 'status', labelKey: 'status', type: 'string' },
    { name: 'startDate', labelKey: 'startDate', type: 'date' },
    { name: 'endDate', labelKey: 'endDate', type: 'date' },
    { name: 'budget', labelKey: 'budget', type: 'number' },
  ],
  task: [
    { name: 'title', labelKey: 'title', type: 'string', required: true },
    { name: 'description', labelKey: 'description', type: 'string' },
    { name: 'status', labelKey: 'status', type: 'string' },
    { name: 'priority', labelKey: 'priority', type: 'string' },
    { name: 'dueDate', labelKey: 'dueDate', type: 'date' },
    { name: 'assigneeId', labelKey: 'assignee', type: 'string' },
    { name: 'projectId', labelKey: 'project', type: 'string' },
  ],
};

/**
 * The fields a record type suggests. Labels from `fieldLabels`
 * (`UiLabels.workflowCanvas.fieldBuilder.fields`), English when left out.
 */
export function getEntityFields(
  entityType: string,
  fieldLabels?: Partial<Record<FieldLabelKey, string>>,
): FieldDefinition[] {
  const specs = Object.hasOwn(COMMON_ENTITY_FIELDS, entityType) ? (COMMON_ENTITY_FIELDS[entityType] ?? []) : [];
  return specs.map(({ labelKey, ...field }) => ({
    ...field,
    label: fieldLabels?.[labelKey] ?? WORKFLOW_CANVAS_LABELS.fieldBuilder.fields[labelKey],
  }));
}

interface FieldEntry {
  id: string;
  key: string;
  value: string;
}

interface FieldBuilderProps {
  fields: Record<string, unknown>;
  onChange: (fields: Record<string, unknown>) => void;
  entityType?: string;
  triggerType?: string;
  steps?: Array<{ id: string; name: string; type: string }>;
  workflowVariables?: Array<{ name: string; type?: string }>;
  className?: string;
  /** Over `UiLabels.workflowCanvas.fieldBuilder`. */
  labels?: Partial<Omit<FieldBuilderText, 'fields'>> & { fields?: Partial<FieldBuilderText['fields']> };
}

export function FieldBuilder({
  fields,
  onChange,
  entityType,
  triggerType,
  steps = [],
  workflowVariables = [],
  className,
  labels: labelsProp,
}: Readonly<FieldBuilderProps>) {
  const base = useUiLabels().workflowCanvas.fieldBuilder;
  const labels: FieldBuilderText = {
    ...base,
    ...labelsProp,
    fields: { ...base.fields, ...labelsProp?.fields },
  };
  const [entries, setEntries] = useState<FieldEntry[]>(() => {
    return Object.entries(fields).map(([key, value], index) => ({
      id: `field_${index}`,
      key,
      value: typeof value === 'object' ? JSON.stringify(value) : asText(value ?? ''),
    }));
  });

  const suggestedFields = entityType ? getEntityFields(entityType, labels.fields) : [];
  const usedKeys = new Set(entries.map((e) => e.key));
  const availableFields = suggestedFields.filter((f) => !usedKeys.has(f.name));

  const updateParent = (newEntries: FieldEntry[]) => {
    const result: Record<string, unknown> = {};
    for (const entry of newEntries) {
      if (entry.key) {
        try {
          result[entry.key] = JSON.parse(entry.value);
        } catch {
          result[entry.key] = entry.value;
        }
      }
    }
    onChange(result);
  };

  const addField = (fieldName?: string) => {
    const newEntry: FieldEntry = { id: `field_${Date.now()}`, key: fieldName || '', value: '' };
    const newEntries = [...entries, newEntry];
    setEntries(newEntries);
    updateParent(newEntries);
  };

  const removeField = (id: string) => {
    const newEntries = entries.filter((e) => e.id !== id);
    setEntries(newEntries);
    updateParent(newEntries);
  };

  const updateField = (id: string, key: string, value: string) => {
    const newEntries = entries.map((e) => e.id === id ? { ...e, key, value } : e);
    setEntries(newEntries);
    updateParent(newEntries);
  };

  return (
    <div className={cn('space-y-3', className)}>
      <div className="space-y-2">
        {entries.map((entry) => {
          const fieldDef = suggestedFields.find((f) => f.name === entry.key);

          return (
            <div key={entry.id} className="flex items-start gap-2 p-2 bg-muted/30 rounded-lg">
              <GripVertical className="h-4 w-4 text-muted-foreground mt-2.5 cursor-grab shrink-0" />

              <div className="w-40 shrink-0">
                {suggestedFields.length > 0 ? (
                  <Select value={entry.key} onValueChange={(v) => updateField(entry.id, v, entry.value)}>
                    <SelectTrigger className="h-9">
                      <SelectValue placeholder={labels.fieldPlaceholder}>
                        {fieldDef ? fieldDef.label : entry.key || labels.fieldPlaceholder}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {entry.key && !suggestedFields.some((f) => f.name === entry.key) && (
                        <SelectItem value={entry.key}>
                          <span className="font-mono text-xs">{entry.key}</span>
                        </SelectItem>
                      )}
                      {suggestedFields.map((field) => (
                        <SelectItem key={field.name} value={field.name} disabled={usedKeys.has(field.name) && entry.key !== field.name}>
                          <div className="flex flex-col">
                            <span>{field.label}</span>
                            <span className="text-xs text-muted-foreground font-mono">{field.name}</span>
                          </div>
                        </SelectItem>
                      ))}
                      <SelectItem value="__custom__">
                        <span className="text-muted-foreground">{labels.customField}</span>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    value={entry.key}
                    onChange={(e) => updateField(entry.id, e.target.value, entry.value)}
                    placeholder={labels.fieldNamePlaceholder}
                    className="h-9"
                  />
                )}
              </div>

              <div className="flex-1">
                <VariableInput
                  value={entry.value}
                  onChange={(v) => updateField(entry.id, entry.key, v)}
                  placeholder={fieldDef?.description || labels.valuePlaceholder}
                  triggerType={triggerType}
                  steps={steps}
                  workflowVariables={workflowVariables}
                />
              </div>

              <Button type="button" variant="ghost" size="sm" onClick={() => removeField(entry.id)} aria-label={labels.removeField} title={labels.removeField} className="h-9 px-2 text-muted-foreground hover:text-destructive">
                <X className="h-4 w-4" />
              </Button>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => addField()} className="gap-1">
          <Plus className="h-3.5 w-3.5" />
          {labels.addField}
        </Button>

        {availableFields.slice(0, 3).map((field) => (
          <Button key={field.name} type="button" variant="ghost" size="sm" onClick={() => addField(field.name)} className="text-xs text-muted-foreground">
            + {field.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
