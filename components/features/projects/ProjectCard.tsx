import { format, formatDistanceToNow } from 'date-fns';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ArrowRight, Pencil, Settings, Trash2 } from '@/components/ui/icons';
import type { Project } from '@/lib/api/projects';

import { OwnerAvatar, ProjectPicture } from './project-visuals';

export interface ProjectCardProps {
  project: Project;
  ownerAvatarUrl?: string | undefined;
  statusBadge: React.ReactNode;
  onEdit: () => void;
  onDelete: () => void;
  onOpen: () => void;
}

export function ProjectCard({
  project,
  ownerAvatarUrl,
  statusBadge,
  onEdit,
  onDelete,
  onOpen,
}: ProjectCardProps) {
  const href = `/projects/${project.id}`;

  return (
    <article className="group flex flex-col gap-3">
      <div className="relative aspect-[16/10] overflow-hidden rounded-2xl border bg-gradient-to-br from-muted/70 to-muted/20">
        <Link
          href={href}
          aria-label={`Open ${project.name}`}
          className="absolute inset-0 z-0 flex items-center justify-center"
        >
          <ProjectPicture
            thumbnailUrl={project.thumbnailUrl}
            className="transition-transform duration-300 group-hover:scale-[1.03]"
          />
        </Link>
        <div className="pointer-events-none absolute left-3 top-3 z-10">
          {statusBadge}
        </div>
        <div className="absolute right-3 top-3 z-10 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8 bg-background/90 text-muted-foreground backdrop-blur"
              >
                <Settings className="h-4 w-4" />
                <span className="sr-only">Open menu for {project.name}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuItem onSelect={onOpen}>
                <ArrowRight className="mr-2 h-4 w-4 text-muted-foreground" />
                Open Project
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onEdit}>
                <Pencil className="mr-2 h-4 w-4 text-muted-foreground" />
                Edit
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:bg-destructive/10 focus:text-destructive"
                onSelect={onDelete}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="flex items-start gap-3">
        <OwnerAvatar name={project.ownerName} photoUrl={ownerAvatarUrl} />
        <div className="min-w-0 flex-1">
          <Link
            href={href}
            className="block truncate font-semibold text-foreground hover:text-primary hover:underline"
            title={project.name}
          >
            {project.name}
          </Link>
          <p
            className="truncate text-sm text-muted-foreground"
            title={`Created ${format(new Date(project.createdAt), 'MMM d, yyyy')}`}
          >
            {project.ownerName ? `${project.ownerName} · ` : ''}Edited{' '}
            {formatDistanceToNow(new Date(project.updatedAt), { addSuffix: true })}
          </p>
        </div>
      </div>
    </article>
  );
}
