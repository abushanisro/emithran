'use client';

import { apiClient } from '@/lib/api/client';

import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from 'react';

type OriginalDownloadLinkProps = Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  'href' | 'download' | 'onClick'
> & {
  fileUrl: string;
  bomItemId?: string | undefined;
  children: ReactNode;
};

export function OriginalDownloadLink({
  fileUrl,
  bomItemId,
  children,
  ...anchor
}: OriginalDownloadLinkProps) {
  const onClick = async (e: MouseEvent<HTMLAnchorElement>) => {
    if (!bomItemId) return;
    e.preventDefault();
    try {
      const { url } = await apiClient.get<{ url: string }>(
        `/bom-items/${bomItemId}/file-url/original`,
      );
      window.location.assign(url);
    } catch {
      window.location.assign(fileUrl);
    }
  };
  return (
    <a
      {...anchor}
      href={fileUrl}
      download
      onClick={(e) => {
        void onClick(e);
      }}
    >
      {children}
    </a>
  );
}
