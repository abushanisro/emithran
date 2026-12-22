'use client';

import { useVirtualizer } from '@tanstack/react-virtual';
import dynamic from 'next/dynamic';
import React, {
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  useRef,
} from 'react';
import { flushSync } from 'react-dom';

const BOMItemThumbnail = dynamic(
  () => import('./BOMItemThumbnail').then((m) => m.BOMItemThumbnail),
  { ssr: false, loading: () => null },
);
import { toast } from 'sonner';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import {
  Edit2,
  Trash2,
  Plus,
  ChevronDown,
  ChevronRight,
  FileText,
  Box,
  GripVertical,
  Info,
  Layers,
  Layers3,
  Package,
  Search,
  StarGlyph,
  X,
} from '@/components/ui/icons';
import { Input } from '@/components/ui/input';

import { TableSkeleton } from '@/components/ui/loading-skeleton';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  useStarredBOMItems,
  useToggleBOMItemStar,
} from '@/lib/api/hooks/useBOMItemStars';
import {
  useBOMItems,
  deleteBOMItem,
  updateBOMItem,
  updateBOMItemsSortOrder,
  type BOMItem,
} from '@/lib/api/hooks/useBOMItems';
import { ADD_LABEL, addableUnder } from '@/lib/bom/add-under';
import { dropIntent, type DropIntent } from '@/lib/bom/drop-intent';
import { BOM_TOTAL_CURRENCY, moneyOf, shownCostOf } from '@/lib/bom/item-cost';
import { modelPartsOf } from '@/lib/bom/model-parts';
import { rowFacts } from '@/lib/bom/row-summary';
import {
  foldSpecifications,
  isSpecGroupId,
  SPEC_GROUP,
  specGroupId,
} from '@/lib/bom/spec-group';
import {
  deletionOrder,
  namesInWords,
  selectionState,
  toggleAll,
  toggleOne,
} from '@/lib/bom/selection';
import {
  filterTree,
  highlightParts,
  matchesQuery,
  visibleTreeRows,
} from '@/lib/bom/tree-rows';

import { useQueryClient } from '@tanstack/react-query';

import { BOMItemType } from '@/lib/types/bom.types';

interface BOMItemsFlatProps {
  bomId: string;
  onEditItem: (item: BOMItem) => void;
  onViewItem?: (item: BOMItem, viewType?: '2d' | '3d') => void;
  onAddChildItem?: (parentId: string, childType: BOMItemType) => void;
  totalCost?: number;
  totalCostCurrency?: string;
  toolbarActions?: React.ReactNode;
  expandAll?: boolean;
}

const WINDOW_FROM = 200;
const ROW_ESTIMATE_PX = 56;

function scrollParentOf(node: HTMLElement): HTMLElement | null {
  for (let at = node.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      at.scrollHeight > at.clientHeight
    )
      return at;
  }
  return null;
}

interface TreeNode extends BOMItem {
  children: TreeNode[];
  depth: number;
}

const TYPE_ORDER: Record<string, number> = {
  assembly: 0,
  sub_assembly: 1,
  child_part: 2,
  specification: 3,
};

function sortNodes(nodes: TreeNode[]): void {
  nodes.sort((a, b) => {
    const aTypeOrder = TYPE_ORDER[a.itemType] ?? 3;
    const bTypeOrder = TYPE_ORDER[b.itemType] ?? 3;
    if (aTypeOrder !== bTypeOrder) return aTypeOrder - bTypeOrder;

    const aSortOrder = a.sortOrder || 0;
    const bSortOrder = b.sortOrder || 0;

    if (aSortOrder > 0 && bSortOrder > 0 && aSortOrder !== bSortOrder)
      return aSortOrder - bSortOrder;
    if (aSortOrder > 0 && bSortOrder === 0) return -1;
    if (bSortOrder > 0 && aSortOrder === 0) return 1;

    const aCreated = new Date(a.createdAt).getTime();
    const bCreated = new Date(b.createdAt).getTime();
    if (aCreated !== bCreated) return aCreated - bCreated;

    return a.name.localeCompare(b.name);
  });

  nodes.forEach((node) => {
    if (node.children.length > 0) sortNodes(node.children);
  });
}

function levelOf(item: { bomLevel?: string; itemType: string }): string {
  const own = item.bomLevel?.trim() ?? '';
  return own.length > 0 ? own : getDefaultBomLevel(item.itemType);
}

function getDefaultBomLevel(itemType: string): string {
  switch (itemType) {
    case 'assembly':
      return 'L0';
    case 'sub_assembly':
      return 'L1';
    case 'child_part':
      return 'L2';
    case 'specification':
      return 'L2';
    default:
      return 'L0';
  }
}

interface TypeStyle {
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
  accent: string;
  line: string;
  tint: string;
  badge: string;
  icon: string;
}
const SPECIFICATION_STYLE: TypeStyle = {
  label: 'Specification',
  Icon: FileText,
  accent: 'border-l-4 border-l-muted-foreground/40',
  line: 'border-muted-foreground/40',
  tint: '',
  badge: 'text-muted-foreground',
  icon: 'text-muted-foreground',
};
const TYPE_STYLE: Record<string, TypeStyle> = {
  assembly: {
    label: 'Assembly',
    Icon: Layers,
    accent: 'border-l-4 border-l-emerald-500',
    line: 'border-emerald-500',
    tint: 'bg-emerald-500/[0.04]',
    badge: 'text-emerald-700 dark:text-emerald-400',
    icon: 'text-emerald-600 dark:text-emerald-400',
  },
  sub_assembly: {
    label: 'Sub-Assembly',
    Icon: Layers3,
    accent: 'border-l-4 border-l-blue-500',
    line: 'border-blue-500',
    tint: 'bg-blue-500/[0.04]',
    badge: 'text-blue-700 dark:text-blue-400',
    icon: 'text-blue-600 dark:text-blue-400',
  },
  child_part: {
    label: 'Child Part',
    Icon: Box,
    accent: 'border-l-4 border-l-yellow-400',
    line: 'border-yellow-400',
    tint: '',
    badge: 'text-yellow-800 dark:text-yellow-300',
    icon: 'text-yellow-600 dark:text-yellow-400',
  },
  specification: SPECIFICATION_STYLE,
};
const LEGEND_TYPES = ['assembly', 'sub_assembly', 'child_part'] as const;
const SELECT_BOX =
  'border-muted-foreground/60 data-[state=checked]:border-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground';
const SELECT_ALL_BOX = `${SELECT_BOX} relative data-[state=indeterminate]:[&_svg]:hidden data-[state=indeterminate]:after:absolute data-[state=indeterminate]:after:left-1/2 data-[state=indeterminate]:after:top-1/2 data-[state=indeterminate]:after:h-0.5 data-[state=indeterminate]:after:w-2.5 data-[state=indeterminate]:after:-translate-x-1/2 data-[state=indeterminate]:after:-translate-y-1/2 data-[state=indeterminate]:after:rounded data-[state=indeterminate]:after:bg-primary-foreground data-[state=indeterminate]:after:content-['']`;

function typeStyleOf(type: string): TypeStyle {
  if (type === SPEC_GROUP) return SPECIFICATION_STYLE;
  return (
    TYPE_STYLE[type] ?? {
      label: type,
      Icon: Package,
      accent: 'border-l-4 border-l-border',
      line: 'border-border',
      tint: '',
      badge: 'text-muted-foreground',
      icon: 'text-muted-foreground',
    }
  );
}

function getItemTypeBadge(type: string): React.ReactElement {
  const style = typeStyleOf(type);
  return (
    <span className={`shrink-0 text-[11px] font-medium leading-none ${style.badge}`}>
      {style.label}
    </span>
  );
}

function getChildType(parentType: string): BOMItemType | null {
  switch (parentType) {
    case 'assembly':
      return BOMItemType.SUB_ASSEMBLY;
    case 'sub_assembly':
      return BOMItemType.CHILD_PART;
    default:
      return null;
  }
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String((error as { message: unknown }).message);
  }
  return 'An unexpected error occurred';
}

const costOf = shownCostOf;
const money = moneyOf;

export function BOMItemsFlat({
  bomId,
  onEditItem,
  onViewItem,
  onAddChildItem,
  totalCost,
  totalCostCurrency,
  toolbarActions,
  expandAll = false,
}: BOMItemsFlatProps) {
  const { data, isLoading, refetch } = useBOMItems(bomId);
  const queryClient = useQueryClient();

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<BOMItem | null>(null);
  const [expandedItems, setExpandedItems] = useState<Set<string>>(new Set());
  const [draggedItem, setDraggedItem] = useState<BOMItem | null>(null);
  const [dragOverItem, setDragOverItem] = useState<string | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const [detailItem, setDetailItem] = useState<BOMItem | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);

  const items = data?.items ?? [];

  const buildTree = useCallback((flatItems: BOMItem[]): TreeNode[] => {
    if (flatItems.length === 0) return [];

    const itemMap = new Map<string, TreeNode>();
    const roots: TreeNode[] = [];

    flatItems.forEach((item) =>
      itemMap.set(item.id, { ...item, children: [], depth: 0 }),
    );

    flatItems.forEach((item) => {
      const node = itemMap.get(item.id)!;

      if (item.parentItemId?.trim()) {
        const parent = itemMap.get(item.parentItemId);
        if (parent) {
          parent.children.push(node);
          node.depth = parent.depth + 1;
        } else {
          console.warn(
            `Parent ${item.parentItemId} not found for item ${item.name}, treating as root`,
          );
          roots.push(node);
        }
      } else {
        roots.push(node);
      }
    });

    sortNodes(roots);

    return foldSpecifications(roots, (parent, specs) => ({
      ...parent,
      id: specGroupId(parent.id),
      name: 'Specifications',
      partNumber: '',
      parentItemId: parent.id,
      itemType: SPEC_GROUP as unknown as BOMItem['itemType'],
      depth: parent.depth + 1,
      children: specs.map((spec) => ({ ...spec, depth: parent.depth + 2 })),
    }));
  }, []);

  const treeData = useMemo(
    () => buildTree(items),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      items.length,
      items
        .map(
          (i) =>
            `${i.id}-${i.parentItemId}-${i.itemType}-${i.bomLevel}-${i.updatedAt}-${i.createdAt}-${i.sortOrder}-${i.computedCost ?? ''}-${i.computedCostCurrency ?? ''}-${i.file3dPath ?? ''}-${i.thumbnailUrl?.length ?? 0}`,
        )
        .join(','),
      buildTree,
    ],
  );

  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const search = query.trim();
  const { data: starredIds } = useStarredBOMItems(bomId);
  const starred = useMemo(() => new Set(starredIds ?? []), [starredIds]);
  const toggleStar = useToggleBOMItemStar(bomId);
  const [starredOnly, setStarredOnly] = useState(false);
  const filtered = useMemo(
    () =>
      search || starredOnly
        ? filterTree(
            treeData,
            (n) =>
              (!search || matchesQuery(search, n.name, n.partNumber)) &&
              (!starredOnly || starred.has(n.id)),
          )
        : null,
    [treeData, search, starredOnly, starred],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))
      )
        return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);
  const marked = (text: string): React.ReactNode =>
    search
      ? highlightParts(text, search).map(([part, hit], i) =>
          hit ? (
            <mark
              key={i}
              className="rounded-sm bg-yellow-200 px-0.5 text-foreground dark:bg-yellow-500/40"
            >
              {part}
            </mark>
          ) : (
            part
          ),
        )
      : text;

  useEffect(() => {
    if (items.length === 0) return;

    const rootAssemblies = new Set(
      items
        .filter((item) => item.itemType === 'assembly' && !item.parentItemId?.trim())
        .map((item) => item.id),
    );

    setExpandedItems((prev) => {
      if (
        prev.size === rootAssemblies.size &&
        [...prev].every((id) => rootAssemblies.has(id))
      )
        return prev;
      return rootAssemblies;
    });
  }, [items.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const madeItems = items.filter((i) => i.itemType !== 'specification');

  const parentIds = new Set(
    items.map((i) => i.parentItemId?.trim()).filter((id): id is string => !!id),
  );
  const branchIds = items.filter((i) => parentIds.has(i.id)).map((i) => i.id);
  const allExpanded =
    branchIds.length > 0 && branchIds.every((id) => expandedItems.has(id));
  const toggleExpandAll = () => {
    setExpandedItems(allExpanded ? new Set() : new Set(branchIds));
  };
  const openedOnce = useRef<Set<string>>(new Set());
  const branchKey = branchIds.join('|');
  useEffect(() => {
    if (!expandAll) return;
    const fresh = branchKey
      .split('|')
      .filter((id) => id !== '' && !openedOnce.current.has(id));
    if (fresh.length === 0) return;
    fresh.forEach((id) => openedOnce.current.add(id));
    setExpandedItems((open) => new Set([...open, ...fresh]));
  }, [expandAll, branchKey]);

  const toggleExpand = (itemId: string) => {
    setExpandedItems((prev) => {
      const next = new Set(prev);
      next.has(itemId) ? next.delete(itemId) : next.add(itemId);
      return next;
    });
  };

  const handleDeleteClick = (item: BOMItem) => {
    setItemToDelete(item);
    setDeleteDialogOpen(true);
  };
  const handleAddChild = (item: BOMItem, childType: BOMItemType) => {
    if (onAddChildItem) onAddChildItem(item.id, childType);
  };

  const handleDeleteConfirm = async () => {
    if (!itemToDelete) return;
    try {
      await deleteBOMItem(itemToDelete.id);
      toast.success(`"${itemToDelete.name}" has been deleted successfully from the BOM.`);
      refetch();
    } catch (error: unknown) {
      const msg = getErrorMessage(error);
      let friendly = 'Failed to delete item. Please try again.';
      if (msg.includes('permission'))
        friendly = 'You do not have permission to delete this item.';
      else if (msg.includes('network'))
        friendly = 'Network error. Please check your connection and try again.';
      else if (msg.includes('dependency'))
        friendly = 'Cannot delete: remove child items first.';
      else if (msg.includes('not found'))
        friendly = 'Item not found. It may have already been deleted.';
      else friendly = `Failed to delete item: ${msg}`;
      toast.error(friendly, { duration: 6000 });
    } finally {
      setDeleteDialogOpen(false);
      setItemToDelete(null);
    }
  };

  const selectedItems = items.filter((item) => selected.has(item.id));
  const onlySelected = selectedItems.length === 1 ? selectedItems[0] : undefined;

  const handleBulkDeleteConfirm = async () => {
    setIsBulkDeleting(true);
    const deleted: BOMItem[] = [];
    const failed: { item: BOMItem; reason: string }[] = [];
    for (const item of deletionOrder(items, selected)) {
      try {
        await deleteBOMItem(item.id);
        deleted.push(item);
      } catch (error: unknown) {
        failed.push({ item, reason: getErrorMessage(error) });
      }
    }
    if (deleted.length > 0)
      toast.success(
        `${deleted.length} ${deleted.length === 1 ? 'item' : 'items'} deleted from the BOM: ${namesInWords(deleted.map((i) => i.name))}.`,
      );
    if (failed.length > 0) {
      toast.error(
        `${failed.length} ${failed.length === 1 ? 'item' : 'items'} could not be deleted: ${namesInWords(failed.map((f) => f.item.name))}. ${failed[0]?.reason ?? ''}`,
        { duration: 8000 },
      );
    }
    setSelected(new Set(failed.map((f) => f.item.id)));
    setBulkDeleteOpen(false);
    setIsBulkDeleting(false);
    void refetch();
  };

  const dragCardRef = useRef<HTMLDivElement>(null);
  const expandTimer = useRef<number | null>(null);
  const lastDropAt = useRef(0);
  const isDragging = draggedItem !== null;

  const clearExpandTimer = () => {
    if (expandTimer.current !== null) {
      window.clearTimeout(expandTimer.current);
      expandTimer.current = null;
    }
  };
  const resetDrag = () => {
    clearExpandTimer();
    setDraggedItem(null);
    setDragOverItem(null);
  };

  const handleDragStart = (e: React.DragEvent, item: BOMItem) => {
    if (isUpdating) {
      e.preventDefault();
      return;
    }
    e.stopPropagation();
    flushSync(() => {
      setDraggedItem(item);
      setDragOverItem(null);
    });
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', item.id);
    if (dragCardRef.current) e.dataTransfer.setDragImage(dragCardRef.current, 16, 16);
  };

  const handleDragEnd = () => {
    resetDrag();
  };

  const handleDragOver = (e: React.DragEvent, target: BOMItem) => {
    if (!draggedItem) return;
    const intent = dropIntent(draggedItem, target, items);
    if (dragOverItem !== target.id) {
      setDragOverItem(target.id);
      clearExpandTimer();
      if (
        intent.kind === 'into' &&
        !expandedItems.has(target.id) &&
        items.some((c) => c.parentItemId === target.id)
      ) {
        expandTimer.current = window.setTimeout(() => {
          setExpandedItems((prev) => new Set(prev).add(target.id));
        }, 700);
      }
    }
    if (intent.kind === 'none' || intent.kind === 'invalid') return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleDrop = async (e: React.DragEvent, target: BOMItem) => {
    e.preventDefault();
    e.stopPropagation();
    lastDropAt.current = Date.now();
    const dragged = draggedItem;
    resetDrag();
    if (!dragged || isUpdating || dragged.id !== e.dataTransfer.getData('text/plain'))
      return;

    const intent: DropIntent = dropIntent(dragged, target, items);
    if (intent.kind === 'none') return;
    if (intent.kind === 'invalid') {
      toast.error('Not moved', { description: intent.label, duration: 4000 });
      return;
    }

    try {
      setIsUpdating(true);

      if (intent.kind === 'reorder') {
        const siblings = items
          .filter(
            (i) =>
              i.parentItemId === dragged.parentItemId && i.itemType === dragged.itemType,
          )
          .sort((a, b) => a.sortOrder - b.sortOrder);
        const withoutDragged = siblings.filter((i) => i.id !== dragged.id);
        withoutDragged.splice(
          withoutDragged.findIndex((i) => i.id === target.id),
          0,
          dragged,
        );
        await updateBOMItemsSortOrder(
          withoutDragged.map((item, index) => ({ id: item.id, sortOrder: index })),
        );
        toast.success(`Reordered “${dragged.name}”`, {
          description: `now before “${target.name}”`,
          duration: 3000,
        });
      } else if (intent.kind === 'swap') {
        await updateBOMItem(dragged.id, { sortOrder: target.sortOrder });
        await updateBOMItem(target.id, { sortOrder: dragged.sortOrder });
        toast.success('Assemblies reordered', {
          description: `${dragged.name} ↔ ${target.name}`,
          duration: 3000,
        });
      } else {
        await updateBOMItem(dragged.id, {
          parentItemId: intent.parentId,
          bomLevel: intent.bomLevel,
          itemType: dragged.itemType,
        });
        setExpandedItems((prev) => new Set(prev).add(intent.parentId));
        toast.success(`Moved “${dragged.name}”`, {
          description: `into “${target.name}”`,
          duration: 3000,
        });
      }

      void queryClient.invalidateQueries({ queryKey: ['bom-items'] });
      await refetch();
    } catch (error: unknown) {
      const msg = getErrorMessage(error);
      toast.error('Failed to move item', {
        description: msg || 'Please try again.',
        duration: 5000,
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const actionButton =
    'h-7 w-7 rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground';
  const formatCost = (cost: number | undefined, currency?: string): string =>
    money(cost, currency) ?? '—';
  const costHidden = isDragging
    ? ''
    : 'group-hover:invisible group-focus-within:invisible pointer-coarse:invisible';
  const actionsShown = isDragging
    ? ''
    : 'group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100';

  const renderSpecGroup = (
    node: TreeNode,
    depth: number,
    guides: boolean[],
    isLast: boolean,
    path: TreeNode[],
    windowAt?: { index: number; measure: (row: HTMLTableRowElement | null) => void },
  ): React.ReactElement => {
    const open = expandedItems.has(node.id);
    const count = node.children.length;
    const style = typeStyleOf(SPEC_GROUP);
    const lineOf = (n: TreeNode | undefined) => typeStyleOf(n?.itemType ?? '').line;
    return (
      <tr
        key={node.id}
        ref={windowAt?.measure}
        data-index={windowAt?.index}
        aria-level={depth + 1}
        aria-expanded={open}
        data-testid="specification-group"
        onClick={() => {
          toggleExpand(node.id);
        }}
        className="group cursor-pointer border-b transition-colors hover:bg-accent"
      >
        <td className={`p-0 ${style.accent}`}>
          <div className="flex min-h-11 min-w-0 items-stretch pr-2">
            <span className="w-6 shrink-0" aria-hidden="true" />
            <span className="w-7 shrink-0" aria-hidden="true" />
            <span className="w-7 shrink-0" aria-hidden="true" />
            {guides.map((continues, i) => (
              <span key={i} className="relative w-5 shrink-0" aria-hidden="true">
                {continues && (
                  <span
                    className={`absolute inset-y-0 left-1/2 border-l-2 ${lineOf(path[i + 1])}`}
                  />
                )}
              </span>
            ))}
            {depth > 0 && (
              <span className="relative w-5 shrink-0" aria-hidden="true">
                <span
                  className={`absolute left-1/2 top-0 border-l-2 ${style.line} ${isLast ? 'h-[calc(50%+1px)]' : 'h-full'}`}
                />
                <span
                  className={`absolute left-1/2 top-1/2 w-2.5 border-t-2 ${style.line}`}
                />
              </span>
            )}
            <span className="flex w-6 shrink-0 items-center justify-center">
              <Button
                variant="ghost"
                size="icon"
                className="h-5 w-5 rounded-sm"
                aria-label={
                  open
                    ? `Close the specifications of ${path.at(-1)?.name ?? 'the assembly'}`
                    : `Open the specifications of ${path.at(-1)?.name ?? 'the assembly'}`
                }
                onClick={(e) => {
                  e.stopPropagation();
                  toggleExpand(node.id);
                }}
              >
                {open ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
              </Button>
            </span>
            <span
              className="flex w-16 shrink-0 items-center justify-center"
              aria-hidden="true"
            >
              <FileText className={`h-5 w-5 ${style.icon}`} />
            </span>
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="text-[13px] font-medium text-foreground">
                Specifications
              </span>
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {count} {count === 1 ? 'document' : 'documents'}
              </span>
            </div>
          </div>
        </td>
        <td className="max-w-0 px-2 py-0">
          <div className="truncate text-[13px] leading-5 text-muted-foreground">
            Documents this assembly lists (no 3D body) · not costed
          </div>
        </td>
        <td className="py-0 pl-2 pr-4" />
      </tr>
    );
  };

  const renderRow = (
    item: TreeNode,
    depth: number,
    guides: boolean[] = [],
    isLast = true,
    path: TreeNode[] = [],
    windowAt?: { index: number; measure: (row: HTMLTableRowElement | null) => void },
  ): React.ReactElement => {
    if (item.itemType === (SPEC_GROUP as string))
      return renderSpecGroup(item, depth, guides, isLast, path, windowAt);
    const hasChildren = item.children.length > 0;
    const madeChildren = item.children.filter((c) => !isSpecGroupId(c.id)).length;
    const isExpanded = expandedItems.has(item.id);
    const isDraggedOver = dragOverItem === item.id;
    const isBeingDragged = draggedItem?.id === item.id;
    const childType = getChildType(item.itemType);
    const style = typeStyleOf(item.itemType);
    const parts = modelPartsOf<BOMItem>(item);
    const rowCost = costOf(item);
    const facts = rowFacts(item, levelOf(item));
    const isStarred = starred.has(item.id);
    const isSelected = selected.has(item.id);
    const lineOf = (node: TreeNode | undefined) => typeStyleOf(node?.itemType ?? '').line;
    const overIntent =
      isDraggedOver && draggedItem ? dropIntent(draggedItem, item, items) : null;
    const dropClass = !overIntent
      ? ''
      : overIntent.kind === 'into'
        ? 'bg-primary/10 [&>td]:shadow-[inset_0_2px_0_0_hsl(var(--primary)),inset_0_-2px_0_0_hsl(var(--primary))]'
        : overIntent.kind === 'reorder' || overIntent.kind === 'swap'
          ? '[&>td]:shadow-[inset_0_3px_0_0_hsl(var(--primary))]'
          : overIntent.kind === 'invalid'
            ? 'bg-destructive/5 [&>td]:shadow-[inset_0_2px_0_0_hsl(var(--destructive)),inset_0_-2px_0_0_hsl(var(--destructive))]'
            : '';

    return (
      <tr
        key={item.id}
        ref={windowAt?.measure}
        data-index={windowAt?.index}
        aria-level={depth + 1}
        aria-expanded={hasChildren ? isExpanded : undefined}
        aria-selected={isSelected}
        draggable={!isUpdating}
        onDragStart={(e) => {
          handleDragStart(e, item);
        }}
        onDragEnd={handleDragEnd}
        onDragOver={(e) => {
          handleDragOver(e, item);
        }}
        onDrop={(e) => {
          void handleDrop(e, item);
        }}
        onClick={(e) => {
          if (isDragging || Date.now() - lastDropAt.current < 300) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (
            (e.target as HTMLElement).closest(
              'button, a, input, select, textarea, [role="button"]',
            )
          )
            return;
          e.stopPropagation();
          onViewItem?.(item);
        }}
        className={[
          'group border-b transition-colors',
          isDragging
            ? ''
            : 'hover:relative hover:z-[1] hover:bg-accent hover:shadow-[inset_1px_0_0_hsl(var(--border)),inset_-1px_0_0_hsl(var(--border)),0_1px_2px_0_rgb(60_64_67/0.3),0_1px_3px_1px_rgb(60_64_67/0.15)]',
          isBeingDragged ? 'bg-muted/40 opacity-40' : '',
          dropClass,
          isUpdating ? 'cursor-wait opacity-75' : 'cursor-pointer',
          dropClass ? '' : isSelected ? 'bg-primary/10' : style.tint,
        ].join(' ')}
      >
        <td className={`p-0 ${style.accent}`}>
          <div className="flex min-h-14 min-w-0 items-stretch pr-2">
            <span className="flex w-6 shrink-0 items-center justify-center">
              <GripVertical
                className={`h-3.5 w-3.5 cursor-grab active:cursor-grabbing transition-opacity ${
                  isBeingDragged
                    ? 'text-primary'
                    : 'text-muted-foreground/60 opacity-0 group-hover:opacity-100'
                }`}
                aria-hidden="true"
              />
            </span>
            <span className="flex w-7 shrink-0 items-center justify-center">
              <Checkbox
                checked={isSelected}
                onCheckedChange={() => {
                  setSelected((prev) => toggleOne(item.id, prev));
                }}
                onClick={(e) => {
                  e.stopPropagation();
                }}
                aria-label={`Select ${item.name}`}
                className={SELECT_BOX}
              />
            </span>
            <span className="flex w-7 shrink-0 items-center justify-center">
              <button
                type="button"
                aria-pressed={isStarred}
                aria-label={isStarred ? `Unstar ${item.name}` : `Star ${item.name}`}
                title={isStarred ? 'Starred' : 'Not starred'}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleStar.mutate({ bomItemId: item.id, starred: !isStarred });
                }}
                className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <StarGlyph
                  className={`h-[18px] w-[18px] ${isStarred ? 'fill-yellow-400 text-yellow-500' : 'text-muted-foreground/50 group-hover:text-muted-foreground'}`}
                  aria-hidden="true"
                />
              </button>
            </span>
            {guides.map((continues, i) => (
              <span key={i} className="relative w-5 shrink-0" aria-hidden="true">
                {continues && (
                  <span
                    className={`absolute inset-y-0 left-1/2 border-l-2 ${lineOf(path[i + 1])}`}
                  />
                )}
              </span>
            ))}
            {depth > 0 && (
              <span className="relative w-5 shrink-0" aria-hidden="true">
                <span
                  className={`absolute left-1/2 top-0 border-l-2 ${style.line} ${isLast ? 'h-[calc(50%+1px)]' : 'h-full'}`}
                />
                <span
                  className={`absolute left-1/2 top-1/2 w-2.5 border-t-2 ${style.line}`}
                />
              </span>
            )}
            <div className="flex min-w-0 flex-1 items-center gap-2 py-1">
              <span className="relative flex w-5 shrink-0 items-center justify-center self-stretch">
                {hasChildren ? (
                  <>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="relative z-[1] h-5 w-5 rounded-sm"
                      aria-label={
                        isExpanded ? `Collapse ${item.name}` : `Expand ${item.name}`
                      }
                      onClick={() => {
                        toggleExpand(item.id);
                      }}
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                    </Button>
                    {isExpanded && (
                      <span
                        className={`absolute bottom-0 left-1/2 top-[calc(50%+10px)] border-l-2 ${lineOf(item.children[0])}`}
                        aria-hidden="true"
                      />
                    )}
                  </>
                ) : null}
              </span>
              {item.itemType !== 'specification' &&
              (item.file3dPath || item.file2dPath || parts.length > 0) ? (
                <BOMItemThumbnail
                  item={item}
                  parts={parts}
                  size="sm"
                  onClick={() => onViewItem?.(item, item.file3dPath ? '3d' : '2d')}
                />
              ) : (
                <span
                  className="flex h-12 w-16 shrink-0 items-center justify-center"
                  aria-hidden="true"
                >
                  <style.Icon className={`h-5 w-5 ${style.icon}`} />
                </span>
              )}
              <div className="min-w-0">
                <div className="flex min-w-0 flex-wrap items-center gap-x-1.5">
                  <span
                    className="min-w-0 break-words text-[13px] font-medium leading-5 text-foreground"
                    title={item.name}
                  >
                    {marked(item.name)}
                  </span>
                  {getItemTypeBadge(item.itemType)}
                  {hasChildren && (
                    <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                      {madeChildren} {madeChildren === 1 ? 'item' : 'items'}
                    </span>
                  )}
                  {overIntent && overIntent.kind !== 'none' && (
                    <span
                      role="status"
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium leading-none shadow-sm ${
                        overIntent.kind === 'invalid'
                          ? 'bg-destructive text-destructive-foreground'
                          : 'bg-primary text-primary-foreground'
                      }`}
                    >
                      {overIntent.label}
                    </span>
                  )}
                  {item.parentItemId &&
                    items.some(
                      (o) => o.id === item.parentItemId && o.parentItemId === item.id,
                    ) && (
                      <Badge
                        variant="destructive"
                        className="h-4 shrink-0 px-1.5 text-[10px]"
                      >
                        Circular Ref
                      </Badge>
                    )}
                </div>
              </div>
            </div>
          </div>
        </td>
        <td className="max-w-0 px-2 py-0">
          <div
            className="truncate text-[13px] leading-5"
            title={[item.partNumber, ...facts].filter(Boolean).join(' · ')}
          >
            {item.partNumber && (
              <span className="text-foreground">{marked(item.partNumber)}</span>
            )}
            {item.partNumber && facts.length > 0 && (
              <span className="text-muted-foreground"> — </span>
            )}
            <span className="text-muted-foreground">{facts.join(' · ')}</span>
          </div>
        </td>
        <td className="relative whitespace-nowrap py-0 pl-2 pr-4 text-right">
          {item.itemType === 'specification' ? (
            <span
              className={`text-[13px] ${costHidden}`}
              title="A specification is a document listed in the assembly: it is not costed"
            />
          ) : (
            <span
              className={`text-[13px] font-medium tabular-nums ${costHidden}`}
              title="Cost"
            >
              {formatCost(rowCost.amount, rowCost.currency)}
            </span>
          )}
          <div
            className={`pointer-events-none absolute inset-y-0 right-0 flex items-center justify-end gap-0.5 bg-accent pl-2 pr-2 opacity-0 transition-opacity pointer-coarse:bg-card ${actionsShown}`}
          >
            {item.file2dPath && (
              <Button
                variant="ghost"
                size="icon"
                className={actionButton}
                onClick={() => onViewItem?.(item, '2d')}
                title="View 2D Drawing"
                aria-label="View 2D Drawing"
              >
                <FileText className="h-3.5 w-3.5" />
              </Button>
            )}
            {item.file3dPath && (
              <Button
                variant="ghost"
                size="icon"
                className={actionButton}
                onClick={() => onViewItem?.(item, '3d')}
                title="View 3D Model"
                aria-label="View 3D Model"
              >
                <Box className="h-3.5 w-3.5" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              className={actionButton}
              onClick={() => {
                setDetailItem(item);
              }}
              title="Part details"
              aria-label="Part details"
            >
              <Info className="h-3.5 w-3.5" />
            </Button>
            {childType && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={actionButton}
                    title="Add under this item"
                    aria-label={`Add under ${item.name}`}
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  onClick={(e) => {
                    e.stopPropagation();
                  }}
                >
                  {addableUnder(item.itemType).map((type) => {
                    const TypeIcon =
                      type === BOMItemType.SPECIFICATION
                        ? FileText
                        : type === BOMItemType.SUB_ASSEMBLY
                          ? Layers3
                          : Box;
                    return (
                      <DropdownMenuItem
                        key={type}
                        className="gap-2"
                        onSelect={() => {
                          handleAddChild(item, type);
                        }}
                      >
                        <TypeIcon className="h-3.5 w-3.5" />
                        {ADD_LABEL[type]}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button
              variant="ghost"
              size="icon"
              className={actionButton}
              onClick={() => {
                onEditItem(item);
              }}
              title="Edit"
              aria-label="Edit"
            >
              <Edit2 className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              onClick={() => handleDeleteClick(item)}
              title="Delete"
              aria-label="Delete"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </td>
      </tr>
    );
  };

  const rowsTree = filtered ? filtered.nodes : treeData;
  const rowsExpanded = filtered
    ? new Set([...expandedItems, ...filtered.expand])
    : expandedItems;
  const treeRows = visibleTreeRows(rowsTree, rowsExpanded);
  const shownIds = treeRows.map((r) => r.node.id).filter((id) => !isSpecGroupId(id));
  const allState = selectionState(shownIds, selected);

  const large = treeRows.length > WINDOW_FROM;
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollParent, setScrollParent] = useState<HTMLElement | null>(null);
  const windowed = large && scrollParent !== null;
  const [listTop, setListTop] = useState(0);
  useLayoutEffect(() => {
    if (!large || !listRef.current) return;
    const parent = scrollParentOf(listRef.current);
    setScrollParent(parent);
    const place = () => {
      if (!listRef.current) return;
      if (!parent) return;
      const top =
        listRef.current.getBoundingClientRect().top -
        parent.getBoundingClientRect().top +
        parent.scrollTop;
      setListTop((was) => (Math.abs(was - top) > 0.5 ? top : was));
    };
    place();
    const watch = new ResizeObserver(place);
    if (parent) watch.observe(parent);
    return () => {
      watch.disconnect();
    };
  }, [large]);
  const rowWindow = useVirtualizer({
    count: treeRows.length,
    enabled: windowed,
    getScrollElement: () => scrollParent,
    estimateSize: () => ROW_ESTIMATE_PX,
    overscan: 12,
    scrollMargin: listTop,
    getItemKey: (index) => treeRows[index]?.node.id ?? index,
  });
  const visibleRows = (): React.ReactNode[] => {
    if (!windowed)
      return treeRows.map((r) => renderRow(r.node, r.depth, r.guides, r.isLast, r.path));
    const shown = rowWindow.getVirtualItems();
    const before = (shown[0]?.start ?? listTop) - listTop;
    const after = rowWindow.getTotalSize() - ((shown.at(-1)?.end ?? listTop) - listTop);
    return [
      before > 0 ? (
        <tr key="window-before" aria-hidden style={{ height: before }} />
      ) : null,
      ...shown.flatMap((v) => {
        const r = treeRows[v.index];
        return r
          ? [
              renderRow(r.node, r.depth, r.guides, r.isLast, r.path, {
                index: v.index,
                measure: rowWindow.measureElement,
              }),
            ]
          : [];
      }),
      after > 0 ? <tr key="window-after" aria-hidden style={{ height: after }} /> : null,
    ];
  };

  const toolbarClass =
    'mb-3 flex flex-wrap items-center gap-1 border-b pb-2.5 pt-1.5 pr-4';
  const actionsOnly = toolbarActions ? (
    <div className={toolbarClass}>
      <div className="flex flex-wrap items-center gap-1">{toolbarActions}</div>
    </div>
  ) : null;
  const totalLabel = formatCost(totalCost, totalCostCurrency ?? BOM_TOTAL_CURRENCY);

  if (isLoading) {
    return (
      <>
        {actionsOnly}
        <div className="p-3">
          <TableSkeleton rows={6} columns={5} label="Loading BOM items..." />
        </div>
      </>
    );
  }

  if (items.length === 0) {
    return (
      <>
        {actionsOnly}
        <div className="p-4">
          <EmptyState
            title="No items yet"
            description={
              'Start adding items to your BOM by clicking the "Add BOM" button above.'
            }
            className="rounded-lg border border-dashed"
          />
        </div>
      </>
    );
  }

  const renderedIds = new Set<string>();
  const collectIds = (nodes: TreeNode[]) =>
    nodes.forEach((n) => {
      renderedIds.add(n.id);
      collectIds(n.children);
    });
  collectIds(treeData);
  const orphanedItems = items.filter((item) => !renderedIds.has(item.id));

  if (orphanedItems.length > 0) {
    console.warn(
      'Orphaned items found:',
      orphanedItems.map((i) => ({ name: i.name, id: i.id, parentId: i.parentItemId })),
    );
  }

  return (
    <>
      <div className={toolbarClass}>
        <div className="relative w-full sm:w-auto sm:min-w-[14rem] sm:max-w-sm sm:flex-1">
          <Search
            className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            ref={searchRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setQuery('');
                e.currentTarget.blur();
              }
            }}
            placeholder="Search part"
            aria-label="Search the BOM by name or part number"
            className="h-9 rounded-full border-transparent bg-muted pl-11 pr-14 text-sm shadow-none transition-shadow focus-visible:border-transparent focus-visible:bg-card focus-visible:shadow-md focus-visible:ring-0"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                searchRef.current?.focus();
              }}
              className="absolute right-3 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 rounded border bg-card px-1.5 font-mono text-[10px] text-muted-foreground">
              /
            </kbd>
          )}
        </div>
        {filtered && (
          <span
            className="px-1 text-xs tabular-nums text-muted-foreground"
            aria-live="polite"
          >
            {filtered.matches.size} of {madeItems.length}{' '}
            {madeItems.length === 1 ? 'item' : 'items'}
          </span>
        )}
        <span className="mx-1 hidden h-5 w-px bg-border sm:block" aria-hidden="true" />
        {toolbarActions && (
          <div className="flex flex-wrap items-center gap-1">{toolbarActions}</div>
        )}
        {toolbarActions && (
          <span className="mx-1 hidden h-5 w-px bg-border sm:block" aria-hidden="true" />
        )}
        <Button
          variant="ghost"
          size="sm"
          className="h-9 gap-1 rounded-full px-3 text-xs text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
          onClick={toggleExpandAll}
        >
          {allExpanded ? (
            <>
              <ChevronRight className="h-3.5 w-3.5" /> Collapse all
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" /> Expand all
            </>
          )}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={starredOnly}
          className={`h-9 gap-1 rounded-full px-3 text-xs ${
            starredOnly
              ? 'bg-yellow-400/15 text-yellow-800 hover:bg-yellow-400/25 dark:text-yellow-300'
              : 'text-muted-foreground hover:bg-foreground/10 hover:text-foreground'
          }`}
          onClick={() => {
            setStarredOnly((on) => !on);
          }}
        >
          <StarGlyph
            className={`h-3.5 w-3.5 ${starredOnly ? 'fill-yellow-400 text-yellow-500' : ''}`}
            aria-hidden="true"
          />{' '}
          Starred
          <span className="tabular-nums opacity-70">{starred.size}</span>
        </Button>
        <span className="ml-auto whitespace-nowrap text-xs tabular-nums text-muted-foreground">
          {madeItems.length} {madeItems.length === 1 ? 'item' : 'items'} · Total cost{' '}
          <span className="font-semibold text-foreground">{totalLabel}</span>
        </span>
      </div>
      <div
        className="-mt-3 flex min-h-10 flex-wrap items-center gap-1 border-b py-1 pl-1 pr-4"
        role="toolbar"
        aria-label="Selected items"
      >
        <span className="w-6 shrink-0" aria-hidden="true" />
        <span className="flex w-7 shrink-0 items-center justify-center">
          <Checkbox
            checked={
              allState === 'all' ? true : allState === 'some' ? 'indeterminate' : false
            }
            onCheckedChange={() => {
              setSelected((prev) => toggleAll(shownIds, prev));
            }}
            aria-label={
              allState === 'all'
                ? 'Clear the selection of the items shown'
                : 'Select every item shown'
            }
            title={allState === 'all' ? 'Clear selection' : 'Select all'}
            className={SELECT_ALL_BOX}
          />
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
          disabled={!onlySelected}
          onClick={() => {
            if (onlySelected) onEditItem(onlySelected);
          }}
          aria-label="Edit the selected item"
          title={
            onlySelected
              ? `Edit ${onlySelected.name}`
              : selectedItems.length > 1
                ? 'Select one item to edit'
                : 'Select an item to edit'
          }
        >
          <Edit2 className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          disabled={selectedItems.length === 0}
          onClick={() => {
            setBulkDeleteOpen(true);
          }}
          aria-label="Delete the selected items"
          title={
            selectedItems.length === 0
              ? 'Select items to delete'
              : `Delete ${selectedItems.length} selected`
          }
        >
          <Trash2 className="h-4 w-4" />
        </Button>
        {selectedItems.length > 0 ? (
          <>
            <span
              className="px-1 text-xs font-medium tabular-nums text-foreground"
              aria-live="polite"
            >
              {selectedItems.length} selected
            </span>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 rounded-full px-3 text-xs text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
              onClick={() => {
                setSelected(new Set());
              }}
            >
              Clear
            </Button>
          </>
        ) : (
          <span className="px-1 text-xs text-muted-foreground">
            Tick items to edit or delete them
          </span>
        )}
      </div>
      {draggedItem &&
        (() => {
          const s = typeStyleOf(draggedItem.itemType);
          return (
            <div
              ref={dragCardRef}
              aria-hidden="true"
              className={`pointer-events-none fixed left-0 top-[-1000px] flex w-72 items-center gap-2.5 rounded-lg border bg-popover px-3 py-2 text-popover-foreground shadow-lg ${s.accent}`}
            >
              <s.Icon className={`h-4 w-4 shrink-0 ${s.icon}`} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {draggedItem.name}
                </span>
                <span className="block truncate font-mono text-[11px] text-muted-foreground">
                  {(draggedItem.partNumber ?? '') === ''
                    ? s.label
                    : draggedItem.partNumber}
                </span>
              </span>
              {getItemTypeBadge(draggedItem.itemType)}
            </div>
          );
        })()}
      <div
        ref={listRef}
        className="overflow-x-auto"
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null))
            setDragOverItem(null);
        }}
      >
        <table
          role="treegrid"
          aria-label="BOM items"
          className="w-full min-w-[720px] table-fixed border-collapse text-sm"
        >
          <colgroup>
            <col className="w-[42%]" />
            <col />
            <col className="w-32" />
          </colgroup>
          <thead className="sr-only">
            <tr>
              <th scope="col">Item</th>
              <th scope="col">Part number and details</th>
              <th scope="col">Unit cost and actions</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows()}
            {filtered?.matches.size === 0 && (
              <tr>
                <td
                  colSpan={3}
                  className="px-3 py-6 text-center text-xs text-muted-foreground"
                >
                  {search ? (
                    <>
                      No {starredOnly ? 'starred ' : ''}item matches &ldquo;{search}
                      &rdquo; by name or part number.{' '}
                      <button
                        type="button"
                        className="font-medium text-primary hover:underline"
                        onClick={() => {
                          setQuery('');
                        }}
                      >
                        Clear search
                      </button>
                    </>
                  ) : (
                    <>
                      No starred items yet: click the star on a row to star it.{' '}
                      <button
                        type="button"
                        className="font-medium text-primary hover:underline"
                        onClick={() => {
                          setStarredOnly(false);
                        }}
                      >
                        Show all items
                      </button>
                    </>
                  )}
                </td>
              </tr>
            )}
            {orphanedItems.length > 0 && (
              <>
                <tr>
                  <td
                    colSpan={3}
                    className="bg-warning/10 px-3 py-2 text-xs font-medium text-warning"
                  >
                    Orphaned Items (Missing Parent Reference)
                  </td>
                </tr>
                {orphanedItems.map((item) =>
                  renderRow({ ...item, children: [], depth: 0 }, 0),
                )}
              </>
            )}
          </tbody>
          <tfoot>
            <tr>
              <td
                colSpan={2}
                className="border-t py-2.5 pl-3 pr-3 text-xs text-muted-foreground"
              >
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="font-medium text-foreground">
                    {madeItems.length} {madeItems.length === 1 ? 'item' : 'items'}
                  </span>
                  {LEGEND_TYPES.map((t) => (
                    <span key={t}>
                      {typeStyleOf(t).label}{' '}
                      <span className="tabular-nums text-foreground">
                        {items.filter((i) => i.itemType === t).length}
                      </span>
                    </span>
                  ))}
                </div>
              </td>
              <td className="whitespace-nowrap border-t py-2.5 pl-2 pr-4 text-right text-xs tabular-nums">
                <span className="text-muted-foreground">Total cost</span>{' '}
                <span className="ml-1 text-sm font-semibold text-foreground">
                  {totalLabel}
                </span>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      <PartDetailSheet
        item={detailItem}
        onClose={() => {
          setDetailItem(null);
        }}
      />

      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete BOM Item</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete "{itemToDelete?.name}"? This action cannot
              be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteConfirm}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={bulkDeleteOpen}
        onOpenChange={(open) => {
          if (!isBulkDeleting) setBulkDeleteOpen(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {selectedItems.length}{' '}
              {selectedItems.length === 1 ? 'BOM item' : 'BOM items'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete{' '}
              {namesInWords(selectedItems.map((i) => `"${i.name}"`))}? This action cannot
              be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isBulkDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={isBulkDeleting}
              onClick={(e) => {
                e.preventDefault();
                void handleBulkDeleteConfirm();
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isBulkDeleting ? 'Deleting…' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b py-2 text-sm last:border-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium tabular-nums">{value || '—'}</dd>
    </div>
  );
}

function PartDetailSheet({
  item,
  onClose,
}: {
  item: BOMItem | null;
  onClose: () => void;
}) {
  const dims =
    (item?.maxLength ?? 0) > 0 || (item?.maxWidth ?? 0) > 0 || (item?.maxHeight ?? 0) > 0
      ? `${item?.maxLength || 0}×${item?.maxWidth || 0}×${item?.maxHeight || 0} mm`
      : '';
  return (
    <Sheet
      open={item !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
        {item && (
          <>
            <SheetHeader>
              <SheetTitle>{item.name}</SheetTitle>
              <SheetDescription>{item.partNumber || 'No part number'}</SheetDescription>
            </SheetHeader>
            <dl className="px-4 pb-4">
              <DetailRow label="Type" value={getItemTypeBadge(item.itemType)} />
              <DetailRow
                label="BOM level"
                value={
                  (item.bomLevel ?? '') === ''
                    ? getDefaultBomLevel(item.itemType)
                    : item.bomLevel
                }
              />
              <DetailRow
                label="Make / Buy"
                value={item.makeBuy === 'buy' ? 'Buy' : 'Make'}
              />
              <DetailRow label="Description" value={item.description} />
              <DetailRow label="Material" value={item.material} />
              <DetailRow label="Material grade" value={item.materialGrade} />
              <DetailRow
                label="Quantity"
                value={`${item.quantity}${item.unit ? ` ${item.unit}` : ''}`}
              />
              <DetailRow
                label="Annual volume"
                value={item.annualVolume?.toLocaleString()}
              />
              <DetailRow
                label="Cost"
                value={money(costOf(item).amount, costOf(item).currency) ?? ''}
              />
              <DetailRow
                label="Weight"
                value={
                  item.weight && item.weight > 0 ? `${item.weight.toFixed(3)} kg` : ''
                }
              />
              <DetailRow label="Dimensions" value={dims} />
              <DetailRow
                label="Surface area"
                value={
                  item.surfaceArea && item.surfaceArea > 0
                    ? `${(item.surfaceArea / 1000).toFixed(1)}k mm²`
                    : ''
                }
              />
              <DetailRow label="Revision" value={item.revision} />
              <DetailRow label="Lead time" value={item.leadTime} />
              <DetailRow label="Surface finish" value={item.surfaceFinish} />
              <DetailRow label="Tolerance grade" value={item.toleranceGrade} />
            </dl>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
