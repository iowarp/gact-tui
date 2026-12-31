import { flexRender } from '@tanstack/react-table';
import type { Header, Row } from '@tanstack/react-table';
import type { CSSProperties, KeyboardEvent, MouseEvent, ReactNode } from 'react';
import {
  type DataGridFeatures,
  type DataGridTableInstance,
  useDataGrid,
} from '@/components/reui/data-grid/data-grid';
import { Spinner } from '@clio/view-kit/react/spinner';
import { cn } from '@clio/view-kit/react/cn';
import { ph, plural, t } from '@lingui/core/macro';

/**
 * CLIO-owned TanStack v9 table renderer.
 *
 * ReUI still owns the feature bundle, pagination, and column controls. This
 * renderer owns the load-bearing v9 render seam so column visibility,
 * pagination, resizing, empty states, and row activation are covered by CLIO's
 * lint, file-size, and test ratchets.
 */
export function ClioDataGridTable() {
  const { isLoading, props, table } = useDataGrid();
  const headerGroups = table.getHeaderGroups();
  const rows = table.getRowModel().rows;
  const resizable = Boolean(props.tableLayout?.columnsResizable);
  const tableStyle: CSSProperties | undefined = resizable
    ? { minWidth: '100%', width: Math.max(table.getTotalSize(), 1) }
    : undefined;

  return (
    <div
      className="max-w-full overflow-x-auto overscroll-x-contain"
      data-slot="clio-data-grid-viewport"
    >
      <table
        className={cn(
          'w-full caption-bottom border-separate border-spacing-0 text-left text-sm rtl:text-right',
          props.tableLayout?.width === 'auto' ? 'table-auto' : 'table-fixed',
          props.tableClassNames?.base,
        )}
        data-slot="clio-data-grid-table"
        style={tableStyle}
      >
        <thead
          className={cn(
            props.tableLayout?.headerSticky && props.tableClassNames?.headerSticky,
            props.tableClassNames?.header,
          )}
        >
          {headerGroups.map((headerGroup) => (
            <tr className={props.tableClassNames?.headerRow} key={headerGroup.id}>
              {headerGroup.headers.map((header) => (
                <ClioDataGridHeaderCell header={header} key={header.id} />
              ))}
            </tr>
          ))}
        </thead>
        <tbody className={props.tableClassNames?.body}>
          {isLoading ? (
            <tr>
              <td
                className="h-32 text-center text-muted-foreground"
                colSpan={visibleColumnCount(table)}
              >
                <span className="inline-flex items-center gap-2">
                  <Spinner className="size-4" />
                  {props.loadingMessage || t`Loading rows`}
                </span>
              </td>
            </tr>
          ) : rows.length ? (
            rows.map((row) => <ClioDataGridRow key={row.id} row={row} />)
          ) : (
            <tr>
              <td
                className="h-32 px-4 text-center text-muted-foreground"
                colSpan={visibleColumnCount(table)}
              >
                {props.emptyMessage || t`No rows available.`}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function ClioDataGridHeaderCell<TData extends object>({
  header,
}: {
  header: Header<DataGridFeatures, TData, unknown>;
}) {
  const { props, table } = useDataGrid<TData>();
  const { column } = header;
  const sort = column.getIsSorted();
  const canResize = Boolean(props.tableLayout?.columnsResizable && column.getCanResize());
  const resizeHandler = header.getResizeHandler();

  return (
    <th
      aria-sort={sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : undefined}
      className={cn(
        'relative h-10 border-b px-3 text-left align-middle font-medium rtl:text-right',
        props.tableLayout?.dense && 'h-8 px-2',
        props.tableLayout?.headerBackground && 'bg-muted',
        props.tableLayout?.cellBorder && 'border-e',
        column.columnDef.meta?.headerClassName,
      )}
      colSpan={header.colSpan > 1 ? header.colSpan : undefined}
      scope="col"
      style={{ width: column.getSize() }}
    >
      {header.isPlaceholder ? null : flexRender(column.columnDef.header, header.getContext())}
      {canResize ? (
        <div
          aria-label={t`Resize ${ph({ column: column.columnDef.meta?.headerTitle || column.id })}`}
          // A draggable `role="separator"` is an ARIA range widget (like a
          // slider) — `aria-valuenow` is a REQUIRED attribute for it, not
          // optional polish (axe: aria-required-attr, critical impact).
          // `maxSize` is TanStack's own unset-default (Number.MAX_SAFE_INTEGER),
          // which would announce a meaningless huge number, so it's only
          // published when the column declares a real, finite one.
          aria-valuemax={
            Number.isFinite(column.columnDef.maxSize) &&
            (column.columnDef.maxSize ?? 0) < Number.MAX_SAFE_INTEGER
              ? Math.round(column.columnDef.maxSize!)
              : undefined
          }
          aria-valuemin={Math.round(column.columnDef.minSize ?? 0)}
          aria-valuenow={Math.round(column.getSize())}
          aria-valuetext={plural(Math.round(column.getSize()), {
            one: '# pixel wide',
            other: '# pixels wide',
          })}
          className={cn(
            'absolute inset-y-0 end-0 z-10 flex w-5 cursor-col-resize touch-none select-none justify-center',
            'before:w-px before:bg-border',
            column.getIsResizing() && 'before:w-0.5 before:bg-primary',
          )}
          onDoubleClick={() => column.resetSize()}
          onMouseDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            resizeHandler(event);
          }}
          // React listens for touchstart passively, so a JSX `onTouchStart`
          // cannot preventDefault (the browser logs an error instead). A native
          // non-passive listener can, which keeps a tap's compatibility mouse
          // events from starting a second, mouse-driven resize.
          ref={(node) => {
            if (!node) return;
            const onTouchStart = (event: TouchEvent) => {
              event.preventDefault();
              event.stopPropagation();
              resizeHandler(event);
            };
            node.addEventListener('touchstart', onTouchStart, { passive: false });
            return () => node.removeEventListener('touchstart', onTouchStart);
          }}
          role="separator"
          tabIndex={-1}
        />
      ) : null}
      {table.options.columnResizeMode === 'onEnd' && column.getIsResizing() ? (
        <span aria-hidden="true" className="absolute inset-y-0 end-0 w-px bg-primary" />
      ) : null}
    </th>
  );
}

function ClioDataGridRow<TData extends object>({ row }: { row: Row<DataGridFeatures, TData> }) {
  const { props } = useDataGrid<TData>();
  const expandedContent = row
    .getVisibleCells()
    .map((cell) => cell.column.columnDef.meta?.expandedContent)
    .find(Boolean);
  const interactive = Boolean(props.onRowClick);
  const activate = (event: { shiftKey: boolean }) =>
    props.onRowClick?.(row.original, { index: row.index, shiftKey: event.shiftKey });
  const onKeyDown = (event: KeyboardEvent<HTMLTableRowElement>) => {
    if (!interactive || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    activate(event);
  };

  return (
    <>
      <tr
        aria-selected={row.getIsSelected() || undefined}
        className={cn(
          'group/row transition-colors hover:bg-muted/40',
          props.tableLayout?.rowBorder && '[&>td]:border-b',
          props.tableLayout?.stripped && 'even:bg-muted/30',
          interactive &&
            'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
          row.getIsSelected() && 'bg-primary/10',
          props.tableClassNames?.bodyRow,
        )}
        onMouseDown={(event: MouseEvent<HTMLTableRowElement>) => {
          if (interactive && event.shiftKey) event.preventDefault();
        }}
        onClick={interactive ? activate : undefined}
        onKeyDown={onKeyDown}
        tabIndex={interactive ? 0 : undefined}
      >
        {row.getVisibleCells().map((cell) => (
          <td
            className={cn(
              'px-3 py-2 align-middle',
              props.tableLayout?.dense && 'px-2 py-1.5',
              props.tableLayout?.cellBorder && 'border-e',
              cell.column.columnDef.meta?.cellClassName,
            )}
            key={cell.id}
            style={{ width: cell.column.getSize() }}
          >
            {flexRender(cell.column.columnDef.cell, cell.getContext())}
          </td>
        ))}
      </tr>
      {row.getIsExpanded() && expandedContent ? (
        <tr>
          <td className="border-b p-3" colSpan={row.getVisibleCells().length}>
            {expandedContent(row.original) as ReactNode}
          </td>
        </tr>
      ) : null}
    </>
  );
}

function visibleColumnCount<TData extends object>(table: DataGridTableInstance<TData>): number {
  return Math.max(table.getVisibleLeafColumns().length, 1);
}
