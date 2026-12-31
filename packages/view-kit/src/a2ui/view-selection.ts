/** A selection `openView` applies in the view it opens: written at `path` there. */
export interface ViewSelection {
  path: string;
  field: string;
  values: string[];
}
