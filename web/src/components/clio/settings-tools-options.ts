import type { ToolCallers, ToolPermission, ToolSetting } from '@clio/core/v3';
import { EyeIcon } from 'lucide-react';
import type { ComponentType, SVGProps } from 'react';
import { DeleteIcon, EditIcon, HelpIcon } from '@clio/view-kit/react/icon-vocabulary';
import { CALLERS_TEXT, PERMISSION_TEXT } from './plugin-tool-settings-text';
import type { ToolEditor } from './settings-tools-editor';
import type { PickerOption } from '@clio/view-kit/react/option-picker';
import { CALLERS, CALLERS_ICON, PERMISSION_ICON, PERMISSIONS } from './settings-tools-columns';
import { t } from '@lingui/core/macro';

export type Icon = ComponentType<SVGProps<SVGSVGElement>>;

export function toolKind(tool: ToolSetting): { icon: Icon; label: string } {
  if (!tool.flags_known) {
    return {
      icon: HelpIcon,
      label: tool.server ? t`Not declared by the server` : t`Not reported yet`,
    };
  }
  if (tool.read_only) return { icon: EyeIcon, label: t`Read-only` };
  if (tool.destructive) return { icon: DeleteIcon, label: t`Destructive` };
  return { icon: EditIcon, label: t`Writes or acts` };
}

export function permissionOptions(defaultValue?: ToolPermission): PickerOption<ToolPermission>[] {
  return PERMISSIONS.map((value) => ({
    value,
    label: PERMISSION_TEXT[value].label,
    description: PERMISSION_TEXT[value].detail,
    icon: PERMISSION_ICON[value],
    isDefault: value === defaultValue,
  }));
}

export function callersOptions(defaultValue?: ToolCallers | ''): PickerOption<ToolCallers>[] {
  return CALLERS.map((value) => ({
    value,
    label: CALLERS_TEXT[value].label,
    description: CALLERS_TEXT[value].detail,
    icon: CALLERS_ICON[value],
    isDefault: value === defaultValue,
  }));
}

export function valueTitle(label: string, isDefault: boolean): string {
  return isDefault
    ? t`${label} (default; choose a value to override it)`
    : t`${label} (your choice)`;
}

/** A row's save and rule removal: stable across renders, so rows can skip re-rendering. */
export type RowEditor = Pick<ToolEditor, 'save' | 'removeRule'>;
