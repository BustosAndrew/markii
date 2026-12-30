"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minimize2, Redo2, Undo2 } from "lucide-react";
import { undoInvocation, type ActionOutcome } from "@/lib/api/actions";
import {
  addBlock,
  createDesignPage,
  createPreviewSession,
  customizeRegion,
  customizeTemplate,
  deleteDesignPage,
  deleteSavedBlock,
  discardDesignDraft,
  duplicateNode,
  getBlockRegistry,
  getDesign,
  getDesignPage,
  getDesignRevision,
  insertNodes,
  insertPreset,
  listSavedBlocks,
  moveNode,
  moveNodes,
  publishDesign,
  removeNodes,
  restoreDesignPage,
  restoreDesignVersion,
  saveBlock,
  setDesignTheme,
  setCustomCss,
  setHeadCode,
  setDesignTokens,
  setDesignPageAccess,
  setNodeBindings,
  setNodeCustomClass,
  setNodeProps,
  setNodeStyles,
  setNodeVisibility,
  startDesign,
  stopBrandAgent,
  updateDesignPage,
  type AgentLock,
  type BlockDescription,
  type BlockRegistry,
  type Breakpoint,
  type DesignSummary,
  type NodeInput,
  type PageNode,
  type PageDocument,
  type RegionHandle,
  type SavedBlock,
  type TemplateHandle,
} from "@/lib/api/builder";
import { listCategories } from "@/lib/api/categories";
import { listCollections } from "@/lib/api/commerce";
import { listForms } from "@/lib/api/forms";
import { listMembershipTiers } from "@/lib/api/memberships";
import { listProducts } from "@/lib/api/products";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { ApiClientError } from "@/lib/api/types";
import { languagePath, splitLanguagePrefix } from "@markii/renderer/languages";
import { Button, ButtonLink } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { BrandChat } from "./brand-chat";
import { HistoryDialog, PublishDialog } from "./dialogs";
import { ThemePackagePanel } from "./theme-package";
import { AskAiContext } from "./ask-ai";
import { DeviceSwitcher, followDrag, PreviewFrame, PreviewModeSwitcher, toFramePoint, type PreviewMode } from "./preview-frame";
import { Inspector, MultiInspector, type PickerData } from "./inspector";
import { LayerTree, type SelectMode } from "./layer-tree";
import { AddPanel, PagesPanel, SharedLayoutsPanel, ThemePanel, type GrabbedBlock } from "./panels";
import {
  docOrder,
  dropParents,
  dropPoint,
  emptyContainers,
  find,
  insertionPoint,
  nodeLabel,
  nodeScopes,
  outermost,
  planBulkMove,
  planDuplicate,
  planGroupStep,
  planPaste,
  staysPut,
  toInput,
  typeableText,
  type DropPlace,
  type Move,
} from "./tree";

/**
 * The site editor (`docs/BUILDER.md` §11, D51 M2): the page's layers and
 * library on the left, **the real storefront rendering the draft** in the
 * middle, the inspector on the right.
 *
 * **It holds no copy of the design it edits.** Every change is a registry
 * action; afterwards the editor re-reads the page and reloads the preview. So
 * an edit made anywhere else — another tab, an MCP client, the brand agent —
 * appears the same way: the revision moves, the editor notices on its next
 * poll, and re-reads. There is one source of truth and it is the server.
 *
 * **While the brand agent works, this is read-only** (owner, 2026-10-31): the
 * server refuses every other writer with `AGENT_EDITING`, and the editor says
 * so up front rather than letting the merchant type into a field that will be
 * refused. Stop — in the chat or the banner — hands the pen back.
 *
 * The brand agent's chat is the Agent tab (M3). Its edits land on this
 * editor's undo stack like the merchant's own, so "undo what the agent just
 * did" is the same button.
 */

/** Restore of a version whose members-only pages name a deleted tier. */
function restoreTierMissing(error: unknown): string | null {
  if (!(error instanceof ApiClientError) || error.status !== 409) return null;
  const details = error.details;
  if (!details || typeof details !== "object" || Array.isArray(details)) return null;
  if ((details as { reason?: string }).reason !== "tier_missing") return null;
  const pages = (details as { pages?: unknown }).pages;
  if (Array.isArray(pages) && pages.length > 0 && pages.every((p) => typeof p === "string")) {
    return `This version has members-only pages for a membership tier that no longer exists: ${pages.join(", ")}.`;
  }
  return error.message;
}

/** `400 VALIDATION_ERROR` with `details.problems` — custom CSS and head code. */
function validationProblems(error: unknown): string[] | null {
  if (!(error instanceof ApiClientError) || error.code !== "VALIDATION_ERROR") return null;
  const details = error.details;
  if (!details || typeof details !== "object" || Array.isArray(details)) return null;
  const problems = (details as { problems?: unknown }).problems;
  if (!Array.isArray(problems) || problems.length === 0) return null;
  if (!problems.every((item) => typeof item === "string")) return null;
  return problems;
}

const POLL_MS = 2_000;
/** Re-mint the preview well before its two hours run out. */
const PREVIEW_REFRESH_MS = 90 * 60 * 1000;

/** What the preview tells the editor (`components/storefront/preview-bridge-script.ts`). */
type FrameMessage = {
  type?: string;
  path?: string;
  nodeId?: string;
  docId?: string | null;
  add?: boolean;
  parentId?: string;
  refId?: string | null;
  after?: boolean;
  text?: string;
  what?: string;
  key?: string;
  mod?: boolean;
  shift?: boolean;
  alt?: boolean;
};

const inspectorPart = (selector: string) => document.querySelector<HTMLElement>(`[data-editor-inspector] ${selector}`);

/** A half-typed property is saved when its field is left, and a click in another frame does not always leave it. */
function leaveInspector() {
  const el = document.activeElement;
  if (el instanceof HTMLElement && el.closest("[data-editor-inspector]")) el.blur();
}

type Tab = "agent" | "layers" | "add" | "pages" | "theme";
const TABS: Tab[] = ["agent", "layers", "add", "pages", "theme"];

/** The clipboard survives a reload and reaches other tabs and stores (per browser, never the server). */
const CLIPBOARD_KEY = "markii.builder.clipboard.v1";
type Clip = { nodes: NodeInput[]; label: string };
function readClip(): Clip | null {
  try {
    const raw = window.localStorage.getItem(CLIPBOARD_KEY);
    const v = raw ? (JSON.parse(raw) as Clip) : null;
    return v && Array.isArray(v.nodes) && v.nodes.length && typeof v.label === "string" ? v : null;
  } catch {
    return null;
  }
}
function writeClip(clip: Clip) {
  try {
    window.localStorage.setItem(CLIPBOARD_KEY, JSON.stringify(clip));
  } catch {
    // Storage blocked or full: the clipboard still works for this tab.
  }
}

type SaveState = "idle" | "saving" | "saved" | "error";

type Step = { actionId: string; invocationId: string };

export function DesignEditor({
  site,
  canEdit,
  onHold = false,
  canWriteScripts = false,
}: {
  site: {
    id: number;
    slug: string;
    name: string;
    storefrontUrl: string | null;
    defaultLanguage?: string;
    languages?: string[];
  };
  canEdit: boolean;
  /** The account's changes are on hold: the draft still opens, but the server refuses a preview or an export. */
  onHold?: boolean;
  /** `cms.scripts` — may edit the storefront's custom scripts (M6). */
  canWriteScripts?: boolean;
}) {
  const [registry, setRegistry] = useState<BlockRegistry | null>(null);
  const [design, setDesign] = useState<DesignSummary | null>(null);
  const [pageId, setPageId] = useState<number | null>(null);
  const [page, setPage] = useState<PageDocument | null>(null);
  /** Selected node ids; the last is the primary one the inspector and the agent see (M7). */
  const [selection, setSelection] = useState<string[]>([]);
  const selectedId = selection[selection.length - 1] ?? null;
  const setSelectedId = useCallback((id: string | null) => setSelection(id ? [id] : []), []);
  const [breakpoint, setBreakpoint] = useState<Breakpoint>("base");
  /** The preview alone, without the panels either side. */
  const [wide, setWide] = useState(false);
  const [mode, setMode] = useState<PreviewMode>(canEdit ? "edit" : "browse");
  const [frameScale, setFrameScale] = useState(1);
  // Read once, lazily: nothing renders the clipboard before the editor has loaded, so the server's null cannot mismatch.
  const [clip, setClip] = useState<Clip | null>(() => (typeof window === "undefined" ? null : readClip()));
  const [saved, setSaved] = useState<SavedBlock[] | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  /** One live region for the whole editor; `n` makes a repeated message announce again. */
  const [announcement, setAnnouncement] = useState({ text: "", n: 0 });
  const announce = useCallback((text: string) => setAnnouncement((a) => ({ text, n: a.n + 1 })), []);
  const [tab, setTab] = useState<Tab>("agent");
  const [preview, setPreview] = useState<{ url: string; origin: string; basePath: string } | null>(null);
  const defaultLanguage = site.defaultLanguage ?? "en";
  const extraLanguages = site.languages ?? [];
  const [previewLang, setPreviewLang] = useState(defaultLanguage);
  const [frameSrc, setFrameSrc] = useState<string | null>(null);
  const [lock, setLock] = useState<AgentLock>({ active: false, sessionId: null, expiresAt: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<Step[]>([]);
  const [redoStack, setRedoStack] = useState<Step[]>([]);
  const [dialog, setDialog] = useState<"publish" | "history" | null>(null);
  const [pickers, setPickers] = useState<PickerData>({ products: [], categories: [], collections: [], forms: [] });
  const [tiers, setTiers] = useState<{ id: number; name: string }[]>([]);
  /** This tab's chat is mid-turn. The lease says the same a poll later; this closes that gap. */
  const [agentBusy, setAgentBusy] = useState(false);
  const [stopSignal, setStopSignal] = useState(0);
  /** Something asked from a property, on its way to the chat (D175). */
  const [chatRequest, setChatRequest] = useState<{ text: string; property: string } | null>(null);
  const [focusChat, setFocusChat] = useState(0);

  const frameRef = useRef<HTMLIFrameElement>(null);
  const revisionRef = useRef<number>(-1);
  /**
   * The open document, written the moment it changes — not after a render.
   * Reads that resolve later (the revision poll, a write's refresh) check it,
   * so a request started for the home page cannot land after the merchant
   * opened a template and put the home tree back under the template's id.
   */
  const pageRef = useRef<number | null>(null);
  // Current values for callbacks that outlive a render: the agent's context getter and the preview's messages.
  const selectedRef = useRef<string | null>(null);
  const selectionRef = useRef<string[]>([]);
  const breakpointRef = useRef(breakpoint);
  const pathRef = useRef<string>("/");
  const nonceRef = useRef(0);
  /** What is being dragged: blocks already on the page, or something from the Add tab. */
  const moving = useRef<string[]>([]);
  const grabbed = useRef<GrabbedBlock | null>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  /** The selection came from a click on the page, so the page need not scroll to it. */
  const fromFrame = useRef(false);

  const blocks = useMemo(() => new Map<string, BlockDescription>((registry?.blocks ?? []).map((b) => [b.type, b])), [registry]);
  const readOnly = !canEdit || lock.active || agentBusy;
  const started = design?.started === true ? design : null;
  const tree = page?.tree ?? null;
  const selected = useMemo(() => (tree ? find(tree, selectedId)?.node ?? null : null), [tree, selectedId]);
  const multi = useMemo(() => (tree ? outermost(tree, selection) : []), [tree, selection]);
  /** The selection in words, for the page's own toolbar and the chat. The page itself is not an element. */
  const selectedLabel =
    multi.length > 1 ? `${multi.length} elements` : selected && selected.type !== "root" ? nodeLabel(selected, blocks) : null;

  // ---------- loading ----------

  const reloadFrame = useCallback(
    (path = pathRef.current) => {
      if (!preview) return;
      const { lang, rest } = splitLanguagePrefix(path);
      const unprefixed = lang ? rest || "/" : path;
      pathRef.current = unprefixed;
      nonceRef.current += 1;
      const shown = languagePath(unprefixed, previewLang, defaultLanguage);
      const target = `${preview.url}${shown === "/" ? "" : shown}`;
      setFrameSrc(`${target}${target.includes("?") ? "&" : "?"}__r=${nonceRef.current}`);
    },
    [preview, previewLang, defaultLanguage],
  );

  const refresh = useCallback(async () => {
    const d = await getDesign(site.id);
    setDesign(d);
    if (!d.started) return;
    revisionRef.current = d.revision;
    setLock(d.agentLock);
    const id = pageRef.current ?? d.pages.find((p) => p.handle === "home")?.id ?? d.pages[0]?.id ?? null;
    if (pageRef.current === null && id !== null) {
      pageRef.current = id;
      setPageId(id);
    }
    if (id === null) return;
    const doc = await getDesignPage(site.id, id);
    // Another document was opened while this was in flight: its own read wins.
    if (pageRef.current === id) setPage(doc);
  }, [site.id]);

  /**
   * Open one document of the draft — a page, template or region (M4). `path`
   * moves the preview there; null keeps it where it is (a region shows on
   * whatever page the merchant is looking at).
   */
  const openDocument = useCallback(
    async (id: number, path: string | null, selectNodeId: string | null = null) => {
      pageRef.current = id;
      setPageId(id);
      setSelectedId(selectNodeId);
      const doc = await getDesignPage(site.id, id);
      if (pageRef.current === id) setPage(doc);
      if (path !== null) reloadFrame(path);
      return doc;
    },
    [site.id, reloadFrame, setSelectedId],
  );

  const loadSaved = useCallback(async () => {
    try {
      setSaved((await listSavedBlocks(site.id)).items);
    } catch {
      setSaved([]);
    }
  }, [site.id]);

  useEffect(() => {
    let cancelled = false;
    listSavedBlocks(site.id).then(
      (r) => !cancelled && setSaved(r.items),
      () => !cancelled && setSaved([]),
    );
    return () => {
      cancelled = true;
    };
  }, [site.id]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const reg = await getBlockRegistry();
        let d = await getDesign(site.id);
        if (!d.started && canEdit) {
          await startDesign(site.id);
          d = await getDesign(site.id);
        }
        if (cancelled) return;
        setRegistry(reg);
        setDesign(d);
        if (d.started) {
          revisionRef.current = d.revision;
          setLock(d.agentLock);
          const home = d.pages.find((p) => p.handle === "home") ?? d.pages[0];
          pageRef.current = home?.id ?? null;
          setPageId(home?.id ?? null);
          if (home) {
            const doc = await getDesignPage(site.id, home.id);
            if (pageRef.current === home.id) setPage(doc);
          }
          // Refused during a hold, and that refusal sends the browser to Billing instead of opening the draft.
          if (onHold) return;
          const minted = await createPreviewSession(site.id);
          const u = new URL(minted.url);
          if (!cancelled) setPreview({ url: minted.url, origin: u.origin, basePath: u.pathname });
        }
      } catch (e) {
        if (!cancelled) setLoadError(publicErrorMessage(e, "The editor could not load this site's design."));
      }
    })();
    // The pickers are a convenience: a failure leaves free-text fields, not a broken editor.
    Promise.all([
      listProducts({ siteId: site.id, limit: 100 }).catch(() => null),
      listCategories({ siteId: site.id, limit: 100 }).catch(() => null),
      listCollections({ siteId: site.id, limit: 100 }).catch(() => null),
      listForms(site.id).catch(() => null),
      listMembershipTiers({ siteId: site.id }).catch(() => null),
    ]).then(([p, c, k, f, t]) => {
      if (cancelled) return;
      setPickers({
        products: (p?.items ?? []).filter((x) => x.enabled).map((x) => ({ slug: x.slug, name: x.name, images: x.images })),
        categories: (c?.items ?? []).map((x) => ({ slug: x.slug, name: x.name })),
        collections: (k?.items ?? []).map((x) => ({ handle: x.handle, title: x.title })),
        forms: (f?.items ?? []).map((x) => ({ handle: x.handle, name: x.name })),
      });
      setTiers((t?.items ?? []).map((x) => ({ id: x.id, name: x.name })));
    });
    return () => {
      cancelled = true;
    };
  }, [site.id, canEdit, onHold]);

  useEffect(() => {
    if (!preview) return;
    reloadFrame(pathRef.current);
    // Language only: the first-frame effect below still loads "/".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewLang]);

  // First frame once the preview exists, and a fresh session before the old one lapses.
  useEffect(() => {
    if (!preview) return;
    reloadFrame("/");
    const t = setTimeout(async () => {
      try {
        const minted = await createPreviewSession(site.id);
        const u = new URL(minted.url);
        setPreview({ url: minted.url, origin: u.origin, basePath: u.pathname });
      } catch {
        setError("The preview session could not be renewed. Reload the page to continue.");
      }
    }, PREVIEW_REFRESH_MS);
    return () => clearTimeout(t);
    // reloadFrame is stable per preview.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview]);

  // Any change anywhere — this tab, another, MCP, the agent — moves the revision.
  useEffect(() => {
    if (!started) return;
    const t = setInterval(async () => {
      try {
        const r = await getDesignRevision(site.id);
        setLock(r.agentLock);
        if (r.revision !== revisionRef.current) {
          revisionRef.current = r.revision;
          await refresh();
          reloadFrame();
        }
      } catch {
        // A missed poll is retried on the next tick.
      }
    }, POLL_MS);
    return () => clearInterval(t);
  }, [started, site.id, refresh, reloadFrame]);

  // ---------- the preview frame ----------

  useEffect(() => {
    // Never a block that has gone since: the agent would be told about something it cannot find.
    selectedRef.current = selected?.id ?? null;
    selectionRef.current = multi;
    breakpointRef.current = breakpoint;
  });

  const tellFrame = useCallback(
    (message: Record<string, unknown>) => {
      if (preview) frameRef.current?.contentWindow?.postMessage(message, preview.origin);
    },
    [preview],
  );

  const empties = useMemo(() => (tree ? emptyContainers(tree, blocks) : []), [tree, blocks]);
  const showSelection = useCallback(
    (scroll: boolean) =>
      tellFrame({
        type: "markii:state",
        edit: mode === "edit",
        canEdit: !readOnly && selected?.type !== "root",
        canMove: !readOnly && !busy,
        canAsk: !readOnly,
        selected: selection,
        primary: selectedId,
        label: selectedLabel ?? page?.title ?? "",
        scale: frameScale,
        empties: readOnly ? [] : empties,
        scroll,
      }),
    [tellFrame, mode, readOnly, busy, selection, selectedId, selected, selectedLabel, page?.title, frameScale, empties],
  );
  const shownRef = useRef(selectedId);
  useEffect(() => {
    const scroll = shownRef.current !== selectedId && !fromFrame.current;
    shownRef.current = selectedId;
    fromFrame.current = false;
    showSelection(scroll);
  }, [showSelection, selectedId]);

  /** Everything the preview reports, handled by the latest render (`onFrame`, below). */
  const onFrameRef = useRef<(d: FrameMessage) => void>(() => {});
  useEffect(() => {
    if (!preview) return;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== preview.origin || !e.data || typeof e.data !== "object") return;
      const d = e.data as FrameMessage;
      if (d.type === "markii:location" && typeof d.path === "string" && d.path.startsWith(preview.basePath)) {
        const raw = d.path.slice(preview.basePath.length).replace(/[?&]__r=\d+/, "").replace(/\?$/, "") || "/";
        const { lang, rest } = splitLanguagePrefix(raw);
        if (lang) setPreviewLang(lang);
        pathRef.current = lang ? rest || "/" : raw;
      }
      onFrameRef.current(d);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [preview]);

  // ---------- writing ----------

  const run = useCallback(
    async <T,>(
      fn: () => Promise<ActionOutcome<T>>,
      actionId: string,
      opts: { record?: boolean; onError?: (error: unknown) => void } = {},
    ): Promise<ActionOutcome<T> | null> => {
      setBusy(true);
      setError(null);
      setSaveState("saving");
      try {
        const out = await fn();
        setSaveState("saved");
        if (out.undoable && opts.record !== false) {
          setUndoStack((s) => [...s.slice(-49), { actionId, invocationId: out.invocationId }]);
          setRedoStack([]);
        }
        await refresh();
        reloadFrame();
        return out;
      } catch (e) {
        setSaveState("error");
        opts.onError?.(e);
        if (e instanceof ApiClientError && e.code === "AGENT_EDITING") {
          setLock((l) => ({ ...l, active: true }));
          setError("The brand agent is editing this design. Your change was not saved.");
        } else {
          const missing = restoreTierMissing(e);
          const problems = validationProblems(e);
          setError(missing ?? (problems ? problems.join(" ") : publicErrorMessage(e, "That change could not be saved.")));
        }
        return null;
      } finally {
        setBusy(false);
      }
    },
    [refresh, reloadFrame],
  );

  const undo = useCallback(async () => {
    const step = undoStack[undoStack.length - 1];
    if (!step) return;
    setBusy(true);
    setError(null);
    try {
      const out = await undoInvocation(step.actionId, step.invocationId);
      setUndoStack((s) => s.slice(0, -1));
      setRedoStack((s) => [...s, { actionId: out.undoneWith, invocationId: out.invocationId }]);
      await refresh();
      reloadFrame();
      setSaveState("saved");
      announce("Undone.");
    } catch (e) {
      setError(publicErrorMessage(e, "That could not be undone."));
    } finally {
      setBusy(false);
    }
  }, [undoStack, refresh, reloadFrame, announce]);

  const redo = useCallback(async () => {
    const step = redoStack[redoStack.length - 1];
    if (!step) return;
    setBusy(true);
    setError(null);
    try {
      const out = await undoInvocation(step.actionId, step.invocationId);
      setRedoStack((s) => s.slice(0, -1));
      setUndoStack((s) => [...s, { actionId: out.undoneWith, invocationId: out.invocationId }]);
      await refresh();
      reloadFrame();
      setSaveState("saved");
      announce("Redone.");
    } catch (e) {
      setError(publicErrorMessage(e, "That could not be redone."));
    } finally {
      setBusy(false);
    }
  }, [redoStack, refresh, reloadFrame, announce]);

  // ---------- the brand agent ----------

  /** Read when a message is sent, so it says where the merchant is at that moment. */
  const agentContext = useCallback(
    () => ({
      siteId: site.id,
      ...(pageRef.current ? { pageId: pageRef.current } : {}),
      selectedNodeId: selectedRef.current,
      ...(selectionRef.current.length > 1 ? { selectedNodeIds: selectionRef.current.slice(0, 50) } : {}),
      breakpoint: breakpointRef.current,
      path: pathRef.current,
    }),
    [site.id],
  );

  const onAgentTool = useCallback(
    (toolName: string, output: unknown) => {
      if (!toolName.startsWith("builder_")) return;
      const o = output as { status?: string; invocationId?: string; changes?: unknown[]; result?: { pageId?: number; created?: boolean } } | null;
      if (o?.status !== "applied" || !o.invocationId) return;
      // Narrowing does not reach into the updater callback below, so hold the checked value.
      const invocationId = o.invocationId;
      // An edit that changed nothing has nothing to undo; stacking it would make Undo answer 409.
      if (o.changes?.length) {
        setUndoStack((st) => [...st.slice(-49), { actionId: toolName.replace("_", "."), invocationId }]);
        setRedoStack([]);
      }
      // Follow the document the agent just opened, including an already-customised
      // template (`created: false`, empty diff) and a new page (`pageId` only).
      const opened =
        typeof o.result?.pageId === "number" &&
        (typeof o.result.created === "boolean" || toolName === "builder_createPage")
          ? o.result.pageId
          : null;
      if (opened !== null) {
        void getDesign(site.id)
          .then((d) => {
            if (!d.started) return;
            setDesign(d);
            const template = d.templates.find((x) => x.id === opened);
            const page = d.pages.find((x) => x.id === opened);
            // A template moves the preview to a sample product or collection; a new
            // page to its path; a region shows on whatever page is already open.
            return openDocument(opened, template ? template.previewPath : page ? page.path : null);
          })
          .catch(() => {});
        return;
      }
      if (!o.changes?.length) return;
      void refresh().then(() => reloadFrame(), () => {});
    },
    [refresh, reloadFrame, openDocument, site.id],
  );

  const stopAgent = useCallback(async () => {
    try {
      await stopBrandAgent(site.id);
      setLock({ active: false, sessionId: null, expiresAt: null });
    } catch (e) {
      setError(publicErrorMessage(e, "The agent could not be stopped. Try again."));
    }
  }, [site.id]);

  const onAgentBusy = useCallback(
    (b: boolean) => {
      setAgentBusy(b);
      // The turn just ended: pick up its last edits and the released lease without waiting for a poll.
      if (!b) void refresh().then(() => reloadFrame(), () => {});
    },
    [refresh, reloadFrame],
  );

  /** Publishing, a product or a post does not move the draft's revision, so the poll would miss it. */
  const onStoreChanged = useCallback(() => {
    reloadFrame();
    refresh().catch(() => {});
  }, [refresh, reloadFrame]);

  // ---------- selections, clipboard, bulk edits (M7) ----------

  const sid = site.id;
  const pid = page?.id ?? 0;
  const label = useCallback((n: PageNode) => nodeLabel(n, blocks), [blocks]);

  const select = useCallback(
    (id: string, mode: SelectMode) => {
      setSelection((cur) => {
        if (mode === "toggle") return cur.includes(id) ? cur.filter((x) => x !== id) : [...cur.filter((x) => x !== tree?.id), id];
        if (mode === "range" && tree && cur.length) {
          const order = docOrder(tree).filter((x) => x !== tree.id);
          const a = order.indexOf(cur[cur.length - 1]);
          const b = order.indexOf(id);
          if (a < 0 || b < 0) return [id];
          const [lo, hi] = a < b ? [a, b] : [b, a];
          return [...order.slice(lo, hi + 1).filter((x) => x !== id), id];
        }
        return [id];
      });
    },
    [tree],
  );

  const copySelection = useCallback(
    (cut: boolean) => {
      if (!tree) return;
      const ids = outermost(tree, selection);
      if (!ids.length) return announce("Select a block to copy.");
      const nodes = ids.map((id) => find(tree, id)!.node);
      const next: Clip = { nodes: nodes.map(toInput), label: nodes.map(label).join(", ").slice(0, 120) };
      setClip(next);
      writeClip(next);
      if (!cut) return announce(ids.length === 1 ? `Copied ${label(nodes[0])}.` : `Copied ${ids.length} blocks.`);
      void run(() => removeNodes({ siteId: sid, pageId: pid, nodeIds: ids }), "builder.removeNodes").then((out) => {
        if (!out) return;
        setSelectedId(null);
        announce(ids.length === 1 ? `Cut ${label(nodes[0])}.` : `Cut ${ids.length} blocks.`);
      });
    },
    [tree, selection, label, announce, run, sid, pid, setSelectedId],
  );

  const pasteNodes = useCallback(
    async (nodes: NodeInput[], what: string, at?: { parentId: string; index: number }) => {
      if (!tree) return;
      const placements = at
        ? nodes.map((node, i) => ({ parentId: at.parentId, index: at.index + i, node }))
        : planPaste(tree, selectedId, nodes, blocks);
      if (!placements) return setError(`${what} cannot go there. Select a section first.`);
      const out = await run(() => insertNodes({ siteId: sid, pageId: pid, placements }), "builder.insertNodes");
      const ids = out?.result?.inserted.map((i) => i.nodeId) ?? [];
      if (!ids.length) return;
      setSelection(ids);
      announce(`${what} added.`);
    },
    [tree, blocks, selectedId, run, sid, pid, announce],
  );

  const paste = useCallback(() => {
    const current = readClip() ?? clip;
    if (!current) return announce("The clipboard is empty. Copy a block first.");
    void pasteNodes(current.nodes, current.nodes.length === 1 ? "Pasted block" : `${current.nodes.length} pasted blocks`);
  }, [clip, pasteNodes, announce]);

  const duplicateSelection = useCallback(async () => {
    if (!tree) return;
    const placements = planDuplicate(tree, selection);
    if (!placements.length) return;
    const out = await run(() => insertNodes({ siteId: sid, pageId: pid, placements }), "builder.insertNodes");
    const ids = out?.result?.inserted.map((i) => i.nodeId).reverse() ?? [];
    if (!ids.length) return;
    setSelection(ids);
    announce(ids.length === 1 ? "Duplicated." : `Duplicated ${ids.length} blocks.`);
  }, [tree, selection, run, sid, pid, announce]);

  const removeSelection = useCallback(async () => {
    if (!tree) return;
    const ids = outermost(tree, selection);
    if (!ids.length) return;
    const what = ids.length === 1 ? label(find(tree, ids[0])!.node) : `${ids.length} blocks`;
    if (await run(() => removeNodes({ siteId: sid, pageId: pid, nodeIds: ids }), "builder.removeNodes")) {
      setSelectedId(null);
      announce(`Deleted ${what}. Undo with Ctrl+Z.`);
    }
  }, [tree, selection, label, run, sid, pid, setSelectedId, announce]);

  const moveMany = useCallback(
    async (moves: Move[]) => Boolean(await run(() => moveNodes({ siteId: sid, pageId: pid, moves }), "builder.moveNodes")),
    [run, sid, pid],
  );

  const saveSelectedBlock = useCallback(
    async (name: string): Promise<true | string> => {
      if (!tree || !selectedId) return "Select a block to save.";
      const hit = find(tree, selectedId);
      if (!hit?.parent) return "The page itself cannot be saved as a block.";
      // The library is not the design: saving is not a step on the undo stack.
      let refusal = "That block could not be saved.";
      const out = await run(() => saveBlock({ siteId: sid, name, node: toInput(hit.node) }), "builder.saveBlock", {
        record: false,
        onError: (error) => {
          refusal = publicErrorMessage(error, refusal);
        },
      });
      if (!out) return refusal;
      await loadSaved();
      announce(`Saved "${name}" to your saved blocks.`);
      return true;
    },
    [tree, selectedId, run, sid, loadSaved, announce],
  );

  /** Alt+↑/↓: the selection steps one place among its siblings. */
  const step = useCallback(
    async (dir: -1 | 1) => {
      const plan = tree && planGroupStep(tree, selection, dir);
      if (!plan) return announce(`That cannot move further ${dir === -1 ? "up" : "down"}.`);
      if (await moveMany(plan)) announce(`Moved ${dir === -1 ? "up" : "down"}.`);
    },
    [tree, selection, moveMany, announce],
  );

  /** One set of shortcuts, whether the keyboard is in the editor or in the preview. True when the key was used. */
  const shortcut = useCallback(
    ({ key, mod, shift, alt }: { key: string; mod: boolean; shift: boolean; alt: boolean }): boolean => {
      // Copying a block is not an edit, so it works while read-only — but never steal a copy of selected text.
      if (mod && key === "c" && !shift) {
        if (window.getSelection()?.toString() || !selection.length) return false;
        copySelection(false);
        return true;
      }
      if (key === "escape" && selection.length && !document.querySelector("[role=dialog]")) {
        setSelectedId(null);
        announce("Selection cleared.");
        return false;
      }
      if (readOnly || busy) return false;
      if (alt && !mod && (key === "arrowup" || key === "arrowdown") && selection.length) {
        void step(key === "arrowup" ? -1 : 1);
      } else if (mod && key === "z") void (shift ? redo() : undo());
      else if (mod && key === "y") void redo();
      else if (mod && key === "x" && selection.length) {
        if (window.getSelection()?.toString()) return false;
        copySelection(true);
      } else if (mod && key === "v") paste();
      else if (mod && key === "d" && selection.length) void duplicateSelection();
      else if ((key === "delete" || key === "backspace") && selection.length && !mod) void removeSelection();
      else return false;
      return true;
    },
    [undo, redo, step, readOnly, busy, selection, copySelection, paste, duplicateSelection, removeSelection, setSelectedId, announce],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The layers list has used it already.
      if (e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      if (shortcut({ key: e.key.toLowerCase(), mod: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey })) e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [shortcut]);

  // ---------- editing on the page itself (D175) ----------

  const add = async (type: string, preset?: string, place?: { parentId: string; index: number }) => {
    if (!tree || !registry) return;
    const at = place ?? insertionPoint(tree, selectedId, preset ? "section" : type, blocks);
    if (!at) return setError(`A ${blocks.get(type)?.label ?? type} cannot go there. Select a section first.`);
    const out = preset
      ? await run(() => insertPreset({ siteId: sid, pageId: pid, ...at, preset }), "builder.insertPreset")
      : await run(() => addBlock({ siteId: sid, pageId: pid, ...at, type }), "builder.addBlock");
    const nodeId = (out?.result as { nodeId?: string } | undefined)?.nodeId;
    if (nodeId) {
      setSelectedId(nodeId);
      announce(`${preset ? registry.presets.find((x) => x.id === preset)?.label ?? "Section" : blocks.get(type)?.label ?? type} added.`);
    }
  };

  const askAgent = () => {
    setWide(false);
    setTab("agent");
    setFocusChat((n) => n + 1);
  };

  /** Drag from the Add tab: followed here, and drawn on the page by the preview. */
  const grab = (e: React.PointerEvent<HTMLElement>, item: GrabbedBlock) => {
    const ghost = (x: number, y: number) => {
      if (ghostRef.current) ghostRef.current.style.transform = `translate(${x + 12}px, ${y + 12}px)`;
    };
    // A frame takes the pointer as it crosses in, and the drag would stop at its edge.
    const overFrame = (passes: boolean) => {
      if (frameRef.current) frameRef.current.style.pointerEvents = passes ? "none" : "";
    };
    const done = () => {
      overFrame(false);
      if (ghostRef.current) ghostRef.current.style.display = "none";
    };
    const at = (x: number, y: number) => (frameRef.current ? toFramePoint(frameRef.current, x, y) : { x: -1, y: -1 });
    followDrag(e, {
      start: () => {
        if (!tree || readOnly || busy || mode !== "edit") return false;
        const type = item.kind === "block" ? item.type : item.kind === "preset" ? "section" : item.block.type;
        grabbed.current = item;
        overFrame(true);
        if (ghostRef.current) {
          ghostRef.current.textContent = item.label;
          ghostRef.current.style.display = "block";
        }
        tellFrame({ type: "markii:slots", outside: true, parents: dropParents(tree, [type], blocks) });
        return true;
      },
      move: (x, y) => {
        ghost(x, y);
        tellFrame({ type: "markii:over", ...at(x, y) });
      },
      drop: (x, y) => {
        done();
        tellFrame({ type: "markii:release", ...at(x, y) });
      },
      cancel: () => {
        done();
        grabbed.current = null;
        tellFrame({ type: "markii:cancel" });
      },
    });
  };

  const onFrame = (d: FrameMessage) => {
    const nodeId = typeof d.nodeId === "string" ? d.nodeId : null;
    /** Another document, when the click landed in one: a header block while the home page is open. */
    const elsewhere = d.docId && /^\d+$/.test(d.docId) && Number(d.docId) !== pageRef.current ? Number(d.docId) : null;
    const idle = !readOnly && !busy;
    switch (d.type) {
      case "markii:location":
        return showSelection(false);
      case "markii:select":
        if (!nodeId) return;
        leaveInspector();
        fromFrame.current = true;
        if (elsewhere !== null) void openDocument(elsewhere, null, nodeId).catch(() => {});
        else if (d.add) select(nodeId, "toggle");
        else setSelectedId(nodeId);
        return;
      case "markii:drag-start": {
        const offer = (root: PageNode, ids: string[]) => {
          const types = ids.flatMap((id) => find(root, id)?.node.type ?? []);
          moving.current = ids;
          tellFrame({ type: "markii:slots", ids, parents: types.length === ids.length ? dropParents(root, types, blocks, ids) : [] });
        };
        if (!nodeId || !tree || !idle) return tellFrame({ type: "markii:cancel" });
        leaveInspector();
        grabbed.current = null;
        moving.current = [];
        // Dragging one of several selected blocks drags them all.
        if (elsewhere === null && multi.length > 1 && multi.includes(nodeId)) return offer(tree, multi);
        fromFrame.current = true;
        if (elsewhere !== null) return void openDocument(elsewhere, null, nodeId).then((doc) => offer(doc.tree, [nodeId]), () => {});
        setSelectedId(nodeId);
        return offer(tree, [nodeId]);
      }
      case "markii:drag-end":
        moving.current = [];
        grabbed.current = null;
        return;
      case "markii:drop": {
        const item = grabbed.current;
        const ids = moving.current;
        moving.current = [];
        grabbed.current = null;
        if (!tree || !idle || typeof d.parentId !== "string") return;
        const place: DropPlace = { parentId: d.parentId, refId: typeof d.refId === "string" ? d.refId : null, after: d.after === true };
        const at = dropPoint(tree, place);
        if (!at) return;
        if (item) {
          if (item.kind === "saved") void pasteNodes([item.block.node], `Saved block "${item.label}"`, at);
          else void add(item.kind === "block" ? item.type : "section", item.kind === "preset" ? item.preset : undefined, at);
          return;
        }
        const moves = ids.length ? planBulkMove(tree, ids, at.parentId, at.index) : null;
        if (!moves || staysPut(tree, moves)) return;
        const what = ids.length === 1 ? label(find(tree, ids[0])!.node) : `${ids.length} elements`;
        void moveMany(moves).then((ok) => ok && announce(`${what} moved. Undo with Ctrl+Z.`));
        return;
      }
      case "markii:open-text": {
        const node = tree && nodeId ? find(tree, nodeId)?.node : null;
        if (!node) return;
        const words = idle && previewLang === defaultLanguage ? typeableText(node, blocks) : null;
        if (words) return tellFrame({ type: "markii:edit-text", nodeId, text: words.text, max: words.max });
        inspectorPart(":is(textarea, input, select)")?.focus();
        return;
      }
      case "markii:text": {
        const node = tree && nodeId ? find(tree, nodeId)?.node : null;
        const words = node && typeableText(node, blocks);
        if (!node || !words || readOnly || typeof d.text !== "string" || !d.text.trim() || d.text === words.text) return;
        const text = d.text.trim().slice(0, words.max);
        void run(() => setNodeProps({ siteId: sid, pageId: pid, nodeId: node.id, props: { [words.prop]: text } }), "builder.setProps");
        return;
      }
      case "markii:key":
        if (typeof d.key === "string") shortcut({ key: d.key, mod: d.mod === true, shift: d.shift === true, alt: d.alt === true });
        return;
      case "markii:do": {
        if (d.what === "parent") {
          const parent = tree && find(tree, selectedId)?.parent;
          if (!parent) return;
          fromFrame.current = true;
          setSelectedId(parent.id);
        } else if (d.what === "ask") askAgent();
        else if (d.what === "fields") inspectorPart(":is(textarea, input, select)")?.focus();
        else if (d.what === "duplicate" && idle) void duplicateSelection();
        else if (d.what === "remove" && idle) void removeSelection();
      }
    }
  };
  useEffect(() => {
    onFrameRef.current = onFrame;
  });
  // A drag that began on the page and was let go out here: the page may never hear of it.
  useEffect(() => {
    const letGo = (e: PointerEvent) => {
      if (!moving.current.length || grabbed.current || (e.type === "pointermove" && e.buttons !== 0)) return;
      moving.current = [];
      tellFrame({ type: "markii:cancel" });
    };
    window.addEventListener("pointerup", letGo);
    window.addEventListener("pointermove", letGo);
    return () => {
      window.removeEventListener("pointerup", letGo);
      window.removeEventListener("pointermove", letGo);
    };
  }, [tellFrame]);

  // ---------- render ----------

  if (loadError) return <ErrorState title="Editor unavailable" message={loadError} />;
  if (!registry || !design) return <p className="p-6 text-sm text-muted">Loading the editor…</p>;
  if (!started) {
    return (
      <p className="p-6 text-sm text-muted">
        {onHold
          ? "This site has no design yet, and one cannot be started while account writes are on hold."
          : "This site has no design yet, and your role cannot start one. Ask an owner, administrator or developer."}
      </p>
    );
  }

  /** With the preview widened, the properties come back for as long as something is selected. */
  const inspecting = !wide || multi.length > 1 || (selected !== null && selected.type !== "root");

  const saveText =
    saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved to draft" : saveState === "error" ? "Last change not saved" : null;

  return (
    <div className="flex h-[calc(100dvh-8rem)] min-h-[600px] flex-col overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface">
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-foreground">{site.name}</p>
          <p className="text-xs text-muted">
            {saveText ? <span className={saveState === "error" ? "text-error-text" : undefined}>{saveText} · </span> : null}
            {started.hasUnpublishedChanges ? "Unpublished changes" : started.publishedVersion ? `Live: version ${started.publishedVersion}` : "Not published yet"}
          </p>
        </div>
        <DeviceSwitcher value={breakpoint} onChange={setBreakpoint} />
        <Button
          variant="ghost"
          className="gap-1 px-2 py-1 text-xs"
          aria-pressed={wide}
          title={wide ? "Show the tools beside the preview again" : "Hide the tools, so the preview has the whole width"}
          onClick={() => setWide((w) => !w)}
        >
          {wide ? <Minimize2 aria-hidden className="h-4 w-4" /> : <Maximize2 aria-hidden className="h-4 w-4" />}
          {wide ? "Show tools" : "Larger preview"}
        </Button>
        {extraLanguages.length > 0 ? (
          <select
            aria-label="Preview language"
            className="rounded-[var(--radius-control)] border border-border bg-surface px-2 py-1 text-xs text-foreground"
            value={previewLang}
            onChange={(e) => setPreviewLang(e.target.value)}
          >
            <option value={defaultLanguage}>{defaultLanguage}</option>
            {extraLanguages.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        ) : null}
        <Button variant="ghost" aria-label="Undo" disabled={readOnly || busy || undoStack.length === 0} onClick={() => void undo()}>
          <Undo2 className="h-4 w-4" />
        </Button>
        <Button variant="ghost" aria-label="Redo" disabled={readOnly || busy || redoStack.length === 0} onClick={() => void redo()}>
          <Redo2 className="h-4 w-4" />
        </Button>
        <Button variant="secondary" onClick={() => setDialog("history")}>
          History
        </Button>
        {site.storefrontUrl ? (
          <ButtonLink variant="secondary" href={site.storefrontUrl} target="_blank" rel="noopener noreferrer">
            View live
          </ButtonLink>
        ) : null}
        <Button disabled={readOnly || busy} onClick={() => setDialog("publish")}>
          Publish
        </Button>
      </div>

      {lock.active || agentBusy ? (
        <div className="flex items-center justify-between gap-3 border-b border-warning-border bg-warning-bg px-3 py-2 text-sm text-warning-text" role="status">
          <span>The brand agent is editing this design — the preview updates as it works. Stop it to make your own changes.</span>
          {canEdit ? (
            <Button
              variant="secondary"
              className="shrink-0 px-2.5 py-1 text-xs"
              onClick={() => {
                setStopSignal((n) => n + 1);
                void stopAgent();
              }}
            >
              Stop agent
            </Button>
          ) : null}
        </div>
      ) : null}
      {!canEdit ? (
        <div className="border-b border-border bg-hover px-3 py-2 text-sm text-muted" role="status">
          {onHold
            ? "You can view this design but not change it while account writes are on hold."
            : "You can view this design but not change it. Editing needs an owner, administrator or developer role."}
        </div>
      ) : null}
      {error ? (
        <div className="flex items-center justify-between gap-3 border-b border-border bg-error-bg px-3 py-2 text-sm text-error-text" role="alert">
          <span>{error}</span>
          <button type="button" className="underline" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      ) : null}

      <div
        className={`grid min-h-0 flex-1 ${wide ? (inspecting ? "grid-cols-[minmax(0,1fr)_300px]" : "grid-cols-1") : tab === "agent" ? "grid-cols-[360px_minmax(0,1fr)_300px]" : "grid-cols-[280px_minmax(0,1fr)_320px]"}`}
      >
        {/* Left */}
        {/* Hidden, never unmounted: a reply keeps streaming and a draft message is kept. */}
        <aside className={`${wide ? "hidden" : "flex"} min-h-0 flex-col border-r border-border`} aria-label="Editor tools">
          <div
            className="flex border-b border-border"
            role="tablist"
            aria-label="Editor tools"
            onKeyDown={(e) => {
              const i = TABS.indexOf(tab);
              const next =
                e.key === "ArrowRight" ? TABS[(i + 1) % TABS.length]
                : e.key === "ArrowLeft" ? TABS[(i - 1 + TABS.length) % TABS.length]
                : e.key === "Home" ? TABS[0]
                : e.key === "End" ? TABS[TABS.length - 1]
                : null;
              if (!next) return;
              e.preventDefault();
              setTab(next);
              document.getElementById(`editor-tab-${next}`)?.focus();
            }}
          >
            {TABS.map((t) => (
              <button
                key={t}
                id={`editor-tab-${t}`}
                type="button"
                role="tab"
                aria-selected={tab === t}
                aria-controls="editor-tabpanel"
                tabIndex={tab === t ? 0 : -1}
                onClick={() => setTab(t)}
                className={`flex-1 px-2 py-2 text-xs font-medium capitalize ${tab === t ? "border-b-2 border-brand text-foreground" : "text-muted hover:text-foreground"}`}
              >
                {t}
              </button>
            ))}
          </div>
          <div id="editor-tabpanel" className="min-h-0 flex-1 overflow-y-auto" role="tabpanel" aria-labelledby={`editor-tab-${tab}`}>
            {/* Kept mounted so a reply keeps streaming while the merchant looks at another tab. */}
            <div hidden={tab !== "agent"}>
              <BrandChat
                siteId={sid}
                canEdit={canEdit}
                onHold={onHold}
                context={agentContext}
                onToolResult={onAgentTool}
                onStop={stopAgent}
                onBusyChange={onAgentBusy}
                stopSignal={stopSignal}
                about={selectedLabel}
                onClearAbout={() => setSelectedId(null)}
                request={chatRequest}
                onRequestTaken={() => setChatRequest(null)}
                focusSignal={focusChat}
                onApplied={onStoreChanged}
              />
            </div>
            {tab === "layers" && tree ? (
              <LayerTree
                root={tree}
                registry={blocks}
                selection={selection}
                onSelect={select}
                announce={announce}
                disabled={readOnly || busy}
                onMove={async (nodeId, parentId, index) =>
                  Boolean(await run(() => moveNode({ siteId: sid, pageId: pid, nodeId, parentId, index }), "builder.moveNode"))
                }
                onMoveMany={moveMany}
              />
            ) : null}
            {tab === "add" ? (
              <AddPanel
                registry={registry}
                disabled={readOnly || busy || !tree}
                onAddBlock={(t) => void add(t)}
                onAddPreset={(p) => void add("section", p)}
                clipboard={clip ? { count: clip.nodes.length, label: clip.label } : null}
                onPaste={paste}
                onGrab={grab}
                saved={saved}
                onInsertSaved={(b) => void pasteNodes([b.node], `Saved block "${b.name}"`)}
                onDeleteSaved={async (b) => {
                  if (!(await run(() => deleteSavedBlock(sid, b.id), "builder.deleteSavedBlock", { record: false }))) return;
                  await loadSaved();
                  announce(`Deleted saved block "${b.name}". Pages that use it keep their copy.`);
                }}
              />
            ) : null}
            {tab === "pages" ? (
              <>
              <PagesPanel
                pages={started.pages}
                currentId={pageId}
                currentSeo={page?.seo ?? {}}
                disabled={readOnly || busy}
                tiers={tiers}
                translateBase={`/dashboard/websites/${site.slug}/languages`}
                onOpen={(id) => void openDocument(id, started.pages.find((x) => x.id === id)?.path ?? "/")}
                onCreate={async (handle, title) => {
                  const out = await run(() => createDesignPage(sid, handle, title), "builder.createPage");
                  const newId = (out?.result as { pageId?: number } | undefined)?.pageId;
                  if (newId) await openDocument(newId, `/pages/${handle}`);
                  return Boolean(out);
                }}
                onRename={(id, patch) => void run(() => updateDesignPage({ siteId: sid, pageId: id, ...patch }), "builder.updatePage")}
                onSetAccess={(id, requiresTierId) =>
                  void run(() => setDesignPageAccess(sid, id, requiresTierId), "builder.setPageAccess")
                }
                onDelete={(id) => void run(() => deleteDesignPage(sid, id), "builder.deletePage")}
                onRestore={(id) => void run(() => restoreDesignPage(sid, id), "builder.restorePage")}
              />
              <SharedLayoutsPanel
                templates={started.templates}
                regions={started.regions}
                currentId={pageId}
                disabled={readOnly || busy}
                translateBase={`/dashboard/websites/${site.slug}/languages`}
                onOpen={(d) => void openDocument(d.id, started.templates.some((t) => t.handle === d.handle) ? d.previewPath : null)}
                onCustomize={async (kind, handle) => {
                  const out =
                    kind === "template"
                      ? await run(() => customizeTemplate(sid, handle as TemplateHandle), "builder.customizeTemplate")
                      : await run(() => customizeRegion(sid, handle as RegionHandle), "builder.customizeRegion");
                  const id = out?.result?.pageId;
                  if (!id) return;
                  const preview = kind === "template" ? started.templates.find((t) => t.handle === handle)?.previewPath ?? null : null;
                  await openDocument(id, preview);
                }}
                onReset={async (id) => {
                  if (!(await run(() => deleteDesignPage(sid, id), "builder.deletePage"))) return;
                  // The reset document is gone from the draft; go back to the home page.
                  const home = started.pages.find((p) => p.handle === "home");
                  if (id === pageId && home) await openDocument(home.id, null);
                }}
                onRestore={async (id) => {
                  if (!(await run(() => restoreDesignPage(sid, id), "builder.restorePage"))) return;
                  // Back in the draft: open it, as Customize does.
                  const template = started.templates.find((t) => t.id === id);
                  await openDocument(id, template ? template.previewPath : null);
                }}
              />
              </>
            ) : null}
            {tab === "theme" ? (
              <>
              <ThemePanel
                themeId={started.themeId}
                tokens={started.tokens}
                contrast={started.contrast}
                registry={registry}
                disabled={readOnly || busy}
                onTheme={(id) => void run(() => setDesignTheme(sid, id), "builder.setTheme")}
                onTokens={(patch) => void run(() => setDesignTokens(sid, patch), "builder.setThemeTokens")}
                customCss={started.customCss}
                canWriteCode={canEdit}
                onCustomCss={async (css) => {
                  let problems: string[] = [];
                  const out = await run(() => setCustomCss(sid, css), "builder.setCustomCss", {
                    onError: (error) => {
                      problems = validationProblems(error) ?? [];
                    },
                  });
                  return out ? [] : problems;
                }}
                headHtml={started.headHtml}
                canWriteScripts={canEdit && canWriteScripts}
                onHeadCode={async (html) => {
                  const out = await run(() => setHeadCode(sid, html), "builder.setHeadCode");
                  return out ? (out.result?.removed ?? []) : null;
                }}
              />
              <ThemePackagePanel
                siteId={sid}
                canEdit={canEdit}
                onHold={onHold}
                disabled={readOnly || busy}
                onReplaced={async () => {
                  setUndoStack([]);
                  setRedoStack([]);
                  await refresh();
                  reloadFrame();
                }}
                onCopyScripts={async (html) =>
                  Boolean(await run(() => setHeadCode(sid, html), "builder.setHeadCode"))
                }
              />
              </>
            ) : null}
          </div>
        </aside>

        {/* Preview */}
        <section className="flex min-h-0 min-w-0 justify-center bg-hover p-3" aria-label="Live preview">
          {frameSrc ? (
            <PreviewFrame
              ref={frameRef}
              title={`Preview of ${site.name}`}
              src={frameSrc}
              breakpoint={breakpoint}
              onLoad={() => showSelection(false)}
              onScale={setFrameScale}
              tools={<PreviewModeSwitcher value={mode} canEdit={canEdit} onChange={setMode} />}
            />
          ) : (
            <p className="self-center text-sm text-muted">
              {onHold ? "The preview is unavailable while account writes are on hold." : "Preparing the preview…"}
            </p>
          )}
        </section>

        {/* Inspector */}
        <aside data-editor-inspector className={`${inspecting ? "" : "hidden "}min-h-0 overflow-y-auto border-l border-border`} aria-label="Inspector">
          <AskAiContext
            value={
              readOnly
                ? null
                : (property, text) => {
                    setChatRequest({ property, text });
                    askAgent();
                  }
            }
          >
          {wide ? (
            <div className="flex justify-end border-b border-border px-2 py-1">
              <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setSelectedId(null)}>
                Close
              </Button>
            </div>
          ) : null}
          {multi.length > 1 && tree ? (
            <MultiInspector
              labels={multi.map((id) => label(find(tree, id)!.node))}
              disabled={readOnly || busy}
              onDuplicate={() => void duplicateSelection()}
              onCopy={() => copySelection(false)}
              onRemove={() => void removeSelection()}
              onClear={() => setSelectedId(null)}
            />
          ) : (
          <Inspector
            node={selected}
            block={selected ? blocks.get(selected.type) : undefined}
            breakpoint={breakpoint}
            onBreakpoint={setBreakpoint}
            disabled={readOnly || busy}
            data={pickers}
            paths={registry.data}
            scopes={nodeScopes(page ? { kind: page.kind, handle: page.handle } : null, tree, selected?.id ?? null)}
            onBindings={(bindings) =>
              selected && void run(() => setNodeBindings({ siteId: sid, pageId: pid, nodeId: selected.id, bindings }), "builder.setBinding")
            }
            onVisibility={(when) =>
              selected && void run(() => setNodeVisibility({ siteId: sid, pageId: pid, nodeId: selected.id, when }), "builder.setVisibility")
            }
            onProps={(props, unset) =>
              selected && void run(() => setNodeProps({ siteId: sid, pageId: pid, nodeId: selected.id, props, unset }), "builder.setProps")
            }
            onStyles={(styles) =>
              selected && void run(() => setNodeStyles({ siteId: sid, pageId: pid, nodeId: selected.id, breakpoint, styles }), "builder.setStyles")
            }
            onCustomClass={(customClass) =>
              selected && void run(() => setNodeCustomClass({ siteId: sid, pageId: pid, nodeId: selected.id, customClass }), "builder.setCustomClass")
            }
            onIntent={(intent) =>
              selected && void run(() => setNodeProps({ siteId: sid, pageId: pid, nodeId: selected.id, props: {}, intent }), "builder.setProps")
            }
            onDuplicate={async () => {
              if (!selected) return;
              const out = await run(() => duplicateNode({ siteId: sid, pageId: pid, nodeId: selected.id }), "builder.duplicateNode");
              const nodeId = (out?.result as { nodeId?: string } | undefined)?.nodeId;
              if (nodeId) {
                setSelectedId(nodeId);
                announce("Duplicated.");
              }
            }}
            onRemove={() => void removeSelection()}
            onCopy={() => copySelection(false)}
            onSaveBlock={saveSelectedBlock}
          />
          )}
          </AskAiContext>
        </aside>
      </div>

      {/* What is being dragged from the Add tab, beside the pointer. Moved by hand: a render per pixel would be the whole editor. */}
      <div
        ref={ghostRef}
        aria-hidden
        style={{ display: "none" }}
        className="pointer-events-none fixed left-0 top-0 z-50 max-w-56 truncate rounded-[var(--radius-control)] bg-brand px-2 py-1 text-xs font-medium text-on-brand shadow-lg"
      />

      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement.text}
        {announcement.n % 2 ? "\u00a0" : ""}
      </p>

      <PublishDialog
        open={dialog === "publish"}
        site={sid}
        hasUnpublishedChanges={started.hasUnpublishedChanges}
        tiers={tiers}
        onSelectNode={(documentId, nodeId) => {
          const path =
            started.pages.find((p) => p.id === documentId)?.path ??
            started.templates.find((t) => t.id === documentId)?.previewPath ??
            started.regions.find((r) => r.id === documentId)?.previewPath ??
            null;
          void openDocument(documentId, path, nodeId);
        }}
        onClose={() => setDialog(null)}
        onPublish={async (note) => Boolean(await run(() => publishDesign(sid, note || undefined), "builder.publish", { record: false }))}
        onDiscard={async () => {
          const ok = Boolean(await run(() => discardDesignDraft(sid), "builder.discardDraft", { record: false }));
          if (ok) {
            setUndoStack([]);
            setRedoStack([]);
          }
          return ok;
        }}
      />
      <HistoryDialog
        open={dialog === "history"}
        site={sid}
        tiers={tiers}
        onSelectNode={(documentId, nodeId) => {
          const path =
            started.pages.find((p) => p.id === documentId)?.path ??
            started.templates.find((t) => t.id === documentId)?.previewPath ??
            started.regions.find((r) => r.id === documentId)?.previewPath ??
            null;
          void openDocument(documentId, path, nodeId);
        }}
        onClose={() => setDialog(null)}
        onRestore={async (version) => {
          const ok = Boolean(await run(() => restoreDesignVersion(sid, version), "builder.restoreVersion", { record: false }));
          if (ok) {
            setUndoStack([]);
            setRedoStack([]);
          }
          return ok;
        }}
      />
    </div>
  );
}
