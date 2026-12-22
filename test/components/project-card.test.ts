import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  ProjectCard,
  type ProjectCardProps,
} from '@/components/features/projects/ProjectCard';
import type { Project } from '@/lib/api/projects';

const PROJECT: Project = {
  id: 'p1',
  name: 'Forged parts',
  description: 'Drawing and CAD in; cycle time out',
  status: 'draft',
  country: 'United States',
  state: 'California',
  industry: 'automotive',
  estimatedAnnualVolume: 10000,
  targetBomCost: 0.18,
  targetBomCostCurrency: 'USD',
  createdAt: '2026-11-27T10:00:00Z',
  updatedAt: new Date().toISOString(),
  bomCount: 5,
  bomItemCount: 21,
  ownerId: 'u1',
  ownerName: 'Forge Works Demo',
};

const render = (project: Partial<Project> = {}, props: Partial<ProjectCardProps> = {}) =>
  renderToStaticMarkup(
    createElement(ProjectCard, {
      project: { ...PROJECT, ...project },
      statusBadge: 'Draft',
      onEdit: () => undefined,
      onDelete: () => undefined,
      onOpen: () => undefined,
      ...props,
    }),
  );

describe('ProjectCard', () => {
  it('opens the project from its picture and its name, and shows the owner and when it was last edited', () => {
    const html = render();
    expect(html).toContain('href="/projects/p1"');
    expect(html).toContain('aria-label="Open Forged parts"');
    expect(html).toMatch(/Forge Works Demo · Edited less than a minute ago/);
  });

  it("shows the project's picture when it has one, and a placeholder when it has none", () => {
    expect(render({ thumbnailUrl: 'data:image/png;base64,AAAA' })).toContain(
      'src="data:image/png;base64,AAAA"',
    );
    expect(render()).not.toContain('<img');
  });

  it("stands the owner's initials in for a photo, and shows no description, location or figures", () => {
    const html = render();
    expect(html).toContain('>FW<');
    for (const text of [
      'Drawing and CAD in',
      'automotive',
      'California',
      'BOMs',
      'Annual volume',
      'Target BOM cost',
      'Actual cost',
      'Savings',
      'Set up',
    ])
      expect(html).not.toContain(text);
  });

  it('keeps the actions: the menu for the project', () => {
    expect(render()).toContain('Open menu for Forged parts');
  });
});
