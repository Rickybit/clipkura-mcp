/** Raw row shapes as returned by node:sqlite for the items and projects tables. */
import type { ItemKind, ItemStatus, ProjectStatus } from '../types.js';

export interface RawItemRow {
  id: number;
  kind: ItemKind;
  title: string;
  body: string;
  url: string | null;
  canonical_url: string | null;
  author: string | null;
  memo: string | null;
  source_date: string | null;
  status: ItemStatus;
  raw_metadata: string | null;
  created_at: string;
  updated_at: string;
}

export interface RawProjectRow {
  id: number;
  slug: string;
  name: string;
  description: string;
  goal: string;
  constraints: string;
  status: ProjectStatus;
  icon: string | null;
  icon_source: string;
  origin: string;
  created_at: string;
  updated_at: string;
}
