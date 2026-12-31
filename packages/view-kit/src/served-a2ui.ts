/**
 * What a page gets at `@clio/view-kit-a2ui.js`: CLIO's own renderer of A2UI surfaces, with its
 * charts, tables, maps, diagrams and 3D views. A page links `view-kit-a2ui.css`, which contains
 * `view-kit-react.css`. What a surface does not use is not loaded (`a2ui/`).
 */
import './view-kit-a2ui.css';

export { A2uiView } from './page/a2ui-view.js';
export { A2UI_BASIC_CATALOG_ID, A2UI_CLIO_WORKSPACE_CATALOG_ID } from '@clio/core/v3';
