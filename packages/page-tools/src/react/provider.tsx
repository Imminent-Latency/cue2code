"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { PageToolsController } from "../controller";
import type { PageToolsState } from "../types";

type PageToolsContextValue = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  controller: PageToolsController<any, any, any, any, any, any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  state: PageToolsState<any, any, any, any>;
};

const PageToolsContext = createContext<PageToolsContextValue | null>(null);

export function PageToolsProvider({
  controller,
  children,
}: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  controller: PageToolsController<any, any, any, any, any, any>;
  children?: ReactNode;
}) {
  useEffect(() => {
    return controller.attachWindow();
  }, [controller]);

  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );

  return (
    <PageToolsContext.Provider value={{ controller, state }}>
      {children}
    </PageToolsContext.Provider>
  );
}

export function usePageTools<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
  TPart = Record<string, unknown>,
  TContext = TPart,
  TMeta = Record<string, unknown>,
  TResult = unknown,
>() {
  const ctx = useContext(PageToolsContext);
  if (!ctx) {
    throw new Error("usePageTools must be used within a PageToolsProvider.");
  }
  const controller = ctx.controller as PageToolsController<
    TSemantic,
    TExtra,
    TPart,
    TContext,
    TMeta,
    TResult
  >;
  const state = ctx.state as PageToolsState<TSemantic, TExtra, TContext, TResult>;

  return {
    controller,
    state,
    startMode: controller.startMode,
    pickElementFromComposing: controller.pickElementFromComposing,
    selectWholePage: controller.selectWholePage,
    switchMode: controller.switchMode,
    drillIntoPoint: controller.drillIntoPoint,
    ascendAtPoint: controller.ascendAtPoint,
    resetPickScope: controller.resetPickScope,
    setWorkTool: controller.setWorkTool,
    addAnnotationAtPoint: controller.addAnnotationAtPoint,
    updateAnnotationComment: controller.updateAnnotationComment,
    setActiveAnnotation: controller.setActiveAnnotation,
    removeAnnotation: controller.removeAnnotation,
    getAnnotationAnchor: controller.getAnnotationAnchor,
    proceedToComposeFromWorkspace: controller.proceedToComposeFromWorkspace,
    returnToWorkspaceFromComposing: controller.returnToWorkspaceFromComposing,
    cancel: controller.cancel,
    submit: controller.submit,
    setNote: controller.setNote,
    setAttachScreenshot: controller.setAttachScreenshot,
    clearSelectedElement: controller.clearSelectedElement,
    regenerateDraftId: controller.regenerateDraftId,
    clearLastResult: controller.clearLastResult,
    registerContext: controller.registerContext,
    isPicking: state.phase === "picking",
    isWorkspace: state.phase === "workspace",
    isCapturing: state.phase === "capturing",
    isComposing: state.phase === "composing",
    isSubmitting: state.phase === "submitting",
  };
}

export function useRegisterPageContext<TPart>(
  id: string,
  getter: () => TPart,
): void {
  const ctx = useContext(PageToolsContext);
  const getterRef = useRef(getter);
  getterRef.current = getter;

  useEffect(() => {
    if (!ctx) return;
    return ctx.controller.registerContext(id, () => getterRef.current());
  }, [ctx, id]);
}
