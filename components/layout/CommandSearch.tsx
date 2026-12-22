'use client';

import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { Fragment, useCallback, useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { DialogTitle } from '@/components/ui/dialog';
import {
  ChevronRight,
  ExternalLink,
  FolderKanban,
  Layers,
  Loader2,
  Package,
  Search,
} from '@/components/ui/icons';
import { bomApi } from '@/lib/api/bom';
import { apiClient } from '@/lib/api/client';
import { useAuthEnabledWith } from '@/lib/api/hooks/useAuthEnabled';
import { useBOMItems, type BOMItem } from '@/lib/api/hooks/useBOMItems';
import { projectsApi } from '@/lib/api/projects';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { isCommandShortcut } from '@/lib/keyboard/shortcut';
import { cn } from '@/lib/utils';

import { navGroups } from './AppSidebar';

const LIMIT = 6;
const STALE = 30_000;

type Crumb =
  | { kind: 'project'; id: string; name: string }
  | { kind: 'bom'; id: string; name: string; projectId: string };

const ITEM_TYPE_LABEL: Record<BOMItem['itemType'], string> = {
  assembly: 'Assembly',
  sub_assembly: 'Sub-assembly',
  child_part: 'Part',
  specification: 'Specification',
};

function RowEnd({
  meta,
  mono,
  folder,
}: {
  meta?: string | undefined;
  mono?: boolean;
  folder?: boolean;
}) {
  return (
    <span className="ml-auto flex shrink-0 items-center gap-2 pl-3">
      {meta && (
        <span className={cn('text-xs text-muted-foreground', mono && 'font-mono')}>
          {meta}
        </span>
      )}
      {folder && <ChevronRight className="h-4! w-4! text-muted-foreground/70" />}
    </span>
  );
}

export function CommandSearch() {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [selected, setSelected] = useState('');
  const [path, setPath] = useState<Crumb[]>([]);
  const router = useRouter();
  const { debouncedValue } = useDebounce(term.trim(), 250);

  const project = path[0]?.kind === 'project' ? path[0] : undefined;
  const bom = path[1]?.kind === 'bom' ? path[1] : undefined;
  const atRoot = path.length === 0;
  const searching = atRoot && debouncedValue.length > 0;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isCommandShortcut(e, 'k')) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const recent = useQuery({
    queryKey: ['global-search', 'recent-projects'],
    queryFn: () => projectsApi.getAll({ limit: 8 }),
    enabled: useAuthEnabledWith(open && atRoot && !debouncedValue),
    staleTime: STALE,
  });
  const searchOn = useAuthEnabledWith(open && searching);
  const projects = useQuery({
    queryKey: ['global-search', 'projects', debouncedValue],
    queryFn: () => projectsApi.getAll({ search: debouncedValue, limit: LIMIT }),
    enabled: searchOn,
    staleTime: STALE,
  });
  const boms = useQuery({
    queryKey: ['global-search', 'boms', debouncedValue],
    queryFn: () => bomApi.getAll({ search: debouncedValue, limit: LIMIT }),
    enabled: searchOn,
    staleTime: STALE,
  });
  const parts = useQuery({
    queryKey: ['global-search', 'parts', debouncedValue],
    queryFn: () =>
      apiClient.get<{ items: BOMItem[] }>(
        `/bom-items?search=${encodeURIComponent(debouncedValue)}&limit=${LIMIT}`,
      ),
    enabled: searchOn,
    staleTime: STALE,
  });
  const folderBoms = useQuery({
    queryKey: ['global-search', 'project-boms', project?.id],
    queryFn: () => bomApi.getAll({ projectId: project?.id ?? '', limit: 100 }),
    enabled: useAuthEnabledWith(open && !!project && !bom),
    staleTime: STALE,
  });
  const bomItems = useBOMItems(open ? bom?.id : undefined);

  const go = useCallback(
    (url: string) => {
      setOpen(false);
      router.push(url);
    },
    [router],
  );

  const enter = useCallback((crumbs: Crumb[]) => {
    setPath(crumbs);
    setTerm('');
    setSelected('');
  }, []);

  const openPart = useCallback(
    async (item: BOMItem) => {
      const projectId =
        bom?.id === item.bomId
          ? bom.projectId
          : (
              boms.data?.boms.find((b) => b.id === item.bomId) ??
              (await bomApi.getById(item.bomId, false))
            ).projectId;
      go(`/projects/${projectId}/bom/${item.bomId}`);
    },
    [bom, boms.data, go],
  );

  const q = term.trim().toLowerCase();
  const has = (...texts: (string | undefined)[]) =>
    !q || texts.some((t) => t?.toLowerCase().includes(q));

  const folderRows = atRoot
    ? ((searching ? projects.data?.projects : recent.data?.projects) ?? [])
    : [];
  const bomRows = atRoot
    ? searching
      ? (boms.data?.boms ?? [])
      : []
    : project && !bom
      ? (folderBoms.data?.boms ?? []).filter((b) => has(b.name, b.description))
      : [];
  const partRows = atRoot
    ? searching
      ? (parts.data?.items ?? [])
      : []
    : bom
      ? (bomItems.data?.items ?? []).filter((i) =>
          has(i.name, i.partNumber, i.description),
        )
      : [];
  const pageGroups = atRoot
    ? navGroups
        .map((g) => ({
          ...g,
          items: g.items.filter((i) => has(`${g.label} ${i.title}`)),
        }))
        .filter((g) => g.items.length > 0)
    : [];
  const here = bom ?? project;
  const openHere =
    here && !q
      ? bom
        ? {
            value: `open-bom-${bom.id}`,
            label: `Open ${bom.name}`,
            url: `/projects/${bom.projectId}/bom/${bom.id}`,
          }
        : {
            value: `open-project-${here.id}`,
            label: `Open ${here.name}`,
            url: `/projects/${here.id}`,
          }
      : undefined;

  const rowValues = [
    ...(openHere ? [openHere.value] : []),
    ...folderRows.map((p) => `project-${p.id}`),
    ...bomRows.map((b) => `bom-${b.id}`),
    ...partRows.map((i) => `part-${i.id}`),
    ...pageGroups.flatMap((g) => g.items.map((i) => `page-${i.url}`)),
  ];
  const highlighted = rowValues.includes(selected) ? selected : (rowValues[0] ?? '');
  const loading =
    (searching && (projects.isFetching || boms.isFetching || parts.isFetching)) ||
    (atRoot && !debouncedValue && recent.isFetching) ||
    (!!project && !bom && folderBoms.isFetching) ||
    (!!bom && bomItems.isFetching);
  const nothing = rowValues.length === (openHere ? 1 : 0);

  const placeholder = bom
    ? `Filter parts in ${bom.name} · ⌫ to go up`
    : project
      ? `Filter BOMs in ${project.name} · ⌫ to go up`
      : 'Search a folder, BOM name, part number or page…';

  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setOpen(true);
        }}
        className="h-8 w-9 justify-center gap-2 px-0 font-normal text-muted-foreground shadow-none md:w-72 md:justify-start md:px-3"
        aria-label="Search projects, BOMs and parts"
      >
        <Search className="h-4 w-4 shrink-0" />
        <span className="hidden md:inline">Search BOMs, parts, folders…</span>
        <kbd className="pointer-events-none ml-auto hidden h-5 select-none items-center gap-1 rounded border bg-muted px-1.5 font-mono text-[10px] font-medium md:inline-flex">
          <span className="text-xs">⌘</span>K
        </kbd>
      </Button>

      <CommandDialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) {
            setTerm('');
            setPath([]);
          }
        }}
        shouldFilter={false}
        value={highlighted}
        onValueChange={setSelected}
      >
        <DialogTitle className="sr-only">Search projects, BOMs and parts</DialogTitle>
        <CommandInput
          placeholder={placeholder}
          value={term}
          onValueChange={setTerm}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && term === '' && path.length > 0) {
              e.preventDefault();
              enter(path.slice(0, -1));
            }
          }}
        />

        <nav
          aria-label="Folder path"
          className="flex min-h-9 flex-wrap items-center gap-1 border-b bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
        >
          <button
            type="button"
            onClick={() => {
              enter([]);
            }}
            className={cn(
              'rounded px-1.5 py-0.5 hover:bg-accent hover:text-foreground',
              atRoot && 'font-medium text-foreground',
            )}
          >
            All folders
          </button>
          {path.map((c, i) => (
            <Fragment key={c.id}>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
              <button
                type="button"
                onClick={() => {
                  enter(path.slice(0, i + 1));
                }}
                className={cn(
                  'flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-accent hover:text-foreground',
                  i === path.length - 1 && 'font-medium text-foreground',
                )}
              >
                {c.kind === 'project' ? (
                  <FolderKanban className="h-3.5 w-3.5" />
                ) : (
                  <Layers className="h-3.5 w-3.5" />
                )}
                {c.name}
              </button>
            </Fragment>
          ))}
        </nav>

        <CommandList className="max-h-[420px]">
          {loading && nothing ? (
            <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />{' '}
              {atRoot && !searching ? 'Loading…' : 'Searching…'}
            </div>
          ) : nothing ? (
            <div className="py-6 text-center text-sm text-muted-foreground">
              {q
                ? `Nothing matches “${term.trim()}”.`
                : bom
                  ? 'This BOM has no parts yet.'
                  : project
                    ? 'This folder has no BOMs yet.'
                    : 'No folders yet.'}
            </div>
          ) : null}

          {openHere && (
            <CommandGroup>
              <CommandItem
                value={openHere.value}
                onSelect={() => {
                  go(openHere.url);
                }}
              >
                <ExternalLink className="mr-2 h-4 w-4 text-muted-foreground" />
                <span className="truncate">{openHere.label}</span>
                <RowEnd meta="Open page" />
              </CommandItem>
            </CommandGroup>
          )}

          {folderRows.length > 0 && (
            <CommandGroup heading={searching ? 'Folders' : 'Recent folders'}>
              {folderRows.map((p) => (
                <CommandItem
                  key={p.id}
                  value={`project-${p.id}`}
                  onSelect={() => {
                    enter([{ kind: 'project', id: p.id, name: p.name }]);
                  }}
                >
                  <FolderKanban className="mr-2 h-4 w-4 text-muted-foreground" />
                  <span className="truncate">{p.name}</span>
                  <RowEnd folder />
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {bomRows.length > 0 && (
            <CommandGroup heading={project ? 'BOMs in this folder' : 'BOMs'}>
              {bomRows.map((b) => (
                <CommandItem
                  key={b.id}
                  value={`bom-${b.id}`}
                  onSelect={() => {
                    if (project) {
                      enter([
                        project,
                        { kind: 'bom', id: b.id, name: b.name, projectId: b.projectId },
                      ]);
                    } else {
                      go(`/projects/${b.projectId}/bom/${b.id}`);
                    }
                  }}
                >
                  <Layers className="mr-2 h-4 w-4 text-muted-foreground" />
                  <span className="truncate">{b.name}</span>
                  <RowEnd meta={`${b.totalItems} items`} folder={!!project} />
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {partRows.length > 0 && (
            <CommandGroup heading={bom ? 'Parts in this BOM' : 'Parts'}>
              {partRows.map((item) => (
                <CommandItem
                  key={item.id}
                  value={`part-${item.id}`}
                  onSelect={() => {
                    void openPart(item);
                  }}
                >
                  <Package className="mr-2 h-4 w-4 text-muted-foreground" />
                  <span className="truncate">{item.name}</span>
                  {bom && (
                    <span className="ml-2 shrink-0 text-[11px] text-muted-foreground">
                      {ITEM_TYPE_LABEL[item.itemType]}
                    </span>
                  )}
                  <RowEnd meta={item.partNumber} mono />
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {pageGroups.map((group) => (
            <CommandGroup key={group.label} heading={`Pages · ${group.label}`}>
              {group.items.map((item) => (
                <CommandItem
                  key={item.url}
                  value={`page-${item.url}`}
                  onSelect={() => {
                    go(item.url);
                  }}
                >
                  <item.icon className="mr-2 h-4 w-4 text-muted-foreground" />
                  {item.title}
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
        </CommandList>
      </CommandDialog>
    </>
  );
}
