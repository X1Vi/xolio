export const ATLAS_COMMUNITY_COLORS = [
  "#6366f1",
  "#0ea5e9",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#ec4899",
  "#8b5cf6",
  "#14b8a6",
  "#f97316",
  "#84cc16",
  "#06b6d4",
  "#e11d48",
] as const;

export function atlasCommunityColor(community: number): string {
  const palette = ATLAS_COMMUNITY_COLORS;
  const index = ((community % palette.length) + palette.length) % palette.length;
  return palette[index] ?? "#6366f1";
}
