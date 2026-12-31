import { createComponentImplementation } from '@a2ui/react/v0_9';
import { CommonSchemas, componentId } from '@a2ui/web_core/v0_9';
import { createElement, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { SurfaceQuestionTabs } from '@/lib/a2ui/question-navigation';
import { connectionScope } from '@/lib/connection-scope';
import { kernelIconGlyph } from '@/lib/a2ui/kernel-icon-map';
import { fireRawAction, type RawActionContext } from '@/lib/a2ui/raw-action';
import { useConnectionSettings } from '@/providers/connection-provider';
import { z } from 'zod';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@clio/view-kit/react/tabs';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { isBoundToPath } from './selection-state';
import { t } from '@lingui/core/macro';

/**
 * The tab a person picked, by surface and component id. A server re-render
 * can rebuild the surface and remount the Tabs, which would otherwise reopen
 * the first tab and hide an error on the one they were filling in.
 */
const pickedTabs = new Map<string, string>();
const PICKED_TABS_LIMIT = 200;

function rememberPickedTab(key: string, value: string) {
  pickedTabs.delete(key);
  pickedTabs.set(key, value);
  if (pickedTabs.size > PICKED_TABS_LIMIT) {
    const oldest = pickedTabs.keys().next().value;
    if (oldest !== undefined) pickedTabs.delete(oldest);
  }
}

/**
 * Workspace Tabs: one plain horizontal tab row (standard overflow scrollbar
 * only when tabs actually overflow, never a scroll caption), supporting
 * optional `id`, `icon`, `tooltip`, `activeTab` binding, and `onTabChange` action.
 */
export const ClioTabs = createComponentImplementation(
  {
    name: 'Tabs',
    schema: z
      .object({
        tabs: z
          .array(
            z
              .object({
                id: z.string().min(1).optional(),
                title: CommonSchemas.DynamicString,
                icon: z.string().optional(),
                tooltip: z.string().optional(),
                child: componentId(),
              })
              .strict(),
          )
          .min(1),
        activeTab: CommonSchemas.DynamicString.optional(),
        onTabChange: CommonSchemas.Action.optional(),
        accessibility: CommonSchemas.AccessibilityAttributes.optional(),
        weight: z.number().optional(),
      })
      .strict(),
  },
  ({ props, context, buildChild }) => {
    const { settings } = useConnectionSettings();
    const pickKey = `${connectionScope(settings)}\u0000${context.dataContext.surface.id}\u0000${context.componentModel.id}`;
    const [localState, setLocalState] = useState<{ key: string; value: string | undefined }>(() => ({
      key: pickKey,
      value: pickedTabs.get(pickKey),
    }));
    const local = localState.key === pickKey ? localState.value : pickedTabs.get(pickKey);
    const setLocal = useCallback(
      (value: string) => {
        rememberPickedTab(pickKey, value);
        setLocalState({ key: pickKey, value });
      },
      [pickKey],
    );
    const keyOf = (tab: (typeof props.tabs)[number]) => tab.id ?? tab.child;
    const matchTab = (value: string | undefined) =>
      value === undefined
        ? undefined
        : props.tabs.find((tab) => tab.id === value || tab.child === value);

    const navigation = useContext(SurfaceQuestionTabs);
    const requestedChild = navigation?.tabs.get(context.componentModel.id);
    const handledRequest = useRef<number | undefined>(undefined);
    const bound = isBoundToPath(context.componentModel.properties.activeTab);
    const setActiveTab = props.setActiveTab as unknown as ((value: string) => void) | undefined;
    useEffect(() => {
      if (!requestedChild || !navigation || handledRequest.current === navigation.request) return;
      handledRequest.current = navigation.request;
      const target = props.tabs.find(
        (tab) => tab.id === requestedChild || tab.child === requestedChild,
      );
      const next = target ? (target.id ?? target.child) : requestedChild;
      if (bound) setActiveTab?.(next);
      else setLocal(next);
    }, [bound, navigation, props.tabs, setActiveTab, setLocal, requestedChild]);

    const pickedMatch = matchTab(local);
    const sent = typeof props.activeTab === 'string' ? props.activeTab : undefined;
    const selected = bound ? sent : (pickedMatch ? keyOf(pickedMatch) : sent);
    const matched = matchTab(selected);
    const active = matched ? keyOf(matched) : keyOf(props.tabs[0]!);
    const invalid = selected !== undefined && !matched;
    const rawOnTabChange = (context.componentModel.properties as { onTabChange?: unknown })
      .onTabChange;

    return (
      <div
        className="min-w-0"
        data-a2ui-component-id={context.componentModel.id}
        data-visual-state={invalid ? 'failed' : 'ready'}
        style={typeof props.weight === 'number' ? { flex: props.weight, minWidth: 0 } : undefined}
      >
        {invalid && <p role="alert">{t`The selected dashboard tab is unavailable.`}</p>}
        <TooltipProvider disableHoverableContent>
          <Tabs
            value={active}
            onValueChange={(value) => {
              if (bound) setActiveTab?.(value);
              else setLocal(value);
              if (rawOnTabChange) {
                void fireRawAction(context as unknown as RawActionContext, rawOnTabChange, {
                  tab: value,
                  value,
                });
              }
            }}
          >
            <TabsList
              variant="line"
              className="clio-scrollbar h-9 w-full max-w-full flex-nowrap justify-start overflow-x-auto overflow-y-hidden rounded-none border-b border-border px-0 py-0 group-data-horizontal/tabs:h-9"
            >
              {props.tabs.map((tab) => {
                const value = keyOf(tab);
                const glyph = tab.icon ? kernelIconGlyph(tab.icon) : undefined;
                const title = context.dataContext.resolveDynamicValue<string>(tab.title);
                const trigger = (
                  <TabsTrigger
                    key={value}
                    value={value}
                    className="h-8 flex-none cursor-pointer gap-1.5 whitespace-nowrap px-3 text-menu hover:text-foreground"
                  >
                    {glyph
                      ? createElement(glyph, { 'aria-hidden': true, className: 'size-3.5 shrink-0' })
                      : null}
                    <span>{title}</span>
                  </TabsTrigger>
                );
                return tab.tooltip ? (
                  <NamedTooltip key={value} label={tab.tooltip}>
                    {trigger}
                  </NamedTooltip>
                ) : (
                  trigger
                );
              })}
            </TabsList>
            {props.tabs.map((tab) => {
              const value = keyOf(tab);
              return (
                <TabsContent key={value} value={value}>
                  {buildChild(tab.child)}
                </TabsContent>
              );
            })}
          </Tabs>
        </TooltipProvider>
      </div>
    );
  },
);
