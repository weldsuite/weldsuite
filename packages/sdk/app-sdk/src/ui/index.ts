export { cn } from './cn';
export { Button, type ButtonProps, type ButtonSize, type ButtonVariant } from './button';
export { Input, type InputProps } from './input';
export { Select, type SelectProps } from './select';
export { Textarea, type TextareaProps } from './textarea';
export { Label, type LabelProps } from './label';
export { Badge, type BadgeProps, type BadgeVariant } from './badge';
export { Avatar, initialsOf, type AvatarProps } from './avatar';
export {
  Tabs,
  TabList,
  Tab,
  TabPanel,
  type TabsProps,
  type TabListProps,
  type TabProps,
  type TabPanelProps,
} from './tabs';
export {
  SplitView,
  DetailPanel,
  DetailPanelHeader,
  DetailPanelBody,
  PanelButton,
  type SplitViewProps,
  type DetailPanelProps,
  type DetailPanelHeaderProps,
  type DetailPanelLabels,
  type PanelButtonProps,
} from './detail-panel';
export {
  PropertyList,
  PropertyRow,
  PropertyGroup,
  type PropertyRowProps,
} from './property-list';
export {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TablePrimary,
  TableMuted,
} from './table';
export { Page, PageHeader, type PageHeaderProps, type PageProps } from './page';
export { EmptyState, type EmptyStateProps } from './empty-state';
export { Alert, type AlertProps, type AlertVariant } from './alert';
export { Toolbar, type ToolbarProps } from './toolbar';
export { FormField, FormFieldRow, Form, FormActions, type FormFieldProps } from './form-field';
export {
  DescriptionList,
  DescriptionItem,
  Code,
  Stack,
  Muted,
  LoadingState,
} from './misc';

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from './dropdown-menu';
export {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from './popover';

export {
  EntityList,
  PanelEntityList,
  FilterPills,
  DEFAULT_FILTER_LABELS,
  EmptyStateIllustration,
  type FilterPillsLabels,
  type FilterOperator,
  type ColumnDef,
  type HeaderColumn,
  type FilterConfig,
  type FilterOption,
  type ActiveFilter,
  type GroupConfig,
  type RowHandlers,
  type EntityListProps,
  type FilterPillsProps,
  type SortState,
  type PanelEntityListLabels,
  type PanelEntityListProps,
} from './entity-list';

export {
  EntityGrid,
  StatusPill,
  exportEntitiesCsv,
  filterEntities,
  sortEntities,
  formatDisplayValue,
  type FieldType,
  type StatusStyle,
  type GridColumnDef,
  type EntityGridConfig,
  type EntityGridActions,
  type EntityGridLabels,
  type EntityGridProps,
  type GridSortConfig,
  type EditingCell,
} from './entity-grid';

/** Map product/status strings to Badge variants used by platform commerce. */
export function statusBadgeVariant(
  status: string | null | undefined,
): 'default' | 'outline' | 'secondary' {
  if (status === 'active') return 'default';
  if (status === 'draft') return 'outline';
  return 'secondary';
}
