/**
 * The React of a plugin's page. It comes with the parts, so there is one in the page, and its
 * version is the parts' own: neither the plugin nor the app decides it.
 *
 * Everything `react`, `react/jsx-runtime`, `react-dom` and `react-dom/client` offer is here
 * under its own name, so a page built with JSX points all four at `@clio/view-kit-react.js`.
 */
import * as React from 'react';
import * as ReactDOM from 'react-dom';

export default { ...React, ...ReactDOM };

export {
  Activity,
  Children,
  Component,
  Fragment,
  Profiler,
  PureComponent,
  StrictMode,
  Suspense,
  ViewTransition,
  addTransitionType,
  cache,
  cacheSignal,
  cloneElement,
  createContext,
  createElement,
  createRef,
  forwardRef,
  isValidElement,
  lazy,
  memo,
  startTransition,
  use,
  useActionState,
  useCallback,
  useContext,
  useDebugValue,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useId,
  useImperativeHandle,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useOptimistic,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  version,
} from 'react';
export { jsx, jsxs } from 'react/jsx-runtime';
export {
  createPortal,
  flushSync,
  preconnect,
  prefetchDNS,
  preinit,
  preinitModule,
  preload,
  preloadModule,
  requestFormReset,
  useFormState,
  useFormStatus,
} from 'react-dom';
export { createRoot, hydrateRoot } from 'react-dom/client';
